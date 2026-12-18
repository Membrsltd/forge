/**
 * Every file the CAD export handlers record as report media must be servable
 * by the desktop forge-media:// protocol (main.ts) and the web build's
 * /media-abs route (apps/web/src/server.ts), which share media-roots.ts.
 * Paths outside userData/media and userData/exports stay refused.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const mockHandlers = new Map<string, (event: unknown, payload: unknown) => Promise<unknown>>();
let mockUserData = "";

jest.mock("electron", () => ({
  app: { getPath: () => mockUserData, getVersion: () => "0.0.0", isPackaged: false, on: () => {} },
  ipcMain: {
    handle: (channel: string, fn: (event: unknown, payload: unknown) => Promise<unknown>) => mockHandlers.set(channel, fn),
    on: () => {},
    removeHandler: () => {},
  },
  BrowserWindow: { getAllWindows: () => [] },
  dialog: {},
  shell: {},
  nativeTheme: {},
}));
jest.mock("../db.js");

import * as db from "../db.js";
import { mediaRoots, resolveForgeMediaUrl, resolveMediaAbsPath } from "../media-roots.js";

const mocked = jest.mocked(db);
const repo = path.resolve(__dirname, "../../../..");
const read = (rel: string) => fs.readFileSync(path.join(repo, rel), "utf8");

/** The URL the renderer builds for desktop media (web-helpers.ts mediaUrl). */
const forgeMediaUrl = (filePath: string) => `forge-media://${encodeURI(filePath.replace(/\\/g, "/"))}`;

const report = {
  id: "r1",
  projectId: "p1",
  jobId: "job-42",
  createdAt: "2026-12-17T10:00:00.000Z",
  payload: {
    summary: "Folding bike rack",
    generatedAt: "2026-12-17T10:00:00.000Z",
    prototypePlan: ["Cut the plate"],
    cad: { summary: "", outputs: [], primitive: "box", dimensions: { width: 120, height: 40, depth: 80, unit: "mm" } },
    simulation: { materials: [{ item: "Aluminium plate", quantity: "1" }] },
  },
};

let outside = "";

beforeAll(async () => {
  // a userData folder with a space, as on real profiles ("Application Support")
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "forge-media-serving-"));
  mockUserData = path.join(base, "Application Support", "forge");
  fs.mkdirSync(path.join(mockUserData, "media"), { recursive: true });
  outside = path.join(base, "secret.txt");
  fs.writeFileSync(outside, "not media");
  const { registerIpcHandlers } = await import("../ipc.js");
  registerIpcHandlers({} as never);
});

beforeEach(() => {
  jest.clearAllMocks();
  mocked.getReportByJob.mockReturnValue(report as never);
  mocked.getParsedIdea.mockReturnValue(null as never);
  mocked.listProjects.mockReturnValue([{ id: "p1", name: "Bike Rack" }] as never);
  mocked.saveReportMedia.mockImplementation(((_db: unknown, input: Record<string, unknown>) => ({ id: "m", createdAt: "", ...input })) as never);
});

const exportedMediaPaths = async () => {
  for (const channel of ["cad:export-gltf", "cad:export-blueprint-svg", "cad:export-blueprint-pdf", "cad:export-animation"]) {
    await mockHandlers.get(channel)!({}, { projectId: "p1", jobId: "job-42" });
  }
  return mocked.saveReportMedia.mock.calls.map((call) => call[1].filePath);
};

describe("export media is servable", () => {
  it("both roots are userData/media and userData/exports", () => {
    expect(mediaRoots(mockUserData)).toEqual([path.join(mockUserData, "media"), path.join(mockUserData, "exports")]);
  });

  it("forge-media:// serves every media file the export handlers record", async () => {
    const paths = await exportedMediaPaths();
    expect(paths).toHaveLength(6);
    for (const filePath of paths) {
      expect([filePath, resolveForgeMediaUrl(forgeMediaUrl(filePath), mockUserData)]).toEqual([filePath, fs.realpathSync(filePath)]);
    }
  });

  it("/media-abs serves every media file the export handlers record", async () => {
    const paths = await exportedMediaPaths();
    for (const filePath of paths) {
      const resolved = resolveMediaAbsPath(filePath, mockUserData);
      expect([filePath, resolved?.path]).toEqual([filePath, fs.realpathSync(filePath)]);
      // the route sends path.relative(root, path) from root: that must land on the same file
      expect(path.join(resolved!.root, path.relative(resolved!.root, resolved!.path))).toBe(resolved!.path);
    }
  });

  it("pipeline media in userData/media is still served by both", () => {
    const blueprint = path.join(mockUserData, "media", "blueprint-job-42-1.svg");
    fs.writeFileSync(blueprint, "<svg/>");
    expect(resolveForgeMediaUrl(forgeMediaUrl(blueprint), mockUserData)).toBe(fs.realpathSync(blueprint));
    expect(resolveMediaAbsPath(blueprint, mockUserData)?.path).toBe(fs.realpathSync(blueprint));
  });
});

