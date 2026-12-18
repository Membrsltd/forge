/**
 * The honest stuck-stop.
 *
 * A long run that cannot get anywhere should end and say so, not fill the
 * night with motion. This module decides when the Simulator Lab has stopped
 * getting anywhere and writes the reason in plain words: what would have to
 * change for the run to continue, listing only the things that actually
 * apply, each with the real reason behind it.
 *
 * Four kinds of blocker, in this order:
 * - tool: a lab the run needed is unavailable, with the reason the capability
 *   report gave (simlab-caps.ts), such as Vina having no Windows build;
 * - data: an efficiency nobody measured, with the "not measured: <reason>"
 *   text repeated word for word, never softened into a number;
 * - budget: attempts, time or model calls used up, with the figure and cap;
 * - target: a target with no data behind it, such as one with no ChEMBL
 *   activity to measure against.
 *
 * It never spins: once attempts repeat without a measured gain in both
 * ligand efficiency and lipophilic efficiency -- including attempts rejected
 * for inflation (efficiency-inflation.ts) and attempts held because something
 * was not measured -- the run stops. spinningWording() is that sentence on
 * its own, so A's stop path can call it without taking the rest of this.
 *
 * The reason claims nothing the lab did not do: no validation outside the
 * computer, and nothing found on its own. The item 3 claims check
 * (findUnbackedClaims) runs over its output in the tests. Invented compounds
 * keep their "predicted, never made" label and are carried through unchanged.
 *
 * A's types in simlab/types.ts are used unchanged: the verdict carries one of
 * A's SimLabStopReason values. No IPC is added.
 */
import type { SimLabBudgetsUsed, SimLabCaps, SimLabInventedCompound, SimLabStopReason } from "../simlab/types.js";

/**
 * How many attempts in a row with no measured gain count as going round in
 * circles. Three is the first point at which "it keeps doing this" is a fair
 * reading rather than ordinary trial and error.
 */
export const SPINNING_AFTER_ATTEMPTS = 3;

/**
 * What became of one attempt, as efficiency-inflation.ts judged it. Only
 * "gain-in-both" is progress; everything else, including an attempt held
 * because something was not measured, is not.
 */
export type AttemptOutcome = {
  attemptId: string;
  kind: "gain-in-both" | "no-inflation" | "inflated" | "partial-gain" | "not-measured";
};

/** One thing standing in the way, and the real reason it is. */
export type SimLabBlocker = {
  kind: "tool" | "data" | "budget" | "target";
  /** What it is: a lab name, the measurements, a budget, or a target id. */
  what: string;
  /** Why, in the words of whatever reported it. Never rewritten to sound better. */
  reason: string;
};

/** The decision to stop, with the reason a reader can act on. */
export type SimLabStuckStop = {
  stopped: true;
  /** One of A's stop reasons, unchanged. */
  stopReason: SimLabStopReason;
  /** Only the blockers that apply, in tool, data, budget, target order. */
  blockers: SimLabBlocker[];
  /** The whole thing in plain words, including what would have to change. */
  reason: string;
  /** The spinning sentence, when that is why it stopped. */
  spinning?: string;
  /** Invented compounds carried through with their label intact. */
  invented?: SimLabInventedCompound[];
};

/**
 * The sentence for a run that kept changing the molecule without getting
 * anywhere. A's stop path can call this on its own.
 */
export const spinningWording = (attempts: number): string =>
  `${attempts} attempt${attempts === 1 ? "" : "s"} in a row changed the molecule without a measured gain in both ` +
  `ligand efficiency and lipophilic efficiency, so the lab stopped rather than keep going round.`;

const minutes = (ms: number): string => `${Math.round(ms / 60_000)} minute`;

/** What a reader would have to change for each blocker, in plain words. */
const whatWouldHaveToChange = (blocker: SimLabBlocker): string => {
  if (blocker.kind === "tool") return `the ${blocker.what} lab would have to be available (${blocker.reason})`;
  if (blocker.kind === "data") return `a measured potency would have to exist for ${blocker.what} (${blocker.reason})`;
  if (blocker.kind === "target") return `target ${blocker.what} would have to have data behind it (${blocker.reason})`;
  if (blocker.what === "attempts") return `more attempts would have to be allowed (${blocker.reason})`;
  if (blocker.what === "time") return `more time would have to be allowed (${blocker.reason})`;
  return `more model calls would have to be allowed (${blocker.reason})`;
};

