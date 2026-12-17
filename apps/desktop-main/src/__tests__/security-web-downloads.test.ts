/**
 * SR-04, unit level: the web adapter's download grants (apps/web/src/download-grants.ts).
 *
 * /api/download may serve only a file an export channel has just returned.
 * security-web.test.ts attacks the running server; this file tests the helper
 * that decides, without a server. The helper lives in apps/web, outside this
 * package's rootDir, so it is loaded at run time and its shape declared here
 * (a static import would put apps/web into desktop-main's typecheck and build).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const repoRoot = path.resolve(__dirname, "..", "..", "..", "..");
const helperPath = path.join(repoRoot, "apps", "web", "src", "download-grants.ts");

type DownloadGrants = {
  recordExport: (channel: string, result: unknown) => void;
  isGranted: (file: string) => boolean;
  size: () => number;
};
type Helper = {
  EXPORT_CHANNELS: ReadonlySet<string>;
  MAX_DOWNLOADABLE: number;
  exportedPaths: (result: unknown) => string[];
  createDownloadGrants: (options?: { max?: number }) => DownloadGrants;
};
const load = (): Helper => require(helperPath) as Helper;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-sec-web-dl-"));
const userData = path.join(tmp, "userData");
const exportsDir = path.join(userData, "exports");
const write = (file: string, text = "x") => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return file;
};
const config = write(path.join(userData, "config.json"), '{"openaiApiKey":"sk-test"}');
const db = write(path.join(userData, "forge.db"), "SQLite format 3");
const report = write(path.join(exportsDir, "report.pdf"), "%PDF");

afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("which paths an export result names (SR-04)", () => {
  it("a string result is its own path", () => {
    expect(load().exportedPaths("/a/b.pdf")).toEqual(["/a/b.pdf"]);
  });

  it("an object result gives only its string fields ending in Path", () => {
    expect(
      load().exportedPaths({ bundlePath: "/a/b.zip", stlPath: "/a/c.stl", path: "/a/d", destination: "/a/e", countPath: 3, nested: { filePath: "/a/f" } })
    ).toEqual(["/a/b.zip", "/a/c.stl"]);
  });

  it.each([[null], [undefined], [42], [true], [["/a/b.pdf"]]])("%p gives no path", (result) => {
    expect(load().exportedPaths(result)).toEqual([]);
  });
});

describe("the download grants (SR-04)", () => {
  it("are exactly the nine export channels, each one registered in ipc.ts", () => {
    const channels = [...load().EXPORT_CHANNELS].sort();
    expect(channels).toEqual(
      [
        "analysis:export-pdf",
        "cad:export-stl",
        "report:export-bundle",
        "report:export-compliance-pack",
        "report:export-exec-pdf",
        "report:export-exec-reel",
        "report:export-pitch-pack",
        "report:export-rfq-pack",
        "simulation:export-bom",
      ].sort()
    );
    const ipc = fs.readFileSync(path.join(repoRoot, "apps", "desktop-main", "src", "ipc.ts"), "utf8");
    for (const channel of channels) expect({ channel, registered: ipc.includes(`"${channel}"`) }).toEqual({ channel, registered: true });
  });

  it("start empty: config.json, the database and an export not yet returned are refused", () => {
    const grants = load().createDownloadGrants();
    expect([config, db, report].map(grants.isGranted)).toEqual([false, false, false]);
  });

  it("grant a file an export channel returned, and nothing next to it", () => {
    const grants = load().createDownloadGrants();
    grants.recordExport("analysis:export-pdf", report);
    expect(grants.isGranted(report)).toBe(true);
    expect(grants.isGranted(config)).toBe(false);
    expect(grants.isGranted(db)).toBe(false);
  });

  it("ignore a path any other channel returns, such as config.json", () => {
    const grants = load().createDownloadGrants();
    for (const channel of ["config:get", "project:create", "media:save-video", "shell:show-export", "export-pdf"]) {
      grants.recordExport(channel, config);
      grants.recordExport(channel, { filePath: config, bundlePath: db });
    }
    expect(grants.size()).toBe(0);
    expect(grants.isGranted(config)).toBe(false);
  });

  it("grant the bundlePath and stlPath of an object result", () => {
    const grants = load().createDownloadGrants();
    const bundle = write(path.join(exportsDir, "bundles", "b.zip"), "PK");
    const stl = write(path.join(exportsDir, "model.stl"), "solid");
    grants.recordExport("report:export-bundle", { bundlePath: bundle, format: "zip" });
    grants.recordExport("cad:export-stl", { stlPath: stl });
    expect([bundle, stl].map(grants.isGranted)).toEqual([true, true]);
  });

  it("compare by real path: a link to config.json is refused, and a granted file is found through a link", () => {
    const grants = load().createDownloadGrants();
    grants.recordExport("analysis:export-pdf", report);
    const toConfig = path.join(exportsDir, "looks-like-a-report.pdf");
    fs.symlinkSync(config, toConfig);
    const toReport = path.join(tmp, "report-link.pdf");
    fs.symlinkSync(report, toReport);
    expect(grants.isGranted(toConfig)).toBe(false);
    expect(grants.isGranted(toReport)).toBe(true);
    expect(grants.isGranted(path.join(exportsDir, "..", "exports", "report.pdf"))).toBe(true);
  });

  it("store the real path: an export returned through a link is granted as its target", () => {
    const grants = load().createDownloadGrants();
    const target = write(path.join(exportsDir, "real-folder", "pack.zip"), "PK");
    const linkedFolder = path.join(tmp, "linked-exports");
    fs.symlinkSync(path.join(exportsDir, "real-folder"), linkedFolder);
    grants.recordExport("report:export-rfq-pack", path.join(linkedFolder, "pack.zip"));
    expect(grants.size()).toBe(1);
    expect(grants.isGranted(target)).toBe(true);
    expect(grants.isGranted(path.join(linkedFolder, "pack.zip"))).toBe(true);
  });

  it("do not grant a folder, a missing file, or anything for an empty result", () => {
    const grants = load().createDownloadGrants();
    const folderBundle = path.join(exportsDir, "bundles", "folder-bundle");
    fs.mkdirSync(folderBundle, { recursive: true });
    grants.recordExport("report:export-bundle", { bundlePath: folderBundle });
    grants.recordExport("analysis:export-pdf", path.join(exportsDir, "never-written.pdf"));
    grants.recordExport("analysis:export-pdf", "");
    grants.recordExport("analysis:export-pdf", null);
    expect(grants.size()).toBe(0);
    expect(grants.isGranted(folderBundle)).toBe(false);
    expect(grants.isGranted(path.join(exportsDir, "never-written.pdf"))).toBe(false);
  });

  it("keep at most the newest MAX_DOWNLOADABLE files, refreshing one exported again", () => {
    const { createDownloadGrants, MAX_DOWNLOADABLE } = load();
    expect(MAX_DOWNLOADABLE).toBe(200);
    const grants = createDownloadGrants({ max: 3 });
    const files = [1, 2, 3, 4].map((n) => write(path.join(exportsDir, "cap", `${n}.pdf`)));
    grants.recordExport("analysis:export-pdf", files[0]);
    grants.recordExport("analysis:export-pdf", files[1]);
    grants.recordExport("analysis:export-pdf", files[2]);
    grants.recordExport("analysis:export-pdf", files[0]); // refreshed: now the newest
    grants.recordExport("analysis:export-pdf", files[3]); // evicts the oldest, files[1]
    expect(grants.size()).toBe(3);
    expect(files.map(grants.isGranted)).toEqual([true, false, true, true]);
  });

  it("are separate per instance", () => {
    const { createDownloadGrants } = load();
    const a = createDownloadGrants();
    const b = createDownloadGrants();
    a.recordExport("analysis:export-pdf", report);
    expect([a.isGranted(report), b.isGranted(report)]).toEqual([true, false]);
  });
});

describe("server.ts uses the helper for SR-04", () => {
  const server = fs.readFileSync(path.join(repoRoot, "apps", "web", "src", "server.ts"), "utf8");

  it("records what export channels return, through the helper", () => {
    expect(server).toMatch(/import \{[^}]*createDownloadGrants[^}]*\} from "\.\/download-grants\.js"/);
    expect(server).toMatch(/downloadGrants\.recordExport\(name, result\)/);
  });

  it("/api/download serves only a granted file", () => {
    const route = server.slice(server.indexOf('"/api/download"'));
    expect(route).toMatch(/if \(!downloadGrants\.isGranted\(resolved\.path\)\)/);
  });

  it("keeps no second copy of the logic", () => {
    expect(server).not.toMatch(/EXPORT_CHANNELS|allowDownloadsFrom|MAX_DOWNLOADABLE/);
  });
});
