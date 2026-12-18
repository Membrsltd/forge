import { buildBlueprintSpec, buildBlueprintSvg } from "../exports/blueprint.js";
import { buildPrimitiveMesh } from "../exports/mesh.js";

/* ------------------------------------------------------------------------ */
/* Strict, self-contained XML 1.0 reader (no third-party parser required).   */
/* It rejects anything that is not well-formed rather than repairing it.     */
/* ------------------------------------------------------------------------ */

type XmlNode = {
  name: string;
  attrs: Record<string, string>;
  content: Array<XmlNode | string>;
};

const INVALID_XML_CHAR =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const NAME = /^[A-Za-z_:][A-Za-z0-9_.:-]*/;
const NAMED_REFS: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

const decodeRefs = (raw: string): string => {
  let out = "";
  let k = 0;
  while (k < raw.length) {
    const amp = raw.indexOf("&", k);
    if (amp < 0) {
      out += raw.slice(k);
      break;
    }
    out += raw.slice(k, amp);
    const m = /^&(lt|gt|amp|quot|apos|#[0-9]+|#x[0-9a-fA-F]+);/.exec(raw.slice(amp));
    if (!m) throw new Error(`malformed entity reference near: ${raw.slice(amp, amp + 12)}`);
    if (m[1].startsWith("#")) {
      const code = m[1][1] === "x" ? parseInt(m[1].slice(2), 16) : parseInt(m[1].slice(1), 10);
      const ch = String.fromCodePoint(code);
      if (INVALID_XML_CHAR.test(ch)) throw new Error(`reference to invalid character ${m[0]}`);
      out += ch;
    } else {
      out += NAMED_REFS[m[1]];
    }
    k = amp + m[0].length;
  }
  return out;
};

const parseXml = (xml: string): XmlNode => {
  if (INVALID_XML_CHAR.test(xml)) throw new Error("invalid XML character in document");
  let i = 0;
  if (xml.startsWith("<?xml")) {
    const end = xml.indexOf("?>");
    if (end < 0) throw new Error("unterminated XML declaration");
    i = end + 2;
  }
  const stack: XmlNode[] = [];
  let root: XmlNode | null = null;
  while (i < xml.length) {
    if (xml.startsWith("<!--", i)) {
      const end = xml.indexOf("-->", i + 4);
      if (end < 0 || xml.slice(i + 4, end).includes("--")) throw new Error("bad comment");
      i = end + 3;
      continue;
    }
    if (xml.startsWith("<!", i) || xml.startsWith("<?", i)) {
      throw new Error("DOCTYPE, CDATA and processing instructions are not expected");
    }
    if (xml.startsWith("</", i)) {
      const m = /^<\/([A-Za-z_:][A-Za-z0-9_.:-]*)\s*>/.exec(xml.slice(i));
      if (!m) throw new Error(`malformed end tag at ${i}`);
      const open = stack.pop();
      if (!open || open.name !== m[1]) throw new Error(`mismatched </${m[1]}> at ${i}`);
      i += m[0].length;
      continue;
    }
    if (xml[i] === "<") {
      const nm = NAME.exec(xml.slice(i + 1));
      if (!nm) throw new Error(`invalid tag name at ${i}`);
      const node: XmlNode = { name: nm[0], attrs: {}, content: [] };
      let j = i + 1 + nm[0].length;
      let selfClosing = false;
      for (;;) {
        const ws = /^\s*/.exec(xml.slice(j))![0];
        j += ws.length;
        if (xml.startsWith("/>", j)) {
          j += 2;
          selfClosing = true;
          break;
        }
        if (xml[j] === ">") {
          j += 1;
          break;
        }
        if (!ws) throw new Error(`whitespace required before attribute at ${j}`);
        const an = NAME.exec(xml.slice(j));
        if (!an) throw new Error(`invalid attribute name at ${j}`);
        j += an[0].length;
        const eq = /^\s*=\s*/.exec(xml.slice(j));
        if (!eq) throw new Error(`attribute ${an[0]} has no value`);
        j += eq[0].length;
        const quote = xml[j];
        if (quote !== '"' && quote !== "'") throw new Error(`unquoted attribute ${an[0]}`);
        const end = xml.indexOf(quote, j + 1);
        if (end < 0) throw new Error(`unterminated attribute ${an[0]}`);
        const raw = xml.slice(j + 1, end);
        if (raw.includes("<")) throw new Error(`'<' in attribute ${an[0]}`);
        if (an[0] in node.attrs) throw new Error(`duplicate attribute ${an[0]}`);
        node.attrs[an[0]] = decodeRefs(raw);
        j = end + 1;
      }
      if (stack.length) {
        stack[stack.length - 1].content.push(node);
      } else {
        if (root) throw new Error("more than one root element");
        root = node;
      }
      if (!selfClosing) stack.push(node);
      i = j;
      continue;
    }
    const next = xml.indexOf("<", i);
    const end = next < 0 ? xml.length : next;
    const raw = xml.slice(i, end);
    if (!stack.length) {
      if (raw.trim()) throw new Error("text outside the root element");
    } else {
      if (raw.includes("]]>")) throw new Error("']]>' in text");
      stack[stack.length - 1].content.push(decodeRefs(raw));
    }
    i = end;
  }
  if (stack.length) throw new Error(`unclosed <${stack[stack.length - 1].name}>`);
  if (!root) throw new Error("no root element");
  return root;
};

const elements = (node: XmlNode): XmlNode[] =>
  node.content.filter((c): c is XmlNode => typeof c !== "string");
const descendants = (node: XmlNode): XmlNode[] =>
  elements(node).flatMap((child) => [child, ...descendants(child)]);
const textContent = (node: XmlNode): string =>
  node.content.map((c) => (typeof c === "string" ? c : textContent(c))).join("");
const hasClass = (node: XmlNode, cls: string) =>
  (node.attrs.class ?? "").split(/\s+/).includes(cls);
const byId = (root: XmlNode, id: string) => {
  const found = descendants(root).filter((n) => n.attrs.id === id);
  expect(found).toHaveLength(1);
  return found[0];
};
const byClass = (root: XmlNode, cls: string) => descendants(root).filter((n) => hasClass(n, cls));
const num = (node: XmlNode, attr: string) => {
  const value = Number(node.attrs[attr]);
  expect(Number.isFinite(value)).toBe(true);
  return value;
};

/* ------------------------------------------------------------------------ */

type Primitive = "box" | "plate" | "cylinder" | "sphere";
type Material = { item: string; quantity: string; notes?: string; criticality?: "low" | "medium" | "high" };

const DATE = "2026-12-16";

const render = (input: {
  title?: string;
  primitive: string;
  width: number;
  height: number;
  depth: number;
  materials?: Material[];
  engine?: string;
}) => {
  const svg = buildBlueprintSvg(
    buildBlueprintSpec({
      title: input.title ?? "Test Part",
      dimensions: { width: input.width, height: input.height, depth: input.depth, unit: "mm" },
      primitive: input.primitive,
      materials: input.materials,
      engine: input.engine,
      date: DATE,
    })
  );
  expect(typeof svg).toBe("string");
  return { svg, root: parseXml(svg) };
};

const scaleOf = (root: XmlNode) => {
  const text = textContent(byField(root, "scale")).trim();
  const m = /^(\d+):(\d+)$/.exec(text);
  expect(m).not.toBeNull();
  return Number(m![1]) / Number(m![2]);
};

const byField = (root: XmlNode, field: string) => {
  const found = descendants(byId(root, "title-block")).filter((n) => n.attrs["data-field"] === field);
  expect(found).toHaveLength(1);
  return found[0];
};

type ViewDims = { h?: string; v?: string };

/** Each dimension in a view: orientation, label, and drawn length of its dimension line. */
const viewDimensions = (root: XmlNode, view: "top" | "front" | "side") => {
  const group = byId(root, `view-${view}`);
  const dims = byClass(group, "dim");
  const out: Array<{ orient: "h" | "v"; label: string; line: XmlNode }> = [];
  for (const dim of dims) {
    const lines = byClass(dim, "dim-line");
    const labels = byClass(dim, "dim-label");
    expect(lines).toHaveLength(1);
    expect(labels).toHaveLength(1);
    const line = lines[0];
    const [x1, y1, x2, y2] = ["x1", "y1", "x2", "y2"].map((a) => num(line, a));
    expect(x1 === x2 || y1 === y2).toBe(true);
    out.push({ orient: y1 === y2 ? "h" : "v", label: textContent(labels[0]).trim(), line });
  }
  return out;
};

const labelsByView = (root: XmlNode) => {
  const result: Record<string, ViewDims> = {};
  for (const view of ["top", "front", "side"] as const) {
    const entry: ViewDims = {};
    for (const d of viewDimensions(root, view)) {
      expect(entry[d.orient]).toBeUndefined();
      entry[d.orient] = d.label;
    }
    result[view] = entry;
  }
  return result;
};

const labelValue = (label: string) => {
  const m = /^(Ø)?(\d+(?:\.\d)?) mm$/.exec(label);
  expect(m).not.toBeNull();
  return Number(m![2]);
};

/* ------------------------------------------------------------------------ */

describe("strict XML reader used by these tests", () => {
  it.each([
    ["raw ampersand", '<svg><text>a & b</text></svg>'],
    ["raw less-than", "<svg><text>a < b</text></svg>"],
    ["mismatched tags", "<svg><text>a</svg>"],
    ["two roots", "<svg/><svg/>"],
    ["control character", "<svg><text>a\u0001b</text></svg>"],
    ["unquoted attribute", "<svg><g a=1/></svg>"],
    ["no space between attributes", '<svg><g a="1"b="2"/></svg>'],
    ["duplicate attribute", '<svg><g a="1" a="2"/></svg>'],
    ["unknown entity", "<svg><text>&nbsp;</text></svg>"],
    ["unclosed root", "<svg><g/>"],
  ])("rejects %s", (_label, xml) => {
    expect(() => parseXml(xml)).toThrow();
  });

  it("accepts and decodes the predefined and numeric references", () => {
    const root = parseXml('<?xml version="1.0"?>\n<svg a="&quot;x&apos;"><t>&lt;b&gt; &amp; &#169; &#x2713;</t></svg>');
    expect(root.attrs.a).toBe(`"x'`);
    expect(textContent(root)).toBe("<b> & © ✓");
  });
});

describe("blueprint SVG is well-formed and to scale", () => {
  const shapes: Primitive[] = ["box", "plate", "cylinder", "sphere"];

  it.each(shapes)("%s: root is <svg> in the SVG namespace, sized in mm", (primitive) => {
    const { root } = render({ primitive, width: 120, height: 50, depth: 80 });
    expect(root.name).toBe("svg");
    expect(root.attrs.xmlns).toBe("http://www.w3.org/2000/svg");
    expect(root.attrs.width).toMatch(/^\d+(\.\d+)?mm$/);
    expect(root.attrs.height).toMatch(/^\d+(\.\d+)?mm$/);
    const viewBox = root.attrs.viewBox.split(/\s+/).map(Number);
    expect(viewBox).toHaveLength(4);
    expect(`${viewBox[2]}mm`).toBe(root.attrs.width);
    expect(`${viewBox[3]}mm`).toBe(root.attrs.height);
  });

  // Absolute expected labels: x = width, y = depth, z = height, sized like mesh.ts.
  const expected: Array<{ label: string; primitive: Primitive; dims: [number, number, number]; views: Record<string, ViewDims> }> = [
    {
      label: "box 120 x 80 x 40 (W x D x H)",
      primitive: "box",
      dims: [120, 40, 80], // width, height, depth
      views: {
        top: { h: "120 mm", v: "80 mm" },
        front: { h: "120 mm", v: "40 mm" },
        side: { h: "80 mm", v: "40 mm" },
      },
    },
    {
      // plate thickness = max(6, round(50 * 0.15)) = 8
      label: "plate 120 x 80, thickness 8",
      primitive: "plate",
      dims: [120, 50, 80],
      views: {
        top: { h: "120 mm", v: "80 mm" },
        front: { h: "120 mm", v: "8 mm" },
        side: { h: "80 mm", v: "8 mm" },
      },
    },
    {
      // diameter = min(width, depth) = 80, height 50
      label: "cylinder Ø80 x 50",
      primitive: "cylinder",
      dims: [120, 50, 80],
      views: {
        top: { h: "Ø80 mm" },
        front: { h: "Ø80 mm", v: "50 mm" },
        side: { h: "Ø80 mm", v: "50 mm" },
      },
    },
    {
      // diameter = min(width, height, depth) = 50
      label: "sphere Ø50",
      primitive: "sphere",
      dims: [120, 50, 80],
      views: {
        top: { h: "Ø50 mm" },
        front: { h: "Ø50 mm" },
        side: { h: "Ø50 mm" },
      },
    },
  ];

  it.each(expected)("$label: dimension labels per view", ({ primitive, dims, views }) => {
    const { root } = render({ primitive, width: dims[0], height: dims[1], depth: dims[2] });
    expect(labelsByView(root)).toEqual(views);
  });

  it("a 120 x 80 x 40 box shows 120, 80 and 40 mm", () => {
    const { root } = render({ primitive: "box", width: 120, height: 40, depth: 80 });
    const all = byClass(root, "dim-label").map((n) => textContent(n).trim());
    expect(new Set(all)).toEqual(new Set(["120 mm", "80 mm", "40 mm"]));
  });

  it.each(expected)("$label: outlines and dimension lines are drawn to the stated scale", ({ primitive, dims }) => {
    const { root } = render({ primitive, width: dims[0], height: dims[1], depth: dims[2] });
    const scale = scaleOf(root);
    for (const view of ["top", "front", "side"] as const) {
      const group = byId(root, `view-${view}`);
      const outlines = byClass(group, "outline");
      expect(outlines).toHaveLength(1);
      const outline = outlines[0];
      let left: number, right: number, top: number, bottom: number;
      if (outline.name === "rect") {
        left = num(outline, "x");
        top = num(outline, "y");
        right = left + num(outline, "width");
        bottom = top + num(outline, "height");
      } else {
        expect(outline.name).toBe("circle");
        const r = num(outline, "r");
        left = num(outline, "cx") - r;
        right = num(outline, "cx") + r;
        top = num(outline, "cy") - r;
        bottom = num(outline, "cy") + r;
      }
      for (const d of viewDimensions(root, view)) {
        const drawn = labelValue(d.label) * scale;
        const [x1, y1, x2, y2] = ["x1", "y1", "x2", "y2"].map((a) => num(d.line, a));
        if (d.orient === "h") {
          expect(Math.abs(x2 - x1)).toBeCloseTo(drawn, 3);
          expect(Math.min(x1, x2)).toBeCloseTo(left, 3);
          expect(Math.max(x1, x2)).toBeCloseTo(right, 3);
        } else {
          expect(Math.abs(y2 - y1)).toBeCloseTo(drawn, 3);
          expect(Math.min(y1, y2)).toBeCloseTo(top, 3);
          expect(Math.max(y1, y2)).toBeCloseTo(bottom, 3);
        }
      }
    }
  });

  it.each([
    ["box 120 x 40 x 80 at 1:2", "box", [120, 40, 80], "1:2"],
    ["box 500 x 500 x 500 at 1:10", "box", [500, 500, 500], "1:10"],
    ["sphere 20 at 2:1", "sphere", [20, 20, 20], "2:1"],
  ] as const)("%s", (_label, primitive, dims, scale) => {
    const { root } = render({ primitive, width: dims[0], height: dims[1], depth: dims[2] });
    expect(textContent(byField(root, "scale")).trim()).toBe(scale);
  });

  it.each(shapes)("%s: every dimension line has arrowheads at both ends", (primitive) => {
    const { root } = render({ primitive, width: 120, height: 50, depth: 80 });
    const markers = descendants(root).filter((n) => n.name === "marker");
    const markerIds = new Set(markers.map((m) => m.attrs.id));
    for (const marker of markers) {
      expect(descendants(marker).some((n) => n.name === "path" && n.attrs.d)).toBe(true);
    }
    const lines = byClass(root, "dim-line");
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      for (const end of ["marker-start", "marker-end"]) {
        const m = /^url\(#([^)]+)\)$/.exec(line.attrs[end] ?? "");
        expect(m).not.toBeNull();
        expect(markerIds.has(m![1])).toBe(true);
      }
    }
  });

  it("labels equal the mesh.ts extents for realistic dimensions (20 to 500 mm)", () => {
    let seed = 12345;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return 20 + (seed % 481);
    };
    for (let n = 0; n < 25; n += 1) {
      for (const primitive of shapes) {
        const [width, height, depth] = [rand(), rand(), rand()];
        const { root } = render({ primitive, width, height, depth });
        const lo = [Infinity, Infinity, Infinity];
        const hi = [-Infinity, -Infinity, -Infinity];
        for (const t of buildPrimitiveMesh(primitive, { width, height, depth }).triangles) {
          for (const v of t.vertices) {
            for (let k = 0; k < 3; k += 1) {
              lo[k] = Math.min(lo[k], v[k]);
              hi[k] = Math.max(hi[k], v[k]);
            }
          }
        }
        const [ex, ey, ez] = [0, 1, 2].map((k) => Math.round((hi[k] - lo[k]) * 10) / 10);
        const views = labelsByView(root);
        if (primitive === "box" || primitive === "plate") {
          expect(views.top).toEqual({ h: `${ex} mm`, v: `${ey} mm` });
          expect(views.front).toEqual({ h: `${ex} mm`, v: `${ez} mm` });
          expect(views.side).toEqual({ h: `${ey} mm`, v: `${ez} mm` });
        } else if (primitive === "cylinder") {
          expect(views.top).toEqual({ h: `Ø${ex} mm` });
          expect(views.front).toEqual({ h: `Ø${ex} mm`, v: `${ez} mm` });
          expect(views.side).toEqual({ h: `Ø${ey} mm`, v: `${ez} mm` });
        } else {
          for (const view of ["top", "front", "side"]) expect(views[view]).toEqual({ h: `Ø${ex} mm` });
        }
      }
    }
  });
});