describe("path traversal and other paths stay refused", () => {
  const cases = (): [string, string][] => {
    const exportsDir = path.join(mockUserData, "exports");
    fs.mkdirSync(exportsDir, { recursive: true });
    const sibling = path.join(mockUserData, "exports-evil");
    fs.mkdirSync(sibling, { recursive: true });
    fs.writeFileSync(path.join(sibling, "x.svg"), "<svg/>");
    fs.writeFileSync(path.join(mockUserData, "config.json"), "{}");
    const link = path.join(exportsDir, "link.svg");
    if (!fs.existsSync(link)) fs.symlinkSync(outside, link);
    return [
      ["dot-dot out of exports", `${exportsDir}/../../../secret.txt`],
      ["dot-dot out of media", `${mockUserData}/media/../../../secret.txt`],
      ["userData itself (not a media root)", path.join(mockUserData, "config.json")],
      ["sibling folder sharing the prefix", path.join(sibling, "x.svg")],
      ["symlink in exports pointing outside", link],
      ["a directory", exportsDir],
      ["a missing file", path.join(exportsDir, "nope.svg")],
      ["the file outside userData", outside],
    ];
  };

  it("forge-media:// refuses each", () => {
    for (const [label, p] of cases()) expect([label, resolveForgeMediaUrl(forgeMediaUrl(p), mockUserData)]).toEqual([label, null]);
  });

  it("forge-media:// refuses encoded dot-dot and malformed escapes", () => {
    const exportsDir = path.join(mockUserData, "exports").replace(/\\/g, "/");
    expect(resolveForgeMediaUrl(`forge-media://${encodeURI(exportsDir)}/%2E%2E/%2E%2E/%2E%2E/secret.txt`, mockUserData)).toBeNull();
    expect(resolveForgeMediaUrl(`forge-media://${encodeURI(exportsDir)}/%E0%A4%A`, mockUserData)).toBeNull();
  });

  it("/media-abs refuses each", () => {
    for (const [label, p] of cases()) expect([label, resolveMediaAbsPath(p, mockUserData)]).toEqual([label, null]);
    expect(resolveMediaAbsPath("", mockUserData)).toBeNull();
  });
});

describe("main.ts and the web server use the shared resolver", () => {
  it("main.ts forge-media:// protocol calls resolveForgeMediaUrl with userData", () => {
    const main = read("apps/desktop-main/src/main.ts");
    const at = main.indexOf('protocol.registerFileProtocol("forge-media"');
    expect(at).toBeGreaterThan(-1);
    const handler = main.slice(at, main.indexOf("});", at));
    expect(handler).toMatch(/resolveForgeMediaUrl\(request\.url, app\.getPath\("userData"\)\)/);
    expect(main).toMatch(/import \{[^}]*\bresolveForgeMediaUrl\b[^}]*\} from "\.\/media-roots\.js";/);
  });

  it("the web server's /media-abs route calls resolveMediaAbsPath with userData", () => {
    const server = read("apps/web/src/server.ts");
    const at = server.indexOf('"/media-abs"');
    const route = server.slice(at, server.indexOf("\n);", at));
    expect(route).toMatch(/resolveMediaAbsPath\(queryPath, electronApp\.getPath\("userData"\)\)/);
    expect(route).not.toContain("MEDIA_ROOT");
    expect(server).toMatch(/import \{[^}]*\bresolveMediaAbsPath\b[^}]*\} from "\.\.\/\.\.\/desktop-main\/src\/media-roots\.js";/);
  });
});
