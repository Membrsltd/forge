// The plain summary at the top of the progress screen: what is happening
// now, how far along it is, roughly how long is left, and what to do if it
// is slow or fails. Pure, so it can be checked without a running analysis.

export type RunStage = { id: string; label: string };

export type RunSnapshot = {
  jobStatus: string;
  stages: RunStage[];
  stageStates: Record<string, string>;
  /** Steps finished or skipped. A failed step is not counted as done. */
  completedCount: number;
  elapsedMs: number;
  /** Demo mode: built-in sample results, done in seconds. */
  demo: boolean;
  /** A scenario run: one step whose length depends on how many scenarios it tries. */
  scenario?: boolean;
};

export type RunSummary = {
  now: string;
  percent: number;
  timeLeft: string;
  help: string;
};

const TYPICAL = "Usually 3–8 minutes in all";

export const timeLeft = ({ jobStatus, stages, completedCount, elapsedMs, demo, scenario }: RunSnapshot): string => {
  if (jobStatus === "completed") return "Done";
  if (jobStatus === "failed" || jobStatus === "cancelled") return "";
  if (demo) return "A few seconds left";
  if (scenario) return "Time left depends on how many scenarios it tries";
  if (completedCount === 0 || elapsedMs <= 0) return TYPICAL;
  const leftMs = (elapsedMs / completedCount) * Math.max(0, stages.length - completedCount);
  if (leftMs < 60_000) return "Less than a minute left";
  return `About ${Math.round(leftMs / 60_000)} min left`;
};

/** How many steps are done, for the step list and the progress bar. */
export const stepsHint = (done: boolean, completed: number, total: number) =>
  done ? (total === 1 ? "Finished" : `All ${total} steps finished`) : `${completed} of ${total} finished`;
export const stepsValueText = (completed: number, total: number) =>
  `${completed} of ${total} ${total === 1 ? "step" : "steps"} finished`;

/** Steps that count as done: completed or skipped, never failed. */
export const countDone = (stages: RunStage[], stageStates: Record<string, string>) =>
  stages.filter((stage) => stageStates[stage.id] === "completed" || stageStates[stage.id] === "skipped").length;

export const summariseRun = (run: RunSnapshot): RunSummary => {
  const { jobStatus, stages, stageStates, completedCount } = run;
  const total = stages.length;
  const percent = total ? Math.round((completedCount / total) * 100) : 0;
  const failedIndex = stages.findIndex((stage) => stageStates[stage.id] === "failed");
  const running = stages.find((stage) => stageStates[stage.id] === "running");

  if (jobStatus === "completed") {
    return { now: "Finished", percent: 100, timeLeft: timeLeft(run), help: "Your result is ready below." };
  }
  if (jobStatus === "cancelled") {
    return {
      now: "Stopped",
      percent,
      timeLeft: "",
      help: "You stopped this run. Nothing was lost; start again whenever you like.",
    };
  }
  if (jobStatus === "failed" || failedIndex >= 0) {
    const at = failedIndex >= 0 ? failedIndex : Math.min(completedCount, total - 1);
    return {
      now: `Stopped at step ${at + 1} of ${total}: ${stages[at]?.label ?? "an unknown step"}`,
      percent,
      timeLeft: "",
      help: "Your idea is saved. What to do is just below.",
    };
  }
  if (!running && total > 0 && completedCount >= total) {
    // Every step is done; the app is saving the report and its files.
    return {
      now: "Now: Saving the result",
      percent: 100,
      timeLeft: "",
      help: "All the steps are done. The result opens here in a moment.",
    };
  }
  return {
    now: running ? `Now: ${running.label}` : "Getting ready to start",
    percent,
    timeLeft: timeLeft(run),
    help: run.demo
      ? "Demo mode uses built-in sample results, so this finishes quickly."
      : "It keeps running if you leave this page. If nothing changes for 10 minutes, stop it and try again; your idea is saved.",
  };
};
