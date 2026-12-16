import { buildGlb, buildGltf } from "../exports/gltf.js";
import type { CadSummary } from "../db.js";

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"
const CHUNK_BIN = 0x004e4942; // "BIN\0"
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;
const FLOAT = 5126;

const COMPONENT_BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const TYPE_COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

type Accessor = {
  bufferView: number;
  byteOffset?: number;
  componentType: number;
  count: number;
  type: string;
  min?: number[];
  max?: number[];
};
type BufferView = { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; target?: number };
type GltfDoc = {
  asset: { version: string };
  scene: number;
  scenes: { nodes: number[] }[];
  nodes: { name?: string; mesh?: number }[];
  meshes: { name?: string; primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[] }[];
  materials: unknown[];
  accessors: Accessor[];
  bufferViews: BufferView[];
  buffers: { byteLength: number; uri?: string }[];
};

/** Strict GLB reader: every structural rule is asserted while reading. */
const readGlb = (glb: Uint8Array) => {
  expect(glb).toBeInstanceOf(Uint8Array);
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  expect(glb.byteLength).toBeGreaterThanOrEqual(12 + 8 + 8);

  // 12-byte header: magic, version 2, total length
  expect(view.getUint32(0, true)).toBe(GLB_MAGIC);
  expect(view.getUint32(4, true)).toBe(2);
  expect(view.getUint32(8, true)).toBe(glb.byteLength);
  expect(glb.byteLength % 4).toBe(0);

  // JSON chunk, padded with spaces to 4 bytes
  const jsonLength = view.getUint32(12, true);
  expect(view.getUint32(16, true)).toBe(CHUNK_JSON);
  expect(jsonLength % 4).toBe(0);
  const jsonStart = 20;
  const jsonBytes = glb.subarray(jsonStart, jsonStart + jsonLength);
  const jsonText = new TextDecoder().decode(jsonBytes);
  const trimmed = jsonText.replace(/ +$/, "");
  expect(jsonText.length - trimmed.length).toBeLessThan(4);
  const doc = JSON.parse(trimmed) as GltfDoc;

  // BIN chunk, padded with zeros to 4 bytes, ending exactly at the total length
  const binHeader = jsonStart + jsonLength;
  const binLength = view.getUint32(binHeader, true);
  expect(view.getUint32(binHeader + 4, true)).toBe(CHUNK_BIN);
  expect(binLength % 4).toBe(0);
  expect(binHeader + 8 + binLength).toBe(glb.byteLength);
  const bin = glb.subarray(binHeader + 8, binHeader + 8 + binLength);

  return { doc, bin };
};

const decodeDataUri = (uri: string | undefined) => {
  const prefix = "data:application/octet-stream;base64,";
  expect(uri?.startsWith(prefix)).toBe(true);
  return new Uint8Array(Buffer.from(uri!.slice(prefix.length), "base64"));
};

const readFloats = (bin: Uint8Array, doc: GltfDoc, accessorIndex: number) => {
  const accessor = doc.accessors[accessorIndex];
  const bufferView = doc.bufferViews[accessor.bufferView];
  const start = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const n = TYPE_COMPONENTS[accessor.type];
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const stride = bufferView.byteStride ?? n * 4;
  const out: number[][] = [];
  for (let i = 0; i < accessor.count; i += 1) {
    const row: number[] = [];
    for (let k = 0; k < n; k += 1) row.push(view.getFloat32(start + i * stride + k * 4, true));
    out.push(row);
  }
  return out;
};

const readIndices = (bin: Uint8Array, doc: GltfDoc, accessorIndex: number) => {
  const accessor = doc.accessors[accessorIndex];
  const bufferView = doc.bufferViews[accessor.bufferView];
  const start = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const size = COMPONENT_BYTES[accessor.componentType];
  const view = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
  const out: number[] = [];
  for (let i = 0; i < accessor.count; i += 1) {
    const at = start + i * size;
    out.push(size === 2 ? view.getUint16(at, true) : size === 4 ? view.getUint32(at, true) : view.getUint8(at));
  }
  return out;
};

type Shape = "box" | "plate" | "cylinder" | "sphere";

