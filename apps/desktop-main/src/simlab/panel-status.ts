/**
 * Translates a run into the shape the Simulator Lab panel reads.
 *
 * The engine and the panel were built against separate contracts: the engine
 * speaks of `status` / `stopReason` / `provenance: "rdkit"`, the panel of
 * `state` / `stoppedBecause` / `provenance: { lab, runId, at }`. Rather than
 * bend either, this maps one to the other in one place, where the mapping can
 * be read and tested.
 *
 * The one rule it will not bend: a quantity no tool produced arrives as
 * `value: null` with a "not measured: …" reason, never as a number. Every
 * branch below preserves that.
 */
import type {
  SimLabArchiveCell as EngineArchiveCell,
  SimLabAttempt as EngineAttempt,
  SimLabBudgetsUsed,
  SimLabCaps,
  SimLabMeasurement as EngineMeasurement,
  SimLabStopReason,
  SimLabTarget,
  SimLabTargetDistance as EngineDistance,
} from "./types.js";
import { isMeasured } from "./types.js";

// The panel's own shapes, named here so this file states the contract it
// writes to rather than importing across the app boundary.
export type PanelProvenance = { lab: string; runId: string; at: string };
export type PanelMeasurement =
  | { name: string; value: number; unit: string; provenance: PanelProvenance }
  | { name: string; value: null; unit: string; provenance: `not measured: ${string}` };

export type PanelAttempt = {
  change: string;
  /** The molecule drawn, when the attempt is about one. */
  structure?: string;
  why: string;
  tools: string[];
  measurements: PanelMeasurement[];
  decision: "kept" | "rejected";
  reason: string;
};

export type PanelDistance =
  | { target: string; distance: number; unit: string; met: boolean; provenance: PanelProvenance }
  | { target: string; distance: null; unit: string; met: null; provenance: `not measured: ${string}` };

export type PanelArchiveCell =
  | { blocker: string; column: string; state: "measured"; attemptIndex: number }
  | { blocker: string; column: string; state: "empty" };

export type PanelStatus = {
  jobId: string;
  state: "idle" | "running" | "paused" | "stopped";
  stoppedBecause: string | null;
  inFlight: { index: number; change: string; why: string; tools: string[]; startedAt: string } | null;
  elapsedMs: number;
  attempts: PanelAttempt[];
  budget: { limits: { wallClockMs: number; modelCalls: number; maxAttempts: number }; used: SimLabBudgetsUsed };
  bestSoFar: { attemptIndex: number; distances: PanelDistance[] } | null;
  archive: { columnAxis: "mechanism"; blockers: string[]; columns: string[]; cells: PanelArchiveCell[] };
  labs: { available: { id: string; name: string }[]; notAvailable: { id: string; name: string; reason: string }[] };
  progress: {
    attemptsTried: number;
    kept: number;
    rejected: number;
    screenedOut: number;
    targetsMet: number;
    targetsNotMet: number;
    targetsNotMeasured: number;
    archive: { measured: number; notMeasured: number; empty: number };
  };
  screeningRejections: { change: string; reason: string; predictedMargin: unknown }[];
};

export type PanelJob = {
  id: string;
  projectId: string;
  goal: string;
  targets: { name: string; comparator: "<=" | ">="; value: number; unit: string }[];
  budget: { wallClockMs: number; modelCalls: number; maxAttempts: number };
  createdAt: string;
};

/**
 * The job as the panel reads it. The engine keeps an id and a metric per
 * target; the panel shows the metric as the target's name, so the mapping
 * happens here rather than in a cast at the call site.
 */
export const toPanelJob = (input: {
  id: string;
  projectId: string;
  goal: string;
  targets: readonly SimLabTarget[];
  caps: SimLabCaps;
  createdAt: string;
}): PanelJob => ({
  id: input.id,
  projectId: input.projectId,
  goal: input.goal,
  targets: input.targets
    // The panel shows "<=" and ">=" only; an "=" target has no bar to fill.
    .filter((t): t is SimLabTarget & { comparator: "<=" | ">=" } => t.comparator !== "=")
    .map((t) => ({ name: t.metric, comparator: t.comparator, value: t.value, unit: t.unit })),
  budget: {
    wallClockMs: input.caps.wallClockMs,
    modelCalls: input.caps.modelCalls,
    maxAttempts: input.caps.maxAttempts,
  },
  createdAt: input.createdAt,
});

/** Plain words for why a run ended, for a reader who did not write the code. */
export const stopReasonInWords = (reason: SimLabStopReason): string => {
  switch (reason.kind) {
    case "all-targets-met":
      return "Every target was met.";
    case "user-stop":
      return "You stopped the run.";
    case "no-measurable-progress":
      return `Nothing it tried moved a target for ${reason.rounds} rounds, so it stopped rather than keep spending.`;
    case "wall-clock-budget":
      return `It reached its time limit of ${Math.round(reason.limitMs / 60000)} minutes.`;
    case "model-call-budget":
      return `It reached its limit of ${reason.limit} model calls.`;
    case "max-attempts":
      return `It reached its limit of ${reason.limit} attempts.`;
    case "cost-climbing-without-improvement":
      return `Cost kept rising without a target getting closer for ${reason.rounds} rounds.`;
    default:
      return "The run ended.";
  }
};

