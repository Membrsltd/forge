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
 * - The binary buffer is padded to 4 bytes and buffer.byteLength is that padded
 *   length, so it equals the GLB BIN chunk length exactly.
 */
import type { CadSummary } from "../db.js";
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
    type: "VEC3" | "SCALAR";
    min?: number[];
    max?: number[];
  }[];
  bufferViews: { buffer: number; byteOffset: number; byteLength: number; target: number }[];
  buffers: { byteLength: number; uri?: string }[];
};

const align4 = (n: number) => (n + 3) & ~3;

/** Float32 value, with -0 folded to 0 so JSON min/max round-trip exactly. */
const f32 = (v: number) => Math.fround(v) || 0;

/** Z-up mm -> Y-up (x, z, -y), unscaled. */
const toYUp = ([x, y, z]: Vec3): Vec3 => [x, z, -y];

type Packed = { primitive: Primitive; doc: GltfDocument; bin: Uint8Array };

const pack = (cad: CadSummary): Packed => {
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
  const min = [0, 1, 2].map((k) => {
    let m = Infinity;
    for (let i = k; i < positions.length; i += 3) m = Math.min(m, positions[i]);
    return m || 0;
  });
  const max = [0, 1, 2].map((k) => {
    let m = -Infinity;
    for (let i = k; i < positions.length; i += 3) m = Math.max(m, positions[i]);
    return m || 0;
  });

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
    nodes: [{ name: mesh.primitive, mesh: 0 }],
    meshes: [
      {
        name: mesh.primitive,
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
      { bufferView: 0, byteOffset: 0, componentType: FLOAT, count: vertexCount, type: "VEC3", min, max },
      { bufferView: 1, byteOffset: 0, componentType: FLOAT, count: vertexCount, type: "VEC3" },
      {
        bufferView: 2,
        byteOffset: 0,
        componentType: useShort ? UNSIGNED_SHORT : UNSIGNED_INT,
        count: indices.length,
        type: "SCALAR",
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

/** `.gltf` text for the design's primitive, buffer embedded as a base64 data URI. */
export const buildGltf = (cad: CadSummary): string => {
  const { doc, bin } = pack(cad);
  const base64 = Buffer.from(bin.buffer, bin.byteOffset, bin.byteLength).toString("base64");
  const withUri: GltfDocument = {
    ...doc,
    buffers: [{ ...doc.buffers[0], uri: `${DATA_URI_PREFIX}${base64}` }],
  };
  return JSON.stringify(withUri);
};

/** `.glb` bytes: 12-byte header, JSON chunk (space-padded), BIN chunk (zero-padded). */
export const buildGlb = (cad: CadSummary): Uint8Array => {
  const { doc, bin } = pack(cad);
  const jsonRaw = new TextEncoder().encode(JSON.stringify(doc));
  const jsonLength = align4(jsonRaw.byteLength);
  const binLength = bin.byteLength; // already a multiple of 4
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