/**
 * Absolute vertex / index counts each primitive must export (mesh.ts geometry,
 * flat-shaded, vertices shared only where position and normal both match):
 * - box, plate: 6 faces x 4 corners = 24 vertices; 12 triangles = 36 indices
 * - cylinder (32 segments): 2 caps x (32 rim + 1 centre) + 32 side quads x 4 = 194;
 *   32 x (2 cap + 2 side) triangles = 128 = 384 indices
 * - sphere (12 x 24 UV): 24 x 10 band quads x 4 + 2 x 24 pole triangles x 3 = 1104;
 *   24 x 10 x 2 + 2 x 24 = 528 triangles = 1584 indices
 */
const EXPECTED_COUNTS: Record<Shape, { vertices: number; indices: number }> = {
  box: { vertices: 24, indices: 36 },
  plate: { vertices: 24, indices: 36 },
  cylinder: { vertices: 194, indices: 384 },
  sphere: { vertices: 1104, indices: 1584 },
};

const shapeOf = (summary: CadSummary): Shape => summary.primitive ?? "box";

/** Validate a glTF document against its binary buffer; return [x, y, z] extents in metres. */
const checkDocument = (doc: GltfDoc, bin: Uint8Array, shape: Shape) => {
  expect(doc.asset.version).toBe("2.0");
  expect(doc.scenes).toHaveLength(1);
  expect(doc.scene).toBe(0);
  expect(doc.nodes).toHaveLength(1);
  expect(doc.scenes[0].nodes).toEqual([0]);
  expect(doc.meshes).toHaveLength(1);
  expect(doc.nodes[0].mesh).toBe(0);
  expect(doc.materials.length).toBeGreaterThanOrEqual(1);

  const [primitive] = doc.meshes[0].primitives;
  expect(doc.meshes[0].primitives).toHaveLength(1);
  expect(primitive.mode ?? 4).toBe(4); // TRIANGLES
  expect(typeof primitive.attributes.POSITION).toBe("number");
  expect(typeof primitive.attributes.NORMAL).toBe("number");
  expect(typeof primitive.indices).toBe("number");
  expect(doc.materials[primitive.material!]).toBeDefined();

  // buffer.byteLength matches the binary payload
  expect(doc.buffers).toHaveLength(1);
  expect(doc.buffers[0].byteLength).toBe(bin.byteLength);

  // every bufferView stays inside the buffer
  for (const bv of doc.bufferViews) {
    const offset = bv.byteOffset ?? 0;
    expect(bv.buffer).toBe(0);
    expect(offset % 4).toBe(0);
    expect(bv.byteLength).toBeGreaterThan(0);
    expect(offset + bv.byteLength).toBeLessThanOrEqual(doc.buffers[0].byteLength);
  }

  // every accessor stays inside its bufferView (and so inside the buffer)
  for (const acc of doc.accessors) {
    const bv = doc.bufferViews[acc.bufferView];
    expect(bv).toBeDefined();
    const componentSize = COMPONENT_BYTES[acc.componentType];
    const components = TYPE_COMPONENTS[acc.type];
    expect(componentSize).toBeDefined();
    expect(components).toBeDefined();
    const elementSize = componentSize * components;
    const stride = bv.byteStride ?? elementSize;
    const offset = acc.byteOffset ?? 0;
    expect(offset % componentSize).toBe(0);
    expect(acc.count).toBeGreaterThan(0);
    expect(offset + stride * (acc.count - 1) + elementSize).toBeLessThanOrEqual(bv.byteLength);
  }

  const position = doc.accessors[primitive.attributes.POSITION];
  const normal = doc.accessors[primitive.attributes.NORMAL];
  const indices = doc.accessors[primitive.indices!];
  expect(position.componentType).toBe(FLOAT);
  expect(position.type).toBe("VEC3");
  expect(normal.componentType).toBe(FLOAT);
  expect(normal.type).toBe("VEC3");
  expect(normal.count).toBe(position.count);
  expect(indices.type).toBe("SCALAR");
  expect([5121, 5123, 5125]).toContain(indices.componentType);
  expect(indices.count % 3).toBe(0);

  // absolute counts for this primitive, and views sized exactly to their accessors
  expect(position.count).toBe(EXPECTED_COUNTS[shape].vertices);
  expect(normal.count).toBe(EXPECTED_COUNTS[shape].vertices);
  expect(indices.count).toBe(EXPECTED_COUNTS[shape].indices);
  expect(doc.bufferViews[position.bufferView].byteLength).toBe(position.count * 3 * 4);
  expect(doc.bufferViews[normal.bufferView].byteLength).toBe(normal.count * 3 * 4);
  expect(doc.bufferViews[indices.bufferView].byteLength).toBe(
    indices.count * COMPONENT_BYTES[indices.componentType]
  );
  expect(doc.bufferViews[position.bufferView].target).toBe(ARRAY_BUFFER);
  expect(doc.bufferViews[normal.bufferView].target).toBe(ARRAY_BUFFER);
  expect(doc.bufferViews[indices.bufferView].target).toBe(ELEMENT_ARRAY_BUFFER);

  // POSITION min/max are present and are the true bounds of the stored floats
  const positions = readFloats(bin, doc, primitive.attributes.POSITION);
  const actualMin = [0, 1, 2].map((k) => Math.min(...positions.map((p) => p[k])));
  const actualMax = [0, 1, 2].map((k) => Math.max(...positions.map((p) => p[k])));
  expect(position.min).toEqual(actualMin);
  expect(position.max).toEqual(actualMax);

  const normals = readFloats(bin, doc, primitive.attributes.NORMAL);
  for (const n of normals) {
    expect(Math.hypot(n[0], n[1], n[2])).toBeCloseTo(1, 5);
  }
  const indexValues = readIndices(bin, doc, primitive.indices!);
  for (const i of indexValues) {
    expect(i).toBeLessThan(position.count);
  }

  // every triangle's right-hand winding agrees with the NORMAL stored at each of its corners
  for (let t = 0; t < indexValues.length; t += 3) {
    const [ia, ib, ic] = indexValues.slice(t, t + 3);
    const [a, b, c] = [positions[ia], positions[ib], positions[ic]];
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const face = [
      ab[1] * ac[2] - ab[2] * ac[1],
      ab[2] * ac[0] - ab[0] * ac[2],
      ab[0] * ac[1] - ab[1] * ac[0],
    ];
    for (const corner of [ia, ib, ic]) {
      const n = normals[corner];
      expect(face[0] * n[0] + face[1] * n[1] + face[2] * n[2]).toBeGreaterThan(0);
    }
  }

  // NORMAL and indices min/max are present and are the true bounds of the stored values
  expect(normal.min).toEqual([0, 1, 2].map((k) => Math.min(...normals.map((n) => n[k]))));
  expect(normal.max).toEqual([0, 1, 2].map((k) => Math.max(...normals.map((n) => n[k]))));
  const indexAccessor = doc.accessors[primitive.indices!];
  expect(indexAccessor.min).toEqual([Math.min(...indexValues)]);
  expect(indexAccessor.max).toEqual([Math.max(...indexValues)]);

  // model sits on the ground (y = 0) and is centred on x/z
  expect(position.min![1]).toBeCloseTo(0, 6);
  expect(position.min![0] + position.max![0]).toBeCloseTo(0, 6);
  expect(position.min![2] + position.max![2]).toBeCloseTo(0, 6);

  return [0, 1, 2].map((k) => position.max![k] - position.min![k]);
};

