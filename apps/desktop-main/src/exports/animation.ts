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
 * (b) Build-sequence SVG. One step per BOM material (single primitive-part
 *     step when there are none, as in the blueprint BOM). Each step reveals a
 *     band of the part's front view, bottom up, together with its label
 *     ("Step n of N"), item and quantity. Dimensions are in mm from the
 *     same mesh extents as the blueprint. Animation is SMIL: a clock
 *     <animate id="cycle" begin="0s;cycle.end"> restarts itself; step i
 *     shows at cycle.begin + i * 1.5 s and stays until the cycle ends
 *     (2.5 s after the last step), so every loop starts again from an
 *     empty outline. All text is escaped once, with XML-invalid characters
 *     removed.
 */
import type { CadSummary } from "../db.js";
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

export const STEP_SECONDS = 1.5;
export const HOLD_SECONDS = 2.5;

const SHEET_WIDTH = 820;
const MIN_HEIGHT = 440;
/** Front-view drawing area (px). */
const AREA = { cx: 230, cy: 240, w: 300, h: 220 };
const DIM_OFFSET = 26;
const LIST_X = 470;
const LIST_TOP = 112;
const ROW = 50;
const BAND_COLOURS = ["#4ac1cf", "#7fd18b", "#f0b45a", "#c99cf2", "#ef8a7e", "#8fb8f5"];

/** Rounded to 3 decimals, -0 folded to 0. */
const r3 = (v: number) => Math.round(v * 1000) / 1000 || 0;
/** Number text: 3 decimals, no exponent, no "-0". */
const c = (v: number) => String(r3(v));
const sec = (v: number) => `${c(v)}s`;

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
  "#arrow path{fill:#9fb5c1}",
].join("");

/** Animated SVG revealing the part one BOM material at a time; one step per material. */
export const buildBuildSequenceSvg = (spec: BlueprintSpec): string => {
  const ext = meshExtents(spec);
  const rows = bomRows(spec, ext);
  const n = rows.length;
  const cycle = n * STEP_SECONDS + HOLD_SECONDS;
  const height = Math.max(MIN_HEIGHT, LIST_TOP + n * ROW + 20);

  // front view: across = width (x), up = height (z); spheres are a circle
  const round = spec.primitive === "cylinder" || spec.primitive === "sphere";
  // Edges are rounded once and every size is taken from the rounded edges, so the
  // outline, the dimension lines and the stacked bands meet exactly.
  const scale = Math.min(AREA.w / ext.x, AREA.h / ext.z);
  const left = r3(AREA.cx - (ext.x * scale) / 2);
  const right = r3(AREA.cx + (ext.x * scale) / 2);
  const top = r3(AREA.cy - (ext.z * scale) / 2);
  const bottom = r3(AREA.cy + (ext.z * scale) / 2);
  const w = r3(right - left);
  const h = r3(bottom - top);
  const outline =
    spec.primitive === "sphere"
      ? `<circle class="outline" cx="${c(AREA.cx)}" cy="${c(AREA.cy)}" r="${c(w / 2)}"/>`
      : `<rect class="outline" x="${c(left)}" y="${c(top)}" width="${c(w)}" height="${c(h)}"/>`;
  const clip =
    spec.primitive === "sphere"
      ? `<circle cx="${c(AREA.cx)}" cy="${c(AREA.cy)}" r="${c(w / 2)}"/>`
      : `<rect x="${c(left)}" y="${c(top)}" width="${c(w)}" height="${c(h)}"/>`;

  const dims: string[] = [];
  const widthLabel = `${round ? "Ø" : ""}${mmText(ext.x)} mm`;
  const dimY = bottom + DIM_OFFSET;
  dims.push(
    `<g class="dim"><line class="dim-line" x1="${c(left)}" y1="${c(dimY)}" x2="${c(right)}" y2="${c(dimY)}" marker-start="url(#arrow)" marker-end="url(#arrow)"/>` +
      `<text class="dim-label" x="${c(AREA.cx)}" y="${c(dimY - 6)}" text-anchor="middle">${escapeXml(widthLabel)}</text></g>`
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
  const steps = rows.map((row, i) => {
    const begin = i * STEP_SECONDS;
    const y = LIST_TOP + i * ROW;
    return (
      `<g class="step" id="step-${i + 1}" data-step="${i + 1}" opacity="0">` +
      `<set attributeName="opacity" to="1" begin="cycle.begin+${sec(begin)}" dur="${sec(cycle - begin)}"/>` +
      `<rect class="band" x="${c(left)}" y="${c(edges[i + 1])}" width="${c(w)}" height="${c(r3(edges[i] - edges[i + 1]))}" fill="${BAND_COLOURS[i % BAND_COLOURS.length]}" clip-path="url(#part-clip)"/>` +
      `<text class="step-label" x="${LIST_X}" y="${c(y)}">${escapeXml(`Step ${i + 1} of ${n}`)}</text>` +
      `<text class="step-item" x="${LIST_X}" y="${c(y + 17)}">${escapeXml(row.item)}</text>` +
      `<text class="step-qty" x="${LIST_X}" y="${c(y + 33)}">${escapeXml(`Qty ${row.qty}`)}</text>` +
      `</g>`
    );
  });

  const title = spec.title || DEFAULT_TITLE;
  const overall = `${mmText(ext.x)} × ${mmText(ext.y)} × ${mmText(ext.z)} mm (W × D × H)`;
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
    `<text class="title" x="40" y="44">${escapeXml(title)}</text>` +
    `<text class="overall-dims" x="40" y="68">${escapeXml(overall)}</text>` +
    steps.join("") +
    outline +
    dims.join("") +
    `</svg>\n`
  );
};
