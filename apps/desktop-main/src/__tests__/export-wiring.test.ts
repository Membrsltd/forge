/**
 * Wiring check for the CAD exports across processes. ipc.ts needs Electron and
 * the native SQLite module, so its handlers cannot run under Jest; this checks
 * the source of each layer instead, and `npm run typecheck` checks the types.
 */
import fs from "node:fs";
import path from "node:path";

const repo = path.resolve(__dirname, "../../../..");
const read = (rel: string) => fs.readFileSync(path.join(repo, rel), "utf8");

const ipc = read("apps/desktop-main/src/ipc.ts");
const preload = read("apps/desktop-main/src/preload.cts");
const types = read("apps/desktop-renderer/src/global.d.ts");
const shim = read("apps/desktop-renderer/src/web-shim.ts");
const viewer = read("apps/desktop-renderer/src/features/report/ReportViewer.tsx");

const EXPORTS = [
  { method: "exportGltf", channel: "cad:export-gltf", kind: "gltf" },
  { method: "exportBlueprintSvg", channel: "cad:export-blueprint-svg", kind: "blueprint-svg" },
  { method: "exportBlueprintPdf", channel: "cad:export-blueprint-pdf", kind: "blueprint-pdf" },
  { method: "exportAnimation", channel: "cad:export-animation", kind: "animation" },
] as const;

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Body of a method in an object literal: from `name:` to the next sibling at the same indent. */
const methodBody = (src: string, name: string) => {
  const m = new RegExp(`\\n(\\s+)${escape(name)}:`).exec(src);
  expect(m).not.toBeNull();
  const start = m!.index + 1;
  const rest = src.slice(start + m![0].length - 1);
  const next = new RegExp(`\\n${m![1]}[A-Za-z_]\\w*:|\\n${m![1].slice(2)}[}\\]]`).exec(rest);
  return src.slice(start, start + m![0].length - 1 + (next ? next.index : rest.length));
};

describe("main process (ipc.ts)", () => {
  it.each(EXPORTS)("handles $channel through the shared export bundle", ({ channel, kind }) => {
    expect(ipc).toContain(`ipcMain.handle(\n    "${channel}"`);
    // the handler builds this kind with buildExportFiles and saves with saveExportFiles
    const at = ipc.indexOf(`"${channel}"`);
    const handler = ipc.slice(at, ipc.indexOf("ipcMain.handle(", at + 1));
    expect(handler).toMatch(new RegExp(`exportCadFiles\\(\\s*"${escape(kind)}"`));
  });

  it("serves the export source to the web build", () => {
    expect(ipc).toContain(`"cad:export-source"`);
  });

  it("imports the builders from exports/ and keeps no private copies", () => {
    expect(ipc).toMatch(/import \{[^}]*\bbuildExportFiles\b[^}]*\} from "\.\/exports\/bundle\.js";/);
    expect(ipc).toMatch(/import \{[^}]*\bsaveExportFiles\b[^}]*\} from "\.\/export-save\.js";/);
    const exported = fs
      .readdirSync(path.join(repo, "apps/desktop-main/src/exports"))
      .filter((f) => f.endsWith(".ts"))
      .flatMap((f) => [...read(`apps/desktop-main/src/exports/${f}`).matchAll(/^export const (\w+)/gm)].map((m) => m[1]));
    expect(exported).toEqual(expect.arrayContaining(["buildGltf", "buildBlueprintPdf", "buildTurntableGlb", "buildExportFiles"]));
    for (const name of exported) expect(ipc).not.toMatch(new RegExp(`(const|function) ${name}\\b\\s*[=(]`));
  });

  it("saves the new exports in the same folder as the STL export", () => {
    const stl = ipc.slice(ipc.indexOf("const exportPrototypeStlInternal"), ipc.indexOf('"cad:generate-preview"'));
    expect(stl).toContain("cadExportDir()");
    const helper = ipc.slice(ipc.indexOf("const exportCadFiles"), ipc.indexOf("const exportCadFiles") + 800);
    expect(helper).toContain("saveExportFiles(cadExportDir(),");
  });
});

