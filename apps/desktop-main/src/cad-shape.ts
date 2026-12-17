// What shape and size a quick CAD primitive should be, read from the idea's
// own words. cad-engine.ts and pipeline.ts each had a copy; these are the
// pipeline's, which also accept a missing idea (box, default size), so
// cad-engine's calls, which always pass one, behave exactly as before.

import type { ParsedIdeaInput } from "./db.js";

export const inferPrimitive = (parsed: ParsedIdeaInput | null) => {
  if (!parsed) {
    return "box";
  }
  const text = [parsed.title, parsed.summary, ...(parsed.constraints ?? [])]
    .join(" ")
    .toLowerCase();
  if (/(cylinder|tube|pipe|bottle|rod|column)/.test(text)) {
    return "cylinder";
  }
  if (/(sphere|ball|dome|orb|bubble)/.test(text)) {
    return "sphere";
  }
  if (/(panel|plate|sheet|screen|slab)/.test(text)) {
    return "plate";
  }
  return "box";
};

export const parseDimensions = (parsed: ParsedIdeaInput | null) => {
  const fallback = { width: 100, height: 60, depth: 40, unit: "mm" };
  if (!parsed) {
    return fallback;
  }
  const text = [parsed.summary, ...(parsed.constraints ?? [])].join(" ");
  const regex = /(\d+(?:\.\d+)?)\s*(mm|cm|m)/gi;
  const values: number[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) {
    const raw = Number.parseFloat(match[1]);
    const unit = match[2].toLowerCase();
    if (Number.isNaN(raw)) {
      continue;
    }
    const scale = unit === "m" ? 1000 : unit === "cm" ? 10 : 1;
    values.push(raw * scale);
  }
  if (values.length === 0) {
    return fallback;
  }
  const clamp = (value: number) =>
    Math.max(20, Math.min(500, Math.round(value)));
  if (values.length === 1) {
    const size = clamp(values[0]);
    return { width: size, height: size, depth: size, unit: "mm" };
  }
  if (values.length === 2) {
    const width = clamp(values[0]);
    const height = clamp(values[1]);
    const depth = clamp((width + height) / 2);
    return { width, height, depth, unit: "mm" };
  }
  return {
    width: clamp(values[0]),
    height: clamp(values[1]),
    depth: clamp(values[2]),
    unit: "mm",
  };
};
