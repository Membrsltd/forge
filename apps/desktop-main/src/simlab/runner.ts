/**
 * The Simulator Lab loop.
 *
 * A job seeded from a Hold or No-go verdict keeps proposing changes aimed at
 * the constraints that blocked it, measuring each one through the screening
 * cascade, and keeping only what measurably helps — until a stop condition
 * says otherwise. Every round ends in a checkpoint, so a job survives a
 * restart and can be paused and resumed.
 *
 * The default proposer is deliberately not an LLM. It walks the levers the
 * seed read out of the report, one at a time and then in pairs, which is the
 * genetic-algorithm-shaped baseline the research notes recommend starting from:
 * cheap, deterministic, reproducible, and testable without a model. A model
 * proposer can be passed in later through `propose` without touching the loop.
 */
import { randomUUID } from "node:crypto";

import { runScreeningCascade } from "./cascade.js";
import { decideKeepOrReject } from "./keep-reject.js";
import { nextStopReason } from "./stop.js";
import type { SimLabCascadeStageRun } from "./cascade.js";
import type {
  SimLabArchiveCell,
  SimLabArchiveCellKey,
  SimLabAttempt,
  SimLabBestSoFar,
  SimLabBudgetsUsed,
  SimLabCaps,
  SimLabCheckpoint,
  SimLabCostBand,
  SimLabMeasurement,
  SimLabMetrics,
  SimLabStopReason,
  SimLabTarget,
  SimLabTargetDistance,
} from "./types.js";
import { isMeasured } from "./types.js";

/** One change to try, and the cell it is filed under. */
export type SimLabProposal = {
  change: string;
  why: string;
  cell: SimLabArchiveCellKey;
};

export type SimLabProposerInput = {
  targets: readonly SimLabTarget[];
  /** Levers the seed found, as plain words an attempt can be judged against. */
  levers: readonly string[];
  round: number;
  archive: readonly SimLabArchiveCell[];
};

export type SimLabProposer = (input: SimLabProposerInput) => SimLabProposal[];

const COST_BANDS: SimLabCostBand[] = ["low", "medium", "high"];

/**
 * Attempts in a row where no tool produced a number before the run gives up.
 * Without this a lab with no usable engine spends its whole budget in a
 * fraction of a second and reports a limit it never really worked against.
 */
const NOTHING_MEASURED_LIMIT = 8;

/**
 * A lever's cost band. One lever is cheap; combining two is not, and the
 * band is what stops the archive collapsing onto a single column.
 */
const bandFor = (leverCount: number, round: number): SimLabCostBand =>
  COST_BANDS[Math.min(leverCount - 1 + Math.floor(round / 4), COST_BANDS.length - 1)] ?? "high";

/**
 * Systematic lever variation: every lever against every unmet target on the
 * first pass, then pairs of levers. Nothing random, so a job replays the same
 * way — which matters when a result has to be explained.
 */
export const leverProposer: SimLabProposer = ({ targets, levers, round, archive }) => {
  if (levers.length === 0 || targets.length === 0) return [];
  const filled = new Set(archive.map((c) => `${c.blocker}|${c.mechanism}|${c.costBand}`));
  const out: SimLabProposal[] = [];

  const add = (blocker: string, mechanism: string, change: string, why: string, n: number) => {
    const cell: SimLabArchiveCellKey = { blocker, mechanism, costBand: bandFor(n, round) };
    if (filled.has(`${cell.blocker}|${cell.mechanism}|${cell.costBand}`)) return;
    out.push({ change, why, cell });
  };

  for (const target of targets) {
    for (const lever of levers) {
      add(
        target.metric,
        lever,
        `Change ${lever} to move ${target.metric} toward ${target.comparator} ${target.value} ${target.unit}`.trim(),
        `${target.metric} is the blocking constraint and ${lever} is a lever the report says this design can move.`,
        1
      );
    }
  }
  // Pairs only once single levers have been tried, so the cheap ones go first.
  if (round > 0) {
    for (const target of targets) {
      for (let i = 0; i < levers.length; i += 1) {
        for (let j = i + 1; j < levers.length; j += 1) {
          add(
            target.metric,
            `${levers[i]} + ${levers[j]}`,
            `Change ${levers[i]} and ${levers[j]} together to move ${target.metric}`,
            `Neither lever alone closed ${target.metric}; this tries them together.`,
            2
          );
        }
      }
    }
  }
  return out;
};