describe("export modules stay pure", () => {
  it("no Electron, Node or database imports in apps/desktop-main/src/exports", () => {
    const dir = path.join(repo, "apps/desktop-main/src/exports");
    for (const file of fs.readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
      const src = read(`apps/desktop-main/src/exports/${file}`);
      expect([file, src]).not.toEqual([file, expect.stringMatching(/from "(electron|node:[\w/]+|fs|path)"|require\(|\bBuffer\b|from "\.\.\//)]);
    }
  });
});

describe("preload, types, web build and report viewer", () => {
  it.each(EXPORTS)("preload exposes $method on $channel", ({ method, channel }) => {
    expect(methodBody(preload, method)).toContain(`ipcRenderer.invoke("${channel}", payload)`);
  });

  it.each(EXPORTS)("global.d.ts types $method", ({ method }) => {
    expect(methodBody(types, method)).toMatch(/\(payload: \{\s*projectId: string;\s*jobId: string;\s*\}\) => Promise</);
  });

  it.each(EXPORTS)("the web shim builds $kind in the browser and downloads it", ({ method, kind, channel }) => {
    const body = methodBody(shim, method);
    // named by its desktop channel, which maps to this build kind...
    expect(body).toContain(`exportInBrowser("${channel}", payload)`);
    expect(shim).toContain(`"${channel}": "${kind}",`);
    // ...but the file is not fetched from the server: the method makes no IPC call itself
    expect(body).not.toMatch(/\binvoke\(/);
    expect(shim).toMatch(/import \{[^}]*\bbuildExportFiles\b[^}]*\} from "[./]+desktop-main\/src\/exports\/bundle(\.js)?";/);
    const helper = shim.slice(shim.indexOf("const exportInBrowser"), shim.indexOf("const exportInBrowser") + 1200);
    expect(helper).toContain('invoke("cad:export-source", payload)');
    expect(helper.match(/\binvoke\(/g)).toHaveLength(1); // only the report data comes from the server
    expect(helper).toContain("buildExportFiles(");
    expect(helper).toContain("new Blob(");
  });

  it.each(EXPORTS)("the report viewer's 3D generation panel has a button calling $method", ({ method }) => {
    /*
 * The 3D generation panel became a labelled <Details> fold, so its heading is
 * no longer an <h3>. The slice is the same panel, found by the fold's label.
 */
const panel = viewer.slice(
  viewer.indexOf('label="3D generation"'),
  viewer.indexOf('activeTab === "scorecard"')
);
expect(panel).not.toBe("");
    expect(viewer).toMatch(new RegExp(`window\\.forge\\.${method}\\(`));
    const handler = viewer.slice(viewer.indexOf("const handleCadExport"), viewer.indexOf("const handleCadExport") + 1500);
    expect(handler).toContain("setCadExportBusy(");
    expect(handler).toMatch(/catch \(error\)/);
    // the panel renders the shared buttons, wired to this handler and its busy state
    expect(panel).toMatch(/<CadExportButtons busy=\{cadExportBusy\} onExport=\{handleCadExport\} \/>/);
    const shared = read("apps/desktop-renderer/src/features/report/CadExportButtons.tsx");
    expect(shared).toMatch(new RegExp(`onClick=\\{\\(\\) => onExport\\("${method}"`));
    // this button's own markup: disabled while any CAD export runs, and its own loading label
    const at = shared.indexOf(`onExport("${method}"`);
    const button = shared.slice(shared.lastIndexOf("<button", at), shared.indexOf("</button>", at));
    expect(button).toContain("disabled={busy !== null}");
    expect(button).toContain(`busy === "${method}" ? "Exporting..."`);
    expect(panel).toContain("cadExportMessage");
  });
});
