import type { CadSummary } from "../db.js";
import { buildBuildSequenceSvg, buildTurntableGlb, buildTurntableGltf } from "../exports/animation.js";
import { buildBlueprintSpec } from "../exports/blueprint.js";
import { buildGlb } from "../exports/gltf.js";

/* ======================================================================== */
/* Independent glTF / GLB reader (nothing from animation.ts or gltf.ts)     */
/* ======================================================================== */

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

const COMPONENT_BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const FLOAT = 5126;

const readGlb = (bytes: Uint8Array) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(bytes.byteLength % 4).toBe(0);
  expect(view.getUint32(0, true)).toBe(0x46546c67); // "glTF"
  expect(view.getUint32(4, true)).toBe(2);
  expect(view.getUint32(8, true)).toBe(bytes.byteLength);

  const jsonLength = view.getUint32(12, true);
  expect(view.getUint32(16, true)).toBe(0x4e4f534a); // "JSON"
  expect(jsonLength % 4).toBe(0);
  const jsonText = Buffer.from(bytes.subarray(20, 20 + jsonLength)).toString("utf8");
  expect(jsonText.trimEnd()).toBe(jsonText.replace(/ +$/, "")); // padding is spaces only
  const doc = JSON.parse(jsonText);

  const binHeader = 20 + jsonLength;
  const binLength = view.getUint32(binHeader, true);
  expect(view.getUint32(binHeader + 4, true)).toBe(0x004e4942); // "BIN\0"
  expect(binLength % 4).toBe(0);
  // header + both chunk headers + both chunk bodies is exactly the file
  expect(12 + 8 + jsonLength + 8 + binLength).toBe(bytes.byteLength);
  const bin = bytes.slice(binHeader + 8, binHeader + 8 + binLength);
  expect(doc.buffers).toHaveLength(1);
  expect(doc.buffers[0].uri).toBeUndefined();
  expect(doc.buffers[0].byteLength).toBe(binLength);
  return { doc, bin };
};

const readGltf = (text: string) => {
  const doc = JSON.parse(text);
  expect(doc.buffers).toHaveLength(1);
  const m = /^data:application\/(?:octet-stream|gltf-buffer);base64,([A-Za-z0-9+/]*={0,2})$/.exec(doc.buffers[0].uri);
  expect(m).not.toBeNull();
  const bin = new Uint8Array(Buffer.from(m![1], "base64"));
  expect(bin.byteLength).toBe(doc.buffers[0].byteLength);
  return { doc, bin };
};

/** Every component of an accessor, read from the raw bytes; bounds checked. */
const readAccessor = (doc: Json, bin: Uint8Array, index: number): number[][] => {
  expect(Number.isInteger(index)).toBe(true);
  expect(index).toBeGreaterThanOrEqual(0);
  expect(index).toBeLessThan(doc.accessors.length);
  const acc = doc.accessors[index];
  const bv = doc.bufferViews[acc.bufferView];
  expect(bv).toBeDefined();
  expect(bv.buffer).toBe(0);
  const size = COMPONENT_BYTES[acc.componentType];
  const comps = TYPE_COMPONENTS[acc.type];
  expect(size).toBeDefined();
  expect(comps).toBeDefined();
  const stride = bv.byteStride ?? size * comps;
  const offset = bv.byteOffset + (acc.byteOffset ?? 0);
  expect((bv.byteOffset + (acc.byteOffset ?? 0)) % size).toBe(0);
  expect(bv.byteOffset + bv.byteLength).toBeLessThanOrEqual(bin.byteLength);
  expect((acc.byteOffset ?? 0) + (acc.count - 1) * stride + size * comps).toBeLessThanOrEqual(bv.byteLength);
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out: number[][] = [];
  for (let i = 0; i < acc.count; i += 1) {
    const row: number[] = [];
    for (let k = 0; k < comps; k += 1) {
      const at = offset + i * stride + k * size;
      row.push(
        acc.componentType === FLOAT
          ? view.getFloat32(at, true)
          : acc.componentType === 5125
            ? view.getUint32(at, true)
            : view.getUint16(at, true)
      );
    }
    out.push(row);
  }
  return out;
};

const columnBounds = (rows: number[][]) => ({
  min: rows[0].map((_, k) => Math.min(...rows.map((r) => r[k])) || 0),
  max: rows[0].map((_, k) => Math.max(...rows.map((r) => r[k])) || 0),
});

type Quat = [number, number, number, number];
const qdot = (a: Quat, b: Quat) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
/** Angle of the shortest rotation from a to b (radians, 0..pi). */
const qangle = (a: Quat, b: Quat) => 2 * Math.acos(Math.min(1, Math.abs(qdot(a, b))));
/** Signed rotation about +Y of a pure-Y quaternion, in (-2pi, 2pi]. */
const yaw = (q: Quat) => 2 * Math.atan2(q[1], q[3]);

