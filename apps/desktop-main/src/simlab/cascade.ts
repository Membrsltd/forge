/**
 * The Simulator Lab's screening cascade.
 *
 * A pure module: it decides what order to spend effort in and when to stop,
 * and the caller supplies the stages themselves. Nothing here touches a
 * database, a network, a Python lab or the clock, so an id and a timestamp for
 * a rejection are the caller's to add — see SimLabCascadeRejection.
 *
 * The point of a cascade is that the cheap checks go first, so that most
 * changes are thrown out before anything expensive runs. The surrogate's job
 * is narrower and worth stating plainly: it predicts whether the expensive
 * stage is worth running at all, which is why it sits immediately before it
 * and why it is held to the rule in surrogateRejects below.
 */

import type {
  SimLabArchiveCellKey,
  SimLabCascadeStage,
  SimLabMeasurement,
  SimLabTarget,
} from "./types.js";

/**
 * The stages in the order they are allowed to spend effort, cheapest first:
 *
 * - hard-constraints: arithmetic on what the inventor already stated. Free.
 * - rdkit: local cheminformatics. Milliseconds.
 * - cached-online-db: a cache hit is free; a miss is one network call.
 * - monte-carlo: local compute. Seconds.
 * - surrogate: a fast prediction, whose only purpose is to decide whether the
 *   expensive stage below is worth running. It therefore has to come before it.
 * - docking: the expensive one.
 *
 * This DIVERGES from the order the stages are listed in in types.ts, whose
 * comment calls that listing "cheapest first". That comment is wrong, and it
 * is mine: it puts surrogate last, i.e. dearest of all, when a surrogate
 * prediction is cheap by construction — being cheap is the only reason to
 * consult one. It also puts monte-carlo (seconds of local compute) ahead of
 * cached-online-db (a cache hit, or one lookup). types.ts is frozen, so the
 * order that governs is the one here, and a union's member order means
 * nothing to TypeScript in any case. If the listed order is ever made to
 * govern instead, this constant is the single place to change.
 */
export const SCREENING_ORDER = [
  "hard-constraints",
  "rdkit",
  "cached-online-db",
  "monte-carlo",
  "surrogate",
  "docking",
] as const satisfies readonly SimLabCascadeStage[];

/**
 * The stages whose cost is worth claiming a saving on. Skipping rdkit saves
 * milliseconds, and counting that as an avoided evaluation would flatter the
 * screening step; only a stage that genuinely costs something is counted.
 */
const EXPENSIVE_STAGES: readonly SimLabCascadeStage[] = ["docking"];

/** What one stage reported back. */
export type SimLabStageOutcome =
  /** Nothing here rules the change out. */
  | { stage: SimLabCascadeStage; verdict: "pass"; measurements: SimLabMeasurement[] }
  /** This stage rules it out, and says why in its own words. */
  | { stage: SimLabCascadeStage; verdict: "reject"; reason: string; measurements: SimLabMeasurement[] }
  /**
   * A surrogate's prediction that the change misses a target. Whether that is
   * enough to stop is decided here, not by the surrogate: see surrogateRejects.
   */
  | {
      stage: SimLabCascadeStage;
      verdict: "predicted-miss";
      targetId: string;
      /** Predicted margin to the target; negative means predicted to miss. */
      predictedMargin: number;
      /**
       * The surrogate's uncertainty on that prediction, in the same unit, or
       * null when it cannot say.
       */
      surrogateUncertainty: number | null;
      unit: string;
      surrogate: string;
      measurements: SimLabMeasurement[];
    }
  /** The stage could not run at all. Not a verdict on the change. */
  | { stage: SimLabCascadeStage; verdict: "unavailable"; reason: string; measurements: SimLabMeasurement[] };

/**
 * Runs one stage. The caller supplies this; the cascade only orders the calls.
 *
 * Asynchronous because the real stages are: rdkit and docking shell out to
 * Python (labs/lab-runner.ts) and the cached online DB does a lookup
 * (compound-check.ts). The cascade awaits them strictly one at a time, which
 * is the whole point of ordering them — see runScreeningCascade.
 */
export type SimLabCascadeStageRun = (
  stage: SimLabCascadeStage,
  context: { change: string; cell: SimLabArchiveCellKey; targets: readonly SimLabTarget[] }
) => Promise<SimLabStageOutcome> | SimLabStageOutcome;

/**
 * Why a change was dropped.
 *
 * This is the lab's own shape, not the persisted one: it carries no id, job
 * id, round or timestamp, because a pure function cannot honestly invent any
 * of them. The caller fills those in when it writes the rejection, which is
 * also where SimLabScreeningRejection's required predicted-margin fields are
 * satisfied — only a surrogate rejection has them, so here they are optional.
 */
export type SimLabCascadeRejection = {
  /** The stage that stopped it. */
  stage: SimLabCascadeStage;
  change: string;
  cell: SimLabArchiveCellKey;
  reason: string;
  /** Present only on a surrogate's predicted miss. */
  targetId?: string;
  predictedMargin?: number;
  surrogateUncertainty?: number;
  unit?: string;
  surrogate?: string;
};

/** A stage that could not speak, and why. */
export type SimLabCascadeSkip = { stage: SimLabCascadeStage; reason: string };

