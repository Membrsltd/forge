/**
 * Runs the real cad:export-* handlers from ipc.ts with Electron and the
 * database module mocked: files go to a temp userData/exports folder and every
 * saveReportMedia call is recorded.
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

const mocked = jest.mocked(db);

const report = (jobId: string) => ({
  id: `report-${jobId}`,
  projectId: "p1",
  jobId,
  createdAt: "2026-12-17T10:00:00.000Z",
  payload: {
    summary: "Folding bike rack",
    generatedAt: "2026-12-17T10:00:00.000Z",
    prototypePlan: ["Cut the plate", "Drill the holes"],
    cad: { summary: "", outputs: [], primitive: "box", dimensions: { width: 120, height: 40, depth: 80, unit: "mm" } },
    simulation: { materials: [{ item: "6061 aluminium plate", quantity: "1" }], actionPlan: ["Order parts"] },
  },
});

const invoke = (channel: string, payload: unknown) => {
  const handler = mockHandlers.get(channel);
  if (!handler) throw new Error(`no handler for ${channel}`);
  return handler({}, payload);
};

beforeAll(async () => {
  mockUserData = fs.mkdtempSync(path.join(os.tmpdir(), "forge-ipc-export-"));
  const { registerIpcHandlers } = await import("../ipc.js");
  registerIpcHandlers({} as never);
});

beforeEach(() => {
  jest.clearAllMocks();
  mocked.getReportByJob.mockImplementation(((jobId: string) => report(jobId)) as never);
  mocked.getLatestReport.mockReturnValue(null as never);
  mocked.getParsedIdea.mockReturnValue(null as never);
  mocked.listProjects.mockReturnValue([{ id: "p1", name: "Bike Rack" }] as never);
  mocked.saveReportMedia.mockImplementation(((_db: unknown, input: Record<string, unknown>) => ({
    id: `media-${mocked.saveReportMedia.mock.calls.length}`,
    createdAt: "2026-12-17T10:00:00.000Z",
    ...input,
  })) as never);
});

/** The media records the handler asked to save, without the db argument. */
const savedMedia = () => mocked.saveReportMedia.mock.calls.map((call) => call[1]);

const exportsDir = () => path.join(mockUserData, "exports");

const CASES = [
  {
    channel: "cad:export-gltf",
    files: [
      { key: "gltfPath", name: "prototype-job-42.gltf", kind: "model", mime: "model/gltf+json" },
      { key: "glbPath", name: "prototype-job-42.glb", kind: "model", mime: "model/gltf-binary" },
    ],
  },
  {
    channel: "cad:export-blueprint-svg",
    files: [{ key: "svgPath", name: "blueprint-job-42.svg", kind: "image", mime: "image/svg+xml" }],
  },
  {
    channel: "cad:export-blueprint-pdf",
    files: [{ key: "pdfPath", name: "blueprint-job-42.pdf", kind: "document", mime: "application/pdf" }],
  },
  {
    channel: "cad:export-animation",
    files: [
      { key: "glbPath", name: "turntable-job-42.glb", kind: "model", mime: "model/gltf-binary" },
      { key: "svgPath", name: "build-sequence-job-42.svg", kind: "image", mime: "image/svg+xml" },
    ],
  },
] as const;

describe("cad:export-* handlers record every exported file as report media", () => {
  it.each(CASES)("$channel saves one media record per file, with its path, kind and ids", async ({ channel, files }) => {
    const result = (await invoke(channel, { projectId: "p1", jobId: "job-42" })) as Record<string, string>;

    const expectedPaths = Object.fromEntries(files.map((f) => [f.key, path.join(exportsDir(), f.name)]));
    expect(result).toEqual(expectedPaths);

    const media = savedMedia();
    expect(media).toHaveLength(files.length);
    files.forEach((file, i) => {
      expect(media[i]).toEqual(
        expect.objectContaining({
          projectId: "p1",
          jobId: "job-42",
          kind: file.kind,
          mime: file.mime,
          filePath: path.join(exportsDir(), file.name),
        })
      );
      expect(typeof media[i].label).toBe("string");
      expect(media[i].label.trim()).not.toBe("");
      // the recorded file is the one written to disk
      expect(fs.statSync(media[i].filePath).size).toBeGreaterThan(0);
    });
  });

  it("every .glb is recorded with kind 'model'", async () => {
    for (const { channel } of CASES) await invoke(channel, { projectId: "p1", jobId: "job-42" });
    const glbs = savedMedia().filter((m) => m.filePath.endsWith(".glb"));
    expect(glbs.map((m) => path.basename(m.filePath))).toEqual(["prototype-job-42.glb", "turntable-job-42.glb"]);
    for (const glb of glbs) expect(glb.kind).toBe("model");
  });

  it("labels tell the exports apart", async () => {
    for (const { channel } of CASES) await invoke(channel, { projectId: "p1", jobId: "job-42" });
    const labels = savedMedia().map((m) => m.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("records under the requested job even when the report comes from getLatestReport", async () => {
    mocked.getReportByJob.mockReturnValue(null as never);
    mocked.getLatestReport.mockReturnValue(report("older-job") as never);
    await invoke("cad:export-blueprint-pdf", { projectId: "p1", jobId: "job-42" });
    expect(mocked.getLatestReport).toHaveBeenCalledWith(expect.anything(), "p1");
    expect(savedMedia()).toEqual([
      expect.objectContaining({ projectId: "p1", jobId: "job-42", kind: "document", filePath: path.join(exportsDir(), "blueprint-job-42.pdf") }),
    ]);
  });

  it("saves no media when the ids are missing", async () => {
    for (const { channel } of CASES) {
      /*
       * The shared input rule now refuses a missing job id before the handler
       * body runs, and does so synchronously, so the refusal arrives as a
       * throw rather than a rejected promise. Either is correct, and the
       * validator's is the earlier one, so this accepts both shapes.
       */
      await expect(
        (async () => invoke(channel, { projectId: "p1" }))()
      ).rejects.toThrow(/Project and job id are required|payload\.jobId is not a valid id/);
    }
    expect(mocked.saveReportMedia).not.toHaveBeenCalled();
  });

  it.each(CASES)("$channel replaces the job's earlier media entry for the same file before saving", async ({ channel, files }) => {
    await invoke(channel, { projectId: "p1", jobId: "job-42" });
    await invoke(channel, { projectId: "p1", jobId: "job-42" });
    const deletes = mocked.deleteReportMediaForFile.mock.calls;
    const saves = mocked.saveReportMedia.mock.calls;
    expect(deletes).toHaveLength(files.length * 2);
    expect(saves).toHaveLength(files.length * 2);
    deletes.forEach((call, i) => {
      // same job and file as the save that follows it, and called before that save
      expect([call[1], call[2]]).toEqual([saves[i][1].jobId, saves[i][1].filePath]);
      expect(mocked.deleteReportMediaForFile.mock.invocationCallOrder[i]).toBeLessThan(
        mocked.saveReportMedia.mock.invocationCallOrder[i]
      );
    });
    expect(deletes.map((call) => path.basename(call[2]))).toEqual([...files, ...files].map((f) => f.name));
  });

  it("reports a media save failure as an export error", async () => {
    mocked.saveReportMedia.mockImplementation(() => {
      throw new Error("database is locked");
    });
    await expect(invoke("cad:export-gltf", { projectId: "p1", jobId: "job-42" })).rejects.toThrow(
      /glTF export failed: database is locked/
    );
  });
});
