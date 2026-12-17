import { buildBlueprintPdf } from "../exports/pdf.js";
import { buildBlueprintSpec, buildBlueprintSvg } from "../exports/blueprint.js";

/* ------------------------------------------------------------------------ */
/* Independent PDF reader: file structure (header, xref, trailer, objects)   */
/* and a content-stream tokenizer/interpreter. Nothing here comes from       */
/* pdf.ts; every structural rule is asserted while reading.                  */
/* ------------------------------------------------------------------------ */

const PT_PER_MM = 72 / 25.4;

type PdfObject = { num: number; offset: number; dict: string; stream?: string };
type PdfFile = { text: string; objects: Map<number, PdfObject>; size: number; root: number; info?: number };

/** End index (exclusive) of the dictionary starting at s[i] === "<<", skipping strings. */
const scanDict = (s: string, i: number): number => {
  expect(s.startsWith("<<", i)).toBe(true);
  let depth = 0;
  let k = i;
  while (k < s.length) {
    if (s.startsWith("<<", k)) {
      depth += 1;
      k += 2;
    } else if (s.startsWith(">>", k)) {
      depth -= 1;
      k += 2;
      if (depth === 0) return k;
    } else if (s[k] === "(") {
      k = scanString(s, k);
    } else {
      k += 1;
    }
  }
  throw new Error("unterminated dictionary");
};

/** End index (exclusive) of the literal string starting at s[i] === "(". */
const scanString = (s: string, i: number): number => {
  let depth = 0;
  let k = i;
  while (k < s.length) {
    const ch = s[k];
    if (ch === "\\") {
      k += 2;
      continue;
    }
    if (ch === "(") depth += 1;
    if (ch === ")") {
      depth -= 1;
      if (depth === 0) return k + 1;
    }
    k += 1;
  }
  throw new Error("unterminated string");
};

const parsePdf = (bytes: Uint8Array): PdfFile => {
  expect(bytes).toBeInstanceOf(Uint8Array);
  const text = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");

  // header and end
  expect(text).toMatch(/^%PDF-1\.[0-7]\n/);
  expect(text.endsWith("%%EOF\n") || text.endsWith("%%EOF")).toBe(true);

  // startxref points at the xref keyword
  const sx = text.lastIndexOf("startxref");
  const tail = /^startxref\n(\d+)\n%%EOF\n?$/.exec(text.slice(sx));
  expect(tail).not.toBeNull();
  const xrefAt = Number(tail![1]);
  expect(text.startsWith("xref\n", xrefAt)).toBe(true);
  expect(xrefAt === 0 || text[xrefAt - 1] === "\n").toBe(true);

  // one xref subsection starting at object 0, entries exactly 20 bytes
  let p = xrefAt + "xref\n".length;
  const sub = /^0 (\d+)\n/.exec(text.slice(p));
  expect(sub).not.toBeNull();
  const count = Number(sub![1]);
  p += sub![0].length;
  const entries: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const entry = text.slice(p, p + 20);
    expect(entry).toHaveLength(20);
    expect(entry).toMatch(/^\d{10} \d{5} [nf](?: \r| \n|\r\n)$/);
    entries.push(entry);
    p += 20;
  }
  expect(entries[0].slice(0, 18)).toBe("0000000000 65535 f");

  // trailer: /Size equals the entry count, /Root resolves
  expect(text.startsWith("trailer", p)).toBe(true);
  const dictStart = text.indexOf("<<", p);
  const trailer = text.slice(dictStart, scanDict(text, dictStart));
  expect(text.slice(scanDict(text, dictStart)).trimStart().startsWith("startxref")).toBe(true);
  const size = /\/Size (\d+)/.exec(trailer);
  expect(size).not.toBeNull();
  expect(Number(size![1])).toBe(count);
  const root = /\/Root (\d+) 0 R/.exec(trailer);
  expect(root).not.toBeNull();
  const info = /\/Info (\d+) 0 R/.exec(trailer);

  // every in-use entry points at exactly "N 0 obj" at a line start
  const objects = new Map<number, PdfObject>();
  for (let num = 1; num < count; num += 1) {
    const entry = entries[num];
    expect(entry[17]).toBe("n");
    const offset = Number(entry.slice(0, 10));
    expect(text.startsWith(`${num} 0 obj`, offset)).toBe(true);
    expect(text[offset - 1]).toBe("\n");
    let q = offset + `${num} 0 obj`.length;
    while (/\s/.test(text[q])) q += 1;
    const end = scanDict(text, q);
    const dict = text.slice(q, end);
    q = end;
    let stream: string | undefined;
    if (/^\s*stream/.test(text.slice(q, q + 12))) {
      while (/[ ]/.test(text[q])) q += 1;
      if (text.startsWith("\n", q)) q += 1;
      expect(text.startsWith("stream\n", q)).toBe(true);
      q += "stream\n".length;
      const length = /\/Length (\d+)(?! \d+ R)/.exec(dict);
      expect(length).not.toBeNull();
      const L = Number(length![1]);
      stream = text.slice(q, q + L);
      // the declared /Length must end exactly where "\nendstream" starts
      expect(text.slice(q + L, q + L + "\nendstream".length)).toBe("\nendstream");
      q += L + "\nendstream".length;
    }
    expect(text.slice(q)).toMatch(/^\s*endobj/);
    objects.set(num, { num, offset, dict, stream });
  }
  return { text, objects, size: count, root: Number(root![1]), info: info ? Number(info[1]) : undefined };
};