/** What every result carries, whichever way it went. */
type SimLabCascadeCommon = {
  /** Every stage that was asked to run, in order, including unavailable ones. */
  stagesRun: SimLabCascadeStage[];
  /** The stages that actually produced a verdict, for SimLabAttempt.tools. */
  tools: SimLabCascadeStage[];
  /** Everything the stages measured, in the order they ran. */
  measurements: SimLabMeasurement[];
  skipped: SimLabCascadeSkip[];
  /** Expensive evaluations that never ran because screening stopped first. */
  expensiveEvaluationsSaved: number;
};

/**
 * A two-shape union, so that a rejected result cannot exist without the
 * rejection that explains it, and a caller that checks the verdict gets the
 * rejection without having to assert it is there.
 */
export type SimLabCascadeResult =
  /** Nothing ruled the change out: it is ready for a real evaluation. */
  | ({ verdict: "ready" } & SimLabCascadeCommon)
  | ({ verdict: "rejected"; rejection: SimLabCascadeRejection } & SimLabCascadeCommon);

/**
 * Whether a predicted miss is enough to stop, on its own terms.
 *
 * A prediction of -3 against an uncertainty of 9 does not say the change
 * misses: it says the surrogate cannot tell. Rejecting there would throw away
 * a candidate on noise, and the expensive stage is the thing that would have
 * settled it. A surrogate that cannot say how sure it is cannot justify
 * skipping that stage at all.
 */
const surrogateRejects = (predictedMargin: number, surrogateUncertainty: number | null): boolean => {
  if (!Number.isFinite(predictedMargin) || predictedMargin >= 0) return false;
  if (surrogateUncertainty === null || !Number.isFinite(surrogateUncertainty)) return false;
  return Math.abs(predictedMargin) > Math.abs(surrogateUncertainty);
};

/** How many expensive stages sit below this one and so never ran. */
const expensiveBelow = (stage: SimLabCascadeStage): number => {
  const at = SCREENING_ORDER.indexOf(stage as (typeof SCREENING_ORDER)[number]);
  if (at < 0) return 0;
  return SCREENING_ORDER.slice(at + 1).filter((later) => EXPENSIVE_STAGES.includes(later)).length;
};

/**
 * Runs the stages in order, stopping at the first that rules the change out.
 *
 * Each stage is awaited before the next is started. Firing them together
 * would defeat the cascade: the expensive stage would already have been paid
 * for by the time a cheap one said no, which is the cost this module exists
 * to avoid.
 */
export const runScreeningCascade = async (input: {
  change: string;
  cell: SimLabArchiveCellKey;
  targets: readonly SimLabTarget[];
  run: SimLabCascadeStageRun;
}): Promise<SimLabCascadeResult> => {
  const { change, cell, targets, run } = input;
  const context = { change, cell, targets };

  const stagesRun: SimLabCascadeStage[] = [];
  const tools: SimLabCascadeStage[] = [];
  const measurements: SimLabMeasurement[] = [];
  const skipped: SimLabCascadeSkip[] = [];

  for (const stage of SCREENING_ORDER) {
    // Awaited one at a time, deliberately: see the note above.
    // eslint-disable-next-line no-await-in-loop
    const outcome = await run(stage, context);
    stagesRun.push(stage);
    // Kept even when the stage went on to reject: what it measured on the way
    // is the evidence for the rejection.
    measurements.push(...outcome.measurements);

    if (outcome.verdict === "unavailable") {
      // Not a verdict on the change, so the cascade carries on. The stage is
      // not listed as a tool, because it never measured anything.
      skipped.push({ stage, reason: outcome.reason });
      continue;
    }

    tools.push(stage);

    if (outcome.verdict === "reject") {
      return {
        verdict: "rejected",
        rejection: { stage, change, cell, reason: outcome.reason },
        stagesRun,
        tools,
        measurements,
        skipped,
        expensiveEvaluationsSaved: expensiveBelow(stage),
      };
    }

    if (outcome.verdict === "predicted-miss" && surrogateRejects(outcome.predictedMargin, outcome.surrogateUncertainty)) {
      const shortBy = Math.abs(outcome.predictedMargin);
      return {
        verdict: "rejected",
        rejection: {
          stage,
          change,
          cell,
          reason:
            `${outcome.surrogate} predicts it misses ${outcome.targetId} by ` +
            `${shortBy}${outcome.unit ? ` ${outcome.unit}` : ""}, more than its own uncertainty of ` +
            `${outcome.surrogateUncertainty}${outcome.unit ? ` ${outcome.unit}` : ""}`,
          targetId: outcome.targetId,
          predictedMargin: outcome.predictedMargin,
          // Not null: surrogateRejects only returns true for a finite number.
          surrogateUncertainty: outcome.surrogateUncertainty ?? undefined,
          unit: outcome.unit,
          surrogate: outcome.surrogate,
        },
        stagesRun,
        tools,
        measurements,
        skipped,
        expensiveEvaluationsSaved: expensiveBelow(stage),
      };
    }
  }

  return {
    verdict: "ready",
    stagesRun,
    tools,
    measurements,
    skipped,
    expensiveEvaluationsSaved: 0,
  };
};