/** Structural and animation checks shared by .gltf and .glb; returns what was read. */
const checkTurntable = (doc: Json, bin: Uint8Array) => {
  expect(doc.asset.version).toBe("2.0");
  // every buffer view lies inside the buffer
  for (const bv of doc.bufferViews) {
    expect(bv.buffer).toBe(0);
    expect(bv.byteOffset).toBeGreaterThanOrEqual(0);
    expect(bv.byteOffset + bv.byteLength).toBeLessThanOrEqual(doc.buffers[0].byteLength);
  }
  expect(doc.buffers[0].byteLength).toBe(bin.byteLength);
  // every accessor reads inside its view
  doc.accessors.forEach((_: unknown, i: number) => readAccessor(doc, bin, i));

  expect(doc.animations).toHaveLength(1);
  const anim = doc.animations[0];
  expect(anim.channels).toHaveLength(1);
  expect(anim.samplers).toHaveLength(1);
  const channel = anim.channels[0];

  // channel -> valid sampler and node
  expect(Number.isInteger(channel.sampler)).toBe(true);
  expect(channel.sampler).toBeGreaterThanOrEqual(0);
  expect(channel.sampler).toBeLessThan(anim.samplers.length);
  expect(Number.isInteger(channel.target.node)).toBe(true);
  expect(channel.target.node).toBeGreaterThanOrEqual(0);
  expect(channel.target.node).toBeLessThan(doc.nodes.length);
  expect(channel.target.path).toBe("rotation");
  // the animated node is the model node: in the scene, carrying the mesh
  const node = doc.nodes[channel.target.node];
  expect(node.mesh).toBe(0);
  expect(doc.scenes[doc.scene].nodes).toContain(channel.target.node);

  // sampler -> valid input/output accessors, LINEAR, matching counts
  const sampler = anim.samplers[channel.sampler];
  expect(sampler.interpolation).toBe("LINEAR");
  expect(sampler.input).toBeLessThan(doc.accessors.length);
  expect(sampler.output).toBeLessThan(doc.accessors.length);
  const input = doc.accessors[sampler.input];
  const output = doc.accessors[sampler.output];
  expect(input).toMatchObject({ componentType: FLOAT, type: "SCALAR" });
  expect(output).toMatchObject({ componentType: FLOAT, type: "VEC4" });
  expect(output.count).toBe(input.count);
  expect(input.count).toBeGreaterThanOrEqual(2);

  // keyframe times: from 0, strictly increasing, min/max equal to the real bytes
  const times = readAccessor(doc, bin, sampler.input).map((r) => r[0]);
  expect(times[0]).toBe(0);
  for (let i = 1; i < times.length; i += 1) expect(times[i]).toBeGreaterThan(times[i - 1]);
  expect(input.min).toEqual([times[0]]);
  expect(input.max).toEqual([times[times.length - 1]]);
  if (output.min !== undefined) expect({ min: output.min, max: output.max }).toEqual(columnBounds(readAccessor(doc, bin, sampler.output)));

  // rotations: unit, about Y only, each step the short way round, a full turn in one direction
  const quats = readAccessor(doc, bin, sampler.output) as Quat[];
  for (const q of quats) {
    expect(Math.hypot(...q)).toBeCloseTo(1, 6);
    expect(q[0]).toBeCloseTo(0, 6);
    expect(q[2]).toBeCloseTo(0, 6);
  }
  let swept = 0;
  for (let i = 1; i < quats.length; i += 1) {
    // LINEAR rotation is slerp: consecutive keys in the same hemisphere go the intended way
    expect(qdot(quats[i - 1], quats[i])).toBeGreaterThan(0);
    let step = yaw(quats[i]) - yaw(quats[i - 1]);
    while (step <= -Math.PI) step += 2 * Math.PI;
    while (step > Math.PI) step -= 2 * Math.PI;
    expect(step).toBeGreaterThan(0); // always turning the same way
    expect(qangle(quats[i - 1], quats[i])).toBeCloseTo(step, 5);
    swept += step;
  }
  expect(swept).toBeCloseTo(2 * Math.PI, 5);
  // last key is the first rotation again (q and -q are the same rotation)
  expect(Math.abs(qdot(quats[0], quats[quats.length - 1]))).toBeCloseTo(1, 6);
  return { times, quats, anim };
};

const cad = (
  primitive: CadSummary["primitive"],
  dimensions?: CadSummary["dimensions"]
): CadSummary => ({ summary: "", outputs: [], primitive, dimensions });

const BOX = cad("box", { width: 120, height: 40, depth: 80, unit: "mm" });
const PRIMITIVES: Array<[string, CadSummary]> = [
  ["box 120 x 80 x 40", BOX],
  ["plate", cad("plate", { width: 120, height: 50, depth: 80, unit: "mm" })],
  ["cylinder", cad("cylinder", { width: 120, height: 50, depth: 80, unit: "mm" })],
  ["sphere", cad("sphere", { width: 50, height: 50, depth: 50, unit: "mm" })],
  ["fallback (no dimensions)", cad(undefined)],
];

describe("turntable glTF (.gltf, embedded buffer)", () => {
  it.each(PRIMITIVES)("%s: valid animation over a full turn", (_label, summary) => {
    const { doc, bin } = readGltf(buildTurntableGltf(summary, "Rack"));
    checkTurntable(doc, bin);
  });
});