const ref = (dict: string, key: string) => {
  const m = new RegExp(`/${key} (\\d+) 0 R`).exec(dict);
  expect(m).not.toBeNull();
  return Number(m![1]);
};

/* ---------------- content stream tokenizer ---------------- */

type Tok =
  | { t: "num"; v: number }
  | { t: "name"; v: string }
  | { t: "str"; v: number[] }
  | { t: "op"; v: string }
  | { t: "dict"; v: Record<string, Tok> }
  | { t: "arr"; v: Tok[] };

const WIN_ANSI_HIGH: Record<number, string> = {
  0x80: "€", 0x82: "‚", 0x83: "ƒ", 0x84: "„", 0x85: "…", 0x86: "†", 0x87: "‡", 0x88: "ˆ", 0x89: "‰",
  0x8a: "Š", 0x8b: "‹", 0x8c: "Œ", 0x8e: "Ž", 0x91: "‘", 0x92: "’", 0x93: "“", 0x94: "”", 0x95: "•",
  0x96: "–", 0x97: "—", 0x98: "˜", 0x99: "™", 0x9a: "š", 0x9b: "›", 0x9c: "œ", 0x9e: "ž", 0x9f: "Ÿ",
};

const decodeWinAnsi = (bytes: number[]) =>
  bytes
    .map((b) => {
      if (b >= 0x20 && b <= 0x7e) return String.fromCharCode(b);
      if (b >= 0xa0) return String.fromCharCode(b);
      const high = WIN_ANSI_HIGH[b];
      if (high) return high;
      throw new Error(`byte 0x${b.toString(16)} is not a printable WinAnsi character`);
    })
    .join("");

const tokenize = (src: string): Tok[] => {
  let i = 0;
  const ws = () => {
    while (i < src.length && /[\s]/.test(src[i])) i += 1;
  };
  const readString = (): number[] => {
    i += 1; // (
    const out: number[] = [];
    let depth = 1;
    while (i < src.length) {
      const ch = src[i];
      if (ch === "\\") {
        const nx = src[i + 1];
        const simple: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12, "(": 40, ")": 41, "\\": 92 };
        if (nx in simple) {
          out.push(simple[nx]);
          i += 2;
        } else if (/[0-7]/.test(nx)) {
          const m = /^[0-7]{1,3}/.exec(src.slice(i + 1))!;
          out.push(parseInt(m[0], 8) & 0xff);
          i += 1 + m[0].length;
        } else if (nx === "\n") {
          i += 2;
        } else if (nx === "\r") {
          i += src[i + 2] === "\n" ? 3 : 2;
        } else {
          throw new Error(`bad string escape \\${nx}`);
        }
        continue;
      }
      if (ch === "(") depth += 1;
      if (ch === ")") {
        depth -= 1;
        if (depth === 0) {
          i += 1;
          return out;
        }
      }
      out.push(src.charCodeAt(i));
      i += 1;
    }
    throw new Error("unterminated string in content stream");
  };
  const readObj = (): Tok => {
    ws();
    const ch = src[i];
    if (src.startsWith("<<", i)) {
      i += 2;
      const dict: Record<string, Tok> = {};
      for (;;) {
        ws();
        if (src.startsWith(">>", i)) {
          i += 2;
          return { t: "dict", v: dict };
        }
        const key = readObj();
        if (key.t !== "name") throw new Error("dictionary key must be a name");
        dict[key.v] = readObj();
      }
    }
    if (ch === "[") {
      i += 1;
      const arr: Tok[] = [];
      for (;;) {
        ws();
        if (src[i] === "]") {
          i += 1;
          return { t: "arr", v: arr };
        }
        arr.push(readObj());
      }
    }
    if (ch === "(") return { t: "str", v: readString() };
    if (ch === "/") {
      const m = /^\/[^\s/[\]()<>{}%]*/.exec(src.slice(i))!;
      i += m[0].length;
      return { t: "name", v: m[0].slice(1) };
    }
    const num = /^[+-]?(?:\d+\.?\d*|\.\d+)/.exec(src.slice(i));
    if (num) {
      i += num[0].length;
      return { t: "num", v: Number(num[0]) };
    }
    const op = /^[A-Za-z'"*]+/.exec(src.slice(i));
    if (op) {
      i += op[0].length;
      return { t: "op", v: op[0] };
    }
    throw new Error(`unexpected content-stream character ${JSON.stringify(ch)} at ${i}`);
  };
  const out: Tok[] = [];
  ws();
  while (i < src.length) {
    out.push(readObj());
    ws();
  }
  return out;
};

