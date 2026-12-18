/**
 * Where the CAD export buttons appear in ReportViewer, and how report media of
 * the new kinds is shown. The renderer has no DOM test setup, so the markup is
 * checked from source (typecheck covers the props and types); the mesh-viewer
 * rule is a plain function and is run directly.
 */
import fs from "node:fs";
import path from "node:path";
const repo = path.resolve(__dirname, "../../../..");
// Loaded at run time: desktop-main compiles with rootDir "src", so a static
// import of a renderer file would break its build. ts-jest transpiles it.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { canOpenInMeshViewer } = require(path.join(repo, "apps/desktop-renderer/src/features/report/media.ts")) as {
  canOpenInMeshViewer: (filePath: string) => boolean;
};
const read = (rel: string) => fs.readFileSync(path.join(repo, rel), "utf8");

const viewer = read("apps/desktop-renderer/src/features/report/ReportViewer.tsx");
const buttons = read("apps/desktop-renderer/src/features/report/CadExportButtons.tsx");
const projectDetails = read("apps/desktop-renderer/src/features/projects/ProjectDetails.tsx");
const analysisProgress = read("apps/desktop-renderer/src/features/analysis/AnalysisProgress.tsx");
const types = read("apps/desktop-renderer/src/global.d.ts");
const dbSource = read("apps/desktop-main/src/db.ts");

const METHODS = ["exportGltf", "exportBlueprintSvg", "exportBlueprintPdf", "exportAnimation"] as const;

const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

/** The one rendering of the shared export buttons, as used in a given region. */
const RENDER = /<CadExportButtons\s+busy=\{cadExportBusy\}\s+onExport=\{handleCadExport\}\s*\/>/g;

describe("CAD export buttons: one shared component, shown in two places", () => {
  it.each(METHODS)("the shared component has one button for %s, disabled while any export runs", (method) => {
    const at = buttons.indexOf(`onClick={() => onExport("${method}"`);
    expect(at).toBeGreaterThan(-1);
    const button = buttons.slice(buttons.lastIndexOf("<button", at), buttons.indexOf("</button>", at));
    expect(button).toContain("disabled={busy !== null}");
    expect(button).toContain(`busy === "${method}" ? "Exporting..."`);
    expect(count(buttons, `onExport("${method}"`)).toBe(1);
  });

  it("ReportViewer has no second copy of the buttons or the export handler", () => {
    for (const method of METHODS) expect(viewer).not.toContain(`handleCadExport("${method}"`);
    expect(count(viewer, "const handleCadExport")).toBe(1);
    expect(viewer).toMatch(/import \{ CadExportButtons, CadExportNote \} from "\.\/CadExportButtons";/);
  });

  it("the 3D generation panel renders the shared buttons and the result note", () => {
    /*
 * The 3D generation panel became a labelled <Details> fold, so its heading is
 * no longer an <h3>. The slice is the same panel, found by the fold's label.
 */
const panel = viewer.slice(
  viewer.indexOf('label="3D generation"'),
  viewer.indexOf('activeTab === "scorecard"')
);
expect(panel).not.toBe("");
    expect(panel.match(RENDER)).toHaveLength(1);
    expect(panel).toMatch(/<CadExportNote message=\{cadExportMessage\} \/>/);
  });

  it("the Media tab renders the shared buttons right after 'Export STL', with the result note", () => {
    const stl = viewer.indexOf('{exportingStl ? "Exporting..." : "Export STL"}');
    expect(stl).toBeGreaterThan(-1);
    const afterStl = viewer.slice(viewer.indexOf("</button>", stl) + "</button>".length);
    // the next element after the Export STL button is the shared button group
    expect(afterStl).toMatch(/^\s*<CadExportButtons\s+busy=\{cadExportBusy\}\s+onExport=\{handleCadExport\}\s*\/>/);
    const mediaPanel = viewer.slice(viewer.lastIndexOf('activeTab === "media"', stl), viewer.indexOf("report__media-grid", stl));
    expect(mediaPanel).toMatch(/<CadExportNote message=\{cadExportMessage\} \/>/);
  });

  it("a successful export reloads the Media tab's list before showing the saved paths", () => {
    const handler = viewer.slice(viewer.indexOf("const handleCadExport"), viewer.indexOf("const handleCadExport") + 1500);
    const tryBlock = handler.slice(handler.indexOf("try {"), handler.indexOf("} catch (error)"));
    const reload = tryBlock.indexOf("await reloadMedia(report.jobId);");
    expect(reload).toBeGreaterThan(-1);
    expect(reload).toBeLessThan(tryBlock.indexOf('tone: "success"'));
    // the Refresh button uses the same reload
    const refresh = viewer.slice(viewer.indexOf("const handleRefreshMedia"), viewer.indexOf("const handleGenerateBlueprint"));
    expect(refresh).toContain("await reloadMedia(report.jobId);");
    const reloadFn = viewer.slice(viewer.indexOf("const reloadMedia"), viewer.indexOf("const handleRefreshMedia"));
    expect(reloadFn).toContain("window.forge.listReportMedia(jobId)");
    expect(reloadFn).toContain("setMedia(");
  });

  it("the buttons are rendered exactly twice in ReportViewer", () => {
    expect(viewer.match(RENDER)).toHaveLength(2);
  });
});

