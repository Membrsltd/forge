import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildBuildSequenceSvg, buildTurntableGlb } from "../exports/animation.js";
import { buildBlueprintSpec, buildBlueprintSvg } from "../exports/blueprint.js";
import { buildExportFiles, pickPlan, type ExportSource } from "../exports/bundle.js";
import { buildGlb, buildGltf } from "../exports/gltf.js";
import { buildBlueprintPdf } from "../exports/pdf.js";
import { saveExportFiles } from "../export-save.js";

const source: ExportSource = {
  title: "Bike Rack Bracket",
  primitive: "box",
  dimensions: { width: 120, height: 40, depth: 80, unit: "mm" },
  materials: [
    { item: "6061-T6 aluminium plate", quantity: "1 sheet", criticality: "high" },
    { item: "M5 x 12 socket screw", quantity: "8" },
  ],
  engine: "Trellis 2",
  prototypePlan: ["Cut the plate", "Drill the holes"],
  actionPlan: ["Order parts"],
  date: "2026-12-17",
};

const cad = { primitive: "box" as const, dimensions: source.dimensions };
const spec = buildBlueprintSpec({
  title: source.title,
  dimensions: source.dimensions,
  primitive: source.primitive,
  materials: source.materials,
  engine: source.engine,
  date: source.date,
});
const text = (data: string | Uint8Array) => (typeof data === "string" ? data : Buffer.from(data).toString("latin1"));

describe("pickPlan", () => {
  it("uses prototypePlan when it has entries", () => {
    expect(pickPlan(["a", "b"], ["x"])).toEqual(["a", "b"]);
  });
  it.each([
    ["empty", []],
    ["missing", undefined],
    ["blank entries only", ["", "   "]],
  ])("falls back to actionPlan when prototypePlan is %s", (_label, prototype) => {
    expect(pickPlan(prototype as string[] | undefined, ["x", "y"])).toEqual(["x", "y"]);
  });
  it("is empty when neither plan has entries", () => {
    expect(pickPlan(undefined, undefined)).toEqual([]);
    expect(pickPlan([], [])).toEqual([]);
  });
});

describe("buildExportFiles: exactly what the export modules produce", () => {
  it("gltf: a .gltf and a .glb of the design, named after the title", () => {
    const files = buildExportFiles("gltf", source, "job-1");
    expect(files.map((f) => [f.role, f.fileName, f.mime])).toEqual([
      ["gltf", "prototype-job-1.gltf", "model/gltf+json"],
      ["glb", "prototype-job-1.glb", "model/gltf-binary"],
    ]);
    expect(files[0].data).toBe(buildGltf(cad, source.title));
    expect(Buffer.from(files[1].data as Uint8Array).equals(Buffer.from(buildGlb(cad, source.title)))).toBe(true);
  });

  it("blueprint-svg: the blueprint with the materials, engine and date", () => {
    const files = buildExportFiles("blueprint-svg", source, "job-1");
    expect(files.map((f) => [f.role, f.fileName, f.mime])).toEqual([["svg", "blueprint-job-1.svg", "image/svg+xml"]]);
    expect(files[0].data).toBe(buildBlueprintSvg(spec));
    for (const s of ["Bike Rack Bracket", "6061-T6 aluminium plate", "Trellis 2", "2026-12-17"]) expect(files[0].data).toContain(s);
  });

  it("blueprint-pdf: the vector PDF of the same spec", () => {
    const files = buildExportFiles("blueprint-pdf", source, "job-1");
    expect(files.map((f) => [f.role, f.fileName, f.mime])).toEqual([["pdf", "blueprint-job-1.pdf", "application/pdf"]]);
    expect(files[0].data).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(files[0].data as Uint8Array).equals(Buffer.from(buildBlueprintPdf(spec)))).toBe(true);
    expect(text(files[0].data).startsWith("%PDF-1.4")).toBe(true);
  });

  it("animation: the turntable GLB and the build sequence with prototypePlan as the plan", () => {
    const files = buildExportFiles("animation", source, "job-1");
    expect(files.map((f) => [f.role, f.fileName, f.mime])).toEqual([
      ["glb", "turntable-job-1.glb", "model/gltf-binary"],
      ["svg", "build-sequence-job-1.svg", "image/svg+xml"],
    ]);
    expect(Buffer.from(files[0].data as Uint8Array).equals(Buffer.from(buildTurntableGlb(cad, source.title)))).toBe(true);
    expect(files[1].data).toBe(buildBuildSequenceSvg(spec, ["Cut the plate", "Drill the holes"]));
    expect(files[1].data).not.toContain("Order parts");
  });

  it("animation: actionPlan becomes the plan when prototypePlan is empty", () => {
    const files = buildExportFiles("animation", { ...source, prototypePlan: [] }, "job-1");
    expect(files[1].data).toBe(buildBuildSequenceSvg(spec, ["Order parts"]));
    expect(files[1].data).toContain("Order parts");
  });

  it("job ids cannot escape the export folder through the file name", () => {
    for (const kind of ["gltf", "blueprint-svg", "blueprint-pdf", "animation"] as const) {
      for (const file of buildExportFiles(kind, source, "../../etc/passwd\\x")) {
        expect(file.fileName).not.toMatch(/[\\/]/);
        expect(file.fileName).not.toContain("..");
      }
    }
  });

  it("rejects an unknown export kind", () => {
    expect(() => buildExportFiles("docx" as never, source, "job-1")).toThrow(/unknown export/i);
  });
});

describe("saveExportFiles", () => {
  const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "forge-export-"));

  it("writes every file into the export folder and returns each saved path by role", () => {
    const root = tmp();
    const dir = path.join(root, "exports"); // created if missing
    const files = buildExportFiles("animation", source, "job-7");
    const saved = saveExportFiles(dir, files);
    expect(saved).toEqual({
      glbPath: path.join(dir, "turntable-job-7.glb"),
      svgPath: path.join(dir, "build-sequence-job-7.svg"),
    });
    expect(fs.readFileSync(saved.glbPath).equals(Buffer.from(files[0].data as Uint8Array))).toBe(true);
    expect(fs.readFileSync(saved.svgPath, "utf8")).toBe(files[1].data);
  });

  it("reports which file could not be saved", () => {
    const root = tmp();
    const blocker = path.join(root, "not-a-dir");
    fs.writeFileSync(blocker, "x");
    expect(() => saveExportFiles(blocker, buildExportFiles("blueprint-svg", source, "job-1"))).toThrow(
      /Could not save blueprint-job-1\.svg/
    );
  });
});