type Frame = { id: number; tag: string; props: Record<string, string | number> };
type Path = { paint: "stroke" | "fill"; points: Array<[number, number]>; segments: Array<[number, number, number, number]> };
type Node = { id: number; page: number; cls: string; field?: string; text: string; paths: Path[]; ancestors: Frame[] };

const propValue = (tok: Tok): string | number => {
  if (tok.t === "num") return tok.v;
  if (tok.t === "str") return decodeWinAnsi(tok.v);
  if (tok.t === "name") return tok.v;
  throw new Error("unexpected property value");
};

/** Interpret the content stream, asserting operator nesting; return tagged nodes. */
/** Frame ids come from `ids`, shared by every page of a document, so they are unique across pages. */
const interpret = (stream: string, fonts: Set<string>, page: number, ids: { next: number }) => {
  const toks = tokenize(stream);
  const operands: Tok[] = [];
  const stack: Frame[] = [];
  const nodes = new Map<number, Node>();
  let inText = false;
  let fontSet = false;
  let gsDepth = 0;
  let current: Path | null = null;
  let start: [number, number] | null = null;
  let last: [number, number] | null = null;
  const innermostNode = () => {
    for (let k = stack.length - 1; k >= 0; k -= 1) if (stack[k].tag === "Node") return nodes.get(stack[k].id)!;
    return undefined;
  };
  const nums = (n: number) => {
    const vals = operands.slice(-n).map((t) => {
      if (t.t !== "num") throw new Error("expected number operand");
      return t.v;
    });
    expect(vals).toHaveLength(n);
    return vals;
  };
  const ensurePath = () => (current ??= { paint: "stroke", points: [], segments: [] });
  for (const tok of toks) {
    if (tok.t !== "op") {
      operands.push(tok);
      continue;
    }
    switch (tok.v) {
      case "BT":
        expect(inText).toBe(false);
        inText = true;
        fontSet = false;
        break;
      case "ET":
        expect(inText).toBe(true);
        inText = false;
        break;
      case "Tf": {
        expect(inText).toBe(true);
        const name = operands[operands.length - 2];
        expect(name.t === "name" && fonts.has(name.v)).toBe(true);
        fontSet = true;
        break;
      }
      case "Tj": {
        expect(inText && fontSet).toBe(true);
        const s = operands[operands.length - 1];
        expect(s.t).toBe("str");
        const node = innermostNode();
        expect(node).toBeDefined();
        node!.text += decodeWinAnsi((s as { v: number[] }).v);
        break;
      }
      case "BDC": {
        const [tag, props] = operands.slice(-2);
        expect(tag.t).toBe("name");
        expect(props.t).toBe("dict");
        const record: Record<string, string | number> = {};
        for (const [k, v] of Object.entries((props as { v: Record<string, Tok> }).v)) record[k] = propValue(v);
        const frame: Frame = { id: (ids.next += 1), tag: (tag as { v: string }).v, props: record };
        if (frame.tag === "Node") {
          nodes.set(frame.id, {
            id: frame.id,
            page,
            cls: String(record.Class),
            field: record.Field === undefined ? undefined : String(record.Field),
            text: "",
            paths: [],
            ancestors: [...stack],
          });
        }
        stack.push(frame);
        break;
      }
      case "BMC":
        stack.push({ id: (ids.next += 1), tag: (operands[operands.length - 1] as { v: string }).v, props: {} });
        break;
      case "EMC":
        expect(stack.length).toBeGreaterThan(0);
        stack.pop();
        break;
      case "q":
        gsDepth += 1;
        break;
      case "Q":
        expect(gsDepth).toBeGreaterThan(0);
        gsDepth -= 1;
        break;
      case "m": {
        expect(inText).toBe(false);
        const [x, y] = nums(2);
        ensurePath().points.push([x, y]);
        start = last = [x, y];
        break;
      }
      case "l": {
        const [x, y] = nums(2);
        expect(last).not.toBeNull();
        ensurePath().segments.push([last![0], last![1], x, y]);
        current!.points.push([x, y]);
        last = [x, y];
        break;
      }
      case "c": {
        const [, , , , x, y] = nums(6);
        expect(last).not.toBeNull();
        ensurePath().points.push([x, y]);
        last = [x, y];
        break;
      }
      case "re": {
        const [x, y, w, h] = nums(4);
        ensurePath().points.push([x, y], [x + w, y], [x + w, y + h], [x, y + h]);
        break;
      }
      case "h":
        last = start;
        break;
      case "S":
      case "f":
      case "B": {
        expect(current).not.toBeNull();
        current!.paint = tok.v === "S" ? "stroke" : "fill";
        innermostNode()?.paths.push(current!);
        current = null;
        start = last = null;
        break;
      }
      default:
        break;
    }
    operands.length = 0;
  }
  expect(inText).toBe(false);
  expect(gsDepth).toBe(0);
  expect(stack).toHaveLength(0);
  expect(operands).toHaveLength(0);
  return [...nodes.values()];
};