describe("title block", () => {
  it("has title, scale, units, date and engine", () => {
    const { root } = render({ title: "Bike Rack Bracket", primitive: "box", width: 120, height: 40, depth: 80, engine: "Trellis 2" });
    expect(textContent(byField(root, "title")).trim()).toBe("Bike Rack Bracket");
    expect(textContent(byField(root, "scale")).trim()).toBe("1:2");
    expect(textContent(byField(root, "units")).trim()).toBe("mm");
    expect(textContent(byField(root, "date")).trim()).toBe(DATE);
    expect(textContent(byField(root, "engine")).trim()).toBe("Trellis 2");
  });

  it("defaults the engine to Primitive and an empty title to a placeholder", () => {
    const { root } = render({ title: "   ", primitive: "cylinder", width: 60, height: 90, depth: 60 });
    expect(textContent(byField(root, "engine")).trim()).toBe("Primitive");
    expect(textContent(byField(root, "title")).trim()).toBe("Prototype Blueprint");
  });

  it("does not double-escape: 'A & B' renders as the text A & B", () => {
    const { root } = render({ title: "A & B <rev 2>", primitive: "box", width: 100, height: 50, depth: 50 });
    expect(textContent(byField(root, "title")).trim()).toBe("A & B <rev 2>");
  });
});

