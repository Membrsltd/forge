/**
 * Dimensioned blueprint SVG with a bill of materials.
 *
 * Pure: no Electron, filesystem or database access. The drawn part is the same
 * primitive and millimetre dimensions the STL/glTF exports use: every size on
 * the sheet comes from the ./mesh.ts mesh's bounding box (x = width,
 * y = depth, z = height), so the plate thickness, cylinder and sphere diameters
 * and the 10 mm minimum radii match the exported mesh exactly.
 *
 * Sheet: A3 landscape in mm (viewBox units are mm on paper), grown taller only
 * if the BOM needs it. Third-angle projection: top view above the front view,
 * right side view to its right, all at one standard scale (5:1 ... 1:50).
 *
 * Text is kept raw in the spec and escaped exactly once when written, after
 * removing characters XML 1.0 cannot carry. Long cells wrap; nothing is cut.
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
const DEFAULT_TITLE = "Prototype Blueprint";
const DEFAULT_ENGINE = "Primitive";
const CRITICALITIES = new Set(["low", "medium", "high"]);

/** Characters XML 1.0 cannot represent (C0 controls, U+FFFE/F, lone surrogates). */
const INVALID_XML_CHARS =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** Raw display text: XML-safe characters only, whitespace runs collapsed, trimmed. */
const cleanText = (value: unknown) =>
  String(value ?? "")
    .replace(INVALID_XML_CHARS, "")
    .replace(/\s+/g, " ")
    .trim();

