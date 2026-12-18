/**
 * The progress screen picks its blueprint, 3D preview, infographic and concept
 * images from the job's report media. CAD exports (saved in userData/exports)
 * are recorded as media too, but must never take the place of the pipeline's
 * own artifacts there. The pick is a plain function, run here on realistic
 * media lists (newest first, as listReportMedia returns them).
 */
import fs from "node:fs";
import path from "node:path";

const repo = path.resolve(__dirname, "../../../..");
type Item = { id: string; kind: "image" | "video" | "model" | "document"; label: string; filePath: string };
type Picked = { blueprint: Item | null; preview: Item | null; infographic: Item | null; images: Item[] };
// Loaded at run time: desktop-main compiles with rootDir "src". ts-jest transpiles it.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { pickProgressMedia } = require(path.join(repo, "apps/desktop-renderer/src/features/analysis/progress-media.ts")) as {
  pickProgressMedia: (items: readonly Item[]) => Picked;
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { isCadExportFile } = require(path.join(repo, "apps/desktop-renderer/src/features/report/media.ts")) as {
  isCadExportFile: (filePath: string) => boolean;
};

const UD = "/home/u/.config/forge";
const WIN = "C:\\Users\\u\\AppData\\Roaming\\forge";
const item = (id: string, kind: Item["kind"], label: string, filePath: string): Item => ({ id, kind, label, filePath });

const pipelineBlueprint = item("bp", "image", "Simulation blueprint", `${UD}/media/blueprint-job-1-100.svg`);
const preview = item("pv", "image", "3D preview", `${UD}/media/preview-job-1-100.png`);
const infographic = item("ig", "image", "Simulation infographic", `${UD}/media/infographic-job-1.svg`);
const concept = item("c1", "image", "Concept render", `${UD}/media/concept-job-1.png`);

/** Everything the four CAD exports record, saved after the pipeline's media (so listed first). */
const exportsMedia = (root: string, sep: string): Item[] => [
  item("e1", "model", "Turntable animation (.glb)", `${root}${sep}exports${sep}turntable-job-1.glb`),
  item("e2", "image", "Build sequence animation (SVG diagram)", `${root}${sep}exports${sep}build-sequence-job-1.svg`),
  item("e3", "document", "Blueprint (PDF)", `${root}${sep}exports${sep}blueprint-job-1.pdf`),
  item("e4", "image", "Blueprint (SVG export)", `${root}${sep}exports${sep}blueprint-job-1.svg`),
  item("e5", "model", "glTF model (.gltf)", `${root}${sep}exports${sep}prototype-job-1.gltf`),
  item("e6", "model", "glTF model (.glb)", `${root}${sep}exports${sep}prototype-job-1.glb`),
];

describe("isCadExportFile", () => {
  it.each([
    [`${UD}/exports/blueprint-job-1.svg`, true],
    [`${WIN}\\exports\\blueprint-job-1.svg`, true],
    [`${UD}/media/blueprint-job-1-100.svg`, false],
    [`${UD}/media/exports-notes.svg`, false],
    [`${UD}/exports/sub/blueprint.svg`, false],
    ["", false],
  ])("%j -> %s", (filePath, expected) => {
    expect(isCadExportFile(filePath)).toBe(expected);
  });
});

describe("pickProgressMedia", () => {
  it.each([
    ["POSIX", UD, "/"],
    ["Windows", WIN, "\\"],
  ])("keeps the pipeline's own blueprint after every export (%s paths)", (_os, root, sep) => {
    const pipeline = [pipelineBlueprint, preview, infographic, concept].map((m) => ({
      ...m,
      filePath: m.filePath.replace(UD, root).replace(/\//g, sep),
    }));
    const picked = pickProgressMedia([...exportsMedia(root, sep), ...pipeline]);
    expect(picked.blueprint?.id).toBe("bp");
    expect(picked.preview?.id).toBe("pv");
    expect(picked.infographic?.id).toBe("ig");
    expect(picked.images.map((m) => m.id)).toEqual(["c1"]);
  });

  it("with only exported files there is no pipeline blueprint (so the pipeline still makes one)", () => {
    const picked = pickProgressMedia(exportsMedia(UD, "/"));
    expect(picked).toEqual({ blueprint: null, preview: null, infographic: null, images: [] });
  });

  it("picks exactly as before when there are no exports", () => {
    const newer = item("bp2", "image", "Blueprint (SVG)", `${UD}/media/blueprint-job-1-200.svg`);
    const picked = pickProgressMedia([newer, pipelineBlueprint, preview, infographic, concept]);
    expect(picked.blueprint?.id).toBe("bp2");
    expect(picked.images.map((m) => m.id)).toEqual(["c1"]);
  });

  it("AnalysisProgress uses pickProgressMedia", () => {
    const src = fs.readFileSync(path.join(repo, "apps/desktop-renderer/src/features/analysis/AnalysisProgress.tsx"), "utf8");
    expect(src).toMatch(/import \{ pickProgressMedia \} from "\.\/progress-media";/);
    expect(src).toContain("pickProgressMedia(media)");
  });
});