const cad = (
  primitive: CadSummary["primitive"],
  dimensions?: CadSummary["dimensions"]
): CadSummary => ({ summary: "", outputs: [], primitive, dimensions });

const dims = { width: 120, height: 50, depth: 80, unit: "mm" };

// glTF is metres and Y-up: extents are [width, height, depth] / 1000.
const cases: Array<{ label: string; cad: CadSummary; extentsM: [number, number, number] }> = [
  { label: "box", cad: cad("box", dims), extentsM: [0.12, 0.05, 0.08] },
  // plate thickness = max(6, round(50 * 0.15)) = 8 mm
  { label: "plate", cad: cad("plate", dims), extentsM: [0.12, 0.008, 0.08] },
  // diameter = min(width, depth) = 80 mm
  { label: "cylinder", cad: cad("cylinder", dims), extentsM: [0.08, 0.05, 0.08] },
  // diameter = min(width, height, depth) = 50 mm
  { label: "sphere", cad: cad("sphere", dims), extentsM: [0.05, 0.05, 0.05] },
  {
    label: "box in cm",
    cad: cad("box", { width: 30, height: 2.5, depth: 10, unit: "cm" }),
    extentsM: [0.3, 0.025, 0.1],
  },
  // no primitive / dimensions: box with the exporter fallback 100 x 60 x 40 mm
  { label: "fallback box", cad: cad(undefined, undefined), extentsM: [0.1, 0.06, 0.04] },
];