describe("report media kind 'document' (blueprint PDF) and model media the viewer can open", () => {
  it("db.ts defines the media kind union once and uses it for records and rows", () => {
    expect(dbSource).toContain('export type ReportMediaKind = "image" | "video" | "model" | "document";');
    expect(dbSource).not.toContain('kind: "image" | "video" | "model";');
    expect(count(dbSource, "kind: ReportMediaKind;")).toBeGreaterThanOrEqual(3);
  });

  it("the renderer's media types accept 'document'", () => {
    expect(types).not.toMatch(/kind: "image" \| "video" \| "model";/);
    expect(count(types, 'kind: "image" | "video" | "model" | "document";')).toBe(2);
    expect(viewer).toContain('kind: "image" | "video" | "model" | "document";');
    expect(projectDetails).toContain('kind: "image" | "video" | "model" | "document";');
  });

  it("ReportViewer shows a document item as a file, not as a 3D model", () => {
    const list = viewer.slice(viewer.indexOf("report__media-grid"));
    expect(list).toMatch(/item\.kind === "document" \? \(/);
    const documentBranch = list.slice(list.indexOf('item.kind === "document" ? ('), list.indexOf(") : (", list.indexOf('item.kind === "document" ? (')));
    expect(documentBranch).not.toContain("handleOpenMeshViewer");
    expect(documentBranch).toContain("handleCopyPath(item.filePath)");
  });

  it.each([
    ["mesh.obj", true],
    ["C:\\Users\\me\\exports\\prototype-job.STL", true],
    ["/data/exports/prototype-job-42.stl", true],
    ["/data/exports/prototype-job-42.glb", false],
    ["/data/exports/prototype-job-42.gltf", false],
    ["/data/exports/blueprint.pdf", false],
    ["", false],
  ])("canOpenInMeshViewer(%j) is %s, matching media:load-model (OBJ or STL only)", (filePath, expected) => {
    expect(canOpenInMeshViewer(filePath)).toBe(expected);
  });

  it("ReportViewer only offers 'Open 3D' for models the viewer can open", () => {
    const at = viewer.indexOf("onClick={() => handleOpenMeshViewer(item.filePath, item.label)}");
    const guard = viewer.slice(viewer.lastIndexOf("canOpenInMeshViewer(item.filePath)", at), at);
    expect(guard).toMatch(/^canOpenInMeshViewer\(item\.filePath\) && \(/);
    // the Open 3D button sits inside that guard: nothing closes it in between
    expect(guard).not.toContain(")}");
    expect(guard).not.toContain("</button>");
  });

  it("ProjectDetails picks its mesh only from models the viewer can open", () => {
    expect(projectDetails).not.toMatch(/\.filter\(\(item\) => item\.kind === "model"\)/);
    expect(count(projectDetails, 'item.kind === "model" && canOpenInMeshViewer(item.filePath)')).toBe(2);
  });

  it("the progress screen does not show the build-sequence animation as a concept image", () => {
    // the progress screen's image pick lives in progress-media.ts (AnalysisProgress calls it)
    expect(analysisProgress).toContain("pickProgressMedia(media)");
    const pick = read("apps/desktop-renderer/src/features/analysis/progress-media.ts");
    const filter = pick.slice(pick.indexOf("images: imageItems.filter("), pick.indexOf("};", pick.indexOf("images: imageItems.filter(")));
    expect(filter).toContain("!/build sequence/i.test(item.label)");
    // and by running it: even outside the exports folder, a build-sequence SVG is not a concept image
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { pickProgressMedia } = require(path.join(repo, "apps/desktop-renderer/src/features/analysis/progress-media.ts")) as {
      pickProgressMedia: (items: { kind: string; label: string; filePath: string }[]) => { images: { label: string }[] };
    };
    const picked = pickProgressMedia([
      { kind: "image", label: "Build sequence animation (SVG diagram)", filePath: "/u/media/build-sequence-job.svg" },
      { kind: "image", label: "Concept render", filePath: "/u/media/concept.png" },
    ]);
    expect(picked.images.map((m) => m.label)).toEqual(["Concept render"]);
  });
});