/* ---------------- whole-document reader ---------------- */

const A3_MEDIA_BOX = [0, 0, 1190.551, 841.89];

const readBlueprintPdf = (bytes: Uint8Array) => {
  const pdf = parsePdf(bytes);
  const catalog = pdf.objects.get(pdf.root)!;
  expect(catalog).toBeDefined();
  expect(catalog.dict).toMatch(/\/Type \/Catalog\b/);
  const pagesNum = ref(catalog.dict, "Pages");
  const pagesDict = pdf.objects.get(pagesNum)!.dict;
  expect(pagesDict).toMatch(/\/Type \/Pages\b/);

  // /Count, the /Kids array and the real page objects must all agree
  const count = /\/Count (\d+)\b/.exec(pagesDict);
  expect(count).not.toBeNull();
  const kidsArray = /\/Kids \[([^\]]*)\]/.exec(pagesDict);
  expect(kidsArray).not.toBeNull();
  expect(kidsArray![1].trim()).toMatch(/^\d+ 0 R(?: \d+ 0 R)*$/);
  const kids = [...kidsArray![1].matchAll(/(\d+) 0 R/g)].map((m) => Number(m[1]));
  const pageObjects = [...pdf.objects.values()].filter((o) => /\/Type \/Page\b/.test(o.dict)).map((o) => o.num);
  expect(new Set(kids).size).toBe(kids.length);
  expect([...kids].sort((a, b) => a - b)).toEqual([...pageObjects].sort((a, b) => a - b));
  expect(Number(count![1])).toBe(pageObjects.length);
  expect(Number(count![1])).toBe(kids.length);

  const ids = { next: 0 };
  const contents = new Set<number>();
  const pages = kids.map((num, index) => {
    const page = pdf.objects.get(num)!;
    expect(ref(page.dict, "Parent")).toBe(pagesNum);
    const box = /\/MediaBox \[([^\]]*)\]/.exec(page.dict);
    expect(box).not.toBeNull();
    const mediaBox = box![1].trim().split(/\s+/).map(Number);
    expect(mediaBox).toHaveLength(4);

    const fonts = new Set<string>();
    const fontDict = /\/Font <<([^>]*)>>/.exec(page.dict);
    expect(fontDict).not.toBeNull();
    for (const m of fontDict![1].matchAll(/\/(\w+) (\d+) 0 R/g)) {
      const font = pdf.objects.get(Number(m[2]))!;
      expect(font.dict).toMatch(/\/Type \/Font\b/);
      expect(font.dict).toMatch(/\/Subtype \/Type1\b/);
      expect(font.dict).toMatch(/\/BaseFont \/Helvetica(-Bold)?\b/);
      expect(font.dict).toMatch(/\/Encoding \/WinAnsiEncoding\b/);
      fonts.add(m[1]);
    }
    expect(fonts.size).toBeGreaterThan(0);

    const contentNum = ref(page.dict, "Contents");
    expect(contents.has(contentNum)).toBe(false); // each page has its own stream
    contents.add(contentNum);
    const content = pdf.objects.get(contentNum)!;
    expect(content.stream).toBeDefined();
    expect(content.dict).not.toMatch(/\/Filter/);
    return { mediaBox, nodes: interpret(content.stream!, fonts, index, ids) };
  });

  let infoTitle: string | undefined;
  if (pdf.info !== undefined) {
    const infoDict = pdf.objects.get(pdf.info)!.dict;
    const at = infoDict.indexOf("/Title");
    if (at >= 0) {
      const s = infoDict.indexOf("(", at);
      infoTitle = decodeWinAnsi((tokenize(infoDict.slice(s, scanString(infoDict, s)))[0] as { v: number[] }).v);
    }
  }
  return { pdf, pages, mediaBox: pages[0].mediaBox, nodes: pages.flatMap((p) => p.nodes), infoTitle };
};

const within = (node: Node, pred: (f: Frame) => boolean) => node.ancestors.some(pred);
const field = (nodes: Node[], name: string) => {
  const found = nodes.filter((n) => n.field === name);
  expect(found).toHaveLength(1);
  return found[0].text;
};

/* ------------------------------------------------------------------------ */

type Material = { item: string; quantity: string; notes?: string; criticality?: "low" | "medium" | "high" };
const DATE = "2026-12-16";

