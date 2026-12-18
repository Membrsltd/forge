/**
 * Explainer animations of the design. Pure: no Electron, no filesystem, no
 * dependencies.
 *
 * (a) Turntable glTF 2.0 (.gltf with an embedded buffer, and .glb). The
 *     document and mesh are exactly ./gltf.ts's (packGltf), plus one
 *     animation: one channel rotating the model node about +Y (the model is
 *     centred on x/z, so it spins in place), sampled LINEAR from 5 keyframes
 *     over 8 s: 0, 90, 180, 270 and 360 degrees. LINEAR rotation is slerp, so
 *     each step takes the short way (90 degrees), always in the same direction.
 *     The last key, (0, 0, 0, -1), is the same rotation as the first,
 *     (0, 0, 0, 1), so the loop is seamless. Keyframe data is appended to
 *     the mesh buffer: times (FLOAT SCALAR, min/max set) and quaternions
 *     (FLOAT VEC4, x, y, z, w).
 *
 * (b) Build-sequence SVG. Steps, in order:
 *     - one per BOM material (a single primitive-part step when there are
 *       none, as in the blueprint BOM). Each reveals a band of the part's
 *       front view, bottom up, with its label ("Step n of N"), item and
 *       quantity;
 *     - then one per entry of the optional plan (prototypePlan, or actionPlan
 *       when that is empty), each with its label and the wrapped plan text;
 *     - then the dimension lines and labels (mm, from the same mesh extents
 *       as the blueprint), revealed last, so every loop ends on the
 *       dimensioned view.
 *     Animation is SMIL. A clock <animate id="cycle" begin="0s;cycle.end">
 *     restarts itself. After an empty lead-in of 0.5 s (only the title, the
 *     overall size and the empty outline), step k (0-based) shows at
 *     cycle.begin + 0.5 + 1.5 k s, the dimensions 1.5 s after the last step,
 *     and everything stays until the cycle ends 2.5 s later. Every reveal ends
 *     exactly at the cycle's end, so each loop starts from the empty outline
 *     again. All text is escaped once, with XML-invalid characters removed;
 *     long text wraps inside the 820 px sheet.
 */
import type { CadSummary } from "./types.js";
import {
  ARROW_LENGTH_MM,
  DEFAULT_TITLE,
  bomRows,
  escapeXml,
  meshExtents,
  mmText,
  type BlueprintSpec,
} from "./blueprint.js";
import { align4, bounds, encodeGlb, encodeGltf, packGltf, type GltfDocument } from "./gltf.js";
import { wrapToWidth } from "./text-metrics.js";

/* ---------------------------------------------------------------------- */
/* (a) Turntable                                                            */
/* ---------------------------------------------------------------------- */

export const TURNTABLE_SECONDS = 8;
export const TURNTABLE_KEYFRAMES = 5;

const FLOAT = 5126;

/** Value with float rounding noise (e.g. sin(pi) = 1.2e-16) and -0 folded to 0. */
const clean = (v: number) => (Math.abs(v) < 1e-12 ? 0 : v);

/** Keyframe times (s) and rotations about +Y as quaternions (x, y, z, w). */
const turntableKeys = () => {
  const times: number[] = [];
  const quats: number[] = [];
  for (let i = 0; i < TURNTABLE_KEYFRAMES; i += 1) {
    const fraction = i / (TURNTABLE_KEYFRAMES - 1);
    const half = Math.PI * fraction; // half of the 0..360 degree angle
    times.push(TURNTABLE_SECONDS * fraction);
    quats.push(0, clean(Math.sin(half)), 0, clean(Math.cos(half)));
  }
  return { times, quats };
};

