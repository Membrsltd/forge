/**
 * glTF 2.0 export of the design's CAD primitive: `.gltf` (JSON with the buffer
 * embedded as a base64 data URI) and `.glb` (binary container).
 *
 * Pure: no Electron or filesystem access. Geometry comes from ./mesh.ts, built
 * from the report CadSummary (primitive + dimensions).
 *
 * Conventions (both formats, every value including accessor min/max):
 * - Units are METRES, as the glTF 2.0 spec defines: mesh.ts millimetres / 1000.
 * - Y is up, as glTF requires. mesh.ts is Z-up (x = width, y = depth, z = height);
 *   it is rotated by (x, y, z) -> (x, z, -y), a proper rotation that keeps the
 *   outward winding, so glTF x = width, y = height, z = depth.
 * - The model is centred on x/z and stands on y = 0.
 * - Flat shading: vertices are shared only where both position and normal match.
 * - The node and mesh are named from the design title (the project name), or
 *   from the primitive ("box", "cylinder", ...) when no non-blank title is given.
 * - The binary buffer is padded to 4 bytes and buffer.byteLength is that padded
 *   length, so it equals the GLB BIN chunk length exactly.
 *
 * packGltf / encodeGltf / encodeGlb are exported so ./animation.ts can add an
 * animation to the same document and buffer before encoding it.
 */
import type { CadSummary } from "./types.js";
import { meshFromCadSummary, type Primitive, type Vec3 } from "./mesh.js";

const MM_PER_METRE = 1000;

const GLB_MAGIC = 0x46546c67; // "glTF"
const GLB_VERSION = 2;
const GLB_HEADER_BYTES = 12;
const CHUNK_HEADER_BYTES = 8;
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"

const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;
const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;
const UNSIGNED_INT = 5125;
const TRIANGLES = 4;

const DATA_URI_PREFIX = "data:application/octet-stream;base64,";

export type GltfDocument = {
  asset: { version: "2.0"; generator: string };
  scene: number;
  scenes: { name?: string; nodes: number[] }[];
  nodes: { name?: string; mesh: number }[];
  meshes: {
    name?: string;
    primitives: {
      attributes: { POSITION: number; NORMAL: number };
      indices: number;
      material: number;
      mode: number;
    }[];
  }[];
  materials: {
    name?: string;
    pbrMetallicRoughness: { baseColorFactor: number[]; metallicFactor: number; roughnessFactor: number };
  }[];
  accessors: {
    bufferView: number;
    byteOffset: number;
    componentType: number;
    count: number;
    type: "VEC4" | "VEC3" | "SCALAR";
    min?: number[];
    max?: number[];
  }[];
  /** target is omitted for data that is not vertex or index data (e.g. animation keyframes). */
  bufferViews: { buffer: number; byteOffset: number; byteLength: number; target?: number }[];
  buffers: { byteLength: number; uri?: string }[];
  animations?: {
    name?: string;
    channels: { sampler: number; target: { node: number; path: "translation" | "rotation" | "scale" | "weights" } }[];
    samplers: { input: number; output: number; interpolation: "LINEAR" | "STEP" | "CUBICSPLINE" }[];
  }[];
};

export const align4 = (n: number) => (n + 3) & ~3;

/** Float32 value, with -0 folded to 0 so JSON min/max round-trip exactly. */
const f32 = (v: number) => Math.fround(v) || 0;

/** Per-component min/max of interleaved values (the exact stored values, -0 folded to 0). */
export const bounds = (values: readonly number[], components: number) => {
  const min: number[] = [];
  const max: number[] = [];
  for (let k = 0; k < components; k += 1) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = k; i < values.length; i += components) {
      lo = Math.min(lo, values[i]);
      hi = Math.max(hi, values[i]);
    }
    min.push(lo || 0);
    max.push(hi || 0);
  }
  return { min, max };
};

/** Z-up mm -> Y-up (x, z, -y), unscaled. */
const toYUp = ([x, y, z]: Vec3): Vec3 => [x, z, -y];

/** Node and mesh name: the design title if one is given, otherwise the primitive. */
const designName = (title: string | undefined, primitive: Primitive) =>
  title && title.trim() ? title : primitive;

type Packed = { primitive: Primitive; doc: GltfDocument; bin: Uint8Array };

