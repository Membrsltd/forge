/**
 * When a Simulator Lab run should stop, and which of the reasons to report
 * when more than one is true at once.
 *
 * Pure: it reads the caps, what has been spent and how the run is going, and
 * names a reason or nothing at all. Acting on it is the caller's.
 *
 * The frozen contract has seven stop reasons. Six are computed here; the
 * seventh, user-stop, is not a condition but an instruction, and is honoured
 * whenever it is passed in.
 */

import type { SimLabBudgetsUsed, SimLabCaps, SimLabStopReason } from "./types.js";

export type SimLabStopInput = {
  caps: SimLabCaps;
  budgetsUsed: SimLabBudgetsUsed;
  /** Whether every target is met as things stand. */
  allTargetsMet: boolean;
  /** Rounds in a row in which no target got closer. */
  roundsSinceLastImprovement: number;
  /**
   * Rounds in a row in which the cost band rose and no target got closer.
   * Held to the same cap as a plain stall, since the contract gives only one.
   */
  roundsOfCostClimbingWithoutImprovement: number;
  /** Set when the person asked the run to stop. */
  userStopRequested?: boolean;
};

/**
 * A cap of 0 means no limit was given, not "stop at once".
 *
 * Treating it literally would end a run before its first attempt, and a preset
 * that leaves a cap unset is the ordinary way to say "no ceiling here".
 */
const reached = (used: number, cap: number): boolean => cap > 0 && used >= cap;

export const nextStopReason = (input: SimLabStopInput): SimLabStopReason | null => {
  const { caps, budgetsUsed } = input;

  // What the run was for actually happened, so that is why it ended, even if a
  // budget ran out in the same moment. The run stops either way; this is the
  // more useful of the two true answers.
  if (input.allTargetsMet) {
    return { kind: "all-targets-met" };
  }

  if (input.userStopRequested) {
    return { kind: "user-stop" };
  }

  // Budgets in a declared order, so that a run which blew several at once
  // reports one of them and always the same one.
  if (reached(budgetsUsed.wallClockMs, caps.wallClockMs)) {
    return { kind: "wall-clock-budget", limitMs: caps.wallClockMs };
  }
  if (reached(budgetsUsed.modelCalls, caps.modelCalls)) {
    return { kind: "model-call-budget", limit: caps.modelCalls };
  }
  if (reached(budgetsUsed.attempts, caps.maxAttempts)) {
    return { kind: "max-attempts", limit: caps.maxAttempts };
  }

  // Cost climbing while nothing improves is a stall with a cause, so it is
  // reported in preference to the plain stall it also satisfies.
  if (reached(input.roundsOfCostClimbingWithoutImprovement, caps.roundsWithoutImprovement)) {
    return {
      kind: "cost-climbing-without-improvement",
      rounds: input.roundsOfCostClimbingWithoutImprovement,
    };
  }
  if (reached(input.roundsSinceLastImprovement, caps.roundsWithoutImprovement)) {
    return { kind: "no-measurable-progress", rounds: input.roundsSinceLastImprovement };
  }

  return null;
};