const packTurntable = (cad: CadSummary, title?: string): { doc: GltfDocument; bin: Uint8Array } => {
  const base = packGltf(cad, title);
  const { times, quats } = turntableKeys();

  // Append after the mesh data (already 4-byte padded): times | rotations.
  const timeOffset = base.bin.byteLength;
  const timeLength = times.length * 4;
  const rotationOffset = align4(timeOffset + timeLength);
  const rotationLength = quats.length * 4;
  const byteLength = align4(rotationOffset + rotationLength);

  const bin = new Uint8Array(byteLength);
  bin.set(base.bin, 0);
  const view = new DataView(bin.buffer);
  times.forEach((v, i) => view.setFloat32(timeOffset + i * 4, v, true));
  quats.forEach((v, i) => view.setFloat32(rotationOffset + i * 4, v, true));
  // min/max from the stored float32 values
  const f32 = (values: number[]) => values.map((v) => Math.fround(v) || 0);

  const timeView = base.doc.bufferViews.length;
  const timeAccessor = base.doc.accessors.length;
  const modelNode = base.doc.scenes[base.doc.scene].nodes[0];
  const doc: GltfDocument = {
    ...base.doc,
    accessors: [
      ...base.doc.accessors,
      { bufferView: timeView, byteOffset: 0, componentType: FLOAT, count: times.length, type: "SCALAR", ...bounds(f32(times), 1) },
      { bufferView: timeView + 1, byteOffset: 0, componentType: FLOAT, count: times.length, type: "VEC4", ...bounds(f32(quats), 4) },
    ],
    bufferViews: [
      ...base.doc.bufferViews,
      { buffer: 0, byteOffset: timeOffset, byteLength: timeLength },
      { buffer: 0, byteOffset: rotationOffset, byteLength: rotationLength },
    ],
    buffers: [{ byteLength }],
    animations: [
      {
        name: "Turntable",
        channels: [{ sampler: 0, target: { node: modelNode, path: "rotation" } }],
        samplers: [{ input: timeAccessor, output: timeAccessor + 1, interpolation: "LINEAR" }],
      },
    ],
  };
  return { doc, bin };
};

/** Turntable `.gltf` (buffer embedded as a base64 data URI); `title` names the node and mesh. */
export const buildTurntableGltf = (cad: CadSummary, title?: string): string => {
  const { doc, bin } = packTurntable(cad, title);
  return encodeGltf(doc, bin);
};

/** Turntable `.glb`; `title` names the node and mesh. */
export const buildTurntableGlb = (cad: CadSummary, title?: string): Uint8Array => {
  const { doc, bin } = packTurntable(cad, title);
  return encodeGlb(doc, bin);
};

/* ---------------------------------------------------------------------- */
/* (b) Build-sequence SVG                                                   */
/* ---------------------------------------------------------------------- */

export const LEAD_IN_SECONDS = 0.5;
export const STEP_SECONDS = 1.5;
export const HOLD_SECONDS = 2.5;

const SHEET_WIDTH = 820;
const MIN_HEIGHT = 440;
/** Front-view drawing area (px). */
const AREA = { cx: 230, cy: 240, w: 300, h: 220 };
const DIM_OFFSET = 26;
const LIST_X = 470;
const LIST_TOP = 112;
/** Right edge text must stay inside (px). */
const TEXT_RIGHT = SHEET_WIDTH - 20;
const TITLE_X = 40;
/** Font size, line height (px) and weight of each kind of text. */
const FONTS = {
  title: { size: 20, line: 24, bold: true },
  "overall-dims": { size: 13, line: 16, bold: false },
  "step-label": { size: 13, line: 16, bold: true },
  "step-item": { size: 13, line: 16, bold: false },
  "step-qty": { size: 11, line: 14, bold: false },
  "step-plan": { size: 13, line: 16, bold: false },
} as const;
type TextClass = keyof typeof FONTS;
/** Gaps between a step's label, item and quantity, and between steps (px). */
const LABEL_TO_ITEM = 17;
const ITEM_TO_QTY = 16;
const STEP_GAP = 17;
const BAND_COLOURS = ["#4ac1cf", "#7fd18b", "#f0b45a", "#c99cf2", "#ef8a7e", "#8fb8f5"];

/** Rounded to 3 decimals, -0 folded to 0. */
const r3 = (v: number) => Math.round(v * 1000) / 1000 || 0;
/** Number text: 3 decimals, no exponent, no "-0". */
const c = (v: number) => String(r3(v));
const sec = (v: number) => `${c(v)}s`;

/** Lines of `value` wrapped to fit between x and TEXT_RIGHT in the class's font. */
const wrapFor = (cls: TextClass, value: string, x: number) =>
  wrapToWidth(value, TEXT_RIGHT - x, FONTS[cls].size, FONTS[cls].bold);

/** A <text> of one or more lines (tspans with dy = the class's line height). */
const textEl = (cls: TextClass, x: number, y: number, lines: string[]) =>
  `<text class="${cls}" x="${c(x)}" y="${c(y)}">` +
  (lines.length === 1
    ? escapeXml(lines[0])
    : lines.map((line, i) => `<tspan x="${c(x)}"${i ? ` dy="${FONTS[cls].line}"` : ""}>${escapeXml(line)}</tspan>`).join("")) +
  `</text>`;

