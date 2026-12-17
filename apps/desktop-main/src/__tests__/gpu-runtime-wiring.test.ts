/**
 * The two places the GPU runtime state's problem reaches the user
 * (labs/gpu-runtime-status.ts, called by ipc.ts and main.ts).
 *
 * readRuntimeState reports why it returned null through onProblem (fix 9).
 * That reason has two consumers, which were inline in ipc.ts and main.ts and
 * so had no test:
 *   - gpuDetectReply: the "gpu:detect" IPC reply. It carries `stateProblem`
 *     only when there is one, so the reply for a good state, or for no
 *     runtime at all, is exactly what it was.
 *   - loadStartupRuntime: startup. It logs one warning naming the problem and
 *     registers no managed Python; a good state registers its interpreter and
 *     logs nothing.
 *
 * readRuntimeState and runtimeDiskUsage are the real ones, run on temporary
 * folders; only detectGpu (which needs Python) and registerManagedPython
 * (process-wide state) are substituted.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gpuDetectReply, loadStartupRuntime } from "../labs/gpu-runtime-status.js";
import { gpuRuntimeDir, type GpuReport } from "../labs/gpu-runtime.js";

const REPORT = {
  gpus: [],
  primary: null,
  backend: "cpu",
  torch_index_url: null,
  uv_torch_backend: null,
  extra_packages: [],
  advice: "No GPU found.",
} as unknown as GpuReport;

let userData: string;
const statePath = () => join(gpuRuntimeDir(userData), "state.json");
const writeState = (content: string) => {
  mkdirSync(gpuRuntimeDir(userData), { recursive: true });
  writeFileSync(statePath(), content, "utf8");
};
const goodState = () => ({
  version: 1,
  backend: "cpu",
  torchIndexUrl: null,
  uvTorchBackend: null,
  packages: ["torch"],
  installedAt: "2026-01-01T00:00:00.000Z",
  pythonPath: process.execPath,
});

beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), "forge-gpu-wiring-"));
});
afterEach(() => rmSync(userData, { recursive: true, force: true }));

describe("gpu:detect reply", () => {
  const detect = (detectGpu: () => Promise<GpuReport> = async () => REPORT) =>
    gpuDetectReply(userData, "/usr/bin/python3", { detectGpu });

  it("carries stateProblem when the state file is corrupt", async () => {
    writeState("{ not json");
    const reply = await detect();
    expect(reply).toMatchObject({ report: REPORT, state: null });
    expect((reply as { stateProblem?: unknown }).stateProblem).toMatchObject({ kind: "corrupt", path: statePath() });
  });

  it("carries stateProblem when the runtime's interpreter was deleted", async () => {
    writeState(JSON.stringify({ ...goodState(), pythonPath: join(userData, "gone", "python") }));
    const reply = await detect();
    expect((reply as { stateProblem?: { kind: string } }).stateProblem?.kind).toBe("stale");
    expect(reply).toMatchObject({ state: null });
  });

  it("is exactly report, state and diskBytes for a good state: no stateProblem key", async () => {
    const saved = goodState();
    writeState(JSON.stringify(saved));
    const reply = await detect();
    expect(Object.keys(reply).sort()).toEqual(["diskBytes", "report", "state"]);
    expect(reply).toEqual({ report: REPORT, state: saved, diskBytes: Buffer.byteLength(JSON.stringify(saved)) });
  });

  it("is exactly report, null state and 0 bytes when nothing was ever installed", async () => {
    const reply = await detect();
    expect(reply).toEqual({ report: REPORT, state: null, diskBytes: 0 });
  });

  it("passes the configured Python to detection", async () => {
    const detectGpu = jest.fn(async () => REPORT);
    await gpuDetectReply(userData, "/opt/python3", { detectGpu });
    expect(detectGpu).toHaveBeenCalledWith({ pythonPath: "/opt/python3" });
  });

  it("keeps the old error reply when detection fails", async () => {
    const reply = await detect(async () => {
      throw new Error("Could not locate the bundled lab runner.");
    });
    expect(reply).toEqual({ error: "Could not locate the bundled lab runner.", state: null, diskBytes: 0 });
  });
});

describe("startup", () => {
  const start = () => {
    const warn = jest.fn();
    const registerManagedPython = jest.fn();
    return { warn, registerManagedPython, done: loadStartupRuntime(userData, { warn, registerManagedPython }) };
  };

  it("warns once, naming the problem, and registers no managed Python for a corrupt state", async () => {
    writeState("{ not json");
    const { warn, registerManagedPython, done } = start();
    await done;
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toMatch(/^GPU runtime state ignored \(corrupt\): The state file is not valid JSON: /);
    expect(registerManagedPython).toHaveBeenCalledWith(null);
  });

  it("warns for an interpreter that was deleted", async () => {
    const gone = join(userData, "gone", "python");
    writeState(JSON.stringify({ ...goodState(), pythonPath: gone }));
    const { warn, registerManagedPython, done } = start();
    await done;
    expect(warn).toHaveBeenCalledWith(`GPU runtime state ignored (stale): The runtime's interpreter is missing: ${gone}`);
    expect(registerManagedPython).toHaveBeenCalledWith(null);
  });

  it("registers the interpreter and logs nothing for a good state", async () => {
    writeState(JSON.stringify(goodState()));
    const { warn, registerManagedPython, done } = start();
    await done;
    expect(warn).not.toHaveBeenCalled();
    expect(registerManagedPython).toHaveBeenCalledTimes(1);
    expect(registerManagedPython).toHaveBeenCalledWith(process.execPath);
  });

  it("logs nothing when nothing was ever installed", async () => {
    const { warn, registerManagedPython, done } = start();
    await done;
    expect(warn).not.toHaveBeenCalled();
    expect(registerManagedPython).toHaveBeenCalledWith(null);
  });

  it("still registers no managed Python if reading the state rejects outright", async () => {
    const warn = jest.fn();
    const registerManagedPython = jest.fn();
    await loadStartupRuntime(userData, {
      warn,
      registerManagedPython,
      readRuntimeState: async () => {
        throw new Error("boom");
      },
    });
    expect(registerManagedPython).toHaveBeenCalledWith(null);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("startup with the default warn", () => {
  /*
   * Every test above passes its own warn, so none of them would notice the
   * default going quiet. These leave warn out and watch console.warn, which
   * is where the message has to land in the running app. Only
   * registerManagedPython is substituted: it sets process-wide state.
   */
  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    warnSpy = jest.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => warnSpy.mockRestore());

  it("writes the problem to console.warn for a corrupt state", async () => {
    writeState("{ not json");
    const registerManagedPython = jest.fn();
    await loadStartupRuntime(userData, { registerManagedPython });
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0]![0]).toMatch(/^GPU runtime state ignored \(corrupt\): The state file is not valid JSON: /);
    expect(registerManagedPython).toHaveBeenCalledWith(null);
  });

  it("writes nothing to console.warn for a good state", async () => {
    writeState(JSON.stringify(goodState()));
    const registerManagedPython = jest.fn();
    await loadStartupRuntime(userData, { registerManagedPython });
    expect(warnSpy).not.toHaveBeenCalled();
    expect(registerManagedPython).toHaveBeenCalledWith(process.execPath);
  });
});
