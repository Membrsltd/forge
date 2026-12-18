/**
 * Path traversal and file writes, attacked through the real IPC handlers in
 * ipc.ts with a real database in a temporary profile and Electron stubbed.
 * Each payload is what a compromised renderer can send through window.forge.
 *
 * SR-02: report:export-bundle wrote to any destination the renderer named,
 *   not only the one the person picked in the save dialog.
 * SR-03: job and project ids went into output file names unchecked, and
 *   path.join resolves "..", so a renderer could write outside media/ and
 *   exports/ (media:save-video writes bytes the renderer chooses).
 * SR-05: media:load-model checked containment with startsWith on the path as
 *   written, so a sibling folder named like userData, or a link inside userData
 *   pointing out, was read and returned.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "forge-sec-paths-")));
const handlers: Record<string, (event: unknown, ...args: any[]) => any> = {};
const dialogAnswers: { save: string | null; open: string | null } = { save: null, open: null };

jest.mock("electron", () => {
  const p = require("node:path");
  const root = (globalThis as any).__forgeSecPathsRoot as string;
  const answers = (globalThis as any).__forgeSecPathsDialog;
  return {
    __esModule: true,
    app: {
      getPath: (name: string) => p.join(root, name),
      getAppPath: () => root,
      getVersion: () => "0.0.0",
      isPackaged: false,
      getGPUInfo: async () => ({}),
      commandLine: { hasSwitch: () => false },
    },
    ipcMain: { handle: (channel: string, fn: any) => ((globalThis as any).__forgeSecPathsHandlers[channel] = fn) },
    BrowserWindow: class {
      static getAllWindows() {
        return [];
      }
      static getFocusedWindow() {
        return null;
      }
      constructor() {
        throw new Error("no windows in this test");
      }
    },
    dialog: {
      showSaveDialog: async () => (answers.save ? { canceled: false, filePath: answers.save } : { canceled: true }),
      showOpenDialog: async () => (answers.open ? { canceled: false, filePaths: [answers.open] } : { canceled: true, filePaths: [] }),
    },
    shell: { openExternal: async () => undefined, showItemInFolder: () => undefined },
    safeStorage: {
      isEncryptionAvailable: () => false,
      encryptString: (text: string) => Buffer.from(text),
      decryptString: (data: Buffer) => data.toString(),
    },
  };
});

(globalThis as any).__forgeSecPathsRoot = tmp;
(globalThis as any).__forgeSecPathsHandlers = handlers;
(globalThis as any).__forgeSecPathsDialog = dialogAnswers;

const userData = path.join(tmp, "userData");
const call = (channel: string, ...args: any[]) =>
  Promise.resolve().then(() => handlers[channel]({ sender: { isDestroyed: () => true } }, ...args));

/** Every file under the profile whose name carries the marker, wherever it landed. */
const filesNamed = (marker: string) => {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.includes(marker)) found.push(full);
    }
  };
  walk(tmp);
  return found;
};

let db: any;
let projectId = "";
let jobId = "";

beforeAll(async () => {
  for (const dir of ["userData", "documents", "downloads", "temp"]) fs.mkdirSync(path.join(tmp, dir), { recursive: true });
  const dbModule = await import("../db.js");
  const { registerIpcHandlers } = await import("../ipc.js");
  db = dbModule.createDatabase();
  registerIpcHandlers(db, { onAnalysisStatus: () => undefined });
  // No AI, no image service: every handler below writes its fallback output locally.
  await call("config:save", { useMockAgents: true, imageProvider: "openai" });
  const project = await call("project:create", "Paths");
  projectId = project.id;
  jobId = dbModule.createJob(db, projectId, []).id;
  dbModule.saveReport(db, projectId, jobId, {
    reportVersion: 1,
    summary: "A tyre pressure sensor for bikes.",
    simulation: { materials: [{ item: "Pressure sensor", quantity: "1" }] },
  } as any);
}, 60_000);

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("job and project ids in output file names (SR-03)", () => {
  // Three levels up from media/ or exports/ is the profile root, outside userData.
  const cases: Array<[string, (marker: string) => any]> = [
    ["media:save-video", (m) => ({ projectId, jobId: `x/../../../${m}`, data: new Uint8Array([35, 33, 47, 98, 105, 110]).buffer })],
    ["media:generate-image", (m) => ({ projectId, jobId: `x/../../../${m}` })],
    ["cad:generate-blueprint", (m) => ({ projectId, jobId: `x/../../../${m}` })],
    ["cad:generate-preview", (m) => ({ projectId, jobId: `x/../../../${m}` })],
    ["cad:export-stl", (m) => ({ projectId, jobId: `x/../../../${m}` })],
    ["simulation:export-bom", (m) => ({ projectId, jobId: `x/../../../${m}`, format: "csv" })],
  ];
  for (const [channel, payload] of cases) {
    it(`${channel} refuses a job id with path segments and writes nothing outside its folder`, async () => {
      const marker = `escaped-${channel.replace(/\W/g, "")}`;
      const outcome = await call(channel, payload(marker)).then(
        () => "resolved",
        (error: Error) => error.message
      );
      // Where anything landed is checked first: a later error (no OpenSCAD, a
      // database constraint) does not undo a file that was already written.
      expect(filesNamed(marker)).toEqual([]);
      expect(outcome).toMatch(/not a valid/i);
    });
  }

  it("report:export-bundle refuses a project id with path segments, and one that is not the job's", async () => {
    const marker = "escaped-bundle";
    const outcome = await call("report:export-bundle", { projectId: `x/../../../${marker}`, jobId, format: "zip", includePdf: false }).then(
      () => "resolved",
      (error: Error) => error.message
    );
    expect(filesNamed(marker)).toEqual([]);
    expect(outcome).toMatch(/not a valid|does not belong/i);
    const other = await call("project:create", "Someone else's");
    await expect(call("report:export-bundle", { projectId: other.id, jobId, format: "zip", includePdf: false })).rejects.toThrow(
      /does not belong|unknown project or job/i
    );
  });

  it("still writes for real ids, inside media/ and exports/", async () => {
    const video = await call("media:save-video", { projectId, jobId, data: new Uint8Array([1, 2, 3]).buffer });
    expect(path.dirname(video.filePath)).toBe(path.join(userData, "media"));
    const bundle = await call("report:export-bundle", { projectId, jobId, format: "zip", includePdf: false });
    expect(path.dirname(bundle.bundlePath)).toBe(path.join(userData, "exports", "bundles"));
  });
});