describe("turntable GLB", () => {
  it.each(PRIMITIVES)("%s: header and chunk lengths consistent, valid animation over a full turn", (_label, summary) => {
    const { doc, bin } = readGlb(buildTurntableGlb(summary, "Rack"));
    checkTurntable(doc, bin);
  });

  it(".gltf and .glb carry the same document and bytes", () => {
    const a = readGltf(buildTurntableGltf(BOX, "Rack"));
    const b = readGlb(buildTurntableGlb(BOX, "Rack"));
    const { uri: _uri, ...bufferA } = a.doc.buffers[0];
    expect({ ...a.doc, buffers: [bufferA] }).toEqual(b.doc);
    expect(Buffer.from(a.bin).equals(Buffer.from(b.bin))).toBe(true);
  });

  it.each(PRIMITIVES)("%s: the mesh is the same as the plain glTF export", (_label, summary) => {
    const animated = readGlb(buildTurntableGlb(summary, "Rack"));
    const plain = readGlb(buildGlb(summary, "Rack"));
    expect(animated.doc.nodes[0].name).toBe("Rack");
    expect(animated.doc.meshes).toEqual(plain.doc.meshes);
    const prim = plain.doc.meshes[0].primitives[0];
    for (const index of [prim.attributes.POSITION, prim.attributes.NORMAL, prim.indices]) {
      expect(animated.doc.accessors[index]).toEqual(plain.doc.accessors[index]);
      expect(readAccessor(animated.doc, animated.bin, index)).toEqual(readAccessor(plain.doc, plain.bin, index));
    }
  });

  it("box 120 x 80 x 40: absolute keyframes, rotations and extents", () => {
    const { doc, bin } = readGlb(buildTurntableGlb(BOX, "Rack"));
    const { times, quats } = checkTurntable(doc, bin);
    expect(times).toEqual([0, 2, 4, 6, 8]);
    const h = Math.SQRT1_2;
    const expected: Quat[] = [
      [0, 0, 0, 1],
      [0, h, 0, h],
      [0, 1, 0, 0],
      [0, h, 0, -h],
      [0, 0, 0, -1],
    ];
    quats.forEach((q, i) => q.forEach((v, k) => expect(v).toBeCloseTo(expected[i][k], 6)));
    const position = doc.accessors[doc.meshes[0].primitives[0].attributes.POSITION];
    [-0.06, 0, -0.04].forEach((v, k) => expect(position.min[k]).toBeCloseTo(v, 6));
    [0.06, 0.04, 0.04].forEach((v, k) => expect(position.max[k]).toBeCloseTo(v, 6));
  });
});

/* ======================================================================== */
/* Independent strict XML 1.0 reader                                        */
/* ======================================================================== */

type El = { name: string; attrs: Record<string, string>; children: El[]; text: string; parent?: El };

const INVALID_XML_CHAR = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const NAME = /^[A-Za-z_:][-A-Za-z0-9_:.]*/;