/**
 * Decides whether the run has stopped getting anywhere, and why.
 *
 * Returns null while the run is still making measured progress and no budget
 * has run out: there is nothing honest to say yet.
 *
 * `labs` is the capability report from simlab-caps.ts, `notMeasured` the
 * "not measured: <reason>" texts from efficiency.ts, and `attempts` the
 * verdicts from efficiency-inflation.ts. Each is optional, and only what is
 * given can be reported: this module never guesses at a blocker it was not
 * told about.
 */
export const stuckStop = (input: {
  attempts: readonly AttemptOutcome[];
  budgetsUsed: SimLabBudgetsUsed;
  caps: SimLabCaps;
  /**
   * The capability report's missing labs. Typed on the shape it reads rather
   * than on A's SimLabMissingLab, so the full report from simlab-caps.ts
   * fits: that one names labs (stats, dynamics, ngspice, boltz2) which A's
   * SimLabTool has no name for, and a stop reason must still be able to cite
   * them. Each reason is used as the probe gave it.
   */
  labs?: { labsMissing: readonly { lab: string; reason: string }[] };
  notMeasured?: readonly string[];
  targetsWithoutData?: readonly { targetId: string; reason: string }[];
  invented?: readonly SimLabInventedCompound[];
}): SimLabStuckStop | null => {
  const { attempts, budgetsUsed, caps } = input;

  // Which budget, if any, has run out. Checked first: a used-up budget ends
  // the run even while gains are still coming.
  let budgetStop: { reason: SimLabStopReason; blocker: SimLabBlocker } | null = null;
  if (budgetsUsed.attempts >= caps.maxAttempts) {
    budgetStop = {
      reason: { kind: "max-attempts", limit: caps.maxAttempts },
      blocker: { kind: "budget", what: "attempts", reason: `all ${budgetsUsed.attempts} of the ${caps.maxAttempts} attempts allowed have been used` },
    };
  } else if (budgetsUsed.wallClockMs >= caps.wallClockMs) {
    budgetStop = {
      reason: { kind: "wall-clock-budget", limitMs: caps.wallClockMs },
      blocker: { kind: "budget", what: "time", reason: `the ${minutes(caps.wallClockMs)} time budget is used up` },
    };
  } else if (budgetsUsed.modelCalls >= caps.modelCalls) {
    budgetStop = {
      reason: { kind: "model-call-budget", limit: caps.modelCalls },
      blocker: { kind: "budget", what: "model calls", reason: `all ${budgetsUsed.modelCalls} of the ${caps.modelCalls} model calls allowed have been used` },
    };
  }

  const withoutGain = attempts.filter((a) => a.kind !== "gain-in-both").length;
  const lastGained = attempts.length > 0 && attempts[attempts.length - 1].kind === "gain-in-both";
  const spinning = !lastGained && withoutGain >= SPINNING_AFTER_ATTEMPTS;

  // Still getting somewhere, and nothing has run out: nothing to say.
  if (!budgetStop && !spinning) return null;

  const blockers: SimLabBlocker[] = [];
  for (const missing of input.labs?.labsMissing ?? []) {
    blockers.push({ kind: "tool", what: missing.lab, reason: missing.reason });
  }
  const notMeasured = [...new Set(input.notMeasured ?? [])];
  for (const reason of notMeasured) {
    blockers.push({ kind: "data", what: "ligand efficiency and lipophilic efficiency", reason });
  }
  if (budgetStop) blockers.push(budgetStop.blocker);
  for (const target of input.targetsWithoutData ?? []) {
    blockers.push({ kind: "target", what: target.targetId, reason: target.reason });
  }

  const opening = budgetStop
    ? `The lab stopped because ${budgetStop.blocker.reason}.`
    : `The lab stopped because it was getting nowhere. ${spinningWording(withoutGain)}`;

  const toContinue = blockers.length
    ? ` To continue, these would have to change: ${blockers.map(whatWouldHaveToChange).join("; ")}.`
    : ` Nothing was found to be missing: every lab the run needed was available, every figure it reports was measured, ` +
      `and no budget had run out. What would have to change is the approach itself, which this run cannot judge for you.`;

  const stopReason: SimLabStopReason = budgetStop ? budgetStop.reason : { kind: "no-measurable-progress", rounds: withoutGain };

  return {
    stopped: true,
    stopReason,
    blockers,
    reason: opening + toContinue,
    ...(budgetStop ? {} : { spinning: spinningWording(withoutGain) }),
    ...(input.invented?.length ? { invented: [...input.invented] } : {}),
  };
};
