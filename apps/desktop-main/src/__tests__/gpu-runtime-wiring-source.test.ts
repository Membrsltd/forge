/**
 * ipc.ts and main.ts must use the tested GPU-state wiring
 * (labs/gpu-runtime-status.ts) rather than their own copies.
 *
 * Neither file can be loaded under Jest (Electron, native sqlite), so this
 * reads their source, the same way gpu-runtime.test.ts checks the install
 * commands. gpu-runtime-wiring.test.ts tests what the two functions do; this
 * holds the app to calling them, so a later inline copy that drops
 * stateProblem or the warning cannot pass unnoticed.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const source = (file: string) => readFileSync(join(__dirname, "..", file), "utf8");

/** The body of the ipcMain.handle(channel, ...) registration, up to the next one. */
const handlerBody = (ipc: string, channel: string): string => {
  const start = ipc.indexOf(`ipcMain.handle("${channel}"`);
  if (start < 0) return "";
  const next = ipc.indexOf("ipcMain.handle(", start + 1);
  return ipc.slice(start, next < 0 ? undefined : next);
};

describe("gpu:detect in ipc.ts", () => {
  const ipc = source("ipc.ts");
  const body = handlerBody(ipc, "gpu:detect");

  it("is registered", () => {
    expect(body).not.toBe("");
  });

  it("answers with gpuDetectReply, passing the user data folder and the configured Python", () => {
    expect(body).toMatch(/return\s+gpuDetectReply\(\s*app\.getPath\("userData"\),\s*config\.pythonPath\s*\)/);
  });

  it("does not build the reply itself", () => {
    expect(body).not.toMatch(/readRuntimeState\(/);
    expect(body).not.toMatch(/detectGpu\(/);
  });
});

describe("startup in main.ts", () => {
  const main = source("main.ts");

  it("loads the runtime through loadStartupRuntime", () => {
    expect(main).toMatch(/loadStartupRuntime\(\s*app\.getPath\("userData"\)\s*\)/);
  });

  it("does not read the runtime state itself", () => {
    expect(main).not.toMatch(/readRuntimeState\(/);
  });
});