const toPanelMeasurement = (m: EngineMeasurement, runId: string, at: string): PanelMeasurement =>
  isMeasured(m)
    ? { name: m.name, value: m.value, unit: m.unit, provenance: { lab: m.provenance, runId, at } }
    : {
        name: m.name,
        value: null,
        unit: m.unit ?? "",
        // The engine's provenance already reads "not measured: …"; it is the
        // reason, and it is carried through untouched.
        provenance: m.provenance as `not measured: ${string}`,
      };

const toPanelDistance = (
  d: EngineDistance,
  targets: readonly SimLabTarget[],
  runId: string,
  at: string
): PanelDistance => {
  const target = targets.find((t) => t.id === d.targetId);
  return {
    target: target?.metric ?? d.targetId,
    distance: d.distance,
    unit: d.unit,
    met: d.met,
    provenance: { lab: "simlab", runId, at },
  };
};

export type PanelStatusInput = {
  jobId: string;
  state: PanelStatus["state"];
  stopReason: SimLabStopReason | null;
  targets: readonly SimLabTarget[];
  attempts: readonly EngineAttempt[];
  archive: readonly EngineArchiveCell[];
  bestSoFarAttemptId: string | null;
  bestSoFarDistances: readonly EngineDistance[];
  caps: SimLabCaps;
  budgetsUsed: SimLabBudgetsUsed;
  elapsedMs: number;
  labsAvailable: { id: string; name: string }[];
  labsMissing: { id: string; name: string; reason: string }[];
  /** Molecule drawings by the change they belong to, where there are any. */
  drawings?: Record<string, string>;
};

export const toPanelStatus = (input: PanelStatusInput): PanelStatus => {
  const runId = input.jobId;
  const attempts: PanelAttempt[] = input.attempts.map((a) => ({
    change: a.change,
    ...(input.drawings?.[a.change] ? { structure: input.drawings[a.change] } : {}),
    why: a.why,
    tools: [...a.tools],
    measurements: a.measurements.map((m) => toPanelMeasurement(m, runId, a.finishedAt)),
    decision: a.decision === "keep" ? "kept" : "rejected",
    reason: a.reason,
  }));

  const indexOf = (attemptId: string | null) =>
    attemptId === null ? -1 : input.attempts.findIndex((a) => a.id === attemptId);

  // Rows are the blockers attempts actually attacked, columns the mechanisms
  // they used: an axis invented up front would show cells nothing could fill.
  const blockers = [...new Set(input.archive.map((c) => c.blocker))];
  const columns = [...new Set(input.archive.map((c) => c.mechanism))];
  const cells: PanelArchiveCell[] = [];
  for (const blocker of blockers) {
    for (const column of columns) {
      const cell = input.archive.find((c) => c.blocker === blocker && c.mechanism === column);
      const at = cell ? indexOf(cell.eliteAttemptId) : -1;
      cells.push(
        cell && at >= 0
          ? { blocker, column, state: "measured", attemptIndex: at }
          : { blocker, column, state: "empty" }
      );
    }
  }

  const distances = input.bestSoFarDistances.map((d) => toPanelDistance(d, input.targets, runId, new Date().toISOString()));
  const measuredTargetIds = new Set(input.bestSoFarDistances.map((d) => d.targetId));

  const kept = attempts.filter((a) => a.decision === "kept").length;
  const screenedOut = input.attempts.filter((a) =>
    a.measurements.length === 0 || a.reason.toLowerCase().includes("screening")
  ).length;

  return {
    jobId: input.jobId,
    state: input.state,
    stoppedBecause: input.stopReason ? stopReasonInWords(input.stopReason) : null,
    inFlight: null,
    elapsedMs: input.elapsedMs,
    attempts,
    budget: {
      limits: {
        wallClockMs: input.caps.wallClockMs,
        modelCalls: input.caps.modelCalls,
        maxAttempts: input.caps.maxAttempts,
      },
      used: input.budgetsUsed,
    },
    bestSoFar:
      indexOf(input.bestSoFarAttemptId) >= 0
        ? { attemptIndex: indexOf(input.bestSoFarAttemptId), distances }
        : null,
    archive: { columnAxis: "mechanism", blockers, columns, cells },
    labs: { available: input.labsAvailable, notAvailable: input.labsMissing },
    progress: {
      attemptsTried: attempts.length,
      kept,
      rejected: attempts.length - kept,
      screenedOut,
      targetsMet: distances.filter((d) => d.met === true).length,
      targetsNotMet: distances.filter((d) => d.met === false).length,
      // A target nothing measured is counted apart from one that was missed.
      // Folding them together would read as a failure the run never tested.
      targetsNotMeasured: input.targets.filter((t) => !measuredTargetIds.has(t.id)).length,
      archive: {
        measured: cells.filter((c) => c.state === "measured").length,
        notMeasured: 0,
        empty: cells.filter((c) => c.state === "empty").length,
      },
    },
    screeningRejections: [],
  };
};