const specFor = (input: {
  title?: string;
  primitive: string;
  width: number;
  height: number;
  depth: number;
  materials?: Material[];
  engine?: string;
}) =>
  buildBlueprintSpec({
    title: input.title ?? "Test Part",
    dimensions: { width: input.width, height: input.height, depth: input.depth, unit: "mm" },
    primitive: input.primitive,
    materials: input.materials,
    engine: input.engine,
    date: DATE,
  });

const render = (input: Parameters<typeof specFor>[0]) => {
  const spec = specFor(input);
  return { spec, ...readBlueprintPdf(buildBlueprintPdf(spec)) };
};

type ViewDims = { h?: string; v?: string };

/** Per view: dimension label by orientation, plus the dimension line and arrowheads. */
const viewDims = (nodes: Node[], view: string) => {
  const inView = nodes.filter((n) => within(n, (f) => f.tag === "Group" && f.props.Id === `view-${view}`));
  const dimGroups = new Map<number, { label?: Node; line?: Node }>();
  for (const n of inView) {
    const dim = n.ancestors.find((f) => f.tag === "Group" && f.props.Class === "dim");
    if (!dim) continue;
    const entry = dimGroups.get(dim.id) ?? {};
    if (n.cls === "dim-label") entry.label = n;
    if (n.cls === "dim-line") entry.line = n;
    dimGroups.set(dim.id, entry);
  }
  const outlines = inView.filter((n) => n.cls === "outline");
  expect(outlines).toHaveLength(1);
  return {
    outline: outlines[0],
    dims: [...dimGroups.values()].map((d) => {
      expect(d.label).toBeDefined();
      expect(d.line).toBeDefined();
      const strokes = d.line!.paths.filter((p) => p.paint === "stroke");
      expect(strokes).toHaveLength(1);
      expect(strokes[0].segments).toHaveLength(1);
      const [x1, y1, x2, y2] = strokes[0].segments[0];
      return {
        orient: (Math.abs(y1 - y2) < 1e-6 ? "h" : "v") as "h" | "v",
        label: d.label!.text,
        segment: [x1, y1, x2, y2] as const,
        arrows: d.line!.paths.filter((p) => p.paint === "fill"),
      };
    }),
  };
};

const labelsByView = (nodes: Node[]) => {
  const out: Record<string, ViewDims> = {};
  for (const view of ["top", "front", "side"]) {
    const entry: ViewDims = {};
    for (const d of viewDims(nodes, view).dims) {
      expect(entry[d.orient]).toBeUndefined();
      entry[d.orient] = d.label;
    }
    out[view] = entry;
  }
  return out;
};

const svgViewBoxHeight = (spec: ReturnType<typeof specFor>) => {
  const m = /viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/.exec(buildBlueprintSvg(spec));
  expect(m).not.toBeNull();
  return [Number(m![1]), Number(m![2])];
};

/* ------------------------------------------------------------------------ */

describe("PDF file structure", () => {
  it.each(["box", "plate", "cylinder", "sphere"])("%s: header, xref, trailer, objects and stream lengths are exact", (primitive) => {
    const { pdf } = render({ primitive, width: 120, height: 50, depth: 80 });
    expect(pdf.size).toBe(pdf.objects.size + 1);
  });

  it("the page is the A3 sheet in points (420 x 297 mm), matching the SVG sheet", () => {
    const { spec, mediaBox } = render({ primitive: "box", width: 120, height: 40, depth: 80 });
    const [w, h] = svgViewBoxHeight(spec);
    expect([w, h]).toEqual([420, 297]);
    expect(mediaBox[0]).toBe(0);
    expect(mediaBox[1]).toBe(0);
    expect(mediaBox[2]).toBeCloseTo(420 * PT_PER_MM, 2);
    expect(mediaBox[3]).toBeCloseTo(297 * PT_PER_MM, 2);
  });

  it("a short BOM is a single page", () => {
    const { pages } = render({ primitive: "box", width: 120, height: 40, depth: 80 });
    expect(pages).toHaveLength(1);
    expect(pages[0].mediaBox).toEqual(A3_MEDIA_BOX);
  });

  it("puts the title in the document information dictionary", () => {
    const { infoTitle } = render({ title: "Bike Rack Bracket", primitive: "box", width: 120, height: 40, depth: 80 });
    expect(infoTitle).toBe("Bike Rack Bracket");
  });
});