/** Distance from a measurement to its target. Unmeasured targets are left out. */
export const distancesFor = (
  targets: readonly SimLabTarget[],
  measurements: readonly SimLabMeasurement[]
): SimLabTargetDistance[] => {
  const out: SimLabTargetDistance[] = [];
  for (const target of targets) {
    const m = measurements.find((x) => x.name === target.metric);
    // No measurement means no distance. Scoring an unmeasured target would be
    // inventing the number the whole lab exists to avoid inventing.
    if (!m || !isMeasured(m)) continue;
    // A number that is not a number has no distance. The cascade already turns
    // these into absences before they get here; this is the second line, for
    // any caller that reaches the function directly. Without it NaN gave a
    // distance of NaN beside met: false, and negative infinity was reported as
    // meeting a "<=" target.
    if (!Number.isFinite(m.value)) continue;
    const gap =
      target.comparator === "<="
        ? m.value - target.value
        : target.comparator === ">="
          ? target.value - m.value
          : Math.abs(m.value - target.value) - (target.tolerance ?? 0);
    out.push({
      targetId: target.id,
      distance: Math.max(gap, 0),
      unit: target.unit,
      met: gap <= 0,
    });
  }
  return out;
};

const better = (a: readonly SimLabTargetDistance[], b: readonly SimLabTargetDistance[]): boolean => {
  const met = (d: readonly SimLabTargetDistance[]) => d.filter((x) => x.met).length;
  if (met(a) !== met(b)) return met(a) > met(b);
  const total = (d: readonly SimLabTargetDistance[]) => d.reduce((s, x) => s + Math.abs(x.distance), 0);
  return total(a) < total(b);
};

export type SimLabRunnerDeps = {
  jobId: string;
  projectId: string;
  targets: readonly SimLabTarget[];
  levers: readonly string[];
  caps: SimLabCaps;
  /** Runs one cascade stage. Supplied by the caller so tests need no engines. */
  run: SimLabCascadeStageRun;
  propose?: SimLabProposer;
  /** Persist a finished attempt. */
  onAttempt?: (attempt: SimLabAttempt) => void;
  /** Persist a round's checkpoint. */
  onCheckpoint?: (checkpoint: SimLabCheckpoint, metrics: SimLabMetrics) => void;
  /** Called after every attempt so the window can show progress. */
  onProgress?: (state: SimLabRunnerState) => void;
  /** "pause" leaves the job resumable; "stop" ends it. */
  control?: () => "pause" | "stop" | null;
  now?: () => number;
  startedAt?: number;
  resumeFrom?: SimLabCheckpoint | null;
};

export type SimLabRunnerState = {
  round: number;
  archive: SimLabArchiveCell[];
  bestSoFar: SimLabBestSoFar;
  budgetsUsed: SimLabBudgetsUsed;
  metrics: SimLabMetrics;
  attempts: SimLabAttempt[];
};

export type SimLabRunnerResult = SimLabRunnerState & {
  /** null when the loop stopped because it was paused. */
  stopReason: SimLabStopReason | null;
  paused: boolean;
};

/**
 * Runs the loop to a stop condition. Resolves rather than throwing on a stage
 * error: a lab that cannot measure something records that and carries on.
 */
