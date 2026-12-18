// Which kind of run a job is, and how a run ended, for reattaching to it and
// for the sidebar's label.

export type RunMode = "analysis" | "simulation";
/** A run that is still going: its job and its kind, kept together. */
export type ActiveRun = { jobId: string; mode: RunMode };
export type RunEnd = "finished" | "stopped";

/** A scenario run has one step, "simulation"; an analysis has all its steps. */
export const runModeFromStages = (stages: Record<string, string> | undefined): RunMode => {
  const keys = Object.keys(stages ?? {});
  return keys.length === 1 && keys[0] === "simulation" ? "simulation" : "analysis";
};

/** Completed runs finished; failed and cancelled ones stopped. */
export const runEndFromStatus = (jobStatus: string): RunEnd => (jobStatus === "completed" ? "finished" : "stopped");
