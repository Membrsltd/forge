/**
 * Dimensioned blueprint with a bill of materials: one layout, two renderers.
 *
 * Pure: no Electron, filesystem or database access. The drawn part is the same
 * primitive and millimetre dimensions the STL/glTF exports use: every size on
 * the sheet comes from the ./mesh.ts mesh's bounding box (x = width,
 * y = depth, z = height), so the plate thickness, cylinder and sphere diameters
 * and the 10 mm minimum radii match the exported mesh exactly.
 *
 * The layout is computed in paper mm with y pointing down: views, dimension
 * lines, BOM, notes and title block. layoutBlueprint(spec) puts it on one
 * sheet that grows taller for a long BOM (buildBlueprintSvg draws that);
 * layoutBlueprintPages(spec) puts the same pieces on fixed A3 sheets, the BOM
 * continuing on further sheets (./pdf.ts draws that). Both use the same view,
 * dimension, BOM-row and title-block builders, so geometry and text match.
 *
 * Sheet: A3 landscape (420 x 297 mm), grown taller only if the BOM needs it.
 * Third-angle projection: top view above the front view, right side view to
 * its right, all at one standard scale (5:1 ... 1:50).
 *
 * Text is kept raw in the spec and layout, and escaped exactly once by each
 * renderer. Long cells wrap; nothing is cut.
 */
import type { SimulationSummary } from "../db.js";
import { buildPrimitiveMesh, dimensionsInMm, normalizePrimitive, type Primitive } from "./mesh.js";

export type BlueprintMaterial = NonNullable<SimulationSummary["materials"]>[number];

export type BlueprintSpecInput = {
  title: string;
  dimensions: { width: number; height: number; depth: number; unit: string };
  primitive: string;
  callouts?: string[];
  notes?: string[];
  /** report.payload.simulation.materials */
  materials?: SimulationSummary["materials"];
  /** CAD engine label for the title block, e.g. "Primitive" or "Trellis 2". */
  engine?: string;
  /** YYYY-MM-DD; defaults to today (UTC). */
  date?: string;
};

export type BlueprintSpec = {
  title: string;
  width: number;
  height: number;
  depth: number;
  unit: "mm";
  primitive: Primitive;
  callouts: string[];
  notes: string[];
  materials: BlueprintMaterial[];
  engine: string;
  date: string;
};

const MIN_DIMENSION_MM = 20;
const MAX_DIMENSION_MM = 800;
export const DEFAULT_TITLE = "Prototype Blueprint";
const DEFAULT_ENGINE = "Primitive";
const CRITICALITIES = new Set(["low", "medium", "high"]);

/** Characters XML 1.0 cannot represent (C0 controls, U+FFFE/F, lone surrogates). */
const INVALID_XML_CHARS =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Raw display text: XML-safe characters only, whitespace runs collapsed, trimmed. */
const cleanText = (value: unknown) =>
  String(value ?? "")
    .replace(INVALID_XML_CHARS, "")
    .replace(/\s+/g, " ")
    .trim();