export const runSimLabJob = async (deps: SimLabRunnerDeps): Promise<SimLabRunnerResult> => {
  const now = deps.now ?? Date.now;
  const startedAt = deps.startedAt ?? now();
  const propose = deps.propose ?? leverProposer;
  const resume = deps.resumeFrom ?? null;

  const archive: SimLabArchiveCell[] = resume ? [...resume.archive] : [];
  const attempts: SimLabAttempt[] = [];
  let bestSoFar: SimLabBestSoFar = resume?.bestSoFar ?? { attemptId: null, distances: [] };
  let budgetsUsed: SimLabBudgetsUsed = resume?.budgetsUsed ?? {
    wallClockMs: 0,
    modelCalls: 0,
    attempts: 0,
    expensiveEvaluations: 0,
  };
  let round = resume?.round ?? 0;
  let index = resume?.lastAttemptIndex ?? 0;
  let savedByScreening = 0;
  let nothingMeasuredRun = 0;
  let roundsSinceLastImprovement = 0;
  let roundsOfCostClimbingWithoutImprovement = 0;
  const history: SimLabMetrics["bestSoFarHistory"] = [];

  const metrics = (): SimLabMetrics => ({
    attempts: budgetsUsed.attempts,
    expensiveEvaluationsSavedByScreening: savedByScreening,
    archiveCellsFilled: archive.length,
    bestSoFarHistory: [...history],
    roundsSinceLastImprovement,
  });
  const state = (): SimLabRunnerState => ({
    round,
    archive: [...archive],
    bestSoFar,
    budgetsUsed: { ...budgetsUsed },
    metrics: metrics(),
    attempts: [...attempts],
  });

  let stopReason: SimLabStopReason | null = null;
  let paused = false;

  while (true) {
    budgetsUsed = { ...budgetsUsed, wallClockMs: now() - startedAt };
    const control = deps.control?.() ?? null;
    if (control === "pause") {
      paused = true;
      break;
    }
    if (nothingMeasuredRun >= NOTHING_MEASURED_LIMIT) {
      stopReason = { kind: "no-measurable-progress", rounds: round };
      break;
    }
    stopReason = nextStopReason({
      caps: deps.caps,
      budgetsUsed,
      // Every target, not merely every measured one. A run that never managed
      // to measure a target has not met it, and stopping with "every target
      // was met" would overstate what the trials actually showed.
      allTargetsMet:
        bestSoFar.distances.length === deps.targets.length &&
        bestSoFar.distances.every((d) => d.met),
      roundsSinceLastImprovement,
      roundsOfCostClimbingWithoutImprovement,
      userStopRequested: control === "stop",
    });
    if (stopReason) break;

    const unmet = deps.targets.filter(
      (t) => !bestSoFar.distances.find((d) => d.targetId === t.id)?.met
    );
    const batch = propose({ targets: unmet, levers: deps.levers, round, archive });
    if (batch.length === 0) {
      stopReason = { kind: "no-measurable-progress", rounds: roundsSinceLastImprovement };
      break;
    }

    let improvedThisRound = false;
    for (const proposal of batch) {
      budgetsUsed = { ...budgetsUsed, wallClockMs: now() - startedAt };
      if (deps.control?.() || nextStopReason({
        caps: deps.caps,
        budgetsUsed,
        allTargetsMet: false,
        roundsSinceLastImprovement,
        roundsOfCostClimbingWithoutImprovement,
      })) {
        break;
      }

      // eslint-disable-next-line no-await-in-loop
      const cascade = await runScreeningCascade({
        change: proposal.change,
        cell: proposal.cell,
        targets: deps.targets,
        run: deps.run,
      });
      const screenedOut = cascade.verdict === "rejected";
      if (screenedOut) savedByScreening += 1;

      const distances = distancesFor(deps.targets, cascade.measurements);
      // Nothing measured anything on this attempt. If that holds for several
      // in a row, no tool here can judge this design, and spending the rest of
      // the budget discovering that again would tell the person nothing.
      nothingMeasuredRun = cascade.measurements.some(isMeasured) ? 0 : nothingMeasuredRun + 1;
      const decision = decideKeepOrReject({
        cell: proposal.cell,
        distances,
        archive,
        screening: { verdict: screenedOut ? "rejected" : "ready", reason: screenedOut && "rejection" in cascade ? cascade.rejection.reason : undefined },
      });

      index += 1;
      const attempt: SimLabAttempt = {
        id: randomUUID(),
        jobId: deps.jobId,
        index,
        round,
        change: proposal.change,
        why: proposal.why,
        tools: cascade.tools,
        measurements: cascade.measurements,
        decision: decision.decision,
        reason: decision.reason,
        distances,
        cell: proposal.cell,
        startedAt: new Date(now()).toISOString(),
        finishedAt: new Date(now()).toISOString(),
      } as SimLabAttempt;
      attempts.push(attempt);
      deps.onAttempt?.(attempt);

      budgetsUsed = {
        ...budgetsUsed,
        attempts: budgetsUsed.attempts + 1,
        expensiveEvaluations: budgetsUsed.expensiveEvaluations + (screenedOut ? 0 : 1),
      };

      if (decision.decision === "keep") {
        const at = new Date(now()).toISOString();
        const existing = archive.find(
          (c) =>
            c.blocker === proposal.cell.blocker &&
            c.mechanism === proposal.cell.mechanism &&
            c.costBand === proposal.cell.costBand
        );
        if (existing) {
          existing.eliteAttemptId = attempt.id;
          existing.distances = distances;
          existing.visits += 1;
          existing.updatedAt = at;
        } else {
          archive.push({
            ...proposal.cell,
            eliteAttemptId: attempt.id,
            distances,
            visits: 1,
            filledAt: at,
            updatedAt: at,
          });
        }
        if (distances.length > 0 && (bestSoFar.attemptId === null || better(distances, bestSoFar.distances))) {
          bestSoFar = { attemptId: attempt.id, distances };
          improvedThisRound = true;
          history.push({ elapsedMs: now() - startedAt, attempts: budgetsUsed.attempts, distances });
        }
      }
      deps.onProgress?.(state());
    }

    roundsSinceLastImprovement = improvedThisRound ? 0 : roundsSinceLastImprovement + 1;
    roundsOfCostClimbingWithoutImprovement = improvedThisRound
      ? 0
      : roundsOfCostClimbingWithoutImprovement + 1;
    round += 1;

    deps.onCheckpoint?.(
      {
        savedAt: new Date(now()).toISOString(),
        round,
        lastAttemptIndex: index,
        archive: [...archive],
        bestSoFar,
        budgetsUsed: { ...budgetsUsed },
        pendingAttemptIds: [],
      },
      metrics()
    );
  }

  return { ...state(), stopReason, paused };
};