/** Text or attribute value for the SVG: XML-invalid characters dropped, markup escaped. */
const escapeXml = (value: string) =>
  String(value ?? "").replace(INVALID_XML_CHARS, "").replace(/[&<>"']/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&apos;"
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

/** Normalise blueprint input; text stays raw (unescaped) until the SVG is written. */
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
/* Geometry                                                                 */
/* ---------------------------------------------------------------------- */

const round1 = (v: number) => Math.round(v * 10) / 10;
/** Coordinate text: 4 decimals, no "-0". */
const c = (v: number) => String(Math.round(v * 10000) / 10000 || 0);
const mmText = (v: number) => String(round1(v));

/** Mesh bounding-box extents in mm, rounded to 0.1 mm: x = width, y = depth, z = height. */
const meshExtents = (spec: BlueprintSpec) => {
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
/* Drawing                                                                  */
/* ---------------------------------------------------------------------- */

const SHEET_WIDTH = 420;
const SHEET_MIN_HEIGHT = 297;
const MARGIN = 10;
const DIM_OFFSET = 8;
const VIEW_CENTRES = { top: [80, 82], front: [80, 207], side: [207, 207] } as const;

type ViewName = keyof typeof VIEW_CENTRES;
type Outline =
  | { kind: "rect"; w: number; h: number }
  | { kind: "circle"; d: number };
type Dim = { orient: "h" | "v"; value: number; diameter: boolean };

/** What each view shows for each primitive (sizes in real mm). */
const viewContent = (
  primitive: Primitive,
  ext: { x: number; y: number; z: number },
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

const drawView = (
  view: ViewName,
  primitive: Primitive,
  ext: { x: number; y: number; z: number },
  scale: number
) => {
  const [cx, cy] = VIEW_CENTRES[view];
  const content = viewContent(primitive, ext, view);
  let left: number, right: number, top: number, bottom: number, outline: string;
  if (content.outline.kind === "rect") {
    const w = content.outline.w * scale;
    const h = content.outline.h * scale;
    left = cx - w / 2;
    top = cy - h / 2;
    right = left + w;
    bottom = top + h;
    outline = `<rect class="outline" x="${c(left)}" y="${c(top)}" width="${c(w)}" height="${c(h)}"/>`;
  } else {
    const r = (content.outline.d * scale) / 2;
    left = cx - r;
    right = cx + r;
    top = cy - r;
    bottom = cy + r;
    outline = `<circle class="outline" cx="${c(cx)}" cy="${c(cy)}" r="${c(r)}"/>`;
  }

  const centre: string[] = [];
  if (content.centreAxis !== "none") {
    centre.push(`<line class="centerline" x1="${c(cx)}" y1="${c(top - 3)}" x2="${c(cx)}" y2="${c(bottom + 3)}"/>`);
  }
  if (content.centreAxis === "cross") {
    centre.push(`<line class="centerline" x1="${c(left - 3)}" y1="${c(cy)}" x2="${c(right + 3)}" y2="${c(cy)}"/>`);
  }

  const dims = content.dims.map((dim) => {
    const label = `${dim.diameter ? "Ø" : ""}${mmText(dim.value)} mm`;
    if (dim.orient === "h") {
      const y = bottom + DIM_OFFSET;
      return (
        `<g class="dim">` +
        `<line class="dim-ext" x1="${c(left)}" y1="${c(bottom + 1)}" x2="${c(left)}" y2="${c(y + 1.5)}"/>` +
        `<line class="dim-ext" x1="${c(right)}" y1="${c(bottom + 1)}" x2="${c(right)}" y2="${c(y + 1.5)}"/>` +
        `<line class="dim-line" x1="${c(left)}" y1="${c(y)}" x2="${c(right)}" y2="${c(y)}" marker-start="url(#arrow)" marker-end="url(#arrow)"/>` +
        `<text class="dim-label" x="${c((left + right) / 2)}" y="${c(y - 1.2)}" text-anchor="middle">${escapeXml(label)}</text>` +
        `</g>`
      );
    }
    const x = left - DIM_OFFSET;
    const midY = (top + bottom) / 2;
    return (
      `<g class="dim">` +
      `<line class="dim-ext" x1="${c(left - 1)}" y1="${c(top)}" x2="${c(x - 1.5)}" y2="${c(top)}"/>` +
      `<line class="dim-ext" x1="${c(left - 1)}" y1="${c(bottom)}" x2="${c(x - 1.5)}" y2="${c(bottom)}"/>` +
      `<line class="dim-line" x1="${c(x)}" y1="${c(top)}" x2="${c(x)}" y2="${c(bottom)}" marker-start="url(#arrow)" marker-end="url(#arrow)"/>` +
      `<text class="dim-label" x="${c(x - 1.2)}" y="${c(midY)}" text-anchor="middle" transform="rotate(-90 ${c(x - 1.2)} ${c(midY)})">${escapeXml(label)}</text>` +
      `</g>`
    );
  });

  const captionY = cy - VIEW_FIT_MM / 2 - 6;
  return (
    `<g id="view-${view}" class="view">` +
    `<text class="view-caption" x="${c(cx)}" y="${c(captionY)}" text-anchor="middle">${VIEW_CAPTIONS[view]}</text>` +
    outline +
    centre.join("") +
    dims.join("") +
    `</g>`
  );
};

/**
 * Wrap text to at most `maxChars` per line without losing any character:
 * joining the lines gives back the input exactly.
 */
const wrap = (text: string, maxChars: number): string[] => {
  if (!text) return [""];
  const lines: string[] = [];
  let line = "";
  for (const token of text.match(/\S+\s*/g) ?? [text]) {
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

/** A <text> whose lines are <tspan>s; its text content equals the joined lines. */
const textBlock = (cls: string, x: number, y: number, lines: string[], lineHeight: number, extra = "") =>
  `<text class="${cls}" x="${c(x)}" y="${c(y)}"${extra}>` +
  lines
    .map((line, i) => `<tspan x="${c(x)}"${i ? ` dy="${c(lineHeight)}"` : ""}>${escapeXml(line)}</tspan>`)
    .join("") +
  `</text>`;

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

const bomRows = (spec: BlueprintSpec, ext: { x: number; y: number; z: number }) =>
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

const drawBom = (spec: BlueprintSpec, ext: { x: number; y: number; z: number }, top: number) => {
  const xs: Record<BomKey, number> = {} as Record<BomKey, number>;
  let x = COLUMN_LEFT;
  for (const col of BOM_COLUMNS) {
    xs[col.key] = x;
    x += col.width;
  }
  const maxChars = (key: BomKey) =>
    Math.max(1, Math.floor((BOM_COLUMNS.find((col) => col.key === key)!.width - 2) / SMALL_CHAR));

  const parts: string[] = [];
  parts.push(`<text class="section-title" x="${c(COLUMN_LEFT)}" y="${c(top + 4)}">BILL OF MATERIALS</text>`);
  let y = top + 6;
  const headHeight = 6;
  parts.push(`<rect class="bom-head" x="${c(COLUMN_LEFT)}" y="${c(y)}" width="${c(COLUMN_WIDTH)}" height="${c(headHeight)}"/>`);
  for (const col of BOM_COLUMNS) {
    parts.push(`<text class="bom-head-${col.key}" x="${c(xs[col.key] + 1)}" y="${c(y + 4.2)}">${escapeXml(col.head)}</text>`);
  }
  y += headHeight;

  bomRows(spec, ext).forEach((row, index) => {
    const cells: Record<BomKey, string[]> = {
      no: [String(index + 1)],
      item: wrap(row.item, maxChars("item")),
      qty: wrap(row.qty, maxChars("qty")),
      notes: wrap(row.notes, maxChars("notes")),
      criticality: wrap(row.criticality, maxChars("criticality")),
    };
    const lines = Math.max(...Object.values(cells).map((l) => l.length));
    const height = lines * SMALL_LINE + 2.8;
    const baseline = y + 4.2;
    const full = [row.item, row.qty, row.notes, row.criticality].filter(Boolean).join(" | ");
    parts.push(
      `<g class="bom-row" data-row="${index + 1}">` +
        `<title>${escapeXml(full)}</title>` +
        `<rect class="bom-cell" x="${c(COLUMN_LEFT)}" y="${c(y)}" width="${c(COLUMN_WIDTH)}" height="${c(height)}"/>` +
        BOM_COLUMNS.map((col) => textBlock(`bom-${col.key}`, xs[col.key] + 1, baseline, cells[col.key], SMALL_LINE)).join("") +
        `</g>`
    );
    y += height;
  });
  // column rules
  for (const col of BOM_COLUMNS.slice(1)) {
    parts.push(`<line class="rule" x1="${c(xs[col.key])}" y1="${c(top + 6)}" x2="${c(xs[col.key])}" y2="${c(y)}"/>`);
  }
  return { svg: `<g id="bom">${parts.join("")}</g>`, bottom: y };
};

const drawNotes = (spec: BlueprintSpec, top: number) => {
  const sections: Array<[string, string[]]> = [];
  if (spec.callouts.length) sections.push(["CALLOUTS", spec.callouts]);
  if (spec.notes.length) sections.push(["NOTES", spec.notes]);
  if (!sections.length) return { svg: "", bottom: top };
  const maxChars = Math.floor((COLUMN_WIDTH - 6) / SMALL_CHAR);
  const parts: string[] = [];
  let y = top;
  for (const [heading, items] of sections) {
    y += 4;
    parts.push(`<text class="section-title" x="${c(COLUMN_LEFT)}" y="${c(y)}">${heading}</text>`);
    y += 1;
    items.forEach((item, i) => {
      const lines = wrap(`${i + 1}. ${item}`, maxChars);
      y += SMALL_LINE;
      parts.push(textBlock("note", COLUMN_LEFT + 1, y, lines, SMALL_LINE));
      y += (lines.length - 1) * SMALL_LINE;
    });
    y += 2;
  }
  return { svg: `<g id="notes">${parts.join("")}</g>`, bottom: y };
};

const TB_LABEL_WIDTH = 24;
const TB_FONT_CHAR = 1.95; // approximate advance of a 3.5 mm glyph
const TB_LINE = 4.4;

const titleBlockFields = (spec: BlueprintSpec, scaleLabel: string): Array<[string, string, string]> => [
  ["title", "TITLE", spec.title || DEFAULT_TITLE],
  ["scale", "SCALE", scaleLabel],
  ["units", "UNITS", spec.unit],
  ["date", "DATE", spec.date],
  ["engine", "ENGINE", spec.engine],
  ["projection", "PROJECTION", "Third angle"],
];

const titleBlockHeight = (spec: BlueprintSpec, scaleLabel: string) => {
  const maxChars = Math.floor((COLUMN_WIDTH - TB_LABEL_WIDTH - 2) / TB_FONT_CHAR);
  return titleBlockFields(spec, scaleLabel).reduce((sum, [, , value]) => sum + wrap(value, maxChars).length * TB_LINE + 2.4, 0);
};

const drawTitleBlock = (spec: BlueprintSpec, scaleLabel: string, top: number) => {
  const maxChars = Math.floor((COLUMN_WIDTH - TB_LABEL_WIDTH - 2) / TB_FONT_CHAR);
  const height = titleBlockHeight(spec, scaleLabel);
  const parts = [
    `<rect id="title-block-frame" class="frame" x="${c(COLUMN_LEFT)}" y="${c(top)}" width="${c(COLUMN_WIDTH)}" height="${c(height)}"/>`,
    `<line class="rule" x1="${c(COLUMN_LEFT + TB_LABEL_WIDTH)}" y1="${c(top)}" x2="${c(COLUMN_LEFT + TB_LABEL_WIDTH)}" y2="${c(top + height)}"/>`,
  ];
  let y = top;
  titleBlockFields(spec, scaleLabel).forEach(([field, label, value], i) => {
    const lines = wrap(value, maxChars);
    if (i > 0) parts.push(`<line class="rule" x1="${c(COLUMN_LEFT)}" y1="${c(y)}" x2="${c(COLUMN_RIGHT)}" y2="${c(y)}"/>`);
    const baseline = y + 4.6;
    parts.push(`<text class="tb-label" x="${c(COLUMN_LEFT + 1.5)}" y="${c(baseline)}">${label}</text>`);
    parts.push(
      textBlock(
        field === "title" ? "tb-value tb-title" : "tb-value",
        COLUMN_LEFT + TB_LABEL_WIDTH + 1.5,
        baseline,
        lines,
        TB_LINE,
        ` data-field="${field}"`
      )
    );
    y += lines.length * TB_LINE + 2.4;
  });
  return `<g id="title-block">${parts.join("")}</g>`;
};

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

export const buildBlueprintSvg = (spec: BlueprintSpec): string => {
  const ext = meshExtents(spec);
  const scale = chooseScale(Math.max(ext.x, ext.y, ext.z));

  const bom = drawBom(spec, ext, MARGIN + 4);
  const notes = drawNotes(spec, bom.bottom + 4);
  const tbHeight = titleBlockHeight(spec, scale.label);
  const tbTop = Math.max(notes.bottom + 6, SHEET_MIN_HEIGHT - MARGIN - tbHeight);
  const sheetHeight = Math.max(SHEET_MIN_HEIGHT, Math.ceil(tbTop + tbHeight + MARGIN));

  const views = (["top", "front", "side"] as const)
    .map((view) => drawView(view, spec.primitive, ext, scale.factor))
    .join("");

  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SHEET_WIDTH}mm" height="${sheetHeight}mm" viewBox="0 0 ${SHEET_WIDTH} ${sheetHeight}">` +
    `<title>${escapeXml(spec.title || DEFAULT_TITLE)}</title>` +
    `<defs>` +
    `<style>${STYLE}</style>` +
    `<marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="2.6" markerHeight="2.6" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z"/></marker>` +
    `</defs>` +
    `<rect width="100%" height="100%" fill="#0f1b2a"/>` +
    `<rect class="frame" x="${MARGIN}" y="${MARGIN}" width="${SHEET_WIDTH - 2 * MARGIN}" height="${sheetHeight - 2 * MARGIN}"/>` +
    views +
    bom.svg +
    notes.svg +
    drawTitleBlock(spec, scale.label, tbTop) +
    `</svg>\n`
  );
};