describe("long BOM: fixed A3 pages", () => {
  const longBom = (n: number): Material[] =>
    Array.from({ length: n }, (_, i) => ({
      item: `Part ${i + 1}`,
      quantity: String(i + 1),
      notes: `note ${i + 1}`,
      criticality: (["low", "medium", "high"] as const)[i % 3],
    }));
  const render80 = () =>
    render({ title: "Long BOM", primitive: "box", width: 120, height: 40, depth: 80, materials: longBom(80) });

  it("80 materials: more than one Page object; /Count equals the Page objects and the /Kids length", () => {
    const { pdf, pages } = render80();
    const pagesDict = pdf.objects.get(ref(pdf.objects.get(pdf.root)!.dict, "Pages"))!.dict;
    const pageObjects = [...pdf.objects.values()].filter((o) => /\/Type \/Page\b/.test(o.dict));
    const kids = [.../\/Kids \[([^\]]*)\]/.exec(pagesDict)![1].matchAll(/(\d+) 0 R/g)];
    expect(pageObjects.length).toBeGreaterThan(1);
    expect(Number(/\/Count (\d+)/.exec(pagesDict)![1])).toBe(pageObjects.length);
    expect(kids).toHaveLength(pageObjects.length);
    expect(pages).toHaveLength(pageObjects.length);
  });

  it("every page's MediaBox is exactly A3 (1190.551 x 841.89 pt)", () => {
    for (const page of render80().pages) expect(page.mediaBox).toEqual(A3_MEDIA_BOX);
  });

  it.each([40, 80])("%i materials: every BOM row appears exactly once, in order, across the pages", (n) => {
    const { pages } = render({ primitive: "box", width: 120, height: 40, depth: 80, materials: longBom(n) });
    expect(pages.length).toBeGreaterThan(1);
    const rows = new Map<number, Record<string, string> & { page: number }>();
    for (const node of pages.flatMap((p) => p.nodes)) {
      const row = node.ancestors.find((f) => f.tag === "Group" && f.props.Class === "bom-row");
      if (!row) continue;
      const cells = rows.get(row.id) ?? ({ page: node.page } as Record<string, string> & { page: number });
      expect(cells.page).toBe(node.page); // a row never straddles two pages
      expect(cells[node.cls]).toBeUndefined();
      cells[node.cls] = node.text;
      rows.set(row.id, cells);
    }
    const found = [...rows.values()];
    expect(found).toHaveLength(n);
    found.forEach((cells, i) => {
      expect(cells["bom-no"]).toBe(String(i + 1));
      expect(cells["bom-item"]).toBe(`Part ${i + 1}`);
      expect(cells["bom-qty"]).toBe(String(i + 1));
      expect(cells["bom-notes"]).toBe(`note ${i + 1}`);
      expect(cells["bom-criticality"]).toBe(["low", "medium", "high"][i % 3]);
    });
    // pages are filled in order and every page carries some rows
    const perPage = pages.map((_, p) => found.filter((r) => r.page === p).length);
    expect(perPage.every((k) => k > 0)).toBe(true);
    expect(found.map((r) => r.page)).toEqual([...found.map((r) => r.page)].sort((a, b) => a - b));
  });

  it("page 1 holds the title block and the three views", () => {
    const { pages } = render80();
    const first = pages[0].nodes;
    expect(field(first, "title")).toBe("Long BOM");
    expect(field(first, "scale")).toBe("1:2");
    expect(labelsByView(first)).toEqual({
      top: { h: "120 mm", v: "80 mm" },
      front: { h: "120 mm", v: "40 mm" },
      side: { h: "80 mm", v: "40 mm" },
    });
  });

  it("every page repeats the BOM header row and carries its page number", () => {
    const { pages } = render80();
    pages.forEach((page, i) => {
      for (const head of ["bom-head-no", "bom-head-item", "bom-head-qty", "bom-head-notes", "bom-head-criticality"]) {
        expect(page.nodes.filter((n) => n.cls === head)).toHaveLength(1);
      }
      expect(field(page.nodes, "sheet")).toBe(`${i + 1} of ${pages.length}`);
      expect(field(page.nodes, "title")).toBe("Long BOM");
    });
  });

  it("everything drawn on every page lies inside the A3 page", () => {
    for (const page of render80().pages) {
      for (const node of page.nodes) {
        for (const [x, y] of node.paths.flatMap((p) => p.points)) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(A3_MEDIA_BOX[2]);
          expect(y).toBeLessThanOrEqual(A3_MEDIA_BOX[3]);
        }
      }
    }
  });
});