describe("bill of materials", () => {
  const rows = (root: XmlNode) => byClass(byId(root, "bom"), "bom-row");
  const cell = (row: XmlNode, name: string) => {
    const found = byClass(row, `bom-${name}`);
    expect(found).toHaveLength(1);
    return textContent(found[0]).trim();
  };

  const materials: Material[] = [
    { item: "6061-T6 aluminium plate", quantity: "1 sheet", notes: "3 mm, anodised", criticality: "high" },
    { item: "M5 x 12 socket screw", quantity: "8", notes: "A2 stainless", criticality: "low" },
    { item: "EPDM gasket", quantity: "2 m", criticality: "medium" },
  ];

  it("has exactly one numbered row per material with item, qty, notes and criticality", () => {
    const { root } = render({ primitive: "box", width: 120, height: 40, depth: 80, materials });
    const bom = byId(root, "bom");
    for (const heading of ["bom-head-no", "bom-head-item", "bom-head-qty", "bom-head-notes", "bom-head-criticality"]) {
      expect(byClass(bom, heading)).toHaveLength(1);
    }
    const found = rows(root);
    expect(found).toHaveLength(materials.length);
    found.forEach((row, index) => {
      expect(cell(row, "no")).toBe(String(index + 1));
      expect(cell(row, "item")).toBe(materials[index].item);
      expect(cell(row, "qty")).toBe(materials[index].quantity);
      expect(cell(row, "notes")).toBe(materials[index].notes ?? "");
      expect(cell(row, "criticality")).toBe(materials[index].criticality ?? "—");
    });
  });

  it.each([
    ["no materials", undefined],
    ["an empty materials list", [] as Material[]],
  ])("falls back to a single row for the primitive part with %s", (_label, list) => {
    const { root } = render({ primitive: "box", width: 120, height: 40, depth: 80, materials: list });
    const found = rows(root);
    expect(found).toHaveLength(1);
    expect(cell(found[0], "no")).toBe("1");
    expect(cell(found[0], "item")).toBe("Box body");
    expect(cell(found[0], "qty")).toBe("1");
    expect(cell(found[0], "notes")).toContain("120 × 80 × 40 mm");
  });

  it("names the fallback part after the primitive", () => {
    const { root } = render({ primitive: "cylinder", width: 120, height: 50, depth: 80 });
    const found = rows(root);
    expect(found).toHaveLength(1);
    expect(cell(found[0], "item")).toBe("Cylinder body");
  });

  it("keeps every row of a long list inside the sheet, in order, above the title block", () => {
    const many: Material[] = Array.from({ length: 40 }, (_, i) => ({
      item: `Part ${i + 1} with a rather long descriptive name that will not fit`,
      quantity: String(i + 1),
      notes: `note ${i + 1}`,
    }));
    const { root } = render({ primitive: "box", width: 120, height: 40, depth: 80, materials: many });
    const found = rows(root);
    expect(found).toHaveLength(40);
    const sheetHeight = Number(root.attrs.viewBox.split(/\s+/)[3]);
    const titleTop = num(byId(root, "title-block-frame"), "y");
    let previous = -Infinity;
    found.forEach((row, index) => {
      const y = num(byClass(row, "bom-no")[0], "y");
      expect(y).toBeGreaterThan(previous);
      expect(y).toBeLessThan(titleTop);
      expect(y).toBeLessThan(sheetHeight);
      previous = y;
      // the full name survives as the row's <title> even when the cell text is shortened
      const titles = elements(row).filter((n) => n.name === "title");
      expect(titles).toHaveLength(1);
      expect(textContent(titles[0])).toContain(many[index].item);
    });
  });
});