describe("export destination (SR-02)", () => {
  it("refuses a destination the person did not pick", async () => {
    const target = path.join(tmp, "documents", "not-picked.zip");
    const folder = path.join(tmp, "documents", "not-picked-folder");
    await expect(
      call("report:export-bundle", { projectId, jobId, format: "zip", destination: target, includePdf: false })
    ).rejects.toThrow(/not .*picked|choose the export destination/i);
    await expect(
      call("report:export-bundle", { projectId, jobId, format: "folder", destination: folder, includePdf: false })
    ).rejects.toThrow(/not .*picked|choose the export destination/i);
    expect(fs.existsSync(target)).toBe(false);
    expect(fs.existsSync(folder)).toBe(false);
  });

  it("refuses a path built from a picked one (traversal, sibling, a file inside a picked file)", async () => {
    const picked = path.join(tmp, "downloads", "picked.zip");
    dialogAnswers.save = picked;
    expect(await call("dialog:pick-export-destination", { format: "zip" })).toBe(picked);
    for (const destination of [
      path.join(tmp, "downloads", "picked.zip", "..", "..", "escaped.zip"),
      `${picked}.evil.zip`,
      path.join(picked, "inner.zip"),
    ]) {
      await expect(
        call("report:export-bundle", { projectId, jobId, format: "zip", destination, includePdf: false })
      ).rejects.toThrow(/not .*picked|choose the export destination/i);
    }
    expect(filesNamed("escaped.zip")).toEqual([]);
    expect(fs.existsSync(`${picked}.evil.zip`)).toBe(false);
  });

  it("writes to a file or folder the person picked, more than once", async () => {
    const pickedFile = path.join(tmp, "downloads", "mine.zip");
    dialogAnswers.save = pickedFile;
    await call("dialog:pick-export-destination", { format: "zip" });
    for (let i = 0; i < 2; i += 1) {
      const result = await call("report:export-bundle", { projectId, jobId, format: "zip", destination: pickedFile, includePdf: false });
      expect(result.bundlePath).toBe(pickedFile);
    }
    const pickedFolder = path.join(tmp, "downloads", "bundles-here");
    fs.mkdirSync(pickedFolder);
    dialogAnswers.open = pickedFolder;
    await call("dialog:pick-export-destination", { format: "folder" });
    const folder = await call("report:export-bundle", { projectId, jobId, format: "folder", destination: pickedFolder, includePdf: false });
    expect(path.dirname(folder.bundlePath)).toBe(pickedFolder);
    expect(fs.existsSync(path.join(folder.bundlePath, "report.json"))).toBe(true);
  });
});

describe("media:load-model reads only inside userData (SR-05)", () => {
  const OBJ = "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n";

  it("refuses a sibling folder whose name starts with the userData path", async () => {
    fs.mkdirSync(`${userData}-evil`, { recursive: true });
    fs.writeFileSync(path.join(`${userData}-evil`, "secret.obj"), OBJ);
    await expect(call("media:load-model", { filePath: path.join(`${userData}-evil`, "secret.obj") })).rejects.toThrow(/outside/i);
  });

  it("refuses a link inside userData that points outside it", async () => {
    fs.writeFileSync(path.join(tmp, "outside.obj"), OBJ);
    fs.mkdirSync(path.join(userData, "exports", "trellis"), { recursive: true });
    fs.symlinkSync(path.join(tmp, "outside.obj"), path.join(userData, "exports", "trellis", "link.obj"));
    await expect(call("media:load-model", { filePath: path.join(userData, "exports", "trellis", "link.obj") })).rejects.toThrow(
      /outside/i
    );
  });

  it("refuses traversal, and still loads a model that is inside", async () => {
    await expect(
      call("media:load-model", { filePath: path.join(userData, "exports", "..", "..", "outside.obj") })
    ).rejects.toThrow(/outside/i);
    fs.writeFileSync(path.join(userData, "exports", "trellis", "mesh.obj"), OBJ);
    expect(await call("media:load-model", { filePath: path.join(userData, "exports", "trellis", "mesh.obj") })).toEqual({
      format: "obj",
      data: OBJ,
    });
  });
});

