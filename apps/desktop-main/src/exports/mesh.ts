/**
 * Pure triangle meshes for the CAD primitives the report can name.
 *
 * No Electron, filesystem or database imports: everything here is a function of
 * the report's CadSummary (primitive + dimensions). All coordinates are in mm.
 * Every triangle is wound counter-clockwise seen from outside the solid, and its
 * normal is the unit vector given by that winding, so normals always point out.
 *
 * Axes: x = width, y = depth, z = height (matching the OpenSCAD `cube([w, d, h])`
 * the exporter writes alongside the STL).
 */
import type { CadSummary } from "./types.js";

export type Vec3 = [number, number, number];
export type Triangle = { normal: Vec3; vertices: [Vec3, Vec3, Vec3] };
export type Primitive = "box" | "cylinder" | "sphere" | "plate";
export type Dimensions = { width: number; height: number; depth: number };
export type Mesh = { primitive: Primitive; triangles: Triangle[] };

/** Same fallback the exporter uses when a project has no parsable dimensions. */
export const FALLBACK_DIMENSIONS_MM: Dimensions = { width: 100, height: 60, depth: 40 };

const MIN_RADIUS_MM = 10;
const MIN_CYLINDER_HEIGHT_MM = 10;
const MIN_PLATE_THICKNESS_MM = 6;
const PLATE_THICKNESS_RATIO = 0.15;
const CYLINDER_SEGMENTS = 32;
const SPHERE_LAT_SEGMENTS = 12;
const SPHERE_LON_SEGMENTS = 24;

const MM_PER_UNIT: Record<string, number> = {
  mm: 1,
  millimeter: 1,
  millimeters: 1,
  millimetre: 1,
  millimetres: 1,
  cm: 10,
  centimeter: 10,
  centimeters: 10,
  centimetre: 10,
  centimetres: 10,
  m: 1000,
  meter: 1000,
  meters: 1000,
  metre: 1000,
  metres: 1000,
  in: 25.4,
  inch: 25.4,
  inches: 25.4,
};

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];

/** A triangle with its unit normal from the winding, or null if it has no area. */
export const triangle = (a: Vec3, b: Vec3, c: Vec3): Triangle | null => {
  const n = cross(sub(b, a), sub(c, a));
  const length = Math.hypot(n[0], n[1], n[2]);
  if (!(length > 0)) {
    return null;
  }
  return { normal: [n[0] / length, n[1] / length, n[2] / length], vertices: [a, b, c] };
};

/** Push the two triangles of a quad given counter-clockwise from outside. */
const pushQuad = (out: Triangle[], p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3) => {
  for (const t of [triangle(p0, p1, p2), triangle(p0, p2, p3)]) {
    if (t) out.push(t);
  }
};

const assertPositive = (dims: Dimensions) => {
  for (const key of ["width", "height", "depth"] as const) {
    const value = dims[key];
    if (!Number.isFinite(value) || value <= 0) {
      throw new RangeError(`Mesh ${key} must be a positive number of mm, got ${value}.`);
    }
  }
};

/** Axis-aligned box from the origin to (width, depth, height). 12 triangles. */
export const buildBoxMesh = (dims: Dimensions): Triangle[] => {
  assertPositive(dims);
  const x0 = 0;
  const x1 = dims.width;
  const y0 = 0;
  const y1 = dims.depth;
  const z0 = 0;
  const z1 = dims.height;
  const out: Triangle[] = [];
  pushQuad(out, [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [x1, y0, z0]); // bottom -z
  pushQuad(out, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]); // top +z
  pushQuad(out, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]); // front -y
  pushQuad(out, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]); // back +y
  pushQuad(out, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]); // left -x
  pushQuad(out, [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]); // right +x
  return out;
};

/** Plate: the box footprint with thickness max(6, round(height * 0.15)) mm. */
export const plateThickness = (height: number) =>
  Math.max(MIN_PLATE_THICKNESS_MM, Math.round(height * PLATE_THICKNESS_RATIO));

export const buildPlateMesh = (dims: Dimensions): Triangle[] => {
  assertPositive(dims);
  return buildBoxMesh({ width: dims.width, depth: dims.depth, height: plateThickness(dims.height) });
};

/** Cylinder radius: half the smaller footprint side, at least 10 mm. */
export const cylinderRadius = (dims: Dimensions) =>
  Math.max(MIN_RADIUS_MM, Math.min(dims.width, dims.depth) / 2);
export const cylinderHeight = (dims: Dimensions) => Math.max(MIN_CYLINDER_HEIGHT_MM, dims.height);