const decodeRefs = (raw: string) => {
  if (/<|&(?!(?:lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(raw)) throw new Error(`bad character data: ${raw}`);
  return raw.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (_m, ref: string) => {
    const named: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
    if (named[ref]) return named[ref];
    const cp = ref[1] === "x" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
    const ch = String.fromCodePoint(cp);
    if (INVALID_XML_CHAR.test(ch)) throw new Error(`invalid character reference ${ref}`);
    return ch;
  });
};

const parseXml = (src: string): El => {
  if (INVALID_XML_CHAR.test(src)) throw new Error("invalid XML character");
  let i = 0;
  const decl = /^<\?xml[^?]*\?>\s*/.exec(src);
  if (decl) i = decl[0].length;
  const root: El = { name: "#document", attrs: {}, children: [], text: "" };
  let current = root;
  let rootSeen = false;
  while (i < src.length) {
    if (src.startsWith("<!--", i)) {
      const end = src.indexOf("-->", i + 4);
      if (end < 0) throw new Error("unterminated comment");
      i = end + 3;
    } else if (src.startsWith("</", i)) {
      const m = /^<\/([A-Za-z_:][-A-Za-z0-9_:.]*)\s*>/.exec(src.slice(i));
      if (!m) throw new Error("bad end tag");
      if (m[1] !== current.name) throw new Error(`mismatched </${m[1]}> for <${current.name}>`);
      current = current.parent!;
      i += m[0].length;
    } else if (src[i] === "<") {
      i += 1;
      const name = NAME.exec(src.slice(i));
      if (!name) throw new Error("bad tag name");
      i += name[0].length;
      const el: El = { name: name[0], attrs: {}, children: [], text: "", parent: current };
      for (;;) {
        const ws = /^\s*/.exec(src.slice(i))![0];
        i += ws.length;
        if (src.startsWith("/>", i)) {
          i += 2;
          break;
        }
        if (src[i] === ">") {
          i += 1;
          current.children.push(el);
          current = el;
          break;
        }
        if (!ws) throw new Error("attributes must be separated by whitespace");
        const attr = /^([A-Za-z_:][-A-Za-z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)')/.exec(src.slice(i));
        if (!attr) throw new Error(`bad attribute at ${src.slice(i, i + 30)}`);
        if (attr[1] in el.attrs) throw new Error(`duplicate attribute ${attr[1]}`);
        el.attrs[attr[1]] = decodeRefs(attr[3] ?? attr[4]);
        i += attr[0].length;
      }
      if (current !== el) current.children.push(el);
      if (el.parent === root) {
        if (rootSeen) throw new Error("more than one root element");
        rootSeen = true;
      }
    } else {
      const end = src.indexOf("<", i);
      const raw = src.slice(i, end < 0 ? src.length : end);
      if (current === root) {
        if (raw.trim()) throw new Error("text outside the root element");
      } else {
        current.text += decodeRefs(raw);
      }
      i += raw.length;
    }
  }
  if (current !== root) throw new Error(`unclosed <${current.name}>`);
  if (!rootSeen) throw new Error("no root element");
  return root.children[0];
};

const all = (el: El): El[] => [el, ...el.children.flatMap(all)];
const textOf = (el: El): string => el.text + el.children.filter((c) => c.name === "tspan").map(textOf).join("");
const classes = (el: El) => (el.attrs.class ?? "").split(/\s+/).filter(Boolean);
const byClass = (root: El, cls: string) => all(root).filter((e) => classes(e).includes(cls));
const one = (root: El, cls: string) => {
  const found = byClass(root, cls);
  expect(found).toHaveLength(1);
  return found[0];
};
const seconds = (value: string) => {
  const m = /^(\d+(?:\.\d+)?)(s|ms)$/.exec(value.trim());
  expect(m).not.toBeNull();
  return Number(m![1]) / (m![2] === "ms" ? 1000 : 1);
};

describe("strict XML reader (self-test)", () => {
  it.each([
    ["raw <", "<svg><text>a < b</text></svg>"],
    ["raw &", "<svg><text>a & b</text></svg>"],
    ["mismatched tag", "<svg><g></svg>"],
    ["duplicate attribute", '<svg a="1" a="2"/>'],
    ["unquoted attribute", "<svg a=1/>"],
    ["two roots", "<svg/><svg/>"],
    ["control character", "<svg>\u0001</svg>"],
  ])("rejects %s", (_label, src) => {
    expect(() => parseXml(src)).toThrow();
  });

  it("decodes entity references", () => {
    expect(parseXml('<svg t="&lt;&amp;&quot;"><text>&#40;&#x29;&apos;</text></svg>').attrs.t).toBe('<&"');
  });
});

/* ======================================================================== */
/* Build-sequence SVG                                                       */
/* ======================================================================== */

type Material = { item: string; quantity: string; notes?: string; criticality?: "low" | "medium" | "high" };

const specOf = (input: { title?: string; primitive: string; width: number; height: number; depth: number; materials?: Material[] }) =>
  buildBlueprintSpec({
    title: input.title ?? "Bike Rack Bracket",
    dimensions: { width: input.width, height: input.height, depth: input.depth, unit: "mm" },
    primitive: input.primitive,
    materials: input.materials,
    date: "2026-12-17",
  });

const sequenceFor = (input: Parameters<typeof specOf>[0] & { plan?: string[] }) =>
  input.plan === undefined ? buildBuildSequenceSvg(specOf(input)) : buildBuildSequenceSvg(specOf(input), input.plan);

type StepTiming = { begin: number; end: number };

/** Read the build sequence: the loop clock, then each step's reveal time and texts. */
const readSequence = (svgText: string) => {
  const svg = parseXml(svgText);
  expect(svg.name).toBe("svg");
  expect(svg.attrs.xmlns).toBe("http://www.w3.org/2000/svg");
  expect(svg.attrs.viewBox).toMatch(/^0 0 \d+(\.\d+)? \d+(\.\d+)?$/);
  const nodes = all(svg);

  // loop clock: one animation with an id that restarts itself when it ends
  const clocks = nodes.filter((e) => e.name === "animate" && e.attrs.id === "cycle");
  expect(clocks).toHaveLength(1);
  const clock = clocks[0];
  const cycle = seconds(clock.attrs.dur);
  expect(cycle).toBeGreaterThan(0);
  expect(clock.attrs.begin.split(";").map((s) => s.trim())).toEqual(["0s", "cycle.end"]);
  expect(clock.attrs.repeatCount).toBeUndefined();

  const steps = byClass(svg, "step");
  const timings: StepTiming[] = steps.map((step, i) => {
    expect(step.attrs["data-step"]).toBe(String(i + 1));
    expect(step.attrs.opacity).toBe("0"); // hidden until its step
    const anims = all(step).filter((e) => ["set", "animate", "animateTransform"].includes(e.name));
    expect(anims).toHaveLength(1); // one animated reveal per step
    const anim = anims[0];
    expect(anim.name).toBe("set");
    expect(anim.attrs.attributeName).toBe("opacity");
    expect(anim.attrs.to).toBe("1");
    const begin = /^cycle\.begin\s*\+\s*(.+)$/.exec(anim.attrs.begin);
    expect(begin).not.toBeNull();
    const at = seconds(begin![1]);
    const dur = seconds(anim.attrs.dur);
    expect(anim.attrs.fill ?? "remove").toBe("remove"); // nothing carries over into the next loop
    return { begin: at, end: at + dur };
  });
  for (let i = 1; i < timings.length; i += 1) expect(timings[i].begin).toBeGreaterThan(timings[i - 1].begin);
  for (const t of timings) {
    expect(t.begin).toBeGreaterThanOrEqual(0);
    expect(t.begin).toBeLessThan(cycle);
    // shown until exactly the end of the cycle, so every loop starts from an empty sheet
    expect(t.end).toBeCloseTo(cycle, 6);
  }

  const stepText = (cls: string) =>
    steps.map((step) => {
      const found = all(step).filter((e) => classes(e).includes(cls));
      expect(found).toHaveLength(1);
      return textOf(found[0]);
    });
  return { svg, steps, timings, cycle, stepText };
};

const num = (v: string) => {
  expect(v).toMatch(/^-?\d+(\.\d+)?$/);
  return Number(v);
};
const rectBox = (el: El) => ({ x: num(el.attrs.x), y: num(el.attrs.y), w: num(el.attrs.width), h: num(el.attrs.height) });

describe("build-sequence SVG", () => {
  const materials: Material[] = [
    { item: "6061-T6 aluminium plate", quantity: "1 sheet", notes: "3 mm, anodised", criticality: "high" },
    { item: "M5 x 12 socket screw", quantity: "8", criticality: "low" },
    { item: "EPDM gasket", quantity: "2 m" },
  ];

  it("is well-formed with one animated step per material, begin times increasing", () => {
    const { steps, stepText } = readSequence(sequenceFor({ primitive: "box", width: 120, height: 40, depth: 80, materials }));
    expect(steps).toHaveLength(3);
    expect(stepText("step-label")).toEqual(["Step 1 of 3", "Step 2 of 3", "Step 3 of 3"]);
    expect(stepText("step-item")).toEqual(materials.map((m) => m.item));
    expect(stepText("step-qty")).toEqual(["Qty 1 sheet", "Qty 8", "Qty 2 m"]);
  });

  it("box 120 x 80 x 40: absolute timing, title, mm dimensions and outline", () => {
    const { svg, timings, cycle } = readSequence(sequenceFor({ primitive: "box", width: 120, height: 40, depth: 80, materials }));
    // 0.5 s empty lead-in, a step every 1.5 s, dimensions revealed at 5 s, held 2.5 s
    expect(timings.map((t) => t.begin)).toEqual([0.5, 2, 3.5]);
    expect(cycle).toBe(7.5);
    expect(textOf(one(svg, "title"))).toBe("Bike Rack Bracket");
    expect(textOf(one(svg, "overall-dims"))).toBe("120 × 80 × 40 mm (W × D × H)");
    const labels = byClass(svg, "dim-label").map(textOf);
    expect(labels.sort()).toEqual(["120 mm", "40 mm"]);
    // outline proportions are the part's: width / height = 120 / 40
    const outline = rectBox(one(svg, "outline"));
    expect(outline.w / outline.h).toBeCloseTo(120 / 40, 3);
    // the width dimension line spans the outline exactly; the height one too
    const lines = byClass(svg, "dim-line").map((l) => [num(l.attrs.x1), num(l.attrs.y1), num(l.attrs.x2), num(l.attrs.y2)]);
    expect(lines).toHaveLength(2);
    const horizontal = lines.find(([, y1, , y2]) => y1 === y2)!;
    const vertical = lines.find(([x1, , x2]) => x1 === x2)!;
    expect(Math.abs(horizontal[2] - horizontal[0])).toBeCloseTo(outline.w, 3);
    expect(Math.abs(vertical[3] - vertical[1])).toBeCloseTo(outline.h, 3);
  });

  it("each step adds one band of the part, bottom up, together exactly filling the outline", () => {
    const { steps, svg } = readSequence(sequenceFor({ primitive: "box", width: 120, height: 40, depth: 80, materials }));
    const outline = rectBox(one(svg, "outline"));
    const bands = steps.map((s) => {
      const found = all(s).filter((e) => classes(e).includes("band"));
      expect(found).toHaveLength(1);
      return rectBox(found[0]);
    });
    let bottom = outline.y + outline.h;
    for (const band of bands) {
      expect(band.x).toBeCloseTo(outline.x, 3);
      expect(band.w).toBeCloseTo(outline.w, 3);
      expect(band.y + band.h).toBeCloseTo(bottom, 3);
      bottom = band.y;
    }
    expect(bottom).toBeCloseTo(outline.y, 3);
  });

  it.each([
    ["no materials", undefined],
    ["an empty materials list", [] as Material[]],
  ])("falls back to a single step for the primitive part with %s", (_label, list) => {
    const { steps, stepText, timings } = readSequence(sequenceFor({ primitive: "box", width: 120, height: 40, depth: 80, materials: list }));
    expect(steps).toHaveLength(1);
    expect(timings[0].begin).toBe(0.5);
    expect(stepText("step-label")).toEqual(["Step 1 of 1"]);
    expect(stepText("step-item")).toEqual(["Box body"]);
    expect(stepText("step-qty")).toEqual(["Qty 1"]);
  });

  it.each([
    ["cylinder", 120, 50, 80, ["50 mm", "Ø80 mm"], "80 × 80 × 50 mm (W × D × H)"],
    ["plate", 120, 50, 80, ["120 mm", "8 mm"], "120 × 80 × 8 mm (W × D × H)"],
    ["sphere", 50, 50, 50, ["Ø50 mm"], "50 × 50 × 50 mm (W × D × H)"],
  ] as const)("%s: dimensions in mm from the exported mesh", (primitive, w, h, d, labels, overall) => {
    const { svg } = readSequence(sequenceFor({ primitive, width: w, height: h, depth: d, materials }));
    expect(byClass(svg, "dim-label").map(textOf).sort()).toEqual([...labels].sort());
    expect(textOf(one(svg, "overall-dims"))).toBe(overall);
  });

  it("a long BOM keeps one step per material, every step inside the drawing", () => {
    const long = Array.from({ length: 40 }, (_, i) => ({ item: `Part ${i + 1}`, quantity: "1" }));
    const { svg, steps, timings, stepText } = readSequence(sequenceFor({ primitive: "box", width: 120, height: 40, depth: 80, materials: long }));
    expect(steps).toHaveLength(40);
    expect(stepText("step-item")).toEqual(long.map((m) => m.item));
    expect(timings).toHaveLength(40);
    const [, , , height] = svg.attrs.viewBox.split(" ").map(Number);
    for (const step of steps) {
      for (const t of all(step).filter((e) => e.name === "text")) expect(num(t.attrs.y)).toBeLessThan(height);
    }
  });

  describe("plan steps and the final dimensioned view", () => {
    const parts: Material[] = [
      { item: "6061-T6 aluminium plate", quantity: "1 sheet" },
      { item: "M5 x 12 socket screw", quantity: "8" },
      { item: "EPDM gasket", quantity: "2 m" },
    ];
    const plan = ["Cut the plate to 120 x 80 mm", "Drill four 5.5 mm holes", "Fit the gasket and torque the screws to 4 N m"];

    /** The one opacity <set> directly inside a hidden (opacity="0") element. */
    const revealOf = (el: El) => {
      expect(el.attrs.opacity).toBe("0");
      const sets = el.children.filter((c) => c.name === "set" && c.attrs.attributeName === "opacity");
      expect(sets).toHaveLength(1);
      const begin = /^cycle\.begin\s*\+\s*(.+)$/.exec(sets[0].attrs.begin);
      expect(begin).not.toBeNull();
      const at = seconds(begin![1]);
      return { begin: at, end: at + seconds(sets[0].attrs.dur) };
    };
    /** Whether `el` is visible at time t of the cycle: every hidden ancestor must be revealed by then. */
    const visibleAt = (el: El, t: number) => {
      for (let node: El | undefined = el; node; node = node.parent) {
        if (node.attrs.opacity === "0") {
          const { begin, end } = revealOf(node);
          if (!(t >= begin && t < end)) return false;
        }
      }
      return true;
    };
    /** Text of each step's plan entry, or undefined for a part step. */
    const planTexts = (steps: El[]) =>
      steps.map((step) => {
        const found = all(step).filter((e) => classes(e).includes("step-plan"));
        expect(found.length).toBeLessThanOrEqual(1);
        return found.length ? textOf(found[0]) : undefined;
      });

    it("one step per part, then one per plan entry, in order, each numbered and animated", () => {
      const { steps, timings, stepText } = readSequence(sequenceFor({ primitive: "box", width: 120, height: 40, depth: 80, materials: parts, plan }));
      expect(steps).toHaveLength(parts.length + plan.length);
      expect(stepText("step-label")).toEqual([1, 2, 3, 4, 5, 6].map((k) => `Step ${k} of 6`));
      expect(planTexts(steps)).toEqual([undefined, undefined, undefined, ...plan]);
      // part steps keep their item and quantity; plan steps have neither
      steps.slice(0, 3).forEach((step, i) => {
        expect(textOf(all(step).find((e) => classes(e).includes("step-item"))!)).toBe(parts[i].item);
        expect(textOf(all(step).find((e) => classes(e).includes("step-qty"))!)).toBe(`Qty ${parts[i].quantity}`);
      });
      steps.slice(3).forEach((step) => {
        expect(all(step).some((e) => classes(e).includes("step-item") || classes(e).includes("step-qty"))).toBe(false);
      });
      expect(timings.map((t) => t.begin)).toEqual([0.5, 2, 3.5, 5, 6.5, 8]);
    });

    it("with no materials, the single fallback part comes first, then the plan", () => {
      const { steps, stepText } = readSequence(sequenceFor({ primitive: "cylinder", width: 120, height: 50, depth: 80, plan }));
      expect(steps).toHaveLength(1 + plan.length);
      expect(textOf(all(steps[0]).find((e) => classes(e).includes("step-item"))!)).toBe("Cylinder body");
      expect(planTexts(steps)).toEqual([undefined, ...plan]);
      expect(stepText("step-label")[0]).toBe("Step 1 of 4");
    });

    it.each([
      ["without a plan", undefined],
      ["with a plan", plan],
    ])("%s: the loop starts empty and ends on the dimensioned view", (_label, list) => {
      const { svg, steps, timings, cycle } = readSequence(sequenceFor({ primitive: "box", width: 120, height: 40, depth: 80, materials: parts, plan: list }));
      const dimEls = [...byClass(svg, "dim-line"), ...byClass(svg, "dim-label")];
      expect(dimEls).toHaveLength(4);
      // the dimensions sit in one hidden group revealed after every step
      const groups = new Set(dimEls.map((el) => {
        let node: El | undefined = el;
        while (node && node.attrs.opacity !== "0") node = node.parent;
        expect(node).toBeDefined();
        return node!;
      }));
      expect(groups.size).toBe(1);
      const dims = [...groups][0];
      expect(classes(dims)).not.toContain("step");
      const reveal = revealOf(dims);
      for (const t of timings) expect(reveal.begin).toBeGreaterThan(t.begin);
      expect(reveal.end).toBeCloseTo(cycle, 6);
      // t = 0: empty outline, nothing revealed yet
      for (const el of dimEls) expect(visibleAt(el, 0)).toBe(false);
      for (const step of steps) expect(visibleAt(step, 0)).toBe(false);
      expect(visibleAt(one(svg, "outline"), 0)).toBe(true);
      // just before the loop restarts: every step and the dimensions are showing
      const end = cycle - 0.01;
      for (const el of dimEls) expect(visibleAt(el, end)).toBe(true);
      for (const step of steps) expect(visibleAt(step, end)).toBe(true);
      // and between the last step and the reveal, the dimensions are still hidden
      const between = (timings[timings.length - 1].begin + reveal.begin) / 2;
      for (const el of dimEls) expect(visibleAt(el, between)).toBe(false);
    });

    it("no plan and an empty plan give identical output; parts are drawn the same with or without a plan", () => {
      const input = { primitive: "box", width: 120, height: 40, depth: 80, materials: parts };
      expect(buildBuildSequenceSvg(specOf(input), [])).toBe(buildBuildSequenceSvg(specOf(input)));
      const without = readSequence(sequenceFor(input));
      const withPlan = readSequence(sequenceFor({ ...input, plan }));
      const partView = (seq: ReturnType<typeof readSequence>) =>
        seq.steps.slice(0, parts.length).map((step) => ({
          item: textOf(all(step).find((e) => classes(e).includes("step-item"))!),
          qty: textOf(all(step).find((e) => classes(e).includes("step-qty"))!),
          band: rectBox(all(step).find((e) => classes(e).includes("band"))!),
        }));
      expect(partView(withPlan)).toEqual(partView(without));
      expect(without.timings.map((t) => t.begin)).toEqual(withPlan.timings.slice(0, parts.length).map((t) => t.begin));
    });

    it("hostile plan entries and part names stay escaped and well-formed, and round-trip exactly", () => {
      const hostilePlan = [`Tighten <M5> bolts (x4) & check "torque"`, `]]> <!-- --> &amp; &#60; \\ )(`];
      const hostileParts: Material[] = [{ item: `Bolt <M5> (x) & nut`, quantity: `(1) & <2>` }];
      const text = sequenceFor({ primitive: "box", width: 120, height: 40, depth: 80, materials: hostileParts, plan: hostilePlan });
      expect(text).not.toContain("<M5>");
      const { steps } = readSequence(text);
      expect(planTexts(steps)).toEqual([undefined, ...hostilePlan]);
      expect(textOf(all(steps[0]).find((e) => classes(e).includes("step-item"))!)).toBe(hostileParts[0].item);
    });
  });

  describe("long text stays inside the 820 px drawing", () => {
    // Helvetica / Arial advance widths (1/1000 em), ASCII 32..126, from the Adobe AFM.
    const HELV = [
      278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556,
      556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833,
      722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556,
      556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334,
      260, 334, 584,
    ];
    /** Rendered width in px; bold counted 10% wider; anything outside ASCII as a full em. */
    const widthPx = (text: string, sizePx: number, bold: boolean) =>
      ([...text.trimEnd()].reduce((sum, ch) => {
        const cp = ch.codePointAt(0)!;
        return sum + (cp >= 32 && cp <= 126 ? HELV[cp - 32] : 1000);
      }, 0) *
        sizePx *
        (bold ? 1.1 : 1)) /
      1000;
    const FONT: Record<string, [number, boolean]> = {
      title: [20, true],
      "overall-dims": [13, false],
      "step-label": [13, true],
      "step-item": [13, false],
      "step-qty": [11, false],
      "step-plan": [13, false],
    };
    /** Each rendered line of a text element: its text, x and baseline y (tspans with x / dy). */
    const lines = (el: El) => {
      const x0 = num(el.attrs.x);
      let y = num(el.attrs.y);
      const spans = el.children.filter((c) => c.name === "tspan");
      if (!spans.length) return [{ text: el.text, x: x0, y }];
      expect(el.text.trim()).toBe("");
      return spans.map((span, i) => {
        if (i > 0) y += num(span.attrs.dy);
        return { text: span.text, x: span.attrs.x === undefined ? x0 : num(span.attrs.x), y };
      });
    };

    const longItem =
      "Custom machined 6061-T6 aluminium mounting bracket with four countersunk M5 holes and a 2 mm chamfer on every edge";
    const unbroken = "X".repeat(30) + "-" + "MMMMWWWW".repeat(8);
    const longQty = "2 sheets of 1200 x 600 mm plus 10% allowance for offcuts and test pieces";
    const title = "Adjustable wall-mounted bicycle rack bracket for three bikes, powder coated, outdoor rated";
    const materials: Material[] = [
      { item: longItem, quantity: longQty },
      { item: unbroken, quantity: "1" },
      { item: "EPDM gasket", quantity: "2 m" },
    ];

    it("wraps long titles, item names and quantities within the right edge, losing nothing", () => {
      const { svg, stepText } = readSequence(sequenceFor({ title, primitive: "box", width: 120, height: 40, depth: 80, materials }));
      const [, , width, height] = svg.attrs.viewBox.split(" ").map(Number);
      expect(width).toBe(820);
      // nothing truncated: the lines join back to the exact text
      expect(textOf(one(svg, "title"))).toBe(title);
      expect(stepText("step-item")).toEqual(materials.map((m) => m.item));
      expect(stepText("step-qty")).toEqual(materials.map((m) => `Qty ${m.quantity}`));
      // and wrapping really happened for the long ones
      expect(lines(byClass(svg, "step-item")[0]).length).toBeGreaterThan(1);
      expect(lines(byClass(svg, "step-item")[1]).length).toBeGreaterThan(1);
      for (const [cls, [size, bold]] of Object.entries(FONT)) {
        for (const el of byClass(svg, cls)) {
          for (const line of lines(el)) {
            expect(line.x + widthPx(line.text, size, bold)).toBeLessThanOrEqual(width - 10);
            expect(line.y).toBeLessThan(height);
          }
        }
      }
    });

    it("wraps long plan entries within the right edge, losing nothing", () => {
      const longPlan = [
        "Machine the bracket from 6061-T6 plate, deburr every edge, then anodise clear to 15 microns before fitting the gasket",
        "Y".repeat(40) + "-" + "WWMM".repeat(20),
      ];
      const { svg, steps } = readSequence(sequenceFor({ title, primitive: "box", width: 120, height: 40, depth: 80, materials, plan: longPlan }));
      const [, , width, height] = svg.attrs.viewBox.split(" ").map(Number);
      const planEls = steps.flatMap((step) => all(step).filter((e) => classes(e).includes("step-plan")));
      expect(planEls.map(textOf)).toEqual(longPlan);
      for (const el of planEls) {
        expect(lines(el).length).toBeGreaterThan(1);
        for (const line of lines(el)) {
          expect(line.x + widthPx(line.text, 13, false)).toBeLessThanOrEqual(width - 10);
          expect(line.y).toBeLessThan(height);
        }
      }
    });

    it("rows grow with their wrapped lines and never overlap", () => {
      const { svg, steps } = readSequence(
        sequenceFor({ title, primitive: "box", width: 120, height: 40, depth: 80, materials, plan: ["Cut, drill and deburr the bracket, then anodise it clear before fitting the gasket and screws"] })
      );
      let previousBottom = -Infinity;
      for (const step of steps) {
        const ys = all(step)
          .filter((e) => e.name === "text")
          .flatMap((t) => lines(t).map((l) => l.y));
        const sorted = [...ys].sort((a, b) => a - b);
        expect(ys).toEqual(sorted); // label, then item lines, then quantity lines, top to bottom
        for (let i = 1; i < sorted.length; i += 1) expect(sorted[i] - sorted[i - 1]).toBeGreaterThanOrEqual(12);
        expect(sorted[0] - previousBottom).toBeGreaterThanOrEqual(12);
        previousBottom = sorted[sorted.length - 1];
      }
      // the title block does not run into the step list or the drawing
      const titleLines = lines(one(svg, "title"));
      const dims = lines(one(svg, "overall-dims"));
      expect(dims[0].y - titleLines[titleLines.length - 1].y).toBeGreaterThanOrEqual(16);
      const firstStepY = Math.min(...steps.flatMap((s) => all(s).filter((e) => e.name === "text").map((t) => num(t.attrs.y))));
      expect(firstStepY - dims[dims.length - 1].y).toBeGreaterThanOrEqual(24);
      const outline = rectBox(one(svg, "outline"));
      expect(outline.y - dims[dims.length - 1].y).toBeGreaterThanOrEqual(24);
    });
  });

  it("hostile text ('<', '(', '&', quotes) is escaped and round-trips exactly", () => {
    const title = `<script>alert("x")</script> & Co's (Rig) \\ v2`;
    const hostile: Material[] = [
      { item: `Bolt <M5> (x) & "nut"`, quantity: `(1) & <2>` },
      { item: `]]> <!-- --> &amp; &#60;`, quantity: "1" },
    ];
    const text = sequenceFor({ title, primitive: "box", width: 120, height: 40, depth: 80, materials: hostile });
    expect(text).not.toContain("<script>");
    const { svg, stepText } = readSequence(text);
    expect(textOf(one(svg, "title"))).toBe(title);
    expect(stepText("step-item")).toEqual(hostile.map((m) => m.item));
    expect(stepText("step-qty")).toEqual(hostile.map((m) => `Qty ${m.quantity}`));
    expect(all(svg).some((e) => e.name === "script")).toBe(false);
  });
});
