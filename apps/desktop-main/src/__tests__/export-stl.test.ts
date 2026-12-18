import {
  buildBoxStl,
  buildCylinderStl,
  buildPrimitiveStl,
  buildSphereStl,
} from "../exports/stl.js";
import { meshFromCadSummary, type Vec3 } from "../exports/mesh.js";

type ParsedFacet = { normal: Vec3; vertices: Vec3[] };
type ParsedStl = { name: string; facets: ParsedFacet[] };

const NUM = "(-?\\d+(?:\\.\\d+)?(?:[eE][-+]?\\d+)?)";
const NORMAL_RE = new RegExp(`^facet normal ${NUM} ${NUM} ${NUM}$`);
const VERTEX_RE = new RegExp(`^vertex ${NUM} ${NUM} ${NUM}$`);

/** Strict reader for ASCII STL: throws on anything it does not expect. */
const parseAsciiStl = (text: string): ParsedStl => {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const open = /^solid(?: (.*))?$/.exec(lines[0] ?? "");
  if (!open) throw new Error(`missing 'solid' header, got: ${lines[0]}`);
  const name = open[1] ?? "";
  const close = lines[lines.length - 1];
  if (close !== `endsolid${name ? ` ${name}` : ""}`) {
    throw new Error(`missing matching 'endsolid', got: ${close}`);
  }
  const facets: ParsedFacet[] = [];
  let i = 1;
  while (i < lines.length - 1) {
    const n = NORMAL_RE.exec(lines[i]);
    if (!n) throw new Error(`line ${i}: expected 'facet normal', got: ${lines[i]}`);
    i += 1;
    if (lines[i] !== "outer loop") throw new Error(`line ${i}: expected 'outer loop'`);
    i += 1;
    const vertices: Vec3[] = [];
    while (lines[i] !== "endloop") {
      const v = VERTEX_RE.exec(lines[i]);
      if (!v) throw new Error(`line ${i}: expected 'vertex', got: ${lines[i]}`);
      vertices.push([Number(v[1]), Number(v[2]), Number(v[3])]);
      i += 1;
    }
    i += 1;
    if (lines[i] !== "endfacet") throw new Error(`line ${i}: expected 'endfacet'`);
    i += 1;
    facets.push({ normal: [Number(n[1]), Number(n[2]), Number(n[3])], vertices });
  }
  return { name, facets };
};

const extents = (facets: ParsedFacet[]): Vec3 => {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const f of facets) {
    for (const v of f.vertices) {
      for (let k = 0; k < 3; k += 1) {
        min[k] = Math.min(min[k], v[k]);
        max[k] = Math.max(max[k], v[k]);
      }
    }
  }
  return [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
};

const boundsCenter = (facets: ParsedFacet[]): Vec3 => {
  const all = facets.flatMap((f) => f.vertices);
  const mid = (k: 0 | 1 | 2) =>
    (Math.min(...all.map((v) => v[k])) + Math.max(...all.map((v) => v[k]))) / 2;
  return [mid(0), mid(1), mid(2)];
};

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const expectValidStl = (stl: string, expectedExtents: Vec3) => {
  expect(stl.startsWith("solid ")).toBe(true);
  expect(stl.trimEnd().split("\n").pop()).toMatch(/^endsolid /);

  const parsed = parseAsciiStl(stl);
  expect(parsed.facets.length).toBeGreaterThan(0);

  const center = boundsCenter(parsed.facets);
  for (const facet of parsed.facets) {
    expect(facet.vertices).toHaveLength(3);
    const [nx, ny, nz] = facet.normal;
    expect(Math.hypot(nx, ny, nz)).toBeCloseTo(1, 4);
    // The stated normal must agree with the right-hand winding of the vertices.
    const [a, b, c] = facet.vertices;
    expect(dot(cross(sub(b, a), sub(c, a)), facet.normal)).toBeGreaterThan(0);
    // Every primitive is convex, so each facet must face away from the centre.
    expect(dot(facet.normal, sub(a, center))).toBeGreaterThan(0);
  }

  const [ex, ey, ez] = extents(parsed.facets);
  expect(ex).toBeCloseTo(expectedExtents[0], 3);
  expect(ey).toBeCloseTo(expectedExtents[1], 3);
  expect(ez).toBeCloseTo(expectedExtents[2], 3);
};

