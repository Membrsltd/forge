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
      /does not belong/i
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
    ).rejects.toThrow(/not .*picked/i);
    await expect(
      call("report:export-bundle", { projectId, jobId, format: "folder", destination: folder, includePdf: false })
    ).rejects.toThrow(/not .*picked/i);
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
      ).rejects.toThrow(/not .*picked/i);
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
