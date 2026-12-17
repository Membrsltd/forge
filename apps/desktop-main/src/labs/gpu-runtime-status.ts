// Where the managed GPU runtime's state reaches the user: the "gpu:detect" IPC
// reply (Settings) and startup. Both were inline in ipc.ts and main.ts, which
// cannot be loaded under Jest; here they are plain functions with their
// dependencies passed in, so the state problem's path to the user is tested.

import { detectGpu, readRuntimeState, runtimeDiskUsage, type GpuReport, type RuntimeState, type RuntimeStateProblem } from "./gpu-runtime.js";
import { registerManagedPython } from "./lab-runner.js";

export type GpuDetectReply =
  | { report: GpuReport; state: RuntimeState | null; diskBytes: number; stateProblem?: RuntimeStateProblem }
  | { error: string; state: null; diskBytes: 0 };

type DetectDeps = {
  detectGpu: typeof detectGpu;
  readRuntimeState: typeof readRuntimeState;
  runtimeDiskUsage: typeof runtimeDiskUsage;
};

/**
 * The "gpu:detect" reply. A state file that is there but unusable still reads
 * as "no runtime" (state null); `stateProblem` says why, and the key is only
 * present when there is one, so the reply for a good state or for no runtime
 * at all is exactly what it was.
 */
export const gpuDetectReply = async (
  userDataPath: string,
  pythonPath: string | undefined,
  deps: Partial<DetectDeps> = {}
): Promise<GpuDetectReply> => {
  const use: DetectDeps = { detectGpu, readRuntimeState, runtimeDiskUsage, ...deps };
  try {
    const report = await use.detectGpu({ pythonPath });
    const problems: RuntimeStateProblem[] = [];
    const state = await use.readRuntimeState(userDataPath, { onProblem: (problem) => void problems.push(problem) });
    const diskBytes = await use.runtimeDiskUsage(userDataPath);
    const stateProblem = problems[0];
    return { report, state, diskBytes, ...(stateProblem ? { stateProblem } : {}) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "GPU detection failed", state: null, diskBytes: 0 };
  }
};

type StartupDeps = {
  readRuntimeState: typeof readRuntimeState;
  registerManagedPython: (pythonPath: string | null) => void;
  warn: (message: string) => void;
};

/**
 * Pick up a GPU runtime provisioned in an earlier session, so the
 * deep-learning labs are available at once. Failure is harmless (the
 * classical labs do not need it): no managed Python is registered, and an
 * unusable state file is named in one warning rather than ignored silently.
 */
export const loadStartupRuntime = (userDataPath: string, deps: Partial<StartupDeps> = {}): Promise<void> => {
  const use: StartupDeps = {
    readRuntimeState,
    registerManagedPython,
    warn: (message) => console.warn(message),
    ...deps,
  };
  return use
    .readRuntimeState(userDataPath, {
      onProblem: (problem) => use.warn(`GPU runtime state ignored (${problem.kind}): ${problem.message}`),
    })
    .then((state) => use.registerManagedPython(state?.pythonPath ?? null))
    .catch(() => use.registerManagedPython(null));
};