/** Document and binary buffer (4-byte padded) for the design's primitive, before encoding. */
export const packGltf = (cad: CadSummary, title?: string): Packed => {
  const mesh = meshFromCadSummary(cad);

  // Positions in metres, Y-up; normals rotated the same way.
  const corners = mesh.triangles.map((t) => ({
    normal: toYUp(t.normal),
    positions: t.vertices.map((v) => toYUp(v).map((c) => c / MM_PER_METRE) as Vec3),
  }));

  // Centre on x/z and stand on y = 0.
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const c of corners) {
    for (const p of c.positions) {
      for (let k = 0; k < 3; k += 1) {
        lo[k] = Math.min(lo[k], p[k]);
        hi[k] = Math.max(hi[k], p[k]);
      }
    }
  }
  const shift: Vec3 = [-(lo[0] + hi[0]) / 2, -lo[1], -(lo[2] + hi[2]) / 2];

  // Deduplicate vertices on their float32 position + normal.
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const seen = new Map<string, number>();
  for (const c of corners) {
    const n = c.normal.map(f32);
    for (const p of c.positions) {
      const q = [f32(p[0] + shift[0]), f32(p[1] + shift[1]), f32(p[2] + shift[2])];
      const key = `${q.join(",")}|${n.join(",")}`;
      let index = seen.get(key);
      if (index === undefined) {
        index = positions.length / 3;
        seen.set(key, index);
        positions.push(...q);
        normals.push(...n);
      }
      indices.push(index);
    }
  }

  const vertexCount = positions.length / 3;
  const positionBounds = bounds(positions, 3);
  const normalBounds = bounds(normals, 3);
  const indexBounds = bounds(indices, 1);

  // Layout: POSITION | NORMAL | indices, each view 4-byte aligned, buffer padded to 4.
  const useShort = vertexCount < 0xffff;
  const indexBytes = useShort ? 2 : 4;
  const positionOffset = 0;
  const positionLength = vertexCount * 12;
  const normalOffset = align4(positionOffset + positionLength);
  const normalLength = vertexCount * 12;
  const indexOffset = align4(normalOffset + normalLength);
  const indexLength = indices.length * indexBytes;
  const byteLength = align4(indexOffset + indexLength);

  const bin = new Uint8Array(byteLength);
  const view = new DataView(bin.buffer);
  positions.forEach((v, i) => view.setFloat32(positionOffset + i * 4, v, true));
  normals.forEach((v, i) => view.setFloat32(normalOffset + i * 4, v, true));
  indices.forEach((v, i) =>
    useShort
      ? view.setUint16(indexOffset + i * 2, v, true)
      : view.setUint32(indexOffset + i * 4, v, true)
  );

  const doc: GltfDocument = {
    asset: { version: "2.0", generator: "Forge desktop CAD export" },
    scene: 0,
    scenes: [{ name: "Design", nodes: [0] }],
    nodes: [{ name: designName(title, mesh.primitive), mesh: 0 }],
    meshes: [
      {
        name: designName(title, mesh.primitive),
        primitives: [
          { attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0, mode: TRIANGLES },
        ],
      },
    ],
    materials: [
      {
        name: "Default",
        pbrMetallicRoughness: {
          baseColorFactor: [0.72, 0.75, 0.78, 1],
          metallicFactor: 0,
          roughnessFactor: 0.6,
        },
      },
    ],
    accessors: [
      { bufferView: 0, byteOffset: 0, componentType: FLOAT, count: vertexCount, type: "VEC3", ...positionBounds },
      { bufferView: 1, byteOffset: 0, componentType: FLOAT, count: vertexCount, type: "VEC3", ...normalBounds },
      {
        bufferView: 2,
        byteOffset: 0,
        componentType: useShort ? UNSIGNED_SHORT : UNSIGNED_INT,
        count: indices.length,
        type: "SCALAR",
        ...indexBounds,
      },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: positionOffset, byteLength: positionLength, target: ARRAY_BUFFER },
      { buffer: 0, byteOffset: normalOffset, byteLength: normalLength, target: ARRAY_BUFFER },
      { buffer: 0, byteOffset: indexOffset, byteLength: indexLength, target: ELEMENT_ARRAY_BUFFER },
    ],
    buffers: [{ byteLength }],
  };

  return { primitive: mesh.primitive, doc, bin };
};

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Standard base64 with padding (RFC 4648), in plain TypeScript so it also runs in the browser. */
const toBase64 = (bytes: Uint8Array): string => {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += BASE64_ALPHABET[(n >> 18) & 63] + BASE64_ALPHABET[(n >> 12) & 63];
    out += i + 1 < bytes.length ? BASE64_ALPHABET[(n >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? BASE64_ALPHABET[n & 63] : "=";
  }
  return out;
};

/** `.gltf` text: the document with the buffer embedded as a base64 data URI. */
export const encodeGltf = (doc: GltfDocument, bin: Uint8Array): string => {
  const base64 = toBase64(bin);
  const withUri: GltfDocument = {
    ...doc,
    buffers: [{ ...doc.buffers[0], uri: `${DATA_URI_PREFIX}${base64}` }],
  };
  return JSON.stringify(withUri);
};

/** `.glb` bytes: 12-byte header, JSON chunk (space-padded), BIN chunk (`bin`, already 4-byte padded). */
export const encodeGlb = (doc: GltfDocument, bin: Uint8Array): Uint8Array => {
  const jsonRaw = new TextEncoder().encode(JSON.stringify(doc));
  const jsonLength = align4(jsonRaw.byteLength);
  const binLength = bin.byteLength;
  const total = GLB_HEADER_BYTES + CHUNK_HEADER_BYTES + jsonLength + CHUNK_HEADER_BYTES + binLength;

  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, GLB_MAGIC, true);
  view.setUint32(4, GLB_VERSION, true);
  view.setUint32(8, total, true);

  view.setUint32(12, jsonLength, true);
  view.setUint32(16, CHUNK_JSON, true);
  out.set(jsonRaw, 20);
  out.fill(0x20, 20 + jsonRaw.byteLength, 20 + jsonLength);

  const binHeader = 20 + jsonLength;
  view.setUint32(binHeader, binLength, true);
  view.setUint32(binHeader + 4, CHUNK_BIN, true);
  out.set(bin, binHeader + 8);
  return out;
};

/** `.gltf` text for the design's primitive, buffer embedded as a base64 data URI; `title` names the node and mesh. */
export const buildGltf = (cad: CadSummary, title?: string): string => {
  const { doc, bin } = packGltf(cad, title);
  return encodeGltf(doc, bin);
};

/** `.glb` bytes for the design's primitive; `title` names the node and mesh. */
export const buildGlb = (cad: CadSummary, title?: string): Uint8Array => {
  const { doc, bin } = packGltf(cad, title);
  return encodeGlb(doc, bin);
};