const STYLE = [
  "text{font-family:'Segoe UI',Helvetica,Arial,sans-serif;fill:#e8f1f6}",
  ".title{font-size:20px;font-weight:600}",
  ".overall-dims{font-size:13px;fill:#9fb5c1}",
  ".outline{fill:none;stroke:#e8f1f6;stroke-width:2}",
  ".band{stroke:none;opacity:0.9}",
  ".dim-line{stroke:#9fb5c1;stroke-width:1}",
  ".dim-label{font-size:12px;fill:#c9d5df}",
  ".step-label{font-size:13px;font-weight:600}",
  ".step-item{font-size:13px}",
  ".step-qty{font-size:11px;fill:#9fb5c1}",
  ".step-plan{font-size:13px}",
  "#arrow path{fill:#9fb5c1}",
].join("");

/** Plan entries as display text: strings only, control characters dropped, whitespace collapsed, blanks skipped. */
const cleanPlan = (plan: readonly unknown[]) =>
  plan
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").replace(/\s+/g, " ").trim())
    .filter(Boolean);

/**
 * Animated SVG building the part up step by step: one step per BOM material,
 * then one per plan entry, then the dimensioned view. `plan` is the report's
 * prototypePlan (or actionPlan when that is empty); without one, or with an
 * empty one, the sequence has the part steps only.
 */