describe("hostile text is escaped and the document stays well-formed", () => {
  const hostileTitle = `<script>alert("x")</script> & Co's "Rig"`;
  const hostileMaterials: Material[] = [
    { item: "<b>Steel</b> & <script>", quantity: "2 & 3", notes: "a < b && c > d", criticality: "high" },
    { item: "]]> <![CDATA[x]]>", quantity: "<1>", notes: "&amp; already-escaped stays literal" },
  ];

  it("title and material names survive as text, never as markup", () => {
    const { svg, root } = render({ title: hostileTitle, primitive: "box", width: 120, height: 40, depth: 80, materials: hostileMaterials });
    expect(svg).not.toMatch(/<script/i);
    expect(svg).not.toMatch(/<b>/);
    expect(svg).not.toContain("<![CDATA[");
    const names = new Set(descendants(root).map((n) => n.name));
    expect(names.has("script")).toBe(false);
    expect(names.has("b")).toBe(false);

    expect(textContent(byField(root, "title")).trim()).toBe(hostileTitle);
    const found = byClass(byId(root, "bom"), "bom-row");
    expect(found).toHaveLength(2);
    const cellText = (row: XmlNode, name: string) => textContent(byClass(row, `bom-${name}`)[0]).trim();
    expect(cellText(found[0], "item")).toBe(hostileMaterials[0].item);
    expect(cellText(found[0], "qty")).toBe("2 & 3");
    expect(cellText(found[0], "notes")).toBe("a < b && c > d");
    expect(cellText(found[1], "item")).toBe(hostileMaterials[1].item);
    expect(cellText(found[1], "qty")).toBe("<1>");
    expect(cellText(found[1], "notes")).toBe("&amp; already-escaped stays literal");
  });

  it("quotes, control characters and lone surrogates in text do not break the XML", () => {
    const nasty = `Quote " apostrophe ' tab\tbell\u0007 null\u0000 lone\uD800 end`;
    const { root } = render({
      title: nasty,
      primitive: "cylinder",
      width: 80,
      height: 60,
      depth: 80,
      materials: [{ item: nasty, quantity: "1", notes: nasty }],
    });
    const title = textContent(byField(root, "title"));
    expect(title).toContain(`Quote " apostrophe '`);
    expect(title).not.toMatch(/[\u0000\u0007\uD800]/);
  });

  it("stays well-formed when a caller overrides the spec title with unclean text", () => {
    const spec = buildBlueprintSpec({
      title: "clean",
      dimensions: { width: 100, height: 50, depth: 60, unit: "mm" },
      primitive: "box",
      date: DATE,
    });
    const svg = buildBlueprintSvg({ ...spec, title: `Name\u0001 with <tag> & \uDC00 stray` });
    const root = parseXml(svg);
    expect(textContent(byField(root, "title")).trim()).toBe("Name with <tag> &  stray");
  });

  it("escapes callouts and notes carried in the spec", () => {
    const svg = buildBlueprintSvg(
      buildBlueprintSpec({
        title: "Callout test",
        dimensions: { width: 100, height: 50, depth: 60, unit: "mm" },
        primitive: "box",
        callouts: ["<script>x</script>", "Torque & tighten"],
        notes: ["Tolerance < 0.1 mm"],
        date: DATE,
      })
    );
    const root = parseXml(svg);
    expect(svg).not.toMatch(/<script/i);
    const text = textContent(root);
    expect(text).toContain("<script>x</script>");
    expect(text).toContain("Torque & tighten");
    expect(text).toContain("Tolerance < 0.1 mm");
  });
});

describe("buildBlueprintSpec", () => {
  it("normalises the primitive, rounds and clamps dimensions, keeps text raw", () => {
    const spec = buildBlueprintSpec({
      title: "A & B",
      dimensions: { width: 120.4, height: 5, depth: 9000, unit: "mm" },
      primitive: "torus",
      date: DATE,
    });
    expect(spec.primitive).toBe("box");
    expect([spec.width, spec.height, spec.depth]).toEqual([120, 20, 800]);
    expect(spec.unit).toBe("mm");
    expect(spec.title).toBe("A & B");
  });
});
