/**
 * ASCII STL serialisation for the CAD primitives in ./mesh.ts.
 *
 * Pure: no Electron or filesystem access. Coordinates are mm, normals are unit
 * length and agree with each facet's counter-clockwise (outward) winding.
 */
import {
  buildBoxMesh,
  buildCylinderMesh,
  buildPrimitiveMesh,
  buildSphereMesh,
  type Dimensions,
  type Triangle,
} from "./mesh.js";

const SOLID_NAME = "forge";

/** Fixed-point mm with no "-0.000000". */
const fmt = (value: number) => {
  const text = value.toFixed(6);
  return /^-0\.0+$/.test(text) ? text.slice(1) : text;
};

const vertexLine = ([x, y, z]: readonly number[]) =>
  `      vertex ${fmt(x)} ${fmt(y)} ${fmt(z)}\n`;

const facetText = ({ normal, vertices: [a, b, c] }: Triangle) =>
  `  facet normal ${fmt(normal[0])} ${fmt(normal[1])} ${fmt(normal[2])}\n` +
  `    outer loop\n${vertexLine(a)}${vertexLine(b)}${vertexLine(c)}    endloop\n` +
  `  endfacet\n`;

export const meshToAsciiStl = (triangles: readonly Triangle[], name = SOLID_NAME) =>
  `solid ${name}\n${triangles.map(facetText).join("")}endsolid ${name}\n`;

export const buildBoxStl = (dims: Dimensions) => meshToAsciiStl(buildBoxMesh(dims));

export const buildCylinderStl = (dims: Dimensions) => meshToAsciiStl(buildCylinderMesh(dims));

export const buildSphereStl = (dims: Dimensions) => meshToAsciiStl(buildSphereMesh(dims));

/** STL for a primitive name; anything unrecognised is exported as a box. */
export const buildPrimitiveStl = (primitive: string, dims: Dimensions) =>
  meshToAsciiStl(buildPrimitiveMesh(primitive, dims).triangles);