describe("drawing: views to scale with dimensions", () => {
  const expected: Array<{ label: string; primitive: string; dims: [number, number, number]; views: Record<string, ViewDims> }> = [
    {
      label: "box 120 x 80 x 40 (W x D x H)",
      primitive: "box",
      dims: [120, 40, 80], // width, height, depth
      views: { top: { h: "120 mm", v: "80 mm" }, front: { h: "120 mm", v: "40 mm" }, side: { h: "80 mm", v: "40 mm" } },
    },
    {
      label: "plate 120 x 80, thickness 8",
      primitive: "plate",
      dims: [120, 50, 80],
      views: { top: { h: "120 mm", v: "80 mm" }, front: { h: "120 mm", v: "8 mm" }, side: { h: "80 mm", v: "8 mm" } },
    },
    {
      label: "cylinder Ø80 x 50",
      primitive: "cylinder",
      dims: [120, 50, 80],
      views: { top: { h: "Ø80 mm" }, front: { h: "Ø80 mm", v: "50 mm" }, side: { h: "Ø80 mm", v: "50 mm" } },
    },
    {
      label: "sphere Ø50",
      primitive: "sphere",
      dims: [120, 50, 80],
      views: { top: { h: "Ø50 mm" }, front: { h: "Ø50 mm" }, side: { h: "Ø50 mm" } },
    },
  ];

  it.each(expected)("$label: dimension values per view are text operators", ({ primitive, dims, views }) => {
    const { nodes } = render({ primitive, width: dims[0], height: dims[1], depth: dims[2] });
    expect(labelsByView(nodes)).toEqual(views);
  });

  it("a 120 x 80 x 40 box shows 120, 80 and 40 mm", () => {
    const { nodes } = render({ primitive: "box", width: 120, height: 40, depth: 80 });
    expect(new Set(nodes.filter((n) => n.cls === "dim-label").map((n) => n.text))).toEqual(
      new Set(["120 mm", "80 mm", "40 mm"])
    );
  });

  it.each(expected)("$label: outlines and dimension lines are drawn at the stated scale", ({ primitive, dims }) => {
    const { nodes } = render({ primitive, width: dims[0], height: dims[1], depth: dims[2] });
    const scaleText = field(nodes, "scale");
    const m = /^(\d+):(\d+)$/.exec(scaleText);
    expect(m).not.toBeNull();
    const scale = Number(m![1]) / Number(m![2]);
    for (const view of ["top", "front", "side"]) {
      const { outline, dims: found } = viewDims(nodes, view);
      const pts = outline.paths.flatMap((p) => p.points);
      const xs = pts.map((p) => p[0]);
      const ys = pts.map((p) => p[1]);
      for (const d of found) {
        const value = Number(/^Ø?(\d+(?:\.\d)?) mm$/.exec(d.label)![1]);
        const drawnPt = value * scale * PT_PER_MM;
        const [x1, y1, x2, y2] = d.segment;
        if (d.orient === "h") {
          expect(Math.abs(x2 - x1)).toBeCloseTo(drawnPt, 1);
          expect(Math.min(x1, x2)).toBeCloseTo(Math.min(...xs), 1);
          expect(Math.max(x1, x2)).toBeCloseTo(Math.max(...xs), 1);
        } else {
          expect(Math.abs(y2 - y1)).toBeCloseTo(drawnPt, 1);
          expect(Math.min(y1, y2)).toBeCloseTo(Math.min(...ys), 1);
          expect(Math.max(y1, y2)).toBeCloseTo(Math.max(...ys), 1);
        }
      }
    }
  });

  it.each(["box", "plate", "cylinder", "sphere"])("%s: every dimension line has a filled arrowhead at each end", (primitive) => {
    const { nodes } = render({ primitive, width: 120, height: 50, depth: 80 });
    for (const view of ["top", "front", "side"]) {
      for (const d of viewDims(nodes, view).dims) {
        expect(d.arrows).toHaveLength(2);
        const [x1, y1, x2, y2] = d.segment;
        for (const [tx, ty, ox, oy] of [
          [x1, y1, x2, y2],
          [x2, y2, x1, y1],
        ]) {
          // one triangle has its tip at this end and its body pointing back along the line
          const tri = d.arrows.find((a) => a.points.some(([px, py]) => Math.hypot(px - tx, py - ty) < 0.01));
          expect(tri).toBeDefined();
          expect(tri!.points.length).toBeGreaterThanOrEqual(3);
          const cx = tri!.points.reduce((s, p) => s + p[0], 0) / tri!.points.length;
          const cy = tri!.points.reduce((s, p) => s + p[1], 0) / tri!.points.length;
          expect((cx - tx) * (ox - tx) + (cy - ty) * (oy - ty)).toBeGreaterThan(0);
        }
      }
    }
  });
});

describe("title block", () => {
  it("has title, scale, units, date and engine", () => {
    const { nodes } = render({ title: "Bike Rack Bracket", primitive: "box", width: 120, height: 40, depth: 80, engine: "Trellis 2" });
    expect(field(nodes, "title")).toBe("Bike Rack Bracket");
    expect(field(nodes, "scale")).toBe("1:2");
    expect(field(nodes, "units")).toBe("mm");
    expect(field(nodes, "date")).toBe(DATE);
    expect(field(nodes, "engine")).toBe("Trellis 2");
  });
});