describe("path helpers against traversal, absolute, UNC, drive-letter, encoded and NUL payloads (safe-paths.ts)", () => {
  // Loaded here, not at the top, so the handler tests above run against the module ipc.ts uses.
  const helpers = () => require("../safe-paths.js") as typeof import("../safe-paths.js");
  const BAD_IDS: unknown[] = [
    "../escaped",
    "..\\escaped",
    "x/../../../escaped",
    "/etc/passwd",
    "C:\\Windows\\System32\\x",
    "C:x",
    "\\\\server\\share\\x",
    "%2e%2e%2fescaped",
    "..%2f..%2fescaped",
    "x\0y",
    "",
    ".",
    "..",
    " job",
    "job.1",
    "a".repeat(200),
    123,
    null,
    undefined,
    { toString: () => "job" },
  ];

  it("fileToken refuses every id that is not a plain token, and keeps real ids", () => {
    const { fileToken } = helpers();
    for (const bad of BAD_IDS) expect(() => fileToken(bad, "job id")).toThrow(/not a valid job id/);
    for (const good of ["0b1c2d3e-aaaa-bbbb-cccc-1234567890ab", "job-1", "abc_DEF"]) expect(fileToken(good)).toBe(good);
  });

  it("fileInside keeps a name inside its folder on POSIX", () => {
    const { fileInside } = helpers();
    const root = "/home/me/.config/forge/media";
    for (const bad of ["../escaped", "a/b", "/etc/passwd", "x/../../escaped", "x\0.png", ".", "..", ""]) {
      expect(() => fileInside(root, bad, path.posix)).toThrow(/Refused/);
    }
    // Percent signs and backslashes are ordinary characters in a POSIX file name; nothing here decodes them.
    for (const literal of ["%2e%2e%2fescaped", "..%2f..%2fx", "a\\..\\b", "..a.png"]) {
      expect(path.posix.dirname(fileInside(root, literal, path.posix))).toBe(root);
    }
  });

  it("fileInside keeps a name inside its folder on Windows (drive letters, UNC, both separators)", () => {
    const { fileInside } = helpers();
    const root = "C:\\Users\\me\\AppData\\Roaming\\forge\\media";
    for (const bad of [
      "..\\escaped",
      "a\\b",
      "a/b",
      "C:\\Windows\\System32\\evil.dll",
      "D:evil.png",
      "\\\\server\\share\\evil.png",
      "\\\\?\\C:\\evil.png",
      "x\0.png",
      "..",
    ]) {
      expect(() => fileInside(root, bad, path.win32)).toThrow(/Refused/);
    }
    expect(fileInside(root, "concept-job-1.png", path.win32)).toBe(`${root}\\concept-job-1.png`);
  });

  it("isInside follows the platform's rules: other drives, UNC shares and case on Windows", () => {
    const { isInside } = helpers();
    expect(isInside("C:\\data", "C:\\data\\x\\..\\y", path.win32)).toBe(true);
    expect(isInside("C:\\data", "c:\\DATA\\y", path.win32)).toBe(true);
    expect(isInside("C:\\data", "D:\\data\\y", path.win32)).toBe(false);
    expect(isInside("C:\\data", "\\\\server\\share\\data\\y", path.win32)).toBe(false);
    expect(isInside("C:\\data", "C:\\data-evil\\y", path.win32)).toBe(false);
    expect(isInside("C:\\data", "C:\\data\\..\\y", path.win32)).toBe(false);
    expect(isInside("/data", "/data-evil/y", path.posix)).toBe(false);
    expect(isInside("/data", "/data/../y", path.posix)).toBe(false);
    expect(isInside("/data", "/data/..y", path.posix)).toBe(true);
  });

  it("isRealPathInside follows links and refuses NUL and missing files", () => {
    const { isRealPathInside } = helpers();
    const root = path.join(tmp, "real-root");
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, "in.obj"), "v 0 0 0\n");
    fs.writeFileSync(path.join(tmp, "out.obj"), "v 0 0 0\n");
    fs.symlinkSync(path.join(tmp, "out.obj"), path.join(root, "link-out.obj"));
    fs.mkdirSync(`${root}-evil`, { recursive: true });
    fs.writeFileSync(path.join(`${root}-evil`, "x.obj"), "v 0 0 0\n");
    expect(isRealPathInside(root, path.join(root, "in.obj"))).toBe(true);
    expect(isRealPathInside(root, path.join(root, "link-out.obj"))).toBe(false);
    expect(isRealPathInside(root, path.join(`${root}-evil`, "x.obj"))).toBe(false);
    expect(isRealPathInside(root, `${path.join(root, "in.obj")}\0`)).toBe(false);
    expect(isRealPathInside(root, path.join(root, "missing.obj"))).toBe(false);
  });

  it("destination grants allow only the exact picked paths", () => {
    const { createDestinationGrants } = helpers();
    const posix = createDestinationGrants(path.posix, false);
    posix.allow("/home/me/Downloads/report.zip");
    expect(posix.isAllowed("/home/me/Downloads/report.zip")).toBe(true);
    for (const bad of [
      "/home/me/Downloads/report.zip/../../.bashrc",
      "/home/me/Downloads/report.zip/inner.zip",
      "/home/me/Downloads/report.zip.evil.zip",
      "/home/me/Downloads/REPORT.zip",
      "/home/me/Downloads/report.zip\0",
      "%2Fhome%2Fme%2FDownloads%2Freport.zip",
      "",
      42,
      undefined,
    ]) {
      expect(posix.isAllowed(bad)).toBe(false);
    }
    const win = createDestinationGrants(path.win32);
    win.allow("C:\\Users\\me\\Downloads\\report.zip");
    expect(win.isAllowed("c:\\users\\ME\\downloads\\REPORT.zip")).toBe(true);
    expect(win.isAllowed("C:/Users/me/Downloads/report.zip")).toBe(true);
    for (const bad of [
      "C:\\Users\\me\\Downloads\\report.zip\\..\\..\\evil.zip",
      "D:\\Users\\me\\Downloads\\report.zip",
      "\\\\server\\share\\Users\\me\\Downloads\\report.zip",
    ]) {
      expect(win.isAllowed(bad)).toBe(false);
    }
  });
});

/**
 * SR-34: every write site checked its path as text (fileInside), so a link
 * inside userData sent the write wherever the link points: a media/ or
 * exports/ folder that is a link, or a link already sitting at a fixed export
 * name such as prototype-<job>.stl, live or dangling.
 */