/** Text or attribute value for the SVG: XML-invalid characters dropped, markup escaped. */
export const escapeXml = (value: string) =>
  String(value ?? "").replace(INVALID_XML_CHARS, "").replace(/[&<>"']/g, (ch) =>
    ch === "&" ? "&amp;" : ch === "<" ? "&lt;" : ch === ">" ? "&gt;" : ch === '"' ? "&quot;" : "&apos;"
  );

const clampDimension = (value: number) =>
  Number.isFinite(value)
    ? Math.max(MIN_DIMENSION_MM, Math.min(MAX_DIMENSION_MM, Math.round(value)))
    : MIN_DIMENSION_MM;

const cleanList = (values: unknown, limit: number) =>
  (Array.isArray(values) ? values : [])
    .filter((value): value is string => typeof value === "string")
    .map(cleanText)
    .filter(Boolean)
    .slice(0, limit);

const cleanMaterials = (materials: unknown): BlueprintMaterial[] =>
  (Array.isArray(materials) ? materials : []).flatMap((entry): BlueprintMaterial[] => {
    if (!entry || typeof entry !== "object") return [];
    const raw = entry as Record<string, unknown>;
    const item = cleanText(raw.item);
    if (!item) return [];
    const notes = cleanText(raw.notes);
    const criticality = CRITICALITIES.has(String(raw.criticality))
      ? (raw.criticality as BlueprintMaterial["criticality"])
      : undefined;
    return [{ item, quantity: cleanText(raw.quantity), ...(notes ? { notes } : {}), ...(criticality ? { criticality } : {}) }];
  });

/** Normalise blueprint input; text stays raw (unescaped) until a renderer writes it. */
export const buildBlueprintSpec = (input: BlueprintSpecInput): BlueprintSpec => {
  const mm = dimensionsInMm({ ...input.dimensions, unit: input.dimensions.unit || "mm" });
  return {
    title: cleanText(input.title),
    width: clampDimension(mm.width),
    height: clampDimension(mm.height),
    depth: clampDimension(mm.depth),
    unit: "mm",
    primitive: normalizePrimitive(input.primitive),
    callouts: cleanList(input.callouts, 6),
    notes: cleanList(input.notes, 4),
    materials: cleanMaterials(input.materials),
    engine: cleanText(input.engine) || DEFAULT_ENGINE,
    date: cleanText(input.date) || new Date().toISOString().slice(0, 10),
  };
};

/* ---------------------------------------------------------------------- */
/* Layout model (paper mm, origin top-left, y down)                         */
/* ---------------------------------------------------------------------- */

export type LayoutText = {
  kind: "text";
  cls: string;
  x: number;
  /** Baseline of the first line. */
  y: number;
  /** Joining the lines gives back the original text exactly. */
  lines: string[];
  lineHeight: number;
  /** Font size in paper mm. */
  size: number;
  anchor: "start" | "middle";
  /** -90: rotated a quarter turn counter-clockwise about (x, y), reading upwards. */
  rotate?: -90;
  bold?: boolean;
  /** Title-block field name. */
  field?: string;
};
export type LayoutLine = {
  kind: "line";
  cls: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Arrowheads (tip on the end point) at both ends. */
  arrows?: boolean;
};
export type LayoutRect = { kind: "rect"; cls: string; id?: string; x: number; y: number; w: number; h: number };
export type LayoutCircle = { kind: "circle"; cls: string; cx: number; cy: number; r: number };
export type LayoutGroup = {
  kind: "group";
  id?: string;
  cls?: string;
  /** BOM row number. */
  row?: number;
  /** Full text of a BOM row, for hover/tooltips. */
  tooltip?: string;
  children: LayoutNode[];
};
export type LayoutNode = LayoutText | LayoutLine | LayoutRect | LayoutCircle | LayoutGroup;

export type BlueprintLayout = {
  /** Sheet size in paper mm. */
  width: number;
  height: number;
  title: string;
  scaleLabel: string;
  nodes: LayoutNode[];
};

/** Arrowhead length and half-width in paper mm (tip on the line end). */
export const ARROW_LENGTH_MM = 2.6;
export const ARROW_HALF_WIDTH_MM = 1.3;

/* ---------------------------------------------------------------------- */
/* Geometry                                                                 */
/* ---------------------------------------------------------------------- */

const round1 = (v: number) => Math.round(v * 10) / 10;
/** Millimetre value as text, to 0.1 mm. */
export const mmText = (v: number) => String(round1(v));

/** Mesh bounding-box extents in mm, rounded to 0.1 mm: x = width, y = depth, z = height. */
export const meshExtents = (spec: BlueprintSpec) => {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  const { triangles } = buildPrimitiveMesh(spec.primitive, {
    width: spec.width,
    height: spec.height,
    depth: spec.depth,
  });
  for (const t of triangles) {
    for (const v of t.vertices) {
      for (let k = 0; k < 3; k += 1) {
        lo[k] = Math.min(lo[k], v[k]);
        hi[k] = Math.max(hi[k], v[k]);
      }
    }
  }
  return { x: round1(hi[0] - lo[0]), y: round1(hi[1] - lo[1]), z: round1(hi[2] - lo[2]) };
};
type Extents = ReturnType<typeof meshExtents>;

/** Standard drawing scales, largest first, as [paper, real]. */
const STANDARD_SCALES: Array<[number, number]> = [
  [5, 1], [2, 1], [1, 1], [1, 2], [1, 5], [1, 10], [1, 20], [1, 50],
];
/** Largest drawn extent of any view, in paper mm. */
const VIEW_FIT_MM = 90;

const chooseScale = (largestMm: number) => {
  for (const [paper, real] of STANDARD_SCALES) {
    if ((largestMm * paper) / real <= VIEW_FIT_MM) {
      return { factor: paper / real, label: `${paper}:${real}` };
    }
  }
  const [paper, real] = STANDARD_SCALES[STANDARD_SCALES.length - 1];
  return { factor: paper / real, label: `${paper}:${real}` };
};

/* ---------------------------------------------------------------------- */
/* Layout                                                                   */
/* ---------------------------------------------------------------------- */

const SHEET_WIDTH = 420;
const SHEET_MIN_HEIGHT = 297;
const MARGIN = 10;
const DIM_OFFSET = 8;
const VIEW_CENTRES = { top: [80, 82], front: [80, 207], side: [207, 207] } as const;

type ViewName = keyof typeof VIEW_CENTRES;
type Outline = { kind: "rect"; w: number; h: number } | { kind: "circle"; d: number };
type Dim = { orient: "h" | "v"; value: number; diameter: boolean };

/** What each view shows for each primitive (sizes in real mm). */
const viewContent = (
  primitive: Primitive,
  ext: Extents,
  view: ViewName
): { outline: Outline; dims: Dim[]; centreAxis: "none" | "vertical" | "cross" } => {
  const round = primitive === "cylinder" || primitive === "sphere";
  if (primitive === "sphere") {
    return { outline: { kind: "circle", d: ext.x }, dims: [{ orient: "h", value: ext.x, diameter: true }], centreAxis: "cross" };
  }
  if (view === "top") {
    if (primitive === "cylinder") {
      return { outline: { kind: "circle", d: ext.x }, dims: [{ orient: "h", value: ext.x, diameter: true }], centreAxis: "cross" };
    }
    return {
      outline: { kind: "rect", w: ext.x, h: ext.y },
      dims: [
        { orient: "h", value: ext.x, diameter: false },
        { orient: "v", value: ext.y, diameter: false },
      ],
      centreAxis: "none",
    };
  }
  const across = view === "front" ? ext.x : ext.y;
  return {
    outline: { kind: "rect", w: across, h: ext.z },
    dims: [
      { orient: "h", value: across, diameter: round },
      { orient: "v", value: ext.z, diameter: false },
    ],
    centreAxis: round ? "vertical" : "none",
  };
};

const VIEW_CAPTIONS: Record<ViewName, string> = {
  top: "TOP VIEW",
  front: "FRONT VIEW",
  side: "RIGHT SIDE VIEW",
};

const text = (
  cls: string,
  x: number,
  y: number,
  lines: string[],
  size: number,
  extra: Partial<LayoutText> = {}
): LayoutText => ({ kind: "text", cls, x, y, lines, lineHeight: size * 1.23, size, anchor: "start", ...extra });

const layoutView = (view: ViewName, primitive: Primitive, ext: Extents, scale: number): LayoutGroup => {
  const [cx, cy] = VIEW_CENTRES[view];
  const content = viewContent(primitive, ext, view);
  let left: number, right: number, top: number, bottom: number;
  let outline: LayoutNode;
  if (content.outline.kind === "rect") {
    const w = content.outline.w * scale;
    const h = content.outline.h * scale;
    left = cx - w / 2;
    top = cy - h / 2;
    right = left + w;
    bottom = top + h;
    outline = { kind: "rect", cls: "outline", x: left, y: top, w, h };
  } else {
    const r = (content.outline.d * scale) / 2;
    left = cx - r;
    right = cx + r;
    top = cy - r;
    bottom = cy + r;
    outline = { kind: "circle", cls: "outline", cx, cy, r };
  }

  const centre: LayoutLine[] = [];
  if (content.centreAxis !== "none") {
    centre.push({ kind: "line", cls: "centerline", x1: cx, y1: top - 3, x2: cx, y2: bottom + 3 });
  }
  if (content.centreAxis === "cross") {
    centre.push({ kind: "line", cls: "centerline", x1: left - 3, y1: cy, x2: right + 3, y2: cy });
  }

  const dims: LayoutGroup[] = content.dims.map((dim) => {
    const label = `${dim.diameter ? "Ø" : ""}${mmText(dim.value)} mm`;
    if (dim.orient === "h") {
      const y = bottom + DIM_OFFSET;
      return {
        kind: "group",
        cls: "dim",
        children: [
          { kind: "line", cls: "dim-ext", x1: left, y1: bottom + 1, x2: left, y2: y + 1.5 },
          { kind: "line", cls: "dim-ext", x1: right, y1: bottom + 1, x2: right, y2: y + 1.5 },
          { kind: "line", cls: "dim-line", x1: left, y1: y, x2: right, y2: y, arrows: true },
          text("dim-label", (left + right) / 2, y - 1.2, [label], 3, { anchor: "middle" }),
        ],
      };
    }
    const x = left - DIM_OFFSET;
    const midY = (top + bottom) / 2;
    return {
      kind: "group",
      cls: "dim",
      children: [
        { kind: "line", cls: "dim-ext", x1: left - 1, y1: top, x2: x - 1.5, y2: top },
        { kind: "line", cls: "dim-ext", x1: left - 1, y1: bottom, x2: x - 1.5, y2: bottom },
        { kind: "line", cls: "dim-line", x1: x, y1: top, x2: x, y2: bottom, arrows: true },
        text("dim-label", x - 1.2, midY, [label], 3, { anchor: "middle", rotate: -90 }),
      ],
    };
  });

  return {
    kind: "group",
    id: `view-${view}`,
    cls: "view",
    children: [
      text("view-caption", cx, cy - VIEW_FIT_MM / 2 - 6, [VIEW_CAPTIONS[view]], 3.2, { anchor: "middle" }),
      outline,
      ...centre,
      ...dims,
    ],
  };
};

/**
 * Wrap text to at most `maxChars` per line without losing any character:
 * joining the lines gives back the input exactly.
 */
const wrap = (value: string, maxChars: number): string[] => {
  if (!value) return [""];
  const lines: string[] = [];
  let line = "";
  for (const token of value.match(/\S+\s*/g) ?? [value]) {
    if (Array.from(line + token.trimEnd()).length <= maxChars) {
      line += token;
      continue;
    }
    if (line) lines.push(line);
    // a single word longer than a line is split into line-sized pieces
    let rest = Array.from(token);
    while (rest.length > maxChars && rest.slice(maxChars).join("").trim()) {
      lines.push(rest.slice(0, maxChars).join(""));
      rest = rest.slice(maxChars);
    }
    line = rest.join("");
  }
  if (line) lines.push(line);
  return lines;
};

/* Right column: BOM, notes, title block. */
const COLUMN_LEFT = 290;
const COLUMN_RIGHT = SHEET_WIDTH - MARGIN;
const COLUMN_WIDTH = COLUMN_RIGHT - COLUMN_LEFT;
const SMALL_FONT = 2.6;
const SMALL_LINE = 3.2;
const SMALL_CHAR = 1.45; // approximate advance of a 2.6 mm glyph
const BOM_COLUMNS = [
  { key: "no", head: "No.", width: 7 },
  { key: "item", head: "Item", width: 40 },
  { key: "qty", head: "Qty", width: 13 },
  { key: "notes", head: "Notes", width: 40 },
  { key: "criticality", head: "Criticality", width: 20 },
] as const;
type BomKey = (typeof BOM_COLUMNS)[number]["key"];

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** BOM rows from spec.materials, or the single primitive-part row when there are none. */
export const bomRows = (spec: BlueprintSpec, ext: Extents) =>
  spec.materials.length > 0
    ? spec.materials.map((m) => ({
        item: m.item,
        qty: m.quantity,
        notes: m.notes ?? "",
        criticality: m.criticality ?? "—",
      }))
    : [
        {
          item: `${capitalise(spec.primitive)} body`,
          qty: "1",
          notes: `Primary part, ${mmText(ext.x)} × ${mmText(ext.y)} × ${mmText(ext.z)} mm (W × D × H)`,
          criticality: "—",
        },
      ];

type BomRow = ReturnType<typeof bomRows>[number];

const bomColumnX = (() => {
  const xs = {} as Record<BomKey, number>;
  let x = COLUMN_LEFT;
  for (const col of BOM_COLUMNS) {
    xs[col.key] = x;
    x += col.width;
  }
  return xs;
})();
const bomMaxChars = (key: BomKey) =>
  Math.max(1, Math.floor((BOM_COLUMNS.find((col) => col.key === key)!.width - 2) / SMALL_CHAR));

/** Wrapped cells of one BOM row and the row's height in paper mm. */
const bomRowCells = (row: BomRow, number: number) => {
  const cells: Record<BomKey, string[]> = {
    no: [String(number)],
    item: wrap(row.item, bomMaxChars("item")),
    qty: wrap(row.qty, bomMaxChars("qty")),
    notes: wrap(row.notes, bomMaxChars("notes")),
    criticality: wrap(row.criticality, bomMaxChars("criticality")),
  };
  const lines = Math.max(...Object.values(cells).map((l) => l.length));
  return { cells, height: lines * SMALL_LINE + 2.8 };
};

/** Space the BOM heading and header row take above the first row. */
const BOM_HEAD_SPACE = 12;

/** BOM table of `rows`, numbered from firstIndex + 1, starting at `top`. */
const layoutBomTable = (rows: BomRow[], firstIndex: number, top: number, heading: string) => {
  const xs = bomColumnX;
  const children: LayoutNode[] = [text("section-title", COLUMN_LEFT, top + 4, [heading], 3.2)];
  let y = top + 6;
  const headHeight = 6;
  children.push({ kind: "rect", cls: "bom-head", x: COLUMN_LEFT, y, w: COLUMN_WIDTH, h: headHeight });
  for (const col of BOM_COLUMNS) {
    children.push(text(`bom-head-${col.key}`, xs[col.key] + 1, y + 4.2, [col.head], SMALL_FONT));
  }
  y += headHeight;

  rows.forEach((row, i) => {
    const index = firstIndex + i;
    const { cells, height } = bomRowCells(row, index + 1);
    const baseline = y + 4.2;
    children.push({
      kind: "group",
      cls: "bom-row",
      row: index + 1,
      tooltip: [row.item, row.qty, row.notes, row.criticality].filter(Boolean).join(" | "),
      children: [
        { kind: "rect", cls: "bom-cell", x: COLUMN_LEFT, y, w: COLUMN_WIDTH, h: height },
        ...BOM_COLUMNS.map((col) =>
          text(`bom-${col.key}`, xs[col.key] + 1, baseline, cells[col.key], SMALL_FONT, { lineHeight: SMALL_LINE })
        ),
      ],
    });
    y += height;
  });
  for (const col of BOM_COLUMNS.slice(1)) {
    children.push({ kind: "line", cls: "rule", x1: xs[col.key], y1: top + 6, x2: xs[col.key], y2: y });
  }
  return { group: { kind: "group", id: "bom", children } as LayoutGroup, bottom: y };
};

const layoutBom = (spec: BlueprintSpec, ext: Extents, top: number) =>
  layoutBomTable(bomRows(spec, ext), 0, top, "BILL OF MATERIALS");

const layoutNotes = (spec: BlueprintSpec, top: number) => {
  const sections: Array<[string, string[]]> = [];
  if (spec.callouts.length) sections.push(["CALLOUTS", spec.callouts]);
  if (spec.notes.length) sections.push(["NOTES", spec.notes]);
  if (!sections.length) return { group: null, bottom: top };
  const maxChars = Math.floor((COLUMN_WIDTH - 6) / SMALL_CHAR);
  const children: LayoutNode[] = [];
  let y = top;
  for (const [heading, items] of sections) {
    y += 4;
    children.push(text("section-title", COLUMN_LEFT, y, [heading], 3.2));
    y += 1;
    items.forEach((item, i) => {
      const lines = wrap(`${i + 1}. ${item}`, maxChars);
      y += SMALL_LINE;
      children.push(text("note", COLUMN_LEFT + 1, y, lines, SMALL_FONT, { lineHeight: SMALL_LINE }));
      y += (lines.length - 1) * SMALL_LINE;
    });
    y += 2;
  }
  return { group: { kind: "group", id: "notes", children } as LayoutGroup, bottom: y };
};

const TB_LABEL_WIDTH = 24;
const TB_FONT_CHAR = 1.95; // approximate advance of a 3.5 mm glyph
const TB_LINE = 4.4;

const titleBlockFields = (spec: BlueprintSpec, scaleLabel: string, sheet?: string): Array<[string, string, string]> => [
  ["title", "TITLE", spec.title || DEFAULT_TITLE],
  ["scale", "SCALE", scaleLabel],
  ["units", "UNITS", spec.unit],
  ["date", "DATE", spec.date],
  ["engine", "ENGINE", spec.engine],
  ["projection", "PROJECTION", "Third angle"],
  ...(sheet === undefined ? [] : [["sheet", "SHEET", sheet] as [string, string, string]]),
];

const TB_MAX_CHARS = Math.floor((COLUMN_WIDTH - TB_LABEL_WIDTH - 2) / TB_FONT_CHAR);

const titleBlockHeight = (spec: BlueprintSpec, scaleLabel: string, sheet?: string) =>
  titleBlockFields(spec, scaleLabel, sheet).reduce((sum, [, , value]) => sum + wrap(value, TB_MAX_CHARS).length * TB_LINE + 2.4, 0);

const layoutTitleBlock = (spec: BlueprintSpec, scaleLabel: string, top: number, sheet?: string): LayoutGroup => {
  const height = titleBlockHeight(spec, scaleLabel, sheet);
  const children: LayoutNode[] = [
    { kind: "rect", id: "title-block-frame", cls: "frame", x: COLUMN_LEFT, y: top, w: COLUMN_WIDTH, h: height },
    { kind: "line", cls: "rule", x1: COLUMN_LEFT + TB_LABEL_WIDTH, y1: top, x2: COLUMN_LEFT + TB_LABEL_WIDTH, y2: top + height },
  ];
  let y = top;
  titleBlockFields(spec, scaleLabel, sheet).forEach(([field, label, value], i) => {
    const lines = wrap(value, TB_MAX_CHARS);
    if (i > 0) children.push({ kind: "line", cls: "rule", x1: COLUMN_LEFT, y1: y, x2: COLUMN_RIGHT, y2: y });
    const baseline = y + 4.6;
    children.push(text("tb-label", COLUMN_LEFT + 1.5, baseline, [label], SMALL_FONT));
    children.push(
      text(field === "title" ? "tb-value tb-title" : "tb-value", COLUMN_LEFT + TB_LABEL_WIDTH + 1.5, baseline, lines, 3.5, {
        lineHeight: TB_LINE,
        field,
        bold: field === "title",
      })
    );
    y += lines.length * TB_LINE + 2.4;
  });
  return { kind: "group", id: "title-block", children };
};

/** Place every element of the blueprint on the sheet (paper mm, y down). */
export const layoutBlueprint = (spec: BlueprintSpec): BlueprintLayout => {
  const ext = meshExtents(spec);
  const scale = chooseScale(Math.max(ext.x, ext.y, ext.z));

  const bom = layoutBom(spec, ext, MARGIN + 4);
  const notes = layoutNotes(spec, bom.bottom + 4);
  const tbHeight = titleBlockHeight(spec, scale.label);
  const tbTop = Math.max(notes.bottom + 6, SHEET_MIN_HEIGHT - MARGIN - tbHeight);
  const height = Math.max(SHEET_MIN_HEIGHT, Math.ceil(tbTop + tbHeight + MARGIN));

  const nodes: LayoutNode[] = [
    { kind: "rect", cls: "frame", x: MARGIN, y: MARGIN, w: SHEET_WIDTH - 2 * MARGIN, h: height - 2 * MARGIN },
    ...(["top", "front", "side"] as const).map((view) => layoutView(view, spec.primitive, ext, scale.factor)),
    bom.group,
    ...(notes.group ? [notes.group] : []),
    layoutTitleBlock(spec, scale.label, tbTop),
  ];
  return { width: SHEET_WIDTH, height, title: spec.title || DEFAULT_TITLE, scaleLabel: scale.label, nodes };
};

export type BlueprintPage = { width: number; height: number; nodes: LayoutNode[] };

/**
 * The blueprint on fixed A3 sheets (for the PDF). Sheet 1 has the views, the
 * BOM rows that fit, the notes and the title block; further sheets continue
 * the BOM under a repeated header row. Every sheet has a title block with
 * "n of N". Rows are never split across sheets; a sheet always takes at least
 * one row, so a single row taller than a sheet cannot loop forever.
 */
export const layoutBlueprintPages = (spec: BlueprintSpec): { title: string; scaleLabel: string; pages: BlueprintPage[] } => {
  const ext = meshExtents(spec);
  const scale = chooseScale(Math.max(ext.x, ext.y, ext.z));
  const rows = bomRows(spec, ext);
  const heights = rows.map((row, i) => bomRowCells(row, i + 1).height);

  // the sheet field is one short line whatever N is, so the height is known now
  const tbHeight = titleBlockHeight(spec, scale.label, "1 of 1");
  const tbTop = SHEET_MIN_HEIGHT - MARGIN - tbHeight;
  const bomTop = MARGIN + 4;
  const notesHeight = layoutNotes(spec, 0).bottom;
  // sheet 1 keeps room for the notes (4 mm gap above them) and 6 mm above the title block
  const firstLimit = tbTop - 6 - notesHeight - 4;
  const nextLimit = tbTop - 6;

  const slices: Array<[number, number]> = [];
  let start = 0;
  while (start < rows.length) {
    const limit = slices.length === 0 ? firstLimit : nextLimit;
    let y = bomTop + BOM_HEAD_SPACE;
    let end = start;
    while (end < rows.length && (end === start || y + heights[end] <= limit)) {
      y += heights[end];
      end += 1;
    }
    slices.push([start, end]);
    start = end;
  }

  const total = slices.length;
  const pages = slices.map(([from, to], index): BlueprintPage => {
    const sheet = `${index + 1} of ${total}`;
    const bom = layoutBomTable(
      rows.slice(from, to),
      from,
      bomTop,
      index === 0 ? "BILL OF MATERIALS" : "BILL OF MATERIALS (CONTINUED)"
    );
    const notes = index === 0 ? layoutNotes(spec, bom.bottom + 4).group : null;
    const nodes: LayoutNode[] = [
      { kind: "rect", cls: "frame", x: MARGIN, y: MARGIN, w: SHEET_WIDTH - 2 * MARGIN, h: SHEET_MIN_HEIGHT - 2 * MARGIN },
      ...(index === 0 ? (["top", "front", "side"] as const).map((view) => layoutView(view, spec.primitive, ext, scale.factor)) : []),
      bom.group,
      ...(notes ? [notes] : []),
      layoutTitleBlock(spec, scale.label, tbTop, sheet),
    ];
    return { width: SHEET_WIDTH, height: SHEET_MIN_HEIGHT, nodes };
  });
  return { title: spec.title || DEFAULT_TITLE, scaleLabel: scale.label, pages };
};

/* ---------------------------------------------------------------------- */
/* SVG renderer                                                             */
/* ---------------------------------------------------------------------- */

/** Coordinate text: 4 decimals, no "-0". */
const c = (v: number) => String(Math.round(v * 10000) / 10000 || 0);

const STYLE = [
  "text{font-family:'Segoe UI',Helvetica,Arial,sans-serif;fill:#e8f1f6}",
  ".outline{fill:none;stroke:#4ac1cf;stroke-width:0.5}",
  ".centerline{stroke:#4ac1cf;stroke-width:0.18;stroke-dasharray:6 1.5 1 1.5}",
  ".dim-line,.dim-ext{stroke:#9fb5c1;stroke-width:0.2}",
  ".dim-label{font-size:3px;fill:#c9d5df}",
  ".view-caption{font-size:3.2px;fill:#9fb5c1;letter-spacing:0.4px}",
  ".frame{fill:none;stroke:#4ac1cf;stroke-width:0.35}",
  ".rule{stroke:#4ac1cf;stroke-width:0.18}",
  ".section-title{font-size:3.2px;fill:#9fb5c1;letter-spacing:0.4px}",
  ".bom-head{fill:rgba(74,193,207,0.15);stroke:#4ac1cf;stroke-width:0.18}",
  ".bom-cell{fill:none;stroke:#4ac1cf;stroke-width:0.18}",
  "[class^=bom-head-],.bom-row text,.note{font-size:2.6px}",
  ".tb-label{font-size:2.6px;fill:#9fb5c1}",
  ".tb-value{font-size:3.5px}",
  ".tb-title{font-weight:600}",
  "#arrow path{fill:#9fb5c1}",
].join("");

const svgNode = (node: LayoutNode): string => {
  switch (node.kind) {
    case "group":
      return (
        `<g${node.id ? ` id="${escapeXml(node.id)}"` : ""}${node.cls ? ` class="${escapeXml(node.cls)}"` : ""}` +
        `${node.row !== undefined ? ` data-row="${node.row}"` : ""}>` +
        (node.tooltip !== undefined ? `<title>${escapeXml(node.tooltip)}</title>` : "") +
        node.children.map(svgNode).join("") +
        `</g>`
      );
    case "line":
      return (
        `<line class="${escapeXml(node.cls)}" x1="${c(node.x1)}" y1="${c(node.y1)}" x2="${c(node.x2)}" y2="${c(node.y2)}"` +
        (node.arrows ? ` marker-start="url(#arrow)" marker-end="url(#arrow)"` : "") +
        `/>`
      );
    case "rect":
      return (
        `<rect${node.id ? ` id="${escapeXml(node.id)}"` : ""} class="${escapeXml(node.cls)}"` +
        ` x="${c(node.x)}" y="${c(node.y)}" width="${c(node.w)}" height="${c(node.h)}"/>`
      );
    case "circle":
      return `<circle class="${escapeXml(node.cls)}" cx="${c(node.cx)}" cy="${c(node.cy)}" r="${c(node.r)}"/>`;
    case "text": {
      const attrs =
        ` class="${escapeXml(node.cls)}" x="${c(node.x)}" y="${c(node.y)}"` +
        (node.anchor === "middle" ? ` text-anchor="middle"` : "") +
        (node.rotate ? ` transform="rotate(${node.rotate} ${c(node.x)} ${c(node.y)})"` : "") +
        (node.field ? ` data-field="${escapeXml(node.field)}"` : "");
      const body =
        node.lines.length === 1
          ? escapeXml(node.lines[0])
          : node.lines
              .map((line, i) => `<tspan x="${c(node.x)}"${i ? ` dy="${c(node.lineHeight)}"` : ""}>${escapeXml(line)}</tspan>`)
              .join("");
      return `<text${attrs}>${body}</text>`;
    }
  }
};

export const buildBlueprintSvg = (spec: BlueprintSpec): string => {
  const layout = layoutBlueprint(spec);
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}mm" height="${layout.height}mm" viewBox="0 0 ${layout.width} ${layout.height}">` +
    `<title>${escapeXml(layout.title)}</title>` +
    `<defs>` +
    `<style>${STYLE}</style>` +
    `<marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="${ARROW_LENGTH_MM}" markerHeight="${ARROW_LENGTH_MM}" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z"/></marker>` +
    `</defs>` +
    `<rect width="100%" height="100%" fill="#0f1b2a"/>` +
    layout.nodes.map(svgNode).join("") +
    `</svg>\n`
  );
};