describe("bill of materials", () => {
  const rows = (nodes: Node[]) => {
    const byRow = new Map<number, Record<string, string>>();
    for (const n of nodes) {
      const row = n.ancestors.find((f) => f.tag === "Group" && f.props.Class === "bom-row");
      if (!row) continue;
      const cells = byRow.get(row.id) ?? {};
      expect(cells[n.cls]).toBeUndefined();
      cells[n.cls] = n.text;
      byRow.set(row.id, cells);
    }
    return [...byRow.values()];
  };

  const materials: Material[] = [
    { item: "6061-T6 aluminium plate", quantity: "1 sheet", notes: "3 mm, anodised", criticality: "high" },
    { item: "M5 x 12 socket screw", quantity: "8", notes: "A2 stainless", criticality: "low" },
    { item: "EPDM gasket", quantity: "2 m", criticality: "medium" },
  ];

  it("has exactly one numbered row per material with item, qty, notes and criticality", () => {
    const { nodes } = render({ primitive: "box", width: 120, height: 40, depth: 80, materials });
    for (const head of ["bom-head-no", "bom-head-item", "bom-head-qty", "bom-head-notes", "bom-head-criticality"]) {
      expect(nodes.filter((n) => n.cls === head)).toHaveLength(1);
    }
    const found = rows(nodes);
    expect(found).toHaveLength(3);
    found.forEach((cells, i) => {
      expect(cells["bom-no"]).toBe(String(i + 1));
      expect(cells["bom-item"]).toBe(materials[i].item);
      expect(cells["bom-qty"]).toBe(materials[i].quantity);
      expect(cells["bom-notes"]).toBe(materials[i].notes ?? "");
      expect(cells["bom-criticality"]).toBe(materials[i].criticality ?? "—");
    });
  });

  it.each([
    ["no materials", undefined],
    ["an empty materials list", [] as Material[]],
  ])("falls back to a single row for the primitive part with %s", (_label, list) => {
    const { nodes } = render({ primitive: "box", width: 120, height: 40, depth: 80, materials: list });
    const found = rows(nodes);
    expect(found).toHaveLength(1);
    expect(found[0]["bom-no"]).toBe("1");
    expect(found[0]["bom-item"]).toBe("Box body");
    expect(found[0]["bom-qty"]).toBe("1");
    expect(found[0]["bom-notes"]).toContain("120 × 80 × 40 mm");
  });
});

describe("hostile and non-Latin-1 text", () => {
  const hostileTitle = String.raw`Rig (v2) \ draft ) ( <script>alert("x")</script> & \\n`;
  const hostileMaterials: Material[] = [
    { item: String.raw`Bolt (M5) \ <script>`, quantity: "(1)", notes: String.raw`unbalanced ) ( \ )`, criticality: "high" },
    { item: "endstream endobj %%EOF xref", quantity: ")", notes: "trailer << /Root 9 0 R >>" },
  ];

  it("parentheses, backslashes and markup survive as text without breaking the structure", () => {
    const { nodes, infoTitle } = render({ title: hostileTitle, primitive: "box", width: 120, height: 40, depth: 80, materials: hostileMaterials });
    expect(field(nodes, "title")).toBe(hostileTitle);
    expect(infoTitle).toBe(hostileTitle);
    const items = nodes.filter((n) => n.cls === "bom-item").map((n) => n.text);
    expect(items).toEqual(hostileMaterials.map((m) => m.item));
    expect(nodes.filter((n) => n.cls === "bom-qty").map((n) => n.text)).toEqual(["(1)", ")"]);
    expect(nodes.filter((n) => n.cls === "bom-notes").map((n) => n.text)).toEqual(hostileMaterials.map((m) => m.notes));
  });

  it("characters outside WinAnsi become '?' without corrupting the file; Latin-1, Ø, × and € survive", () => {
    const title = "Fahrradständer 自転車 Ø ✓ € — 😀";
    const { nodes, infoTitle } = render({
      title,
      primitive: "cylinder",
      width: 120,
      height: 50,
      depth: 80,
      materials: [{ item: "Kugellager Ø8 × 22", quantity: "4", notes: "日本製" }],
    });
    expect(field(nodes, "title")).toBe("Fahrradständer ??? Ø ? € — ?");
    expect(infoTitle).toBe("Fahrradständer ??? Ø ? € — ?");
    expect(nodes.filter((n) => n.cls === "bom-item").map((n) => n.text)).toEqual(["Kugellager Ø8 × 22"]);
    expect(nodes.filter((n) => n.cls === "bom-notes").map((n) => n.text)).toEqual(["???"]);
  });

  it("control characters in a caller-supplied title do not reach the file", () => {
    const spec = specFor({ primitive: "box", width: 100, height: 50, depth: 60 });
    const { nodes } = readBlueprintPdf(buildBlueprintPdf({ ...spec, title: "A\u0001B\u0000C\u001F\u007FD" }));
    expect(field(nodes, "title")).toBe("ABCD");
  });
});