describe("GLB export reads back as a valid glTF 2.0 binary", () => {
  it.each(cases)("$label", ({ cad: summary, extentsM }) => {
    const { doc, bin } = readGlb(buildGlb(summary));
    expect(doc.buffers[0].uri).toBeUndefined();
    const extents = checkDocument(doc, bin, shapeOf(summary));
    for (let k = 0; k < 3; k += 1) expect(extents[k]).toBeCloseTo(extentsM[k], 6);
  });
});

describe(".gltf export reads back and agrees with the GLB", () => {
  it.each(cases)("$label", ({ cad: summary, extentsM }) => {
    const text = buildGltf(summary);
    expect(typeof text).toBe("string");
    const doc = JSON.parse(text) as GltfDoc;
    const bytes = decodeDataUri(doc.buffers[0].uri);
    const extents = checkDocument(doc, bytes, shapeOf(summary));
    for (let k = 0; k < 3; k += 1) expect(extents[k]).toBeCloseTo(extentsM[k], 6);

    // the data URI decodes to exactly the GLB BIN chunk, and the JSON otherwise matches
    const glb = readGlb(buildGlb(summary));
    expect(Buffer.from(bytes).equals(Buffer.from(glb.bin))).toBe(true);
    const { uri: _uri, ...gltfBuffer } = doc.buffers[0];
    expect({ ...doc, buffers: [gltfBuffer] }).toEqual(glb.doc);
  });
});

describe("node and mesh are named from the design title", () => {
  const names = (summary: CadSummary, title?: string) => {
    const glb = readGlb(buildGlb(summary, title));
    checkDocument(glb.doc, glb.bin, shapeOf(summary));
    const gltf = JSON.parse(buildGltf(summary, title)) as GltfDoc;
    checkDocument(gltf, decodeDataUri(gltf.buffers[0].uri), shapeOf(summary));
    return {
      glb: [glb.doc.nodes[0].name, glb.doc.meshes[0].name],
      gltf: [gltf.nodes[0].name, gltf.meshes[0].name],
    };
  };

  it.each([
    ["box", "Bike Rack Bracket"],
    ["plate", "Solar Panel Mount"],
    ["cylinder", "Water Bottle"],
    // non-ASCII: the GLB JSON chunk length must count UTF-8 bytes, not characters
    ["sphere", "Löffel-Kugel — Prototyp ✓"],
  ] as const)("%s uses the title %p in .glb and .gltf", (primitive, title) => {
    const result = names(cad(primitive, dims), title);
    expect(result.glb).toEqual([title, title]);
    expect(result.gltf).toEqual([title, title]);
  });

  it.each(["box", "plate", "cylinder", "sphere"] as const)(
    "%s falls back to the primitive name without a title",
    (primitive) => {
      const result = names(cad(primitive, dims));
      expect(result.glb).toEqual([primitive, primitive]);
      expect(result.gltf).toEqual([primitive, primitive]);
    }
  );

  it("treats a blank title as missing", () => {
    const result = names(cad("cylinder", dims), "   ");
    expect(result.glb).toEqual(["cylinder", "cylinder"]);
    expect(result.gltf).toEqual(["cylinder", "cylinder"]);
  });

  it("falls back to box when the summary names no primitive", () => {
    expect(names(cad(undefined, undefined)).glb).toEqual(["box", "box"]);
  });
});