// Extents are [x, y, z] = [width, depth, height] in mm.
const dims = { width: 120, height: 50, depth: 80 };

describe("ASCII STL export reads back as valid geometry", () => {
  const cases: Array<{ label: string; build: () => string; extents: Vec3 }> = [
    { label: "buildPrimitiveStl box", build: () => buildPrimitiveStl("box", dims), extents: [120, 80, 50] },
    // plate thickness = max(6, round(50 * 0.15)) = 8
    { label: "buildPrimitiveStl plate", build: () => buildPrimitiveStl("plate", dims), extents: [120, 80, 8] },
    // diameter = min(width, depth) = 80
    { label: "buildPrimitiveStl cylinder", build: () => buildPrimitiveStl("cylinder", dims), extents: [80, 80, 50] },
    // diameter = min(width, height, depth) = 50
    { label: "buildPrimitiveStl sphere", build: () => buildPrimitiveStl("sphere", dims), extents: [50, 50, 50] },
    { label: "unknown primitive falls back to box", build: () => buildPrimitiveStl("torus", dims), extents: [120, 80, 50] },
    { label: "buildBoxStl", build: () => buildBoxStl({ width: 30, height: 20, depth: 10 }), extents: [30, 10, 20] },
    { label: "buildCylinderStl", build: () => buildCylinderStl({ width: 40, height: 70, depth: 40 }), extents: [40, 40, 70] },
    { label: "buildSphereStl", build: () => buildSphereStl({ width: 64, height: 64, depth: 64 }), extents: [64, 64, 64] },
    // radius and height clamp to 10 mm minimums
    { label: "tiny cylinder clamps", build: () => buildCylinderStl({ width: 4, height: 3, depth: 4 }), extents: [20, 20, 10] },
    { label: "tiny sphere clamps", build: () => buildSphereStl({ width: 4, height: 4, depth: 4 }), extents: [20, 20, 20] },
  ];

  it.each(cases)("$label", ({ build, extents: expected }) => {
    expectValidStl(build(), expected);
  });
});

describe("meshFromCadSummary", () => {
  it.each([
    ["box", [120, 80, 50]],
    ["plate", [120, 80, 8]],
    ["cylinder", [80, 80, 50]],
    ["sphere", [50, 50, 50]],
  ] as const)("builds a %s mesh with unit normals and mm extents", (primitive, expected) => {
    const mesh = meshFromCadSummary({
      summary: "",
      outputs: [],
      primitive,
      dimensions: { ...dims, unit: "mm" },
    });
    for (const t of mesh.triangles) {
      expect(Math.hypot(...t.normal)).toBeCloseTo(1, 9);
    }
    const [ex, ey, ez] = extents(mesh.triangles);
    expect(ex).toBeCloseTo(expected[0], 6);
    expect(ey).toBeCloseTo(expected[1], 6);
    expect(ez).toBeCloseTo(expected[2], 6);
  });

  it("converts centimetre dimensions to mm", () => {
    const mesh = meshFromCadSummary({
      summary: "",
      outputs: [],
      primitive: "box",
      dimensions: { width: 12, height: 5, depth: 8, unit: "cm" },
    });
    const [ex, ey, ez] = extents(mesh.triangles);
    expect([ex, ey, ez]).toEqual([120, 80, 50]);
  });

  it("defaults to a box with fallback mm dimensions when the summary has none", () => {
    const mesh = meshFromCadSummary({ summary: "", outputs: [] });
    expect(mesh.primitive).toBe("box");
    expect(extents(mesh.triangles)).toEqual([100, 40, 60]);
  });
});