export const buildBuildSequenceSvg = (spec: BlueprintSpec, plan: readonly string[] = []): string => {
  const ext = meshExtents(spec);
  const rows = bomRows(spec, ext);
  const n = rows.length;
  const planSteps = cleanPlan(plan);
  const total = n + planSteps.length;
  const beginOf = (k: number) => LEAD_IN_SECONDS + k * STEP_SECONDS;
  const dimsBegin = beginOf(total);
  const cycle = dimsBegin + HOLD_SECONDS;
  // a title that wraps pushes everything below it down
  const title = spec.title || DEFAULT_TITLE;
  const overall = `${mmText(ext.x)} × ${mmText(ext.y)} × ${mmText(ext.z)} mm (W × D × H)`;
  const titleLines = wrapFor("title", title, TITLE_X);
  const overallLines = wrapFor("overall-dims", overall, TITLE_X);
  const shift = (titleLines.length - 1) * FONTS.title.line + (overallLines.length - 1) * FONTS["overall-dims"].line;
  const area = { ...AREA, cy: AREA.cy + shift };

  // front view: across = width (x), up = height (z); spheres are a circle
  const round = spec.primitive === "cylinder" || spec.primitive === "sphere";
  // Edges are rounded once and every size is taken from the rounded edges, so the
  // outline, the dimension lines and the stacked bands meet exactly.
  const scale = Math.min(area.w / ext.x, area.h / ext.z);
  const left = r3(area.cx - (ext.x * scale) / 2);
  const right = r3(area.cx + (ext.x * scale) / 2);
  const top = r3(area.cy - (ext.z * scale) / 2);
  const bottom = r3(area.cy + (ext.z * scale) / 2);
  const w = r3(right - left);
  const h = r3(bottom - top);
  const outline =
    spec.primitive === "sphere"
      ? `<circle class="outline" cx="${c(area.cx)}" cy="${c(area.cy)}" r="${c(w / 2)}"/>`
      : `<rect class="outline" x="${c(left)}" y="${c(top)}" width="${c(w)}" height="${c(h)}"/>`;
  const clip =
    spec.primitive === "sphere"
      ? `<circle cx="${c(area.cx)}" cy="${c(area.cy)}" r="${c(w / 2)}"/>`
      : `<rect x="${c(left)}" y="${c(top)}" width="${c(w)}" height="${c(h)}"/>`;

  const dims: string[] = [];
  const widthLabel = `${round ? "Ø" : ""}${mmText(ext.x)} mm`;
  const dimY = bottom + DIM_OFFSET;
  dims.push(
    `<g class="dim"><line class="dim-line" x1="${c(left)}" y1="${c(dimY)}" x2="${c(right)}" y2="${c(dimY)}" marker-start="url(#arrow)" marker-end="url(#arrow)"/>` +
      `<text class="dim-label" x="${c(area.cx)}" y="${c(dimY - 6)}" text-anchor="middle">${escapeXml(widthLabel)}</text></g>`
  );
  if (spec.primitive !== "sphere") {
    const dimX = left - DIM_OFFSET;
    const midY = (top + bottom) / 2;
    dims.push(
      `<g class="dim"><line class="dim-line" x1="${c(dimX)}" y1="${c(top)}" x2="${c(dimX)}" y2="${c(bottom)}" marker-start="url(#arrow)" marker-end="url(#arrow)"/>` +
        `<text class="dim-label" x="${c(dimX - 6)}" y="${c(midY)}" text-anchor="middle" transform="rotate(-90 ${c(dimX - 6)} ${c(midY)})">${escapeXml(`${mmText(ext.z)} mm`)}</text></g>`
    );
  }

  // band i spans edges[i + 1] (top) .. edges[i] (bottom); edges[0] = bottom, edges[n] = top
  const edges = Array.from({ length: n + 1 }, (_, k) => (k === n ? top : r3(bottom - (k * h) / n)));
  // step rows grow with their wrapped lines
  let cursor = LIST_TOP + shift;
  const reveal = (begin: number) =>
    `<set attributeName="opacity" to="1" begin="cycle.begin+${sec(begin)}" dur="${sec(cycle - begin)}"/>`;
  const label = (k: number, y: number) => textEl("step-label", LIST_X, y, wrapFor("step-label", `Step ${k + 1} of ${total}`, LIST_X));
  const partSteps = rows.map((row, i) => {
    const begin = beginOf(i);
    const y = cursor;
    const itemLines = wrapFor("step-item", row.item, LIST_X);
    const qtyLines = wrapFor("step-qty", `Qty ${row.qty}`, LIST_X);
    const itemY = y + LABEL_TO_ITEM;
    const qtyY = itemY + (itemLines.length - 1) * FONTS["step-item"].line + ITEM_TO_QTY;
    cursor = qtyY + (qtyLines.length - 1) * FONTS["step-qty"].line + STEP_GAP;
    return (
      `<g class="step" id="step-${i + 1}" data-step="${i + 1}" opacity="0">` +
      reveal(begin) +
      `<rect class="band" x="${c(left)}" y="${c(edges[i + 1])}" width="${c(w)}" height="${c(r3(edges[i] - edges[i + 1]))}" fill="${BAND_COLOURS[i % BAND_COLOURS.length]}" clip-path="url(#part-clip)"/>` +
      label(i, y) +
      textEl("step-item", LIST_X, itemY, itemLines) +
      textEl("step-qty", LIST_X, qtyY, qtyLines) +
      `</g>`
    );
  });
  const plannedSteps = planSteps.map((entry, j) => {
    const k = n + j;
    const y = cursor;
    const planLines = wrapFor("step-plan", entry, LIST_X);
    const planY = y + LABEL_TO_ITEM;
    cursor = planY + (planLines.length - 1) * FONTS["step-plan"].line + STEP_GAP;
    return (
      `<g class="step" id="step-${k + 1}" data-step="${k + 1}" opacity="0">` +
      reveal(beginOf(k)) +
      label(k, y) +
      textEl("step-plan", LIST_X, planY, planLines) +
      `</g>`
    );
  });

  const height = Math.max(MIN_HEIGHT + shift, cursor + 20);
  const arrow = ARROW_LENGTH_MM * 3.5;
  return (
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<svg xmlns="http://www.w3.org/2000/svg" width="${SHEET_WIDTH}" height="${c(height)}" viewBox="0 0 ${SHEET_WIDTH} ${c(height)}">` +
    `<title>${escapeXml(`${title}: build sequence`)}</title>` +
    `<defs><style>${STYLE}</style>` +
    `<marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="${c(arrow)}" markerHeight="${c(arrow)}" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z"/></marker>` +
    `<clipPath id="part-clip">${clip}</clipPath></defs>` +
    `<rect width="100%" height="100%" fill="#0f1b2a"/>` +
    // the loop clock: restarts itself when it ends
    `<rect width="0" height="0"><animate id="cycle" attributeName="x" from="0" to="0" begin="0s;cycle.end" dur="${sec(cycle)}"/></rect>` +
    textEl("title", TITLE_X, 44, titleLines) +
    textEl("overall-dims", TITLE_X, 68 + (titleLines.length - 1) * FONTS.title.line, overallLines) +
    partSteps.join("") +
    plannedSteps.join("") +
    outline +
    // the dimensioned view: hidden until after the last step
    `<g class="dimensions" id="dimensions" opacity="0">${reveal(dimsBegin)}${dims.join("")}</g>` +
    `</svg>\n`
  );
};