describe("links inside userData at write sites (SR-34)", () => {
  const outside = path.join(tmp, "outside-target");
  /** Swap a userData folder for a link to `outside` while fn runs, then put it back. */
  const linkedFolder = async (relative: string, fn: () => Promise<void>) => {
    const folder = path.join(userData, relative);
    const aside = `${folder}.aside`;
    fs.mkdirSync(folder, { recursive: true });
    fs.renameSync(folder, aside);
    fs.rmSync(outside, { recursive: true, force: true });
    fs.mkdirSync(outside, { recursive: true });
    fs.symlinkSync(outside, folder, "dir");
    try {
      await fn();
    } finally {
      fs.unlinkSync(folder);
      fs.renameSync(aside, folder);
    }
  };
  const outcome = (promise: Promise<unknown>) =>
    promise.then(
      () => "resolved",
      (error: Error) => error.message
    );

  const folderCases: Array<[string, string, () => any]> = [
    ["media:save-video", "media", () => ({ projectId, jobId, data: new Uint8Array([1, 2, 3]).buffer })],
    ["media:generate-image", "media", () => ({ projectId, jobId })],
    ["cad:generate-blueprint", "media", () => ({ projectId, jobId })],
    ["cad:export-stl", "exports", () => ({ projectId, jobId })],
    ["cad:generate-preview", "exports", () => ({ projectId, jobId })],
    ["simulation:export-bom", "exports", () => ({ projectId, jobId, format: "csv" })],
    ["report:export-bundle", path.join("exports", "bundles"), () => ({ projectId, jobId, format: "zip", includePdf: false })],
    ["report:export-bundle", path.join("exports", "bundles"), () => ({ projectId, jobId, format: "folder", includePdf: false })],
  ];
  for (const [channel, folder, payload] of folderCases) {
    it(`${channel} (${payload().format ?? "default"}) writes nothing through a ${folder} folder that links outside userData`, async () => {
      await linkedFolder(folder, async () => {
        const result = await outcome(call(channel, payload()));
        // Where anything landed is checked first, as above.
        expect(fs.readdirSync(outside)).toEqual([]);
        expect(result).toMatch(/outside/i);
      });
    });
  }

  it("cad:export-stl does not write through a link already at its file name, live or dangling", async () => {
    const exportsDir = path.join(userData, "exports");
    fs.mkdirSync(exportsDir, { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
    const victim = path.join(outside, "victim.txt");
    const notYet = path.join(outside, "created-through-link.txt");
    fs.writeFileSync(victim, "keep me");
    fs.rmSync(notYet, { force: true });
    for (const [name, target] of [
      [`prototype-${jobId}.stl`, victim],
      [`prototype-${jobId}.scad`, notYet],
    ]) {
      fs.rmSync(path.join(exportsDir, name), { force: true });
      fs.symlinkSync(target, path.join(exportsDir, name));
    }
    try {
      const result = await outcome(call("cad:export-stl", { projectId, jobId }));
      expect(fs.readFileSync(victim, "utf8")).toBe("keep me");
      expect(fs.existsSync(notYet)).toBe(false);
      expect(result).toMatch(/outside/i);
    } finally {
      for (const name of [`prototype-${jobId}.stl`, `prototype-${jobId}.scad`]) fs.rmSync(path.join(exportsDir, name), { force: true });
    }
  });

  it("still writes when the folders are real", async () => {
    const stl = await call("cad:export-stl", { projectId, jobId });
    expect(fs.readFileSync(stl.stlPath, "utf8")).toMatch(/solid/);
    const video = await call("media:save-video", { projectId, jobId, data: new Uint8Array([7]).buffer });
    expect(fs.readFileSync(video.filePath)).toEqual(Buffer.from([7]));
  });

  it("every output path in ipc.ts goes through writablePathInside, none through the text-only fileInside", () => {
    const source = fs.readFileSync(path.join(__dirname, "..", "ipc.ts"), "utf8");
    expect(source.match(/\bfileInside\(/g) ?? []).toEqual([]);
    // 22 output paths: 9 in media/, 10 in exports/, the two bundle paths and the Documents PDF.
    expect((source.match(/\bwritablePathInside\(/g) ?? []).length).toBeGreaterThanOrEqual(22);
  });
});

/**
 * SR-35: report:export-bundle read every media file the database lists
 * (readFileSync for a zip, copyFileSync for a folder) without checking where
 * it really is, so a link in media/ pulled any file the user can read into the
 * bundle the person then shares.
 */
describe("bundle export reads media only from inside userData (SR-35)", () => {
  const secret = path.join(tmp, "secret-outside.txt");
  let dbModule: typeof import("../db.js");

  beforeAll(async () => {
    dbModule = await import("../db.js");
    fs.writeFileSync(secret, "TOP-SECRET-35");
    const media = path.join(userData, "media");
    fs.mkdirSync(media, { recursive: true });
    fs.writeFileSync(path.join(media, "honest-35.png"), "HONEST-MEDIA-35");
    fs.rmSync(path.join(media, "link-35.png"), { force: true });
    fs.symlinkSync(secret, path.join(media, "link-35.png"));
    const row = (label: string, filePath: string) =>
      dbModule.saveReportMedia(db, { projectId, jobId, kind: "image", label, mime: "image/png", filePath } as any);
    row("Honest", path.join(media, "honest-35.png"));
    row("Linked", path.join(media, "link-35.png"));
    row("Outside", secret);
    row("Traversal", path.join(media, "..", "..", "secret-outside.txt"));
  });

  it("leaves linked, outside and traversal media out of a zip, and keeps the real media", async () => {
    const bundle = await call("report:export-bundle", { projectId, jobId, format: "zip", includePdf: false });
    const bytes = fs.readFileSync(bundle.bundlePath).toString("latin1");
    expect(bytes).not.toContain("TOP-SECRET-35");
    expect(bytes).toContain("HONEST-MEDIA-35");
  });

  it("leaves them out of a folder bundle too", async () => {
    const bundle = await call("report:export-bundle", { projectId, jobId, format: "folder", includePdf: false });
    const copied = fs.readdirSync(path.join(bundle.bundlePath, "media")).map((name) =>
      fs.readFileSync(path.join(bundle.bundlePath, "media", name), "utf8")
    );
    expect(copied.join("\n")).not.toContain("TOP-SECRET-35");
    expect(copied).toContain("HONEST-MEDIA-35");
  });
});

describe("resolvesInside: the link-aware containment rule (safe-paths.ts)", () => {
  const load = () => require("../safe-paths.js") as typeof import("../safe-paths.js");
  const base = path.join(tmp, "contain");
  const root = path.join(base, "root");
  const away = path.join(base, "away");

  beforeAll(() => {
    fs.mkdirSync(path.join(root, "real"), { recursive: true });
    fs.mkdirSync(away, { recursive: true });
    fs.writeFileSync(path.join(away, "secret"), "s");
    fs.writeFileSync(path.join(root, "real", "file"), "f");
    fs.symlinkSync(away, path.join(root, "dir-out"), "dir");
    fs.symlinkSync(path.join(away, "secret"), path.join(root, "file-out"));
    fs.symlinkSync(path.join(away, "missing"), path.join(root, "dangling-out"));
    fs.symlinkSync(path.join(root, "real", "file"), path.join(root, "file-in"));
    fs.symlinkSync(root, path.join(base, "root-link"), "dir");
  });

  it("refuses links out (folder, file, dangling), traversal, sibling prefixes and NUL", () => {
    const { resolvesInside } = load();
    for (const candidate of [
      path.join(root, "dir-out", "new-file"),
      path.join(root, "dir-out", "a", "b", "c"),
      path.join(root, "file-out"),
      path.join(root, "dangling-out"),
      path.join(root, "..", "away", "secret"),
      `${root}-evil/x`,
      path.join(root, "real", "file\0.png"),
      "/etc/passwd",
    ]) {
      expect([candidate, resolvesInside(root, candidate)]).toEqual([candidate, false]);
    }
  });

  it("allows files inside, ones not written yet, links that stay inside, and a root reached through a link", () => {
    const { resolvesInside } = load();
    for (const [r, candidate] of [
      [root, path.join(root, "real", "file")],
      [root, path.join(root, "real", "not-yet.txt")],
      [root, path.join(root, "new-dir", "deeper", "not-yet.txt")],
      [root, path.join(root, "file-in")],
      [path.join(base, "root-link"), path.join(base, "root-link", "real", "file")],
      [path.join(base, "root-link"), path.join(root, "real", "file")],
    ]) {
      expect([candidate, resolvesInside(r, candidate)]).toEqual([candidate, true]);
    }
  });

  it("applies the same rule to Windows drive, UNC, backslash and junction paths", () => {
    const { resolvesInside } = load();
    const winRoot = "C:\\Users\\me\\AppData\\Roaming\\forge";
    // A junction inside the profile that points at another drive.
    const junctions: Record<string, string> = { [`${winRoot}\\exports`.toLowerCase()]: "D:\\elsewhere" };
    const ops = {
      p: path.win32,
      lexists: (value: string) => !/not-yet/.test(value),
      realpath: (value: string) => {
        for (const [from, to] of Object.entries(junctions)) {
          if (value.toLowerCase() === from || value.toLowerCase().startsWith(`${from}\\`)) return to + value.slice(from.length);
        }
        return value;
      },
    };
    for (const candidate of [
      `${winRoot}\\exports\\prototype.stl`,
      `${winRoot}\\..\\..\\Desktop\\x.txt`,
      `${winRoot}\\media/..\\..\\x`,
      "D:\\forge\\x",
      "\\\\server\\share\\x",
      `${winRoot}-evil\\x`,
    ]) {
      expect([candidate, resolvesInside(winRoot, candidate, ops)]).toEqual([candidate, false]);
    }
    for (const candidate of [`${winRoot}\\media\\x.png`, `${winRoot}\\media\\not-yet\\x.png`, "c:\\users\\ME\\appdata\\roaming\\forge\\media\\x.png"]) {
      expect([candidate, resolvesInside(winRoot, candidate, ops)]).toEqual([candidate, true]);
    }
  });

  it("writablePathInside refuses before creating any folder through a link", () => {
    const { writablePathInside } = load();
    expect(() => writablePathInside(root, path.join(root, "dir-out", "made-here"), "x.txt")).toThrow(/outside/i);
    expect(fs.existsSync(path.join(away, "made-here"))).toBe(false);
    expect(() => writablePathInside(root, path.join(root, "real"), "../x.txt")).toThrow(/not a valid file name/i);
    expect(writablePathInside(root, path.join(root, "made", "fresh"), "x.txt")).toBe(path.join(root, "made", "fresh", "x.txt"));
    expect(fs.statSync(path.join(root, "made", "fresh")).isDirectory()).toBe(true);
  });
});

describe("forge-app: and forge-media: path resolution (safe-paths.ts)", () => {
  const load = () => require("../safe-paths.js") as typeof import("../safe-paths.js");
  const base = path.join(tmp, "protocols");
  const dist = path.join(base, "dist");
  const media = path.join(base, "media");

  beforeAll(() => {
    fs.mkdirSync(path.join(dist, "assets"), { recursive: true });
    fs.mkdirSync(media, { recursive: true });
    fs.writeFileSync(path.join(dist, "index.html"), "<!doctype html>");
    fs.writeFileSync(path.join(dist, "assets", "app.js"), "js");
    fs.writeFileSync(path.join(media, "render.png"), "png");
    fs.writeFileSync(path.join(base, "secret.json"), "{}");
    fs.symlinkSync(path.join(base, "secret.json"), path.join(dist, "assets", "leak.js"));
    fs.symlinkSync(base, path.join(dist, "up"), "dir");
    fs.symlinkSync(path.join(base, "secret.json"), path.join(media, "leak.png"));
  });

  it("forge-app: refuses traversal, encoded and double-encoded dots, backslashes, absolute, drive, UNC, NUL and links out", () => {
    const { resolveForgeAppPath } = load();
    expect(resolveForgeAppPath(dist, "forge-app://renderer/")).toBe(path.join(dist, "index.html"));
    expect(resolveForgeAppPath(dist, "forge-app://renderer/assets/app.js")).toBe(path.join(dist, "assets", "app.js"));
    for (const url of [
      "forge-app://renderer/../secret.json",
      "forge-app://renderer/..%2fsecret.json",
      "forge-app://renderer/%2e%2e/secret.json",
      "forge-app://renderer/%2E%2E%2Fsecret.json",
      "forge-app://renderer/%252e%252e%252fsecret.json",
      "forge-app://renderer/..%5Csecret.json",
      `forge-app://renderer/${encodeURIComponent(path.join(base, "secret.json"))}`,
      "forge-app://renderer/C:%5CWindows%5Cwin.ini",
      "forge-app://renderer/%5C%5Cserver%5Cshare%5Cx",
      "forge-app://renderer/index.html%00.png",
      "forge-app://renderer/%E0%A4%A",
      "forge-app://renderer/assets",
      "forge-app://renderer/assets/leak.js",
      "forge-app://renderer/up/secret.json",
    ]) {
      expect([url, resolveForgeAppPath(dist, url)]).toEqual([url, null]);
    }
  });

  it("forge-media: refuses traversal, encoded forms, siblings, drive, UNC, NUL and links out", () => {
    const { resolveForgeMediaPath } = load();
    expect(resolveForgeMediaPath(media, `forge-media://${path.join(media, "render.png")}`)).toBe(path.join(media, "render.png"));
    for (const url of [
      `forge-media://${media}/../secret.json`,
      `forge-media://${encodeURIComponent(path.join(media, "..", "secret.json"))}`,
      `forge-media://${encodeURIComponent(encodeURIComponent(path.join(media, "..", "secret.json")))}`,
      `forge-media://${media}%5C..%5C..%5Csecret.json`,
      `forge-media://${media}-evil/x.png`,
      `forge-media://${path.join(media, "render.png")}%00.txt`,
      `forge-media://${path.join(media, "leak.png")}`,
      "forge-media://C:/Windows/win.ini",
      "forge-media://%5C%5Cserver%5Cshare%5Cx.png",
      "forge-media://etc/passwd",
      "forge-media://%E0%A4%A",
    ]) {
      expect([url, resolveForgeMediaPath(media, url)]).toEqual([url, null]);
    }
  });

  it("both apply the rule with Windows paths: backslashes, drive letters, UNC and junctions", () => {
    const { resolveForgeAppPath, resolveForgeMediaPath } = load();
    const winDist = "C:\\Program Files\\Forge\\resources\\app\\apps\\desktop-renderer\\dist";
    const winMedia = "C:\\Users\\me\\AppData\\Roaming\\forge\\media";
    const ops = {
      p: path.win32,
      lexists: () => true,
      isFile: () => true,
      realpath: (value: string) => value.replace(/^C:\\Users\\me\\AppData\\Roaming\\forge\\media\\junction/i, "D:\\away"),
    };
    expect(resolveForgeAppPath(winDist, "forge-app://renderer/assets/app.js", ops)).toBe(`${winDist}\\assets\\app.js`);
    for (const url of [
      "forge-app://renderer/..%5C..%5C..%5Cconfig.json",
      "forge-app://renderer/assets%5C..%5C..%5Cx",
      "forge-app://renderer/C:%5CWindows%5Cwin.ini",
      "forge-app://renderer/D:/x",
      "forge-app://renderer/%5C%5Cserver%5Cshare%5Cx",
    ]) {
      expect([url, resolveForgeAppPath(winDist, url, ops)]).toEqual([url, null]);
    }
    expect(resolveForgeMediaPath(winMedia, `forge-media://${encodeURIComponent(`${winMedia}\\x.png`)}`, ops)).toBe(`${winMedia}\\x.png`);
    for (const raw of [
      `${winMedia}\\..\\..\\config.json`,
      `${winMedia}\\junction\\x.png`,
      "C:\\Windows\\win.ini",
      "\\\\server\\share\\x.png",
      `${winMedia}-evil\\x.png`,
    ]) {
      const url = `forge-media://${encodeURIComponent(raw)}`;
      expect([url, resolveForgeMediaPath(winMedia, url, ops)]).toEqual([url, null]);
    }
  });

  it("main.ts serves both schemes through these resolvers, not its own copy of the check", () => {
    const source = fs.readFileSync(path.join(__dirname, "..", "main.ts"), "utf8");
    expect(source).toMatch(/resolveForgeAppPath\(rendererRoot, request\.url\)/);
    /*
     * forge-media: goes through media-roots.ts, not safe-paths.ts, because the
     * CAD exports are written to userData/exports and recorded as report media
     * (ipc.ts saveExportFiles -> saveReportMedia), and resolveForgeMediaPath
     * takes a single root. That resolver checks containment before and after
     * following symlinks for both roots, refuses a URL without the scheme and
     * refuses a NUL byte, and the web adapter serves /media-abs through the
     * same module so the desktop and the web build cannot drift.
     */
    expect(source).toMatch(/resolveForgeMediaUrl\(request\.url, app\.getPath\("userData"\)\)/);
    expect(source).not.toMatch(/const isPathWithin =/);
    // Whichever resolver it is, main.ts must not reimplement the check.
    expect(source).not.toMatch(/path\.relative\(/);
    expect(source).not.toMatch(/realpathSync/);
  });
});

/**
 * SR-37: the dialog grant compared path.resolve(destination), which removes
 * ".." as text, but the write used the raw destination, where the file system
 * follows a link before applying "..". SR-38: a picked save path without
 * ".zip" (GTK does not add it) was treated as a folder hint, and the zip went
 * to a new name beside it that nobody picked.
 */
describe("the bundle goes exactly where the person picked (SR-37, SR-38)", () => {
  const downloads = path.join(tmp, "downloads");
  const evil = path.join(tmp, "evil-37");
  const sublink = path.join(downloads, "sublink-37");

  beforeAll(() => {
    fs.mkdirSync(path.join(evil, "deep"), { recursive: true });
    fs.mkdirSync(downloads, { recursive: true });
    fs.symlinkSync(path.join(evil, "deep"), sublink, "dir");
  });

  it("refuses a picked file reached through a link and '..', and writes nothing through the link", async () => {
    const picked = path.join(downloads, "ok-37.zip");
    dialogAnswers.save = picked;
    await call("dialog:pick-export-destination", { format: "zip" });
    const destination = `${sublink}/../ok-37.zip`;
    const outcome = await call("report:export-bundle", { projectId, jobId, format: "zip", destination, includePdf: false }).then(
      () => "resolved",
      (error: Error) => error.message
    );
    expect(fs.existsSync(path.join(evil, "ok-37.zip"))).toBe(false);
    expect(outcome).toMatch(/\.\./);
  });

  it("refuses a picked folder reached through a link and '..', and creates nothing through the link", async () => {
    const picked = path.join(downloads, "pf-37");
    fs.mkdirSync(picked, { recursive: true });
    dialogAnswers.open = picked;
    await call("dialog:pick-export-destination", { format: "folder" });
    const outcome = await call("report:export-bundle", {
      projectId,
      jobId,
      format: "folder",
      destination: `${sublink}/../pf-37`,
      includePdf: false,
    }).then(
      () => "resolved",
      (error: Error) => error.message
    );
    expect(fs.existsSync(path.join(evil, "pf-37"))).toBe(false);
    expect(outcome).toMatch(/\.\./);
  });

  it("writes to the granted path itself, not to the spelling the renderer sent", async () => {
    const picked = path.join(downloads, "exact-37.zip");
    dialogAnswers.save = picked;
    await call("dialog:pick-export-destination", { format: "zip" });
    const result = await call("report:export-bundle", {
      projectId,
      jobId,
      format: "zip",
      destination: `${downloads}/./exact-37.zip`,
      includePdf: false,
    });
    expect(result.bundlePath).toBe(picked);
    expect(fs.existsSync(picked)).toBe(true);
  });

  it("writes a zip to a picked save path that has no .zip, and nowhere else", async () => {
    const picked = path.join(downloads, "my-bundle-38");
    dialogAnswers.save = picked;
    await call("dialog:pick-export-destination", { format: "zip" });
    const before = new Set(fs.readdirSync(downloads));
    const result = await call("report:export-bundle", { projectId, jobId, format: "zip", destination: picked, includePdf: false });
    const added = fs.readdirSync(downloads).filter((name) => !before.has(name));
    expect(result.bundlePath).toBe(picked);
    expect(fs.readFileSync(picked).subarray(0, 2).toString("latin1")).toBe("PK");
    expect(added).toEqual(["my-bundle-38"]);
  });
});

/**
 * SR-39: report:export-exec-reel read the infographic media with only
 * existsSync, which follows links, so a link in media/ put an outside file
 * into the reel zip (the SR-35 class, at a second reader).
 */
describe("executive reel reads the infographic only from inside userData (SR-39)", () => {
  const secret = path.join(tmp, "secret-39.txt");
  const electron = require("electron");
  /** A PDF window for this test only; the harness's stub refuses windows. */
  class FakePdfWindow {
    webContents = {
      setWindowOpenHandler: () => undefined,
      on: () => undefined,
      printToPDF: async () => Buffer.from("%PDF-1.4 fake"),
    };
    loadURL = async () => undefined;
    isDestroyed = () => false;
    close = () => undefined;
  }

  let reelJobId = "";
  beforeAll(async () => {
    const dbModule = await import("../db.js");
    // Its own job: the executive brief needs a scorecard the shared report lacks.
    reelJobId = dbModule.createJob(db, projectId, []).id;
    dbModule.saveReport(db, projectId, reelJobId, {
      reportVersion: 1,
      summary: "A tyre pressure sensor for bikes.",
      scorecard: { overall: 62 },
      simulation: { materials: [{ item: "Pressure sensor", quantity: "1" }] },
    } as any);
  });

  const exportReel = async () => {
    const original = electron.BrowserWindow;
    electron.BrowserWindow = FakePdfWindow;
    try {
      return (await call("report:export-exec-reel", reelJobId)) as string;
    } finally {
      electron.BrowserWindow = original;
    }
  };

  it("leaves a linked infographic out of the reel zip", async () => {
    const dbModule = await import("../db.js");
    fs.writeFileSync(secret, "TOP-SECRET-39");
    const link = path.join(userData, "media", "infographic-link-39.png");
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.rmSync(link, { force: true });
    fs.symlinkSync(secret, link);
    const row = dbModule.saveReportMedia(db, {
      projectId,
      jobId: reelJobId,
      kind: "image",
      label: "Simulation infographic",
      mime: "image/png",
      filePath: link,
    } as any);
    try {
      const zipPath = await exportReel();
      const bytes = fs.readFileSync(zipPath).toString("latin1");
      expect(bytes).not.toContain("TOP-SECRET-39");
      expect(bytes).toContain('"simulationInfographic": false');
    } finally {
      db.prepare("DELETE FROM report_media WHERE id = ?").run(row.id);
    }
  });

  it("still includes an infographic that is really inside userData", async () => {
    const dbModule = await import("../db.js");
    const real = path.join(userData, "media", "infographic-real-39.png");
    fs.writeFileSync(real, "HONEST-INFOGRAPHIC-39");
    const row = dbModule.saveReportMedia(db, {
      projectId,
      jobId: reelJobId,
      kind: "image",
      label: "Simulation infographic",
      mime: "image/png",
      filePath: real,
    } as any);
    try {
      const bytes = fs.readFileSync(await exportReel()).toString("latin1");
      expect(bytes).toContain("HONEST-INFOGRAPHIC-39");
    } finally {
      db.prepare("DELETE FROM report_media WHERE id = ?").run(row.id);
    }
  });
});

describe("resolvesInside refuses '..' even where path.resolve would land inside (SR-37)", () => {
  it("refuses a '..' segment after a link that path.resolve would cancel out", () => {
    const { resolvesInside } = require("../safe-paths.js") as typeof import("../safe-paths.js");
    const root = path.join(tmp, "dotdot-root");
    fs.mkdirSync(path.join(root, "inside"), { recursive: true });
    fs.mkdirSync(path.join(tmp, "dotdot-away", "deep"), { recursive: true });
    fs.symlinkSync(path.join(tmp, "dotdot-away", "deep"), path.join(root, "hop"), "dir");
    // path.resolve gives <root>/inside/x; the file system gives <tmp>/dotdot-away/inside/x.
    const candidate = `${root}/hop/../inside/x`;
    expect(resolvesInside(root, candidate)).toBe(false);
    expect(resolvesInside(root, `${root}\\inside\\..\\x`, { p: path.win32, lexists: () => true, realpath: (v) => v })).toBe(false);
    expect(resolvesInside(root, path.join(root, "inside", "x"))).toBe(true);
  });
});

/**
 * SR-40: isRealPathInside used fs.realpathSync, which applies ".." as text
 * before following links, while the readers then opened the raw path, where
 * the file system follows a link first. A media row such as
 * media/dl2-40/../decoy-40.png, with dl2-40 a link out, passed the check as
 * media/decoy-40.png but read outside/decoy-40.png. Every reader of media
 * rows is attacked here: bundle zip, folder bundle, executive reel, Trellis.
 */
describe("media reads refuse '..' after a link and read the checked path (SR-40)", () => {
  const outside = path.join(tmp, "outside-40");
  const media = path.join(userData, "media");
  // Built by hand: path.join would remove the ".." the attack depends on.
  const dotdotRow = `${media}/dl2-40/../decoy-40.png`;
  const electron = require("electron");
  let dbModule: typeof import("../db.js");
  let reelJobId = "";

  class FakePdfWindow {
    webContents = {
      setWindowOpenHandler: () => undefined,
      on: () => undefined,
      printToPDF: async () => Buffer.from("%PDF-1.4 fake"),
    };
    loadURL = async () => undefined;
    isDestroyed = () => false;
    close = () => undefined;
  }

  const addRow = (job: string, project: string, label: string) =>
    dbModule.saveReportMedia(db, { projectId: project, jobId: job, kind: "image", label, mime: "image/png", filePath: dotdotRow } as any);
  const dropRow = (id: string) => db.prepare("DELETE FROM report_media WHERE id = ?").run(id);

  beforeAll(async () => {
    dbModule = await import("../db.js");
    fs.mkdirSync(path.join(outside, "sub"), { recursive: true });
    fs.mkdirSync(media, { recursive: true });
    fs.writeFileSync(path.join(outside, "decoy-40.png"), "SECRET-DECOY-40");
    fs.writeFileSync(path.join(media, "decoy-40.png"), "REAL-DECOY-40");
    fs.rmSync(path.join(media, "dl2-40"), { force: true });
    fs.symlinkSync(path.join(outside, "sub"), path.join(media, "dl2-40"), "dir");
    // The attack works only because the two readings differ.
    expect(fs.readFileSync(dotdotRow, "utf8")).toBe("SECRET-DECOY-40");
    reelJobId = dbModule.createJob(db, projectId, []).id;
    dbModule.saveReport(db, projectId, reelJobId, {
      reportVersion: 1,
      summary: "A tyre pressure sensor for bikes.",
      scorecard: { overall: 62 },
      simulation: { materials: [{ item: "Pressure sensor", quantity: "1" }] },
    } as any);
  });

  it("isRealPathInside refuses a '..' segment, and still accepts a plain path inside", () => {
    const { isRealPathInside } = require("../safe-paths.js") as typeof import("../safe-paths.js");
    expect(isRealPathInside(userData, dotdotRow)).toBe(false);
    expect(isRealPathInside(userData, `${media}\\dl2-40\\..\\decoy-40.png`)).toBe(false);
    expect(isRealPathInside(userData, path.join(media, "decoy-40.png"))).toBe(true);
  });

  it("bundle zip leaves the row out", async () => {
    const row = addRow(jobId, projectId, "Dotdot");
    try {
      const bundle = await call("report:export-bundle", { projectId, jobId, format: "zip", includePdf: false });
      expect(fs.readFileSync(bundle.bundlePath).toString("latin1")).not.toContain("SECRET-DECOY-40");
    } finally {
      dropRow(row.id);
    }
  });

  it("folder bundle leaves the row out", async () => {
    const row = addRow(jobId, projectId, "Dotdot");
    try {
      const bundle = await call("report:export-bundle", { projectId, jobId, format: "folder", includePdf: false });
      const mediaDir = path.join(bundle.bundlePath, "media");
      const copied = fs.existsSync(mediaDir) ? fs.readdirSync(mediaDir).map((n) => fs.readFileSync(path.join(mediaDir, n), "utf8")) : [];
      expect(copied.join("\n")).not.toContain("SECRET-DECOY-40");
    } finally {
      dropRow(row.id);
    }
  });

  it("executive reel leaves the infographic row out", async () => {
    const row = addRow(reelJobId, projectId, "Simulation infographic");
    const original = electron.BrowserWindow;
    electron.BrowserWindow = FakePdfWindow;
    try {
      const zipPath = (await call("report:export-exec-reel", reelJobId)) as string;
      expect(fs.readFileSync(zipPath).toString("latin1")).not.toContain("SECRET-DECOY-40");
    } finally {
      electron.BrowserWindow = original;
      dropRow(row.id);
    }
  });

  it("Trellis upload refuses the row and sends nothing from outside userData", async () => {
    const http = require("node:http") as typeof import("node:http");
    const received: string[] = [];
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        received.push(body);
        res.writeHead(500, { "content-type": "application/json" });
        res.end('{"error":"test server"}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as import("node:net").AddressInfo).port;
    const project = await call("project:create", "Trellis 40");
    const job = dbModule.createJob(db, project.id, []).id;
    const row = addRow(job, project.id, "Concept render");
    await call("config:save", { useMockAgents: true, imageProvider: "openai", trellisBaseUrl: `http://127.0.0.1:${port}` });
    try {
      const outcome = await call("cad:generate-trellis", { projectId: project.id, jobId: job, mediaId: row.id }).then(
        () => "resolved",
        (error: Error) => error.message
      );
      const sent = received
        .map((body) => {
          try {
            return Buffer.from(JSON.parse(body).imageBase64 ?? "", "base64").toString("latin1");
          } catch {
            return body;
          }
        })
        .join("\n");
      expect(sent).not.toContain("SECRET-DECOY-40");
      expect(received).toEqual([]);
      expect(outcome).toMatch(/outside|missing/i);
    } finally {
      await call("config:save", { useMockAgents: true, imageProvider: "openai" });
      dropRow(row.id);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("Trellis still uploads a real concept image inside media/", async () => {
    const http = require("node:http") as typeof import("node:http");
    const received: string[] = [];
    const server = http.createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        received.push(body);
        res.writeHead(500, { "content-type": "application/json" });
        res.end('{"error":"test server"}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as import("node:net").AddressInfo).port;
    const project = await call("project:create", "Trellis 40 real");
    const job = dbModule.createJob(db, project.id, []).id;
    const row = dbModule.saveReportMedia(db, {
      projectId: project.id,
      jobId: job,
      kind: "image",
      label: "Concept render",
      mime: "image/png",
      filePath: path.join(media, "decoy-40.png"),
    } as any);
    await call("config:save", { useMockAgents: true, imageProvider: "openai", trellisBaseUrl: `http://127.0.0.1:${port}` });
    try {
      await call("cad:generate-trellis", { projectId: project.id, jobId: job, mediaId: row.id }).catch(() => undefined);
      const sent = received.map((body) => Buffer.from(JSON.parse(body).imageBase64 ?? "", "base64").toString("latin1"));
      expect(sent).toContain("REAL-DECOY-40");
    } finally {
      await call("config:save", { useMockAgents: true, imageProvider: "openai" });
      dropRow(row.id);
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
