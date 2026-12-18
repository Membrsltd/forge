/**
 * A SimLabSource backed by the app's own channels.
 *
 * The panel is written against SimLabSource and does not care where the
 * figures come from; this is the real one, as opposed to mockSimLabSource,
 * which stands in when the app is not there (the browser build, and tests).
 * It deliberately carries no `mock` flag, so the panel stops warning that the
 * numbers are invented.
 */
import type {
  SimLabBudget,
  SimLabCaps,
  SimLabEvent,
  SimLabJob,
  SimLabSource,
  SimLabStatus,
} from "./simlabContract.js";

type Bridge = {
  pauseSimLab: (runId: string) => Promise<unknown>;
  resumeSimLab: (runId: string) => Promise<unknown>;
  stopSimLab: (runId: string) => Promise<unknown>;
  onSimLabStatus: (callback: (payload: unknown) => void) => () => void;
};

const bridge = (): Bridge | null => {
  if (typeof window === "undefined") return null;
  const forge = (window as unknown as { forge?: Partial<Bridge> }).forge;
  if (!forge?.onSimLabStatus || !forge.pauseSimLab || !forge.resumeSimLab || !forge.stopSimLab) {
    return null;
  }
  return forge as Bridge;
};

/**
 * A run that has just started and reported nothing yet: no attempts, no
 * archive, nothing measured. Shown until the first push arrives, so the panel
 * never fills the gap with figures nobody produced.
 */
export const emptySimLabStatus = (jobId: string): SimLabStatus => ({
  jobId,
  state: "running",
  stoppedBecause: null,
  inFlight: null,
  elapsedMs: 0,
  attempts: [],
  budget: {
    limits: { wallClockMs: 0, modelCalls: 0, maxAttempts: 0 },
    used: { wallClockMs: 0, modelCalls: 0, attempts: 0 },
  },
  bestSoFar: null,
  archive: { columnAxis: "mechanism", blockers: [], columns: [], cells: [] },
  labs: { available: [], notAvailable: [] },
  progress: {
    attemptsTried: 0,
    kept: 0,
    rejected: 0,
    screenedOut: 0,
    targetsMet: 0,
    targetsNotMet: 0,
    targetsNotMeasured: 0,
    archive: { measured: 0, notMeasured: 0, empty: 0 },
  },
  screeningRejections: [],
});

/** True when the app's Simulator Lab channels are present. */
export const simLabChannelsAvailable = (): boolean => bridge() !== null;

export type IpcSimLabSourceOptions = {
  job: SimLabJob;
  initialStatus: SimLabStatus;
};

/**
 * Wraps the channels in the shape the panel expects.
 *
 * Status arrives as a push, so the source keeps the last one it was sent and
 * hands that to a late subscriber rather than inventing an empty run.
 */
export const createIpcSimLabSource = ({ job, initialStatus }: IpcSimLabSourceOptions): SimLabSource => {
  let status: SimLabStatus = initialStatus;
  const listeners = new Set<(event: SimLabEvent) => void>();
  let unsubscribeBridge: (() => void) | null = null;

  const emit = (event: SimLabEvent) => {
    // A listener that throws must not stop the others hearing the run.
    for (const listener of [...listeners]) {
      try {
        listener(event);
      } catch {
        // deliberately ignored: a broken panel must not break the run
      }
    }
  };

  const attach = () => {
    const api = bridge();
    if (!api || unsubscribeBridge) return;
    unsubscribeBridge = api.onSimLabStatus((payload) => {
      if (!payload || typeof payload !== "object") return;
      const next = payload as SimLabStatus;
      if (next.jobId && next.jobId !== job.id) return;
      status = next;
      emit({ type: "status", status: next });
      if (next.stoppedBecause) {
        emit({ type: "stopped", reason: next.stoppedBecause });
      }
    });
  };

  const control = async (name: "pauseSimLab" | "resumeSimLab" | "stopSimLab") => {
    const api = bridge();
    if (!api) throw new Error("The Simulator Lab is only available in the desktop app.");
    await api[name](job.id);
  };

  return {
    job,
    // What this source can do, not the run's budget: the budget is fixed by
    // the preset when the run starts (see setBudget below).
    caps: (): SimLabCaps => ({
      canPause: true,
      canResume: true,
      canStop: true,
      canSetBudget: false,
      budgetCeiling: status.budget.limits,
      archiveColumnAxes: [status.archive.columnAxis],
    }),
    getStatus: (): SimLabStatus => status,
    subscribe(listener) {
      listeners.add(listener);
      attach();
      // A new subscriber is told where the run is now, before any event.
      try {
        listener({ type: "status", status });
      } catch {
        // deliberately ignored, as above
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && unsubscribeBridge) {
          unsubscribeBridge();
          unsubscribeBridge = null;
        }
      };
    },
    pause: () => control("pauseSimLab"),
    resume: () => control("resumeSimLab"),
    stop: () => control("stopSimLab"),
    setBudget: (_budget: Partial<SimLabBudget>) => {
      // The caps are fixed by the preset when a run starts. Changing them
      // mid-run would make the budget figures already shown untrue, so this
      // says so rather than pretending to apply them.
      throw new Error("A run's budget is set by its preset when it starts, and cannot be changed while it runs.");
    },
  };
};