/** Cylinder on the z axis, centred on x/y = 0, from z = 0 to its height. */
export const buildCylinderMesh = (dims: Dimensions): Triangle[] => {
  assertPositive(dims);
  const radius = cylinderRadius(dims);
  const height = cylinderHeight(dims);
  const ring = Array.from({ length: CYLINDER_SEGMENTS }, (_, i): [number, number] => {
    const angle = (i / CYLINDER_SEGMENTS) * Math.PI * 2;
    return [radius * Math.cos(angle), radius * Math.sin(angle)];
  });
  const out: Triangle[] = [];
  for (let i = 0; i < CYLINDER_SEGMENTS; i += 1) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[(i + 1) % CYLINDER_SEGMENTS];
    const bottom = triangle([0, 0, 0], [x2, y2, 0], [x1, y1, 0]);
    const top = triangle([0, 0, height], [x1, y1, height], [x2, y2, height]);
    if (bottom) out.push(bottom);
    if (top) out.push(top);
    pushQuad(out, [x1, y1, 0], [x2, y2, 0], [x2, y2, height], [x1, y1, height]);
  }
  return out;
};

/** Sphere radius: half the smallest dimension, at least 10 mm. */
export const sphereRadius = (dims: Dimensions) =>
  Math.max(MIN_RADIUS_MM, Math.min(dims.width, dims.height, dims.depth) / 2);

/** UV sphere centred on the origin. Pole caps are triangles, not zero-area quads. */
export const buildSphereMesh = (dims: Dimensions): Triangle[] => {
  assertPositive(dims);
  const radius = sphereRadius(dims);
  const point = (lat: number, lon: number): Vec3 => {
    // Exact zeros at the poles, so the collapsed quad halves are dropped as zero-area.
    const atPole = lat === 0 || lat === SPHERE_LAT_SEGMENTS;
    const theta = (lat / SPHERE_LAT_SEGMENTS) * Math.PI - Math.PI / 2;
    const phi = ((lon % SPHERE_LON_SEGMENTS) / SPHERE_LON_SEGMENTS) * Math.PI * 2;
    const ring = atPole ? 0 : radius * Math.cos(theta);
    const z = atPole ? (lat === 0 ? -radius : radius) : radius * Math.sin(theta);
    return [ring * Math.cos(phi), ring * Math.sin(phi), z];
  };
  const out: Triangle[] = [];
  for (let lat = 0; lat < SPHERE_LAT_SEGMENTS; lat += 1) {
    for (let lon = 0; lon < SPHERE_LON_SEGMENTS; lon += 1) {
      // east then north is counter-clockwise seen from outside
      pushQuad(out, point(lat, lon), point(lat, lon + 1), point(lat + 1, lon + 1), point(lat + 1, lon));
    }
  }
  return out;
};

export const normalizePrimitive = (primitive: string | undefined): Primitive =>
  primitive === "cylinder" || primitive === "sphere" || primitive === "plate" ? primitive : "box";

/** Mesh for a primitive name; anything unrecognised is a box, as the exporter always did. */
export const buildPrimitiveMesh = (primitive: string | undefined, dims: Dimensions): Mesh => {
  const kind = normalizePrimitive(primitive);
  const builders: Record<Primitive, (d: Dimensions) => Triangle[]> = {
    box: buildBoxMesh,
    plate: buildPlateMesh,
    cylinder: buildCylinderMesh,
    sphere: buildSphereMesh,
  };
  return { primitive: kind, triangles: builders[kind](dims) };
};

/** Convert a CadSummary's dimensions to mm; missing dimensions use the exporter fallback. */
export const dimensionsInMm = (dimensions: CadSummary["dimensions"]): Dimensions => {
  if (!dimensions) {
    return { ...FALLBACK_DIMENSIONS_MM };
  }
  const unit = (dimensions.unit ?? "mm").trim().toLowerCase() || "mm";
  const scale = MM_PER_UNIT[unit];
  if (scale === undefined) {
    throw new RangeError(`Unsupported dimension unit "${dimensions.unit}".`);
  }
  return {
    width: dimensions.width * scale,
    height: dimensions.height * scale,
    depth: dimensions.depth * scale,
  };
};

/** Mesh for a report's CAD summary: its primitive and its dimensions, in mm. */
export const meshFromCadSummary = (cad: CadSummary): Mesh =>
  buildPrimitiveMesh(cad.primitive, dimensionsInMm(cad.dimensions));
