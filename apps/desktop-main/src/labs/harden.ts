import type { LabResults } from "../db.js";
import { leversFor, dynamicsNoLeverWhyFor } from "./redesign.js";
import type { DesignLever } from "./redesign.js";
import { DEFAULT_TRIALS, runStressMix } from "./stress-mix.js";
import type { StressMixCorner, StressMixReport, StressMixSample } from "./stress-mix.js";
import type { MarginReport } from "./margin.js";
import { realVariationLabs, type VariationLabs } from "./variation.js";
import { resolveEngineeringInputs } from "./engineering-inputs.js";

/**
 * Make the winner sturdier, when its worst-case corner breaks.
 *
 * labs/stress-mix.ts answers "does everything going wrong at once break this?".
 * Where the answer is yes, this tries one controllable design lever at a time
 * and asks the same question again over the same operating ranges, keeping a
 * change only when the evidence says it actually helped.
 *
 * The keep rule is deliberately strict, because a sampled share is a random
 * quantity and a lever that changed nothing will still move it:
 *
 *   1. the worst-case corner flips from breaking to holding, which is a
 *      verdict from the lab and not a statistic; or
 *   2. the two Wilson 95% intervals do not overlap AND the new one is higher.
 *
 * Overlapping intervals are reported as "not shown to help", never as an
 * improvement. A lever that raises the share from 50% to 60% on 24 trials has
 * not been shown to do anything, and saying otherwise would turn sampling
 * noise into an engineering claim.
 *
 * What this cannot do: it does not invent levers (they come from
 * redesign.ts, so a change this software cannot really make never appears
 * here), does not re-measure the operating ranges (the comparison is only
 * meaningful over the ranges the margins already measured, so a kept change is
 * sturdier *within the same box*, not against a new one), does not report a
 * real-world failure rate, and does not test anything physically. Every kept
 * change is a computational prediction from the same lab tools.
 */

/** Combinations sampled per attempt, matched to the stress mix by default. */
export const DEFAULT_HARDEN_TRIALS = DEFAULT_TRIALS;

/** Wall-clock ceiling for the whole pass. */
export const DEFAULT_HARDEN_BUDGET_MS = 3 * 60_000;

/** The honest reason a part has no lever this software can move. */
export type HardeningNoLever = {
  domain: string;
  why: string;
};

/** One lever, tried, and how it fared. */
export type HardeningAttempt = {
  lever: string;
  label: string;
  /** The input field it moved, so the one variable is named, not implied. */
  variable: string;
  from: number | string;
  to: number | string;
  /** The worst-case corner after the change, judged by the same lab. */
  corner?: StressMixCorner;
  /** The paired-seed sample after the change, over the same ranges. */
  sample?: StressMixSample;
  verdict: "kept" | "rejected" | "not-run";
  /** Why it was kept, rejected, or could not run. */
  reason: string;
  /**
   * Whether the two Wilson intervals overlap.
   *
   * Recorded explicitly so a reader does not have to recompute it, and so the
   * app does not have to guess when a sample is missing.
   */
  intervalsOverlap?: boolean;
  labCalls?: number;
  note?: string;
  error?: string;
};

/** The change that was kept, if any. */
export type HardeningKept = {
  lever: string;
  label: string;
  variable: string;
  from: number | string;
  to: number | string;
  corner: StressMixCorner;
  sample?: StressMixSample;
  reason: string;
};

/** One subsystem's hardening pass. */
export type HardeningSubsystem = {
  subsystem: string;
  label: string;
  /** What triggered it: the corner that broke, in words. */
  trigger: string;
  beforeCorner: StressMixCorner;
  beforeSample?: StressMixSample;
  /** The corner after the kept change. Absent when nothing was kept. */
  afterCorner?: StressMixCorner;
  afterSample?: StressMixSample;
  attempts: HardeningAttempt[];
  kept?: HardeningKept;
  labCalls: number;
  noLever?: HardeningNoLever;
  error?: string;
};

export type HardeningReport = {
  candidateId: string;
  candidateTitle: string;
  /** False when no measured corner broke, so there was nothing to harden. */
  attempted: boolean;
  subsystems: HardeningSubsystem[];
  stoppedBecause: "complete" | "budget" | "cancelled" | "nothing-to-harden" | "no-lever";
  /** Parts, or levers, the clock or a cancellation never reached. */
  notReached?: string[];
  noLever?: HardeningNoLever;
  error?: string;
};

/** Why a domain has no lever at all, by name rather than by silence. */
const NO_LEVER: Record<string, string> = {
  drug:
    "A molecule has no operating parameter this software can move: changing one number in a structure is not a design change a docking run can score.",
  general: "This domain has no design variable this software can change.",
};

/**
 * Do the two intervals overlap?
 *
 * Shared with the renderer's `wilsonIntervalsOverlap`, which must agree with
 * this: the app explains the decision this function makes.
 */
export const intervalsOverlap = (
  before: Pick<StressMixSample, "wilsonLow" | "wilsonHigh">,
  after: Pick<StressMixSample, "wilsonLow" | "wilsonHigh">
): boolean => before.wilsonLow <= after.wilsonHigh && after.wilsonLow <= before.wilsonHigh;

/** The value a lever moved, read back from the changed inputs for the record. */
const readLeverValue = (
  inputs: Record<string, unknown>,
  variable: string
): number | string | undefined => {
  const parts = variable.split(".");
  let cursor: unknown = inputs;
  for (const part of parts) {
    if (typeof cursor !== "object" || cursor === null) return undefined;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  if (typeof cursor === "number" || typeof cursor === "string") return cursor;
  return undefined;
};

/**
 * Was this corner judged by a real lab?
 *
 * A corner that the lab refused is not a corner that broke. Hardening a design
 * because a tool was missing would be inventing a problem, so only a measured
 * break triggers the pass.
 */
const brokeForReal = (entry: StressMixReport["subsystems"][number]): boolean =>
  entry.corner !== undefined && entry.corner.error === undefined && entry.corner.held === false;

/**
 * Re-resolve a changed engineering design so one named material reaches the
 * beam, the column and the heat path alike.
 *
 * Only for a change that renamed the material: a deeper section or a shorter
 * span leaves the material alone, and re-resolving then would overwrite
 * properties the proposal stated for itself. The lookup is the one the lever
 * already did, so nothing here asks a lab again.
 */
export const withMaterialFollowedThrough = async (
  original: Record<string, unknown>,
  changed: Record<string, unknown>,
  domain: string | undefined,
  labs: VariationLabs,
  options: { pythonPath?: string; signal?: AbortSignal }
): Promise<Record<string, unknown>> => {
  if (domain !== "engineering") return changed;
  const before = typeof original.material === "string" ? original.material.trim() : "";
  const after = typeof changed.material === "string" ? changed.material.trim() : "";
  if (!after || after === before) return changed;

  const beam = changed.beam;
  const youngsModulusPa = isBlock(beam) ? numberOrNull(beam.youngs_modulus_Pa) : null;
  const yieldStrengthPa = isBlock(beam) ? numberOrNull(beam.yield_strength_Pa) : null;

  /*
   * The lever chose a material by its yield strength, so the catalog it chose
   * from carries a modulus and a yield strength and nothing else. The heat
   * path needs a thermal conductivity, which is a different number about the
   * same material, so the table is asked for it here.
   *
   * It cannot be carried over from the design as it stands. The conductivity
   * sitting on `conduction` belongs to the material being replaced, and
   * resolveEngineeringInputs prefers a figure already on the block to the
   * table's, so leaving it there would relabel one material's conductivity as
   * another's -- silently, since nothing marks it as carried over. It is
   * dropped first, which leaves the heat path untested when the lookup cannot
   * answer: untested is the honest state, and assuming is the thing this
   * resolver exists to stop.
   */
  let thermalConductivityWPerMK: number | null = null;
  /*
   * Why there is no conductivity, when there is none. A lookup that failed is
   * not a table with nothing in it: the real table lists aluminium 6061 at
   * 167 W/m.K, and "the materials table has no thermal conductivity for
   * aluminium 6061" blames the data for a service that was down. The message
   * for that is the resolver's lookup-failure one, which names the failure.
   */
  let lookupError: string | undefined;
  try {
    const record = await labs.runMaterialLookup({ name: after }, options);
    thermalConductivityWPerMK = numberOrNull(record?.thermalConductivityWPerMK);
  } catch (error) {
    thermalConductivityWPerMK = null;
    lookupError = error instanceof Error ? error.message : String(error);
  }

  const next: Record<string, unknown> = { ...changed };
  /*
   * The column's modulus goes the same way, and for the same reason.
   *
   * The lever revises the beam, so the beam's figures are already the new
   * material's and are kept. The column's are the old material's, and an
   * explicit figure beats the table, so re-resolving on its own left the
   * column exactly where it was -- which is the thing this function exists to
   * stop. Dropped here, it is resolved from the table with everything else.
   */
  if (isBlock(next.column)) {
    const column = { ...next.column };
    delete column.youngs_modulus_Pa;
    delete column.youngsModulusPa;
    next.column = column;
  }
  if (isBlock(next.conduction)) {
    const conduction = { ...next.conduction };
    delete conduction.thermal_conductivity_W_per_mK;
    delete conduction.thermalConductivityWPerMK;
    next.conduction = conduction;
  }
  if (isBlock(next.heat)) {
    const heat = { ...next.heat };
    delete heat.thermal_conductivity_W_per_mK;
    delete heat.thermalConductivityWPerMK;
    next.heat = heat;
  }
  /*
   * And the name on each block, not just the figures.
   *
   * The lever renames the proposal and the beam; a block still labelled with
   * the material it was made of, while carrying the modulus of the one it is
   * now made of, is the same disagreement as before with the halves swapped.
   */
  for (const key of ["beam", "column", "conduction", "heat"]) {
    const block = next[key];
    if (isBlock(block) && typeof block.material === "string") {
      next[key] = { ...block, material: after };
    }
  }

  const resolved = resolveEngineeringInputs(next, {
    material: { key: after, query: after, source: "curated", youngsModulusPa, yieldStrengthPa, thermalConductivityWPerMK },
    ...(lookupError === undefined ? {} : { error: lookupError }),
  }).inputs;

  /*
   * The heat block the proposal wrote, kept level with the conduction block
   * the labs read. Its own conductivity was the old material's and was
   * dropped, so leaving it there says the proposal stated none.
   */
  if (isBlock(resolved.heat) && isBlock(resolved.conduction)) {
    const conduction = resolved.conduction;
    const heat: Record<string, unknown> = { ...resolved.heat };
    if (conduction.thermal_conductivity_W_per_mK !== undefined) {
      heat.thermal_conductivity_W_per_mK = conduction.thermal_conductivity_W_per_mK;
      delete heat.materialUnresolved;
    } else if (conduction.materialUnresolved !== undefined) {
      heat.materialUnresolved = conduction.materialUnresolved;
    }
    resolved.heat = heat;
  }

  return resolved;
};

const isBlock = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const numberOrNull = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

export const runHarden = async (args: {
  candidate: { id: string; title: string; domain?: LabResults["domain"] };
  /** The design the stress mix was run on -- the repaired one, when a repair was kept. */
  inputs: Record<string, unknown>;
  /** The stress mix for this same design, which says which corners broke. */
  stressMix: StressMixReport;
  /** The margins for this same design, so the ranges are not re-measured. */
  margin?: MarginReport;
  labs?: VariationLabs;
  trials?: number;
  budgetMs?: number;
  now?: () => number;
  pythonPath?: string;
  signal?: AbortSignal;
}): Promise<HardeningReport> => {
  const now = args.now ?? Date.now;
  const startedAt = now();
  const budgetMs = args.budgetMs ?? DEFAULT_HARDEN_BUDGET_MS;
  const trials = args.trials ?? DEFAULT_HARDEN_TRIALS;
  const domain = args.candidate.domain;
  const labs = args.labs ?? realVariationLabs;

  const report: HardeningReport = {
    candidateId: args.candidate.id,
    candidateTitle: args.candidate.title,
    attempted: false,
    subsystems: [],
    stoppedBecause: "complete",
  };

  const overBudget = (): boolean => now() - startedAt >= budgetMs;
  const notReached: string[] = [];

  /*
   * Only the parts whose corner actually broke, under a lab that answered.
   */
  const triggers = args.stressMix.subsystems.filter(brokeForReal);

  if (triggers.length === 0) {
    return {
      ...report,
      stoppedBecause: "nothing-to-harden",
    };
  }

  /*
   * A lever for at least one of them, or this domain has nothing to move.
   */
  /*
   * Why this part has nothing to move, most specific answer first: the
   * dynamics kind in front of us, then the domain's own standing reason (a
   * molecule has no numeric design variable at all, and that sentence says why
   * far better than naming the part would), then the part itself.
   */
  const leverlessWhyFor = (subsystem: string, label: string, inputs: Record<string, unknown>): string => {
    const dynamicsWhy = subsystem === "dynamics" ? dynamicsNoLeverWhyFor(inputs) : undefined;
    return (
      dynamicsWhy ?? NO_LEVER[String(domain)] ?? `No design variable this software can change belongs to ${label}.`
    );
  };

  const leversByTrigger = new Map<string, DesignLever[]>(
    triggers.map((entry): [string, DesignLever[]] => [
      entry.subsystem,
      leversFor(domain, entry.subsystem, args.inputs),
    ])
  );
  if ([...leversByTrigger.values()].every((levers) => levers.length === 0)) {
    /*
     * Nothing to try for the parts that broke -- which is not the same as the
     * domain having no design variable at all.
     *
     * Once the lever list was filtered by the dynamics kind, this branch
     * started firing for an engineering candidate whose only broken corner was
     * a dropped body, and answered "this domain has no design variable this
     * software can change" while the beam beside it had four. The honest
     * answer names the parts that broke and why each has nothing to move, and
     * says plainly that the levers belong to parts that held.
     */
    const parts = triggers.map((entry) => ({
      label: entry.label,
      why: leverlessWhyFor(entry.subsystem, entry.label, args.inputs),
    }));
    const elsewhere = leversFor(domain, undefined, args.inputs).length > 0;
    return {
      ...report,
      attempted: true,
      stoppedBecause: "no-lever",
      noLever: {
        domain: String(domain ?? "unknown"),
        why: `${parts.map((part) => `${part.label}: ${part.why}`).join(" ")}${
          elsewhere ? " Other parts of this candidate do have levers, but none of them is what broke." : ""
        }`,
      },
    };
  }

  report.attempted = true;

  for (const trigger of triggers) {
    if (args.signal?.aborted) {
      notReached.push(trigger.label);
      report.stoppedBecause = "cancelled";
      continue;
    }
    if (overBudget()) {
      notReached.push(trigger.label);
      report.stoppedBecause = "budget";
      continue;
    }

    const beforeCorner = trigger.corner!;
    const levers = leversByTrigger.get(trigger.subsystem) ?? [];

    const entry: HardeningSubsystem = {
      subsystem: trigger.subsystem,
      label: trigger.label,
      trigger: `the worst-case corner broke (${beforeCorner.verdict})`,
      beforeCorner,
      ...(trigger.sample ? { beforeSample: trigger.sample } : {}),
      attempts: [],
      labCalls: 0,
    };

    if (levers.length === 0) {
      /*
       * This part has no lever even though another part does. Saying nothing
       * would read as "tried and failed".
       */
      entry.noLever = {
        domain: String(domain ?? "unknown"),
        why: leverlessWhyFor(trigger.subsystem, trigger.label, args.inputs),
      };
      report.subsystems.push(entry);
      continue;
    }

    for (const lever of levers) {
      if (args.signal?.aborted) {
        notReached.push(`${trigger.label}: ${lever.label}`);
        report.stoppedBecause = "cancelled";
        break;
      }
      if (overBudget()) {
        notReached.push(`${trigger.label}: ${lever.label}`);
        report.stoppedBecause = "budget";
        break;
      }

      const before = readLeverValue(args.inputs, lever.variable);

      /*
       * A lever that has to read a lab first is resolved, not applied.
       *
       * The stronger-material lever is the one of these: which material is
       * stronger is a fact in the materials table, not a function of the
       * inputs, so its apply() declines by design. Calling only apply() meant
       * every proposal that named a material was told "material is not in this
       * proposal, so there is nothing to move", and the one lever that can
       * rescue a beam was never tried. Its own refusals say why.
       */
      let changed: Record<string, unknown> | undefined;
      if (lever.resolve) {
        const resolution = await lever.resolve({
          inputs: args.inputs,
          labs: labs,
          pythonPath: args.pythonPath,
          signal: args.signal,
        });
        if (resolution.ok === false) {
          entry.attempts.push({
            lever: lever.key,
            label: lever.label,
            variable: lever.variable,
            from: resolution.from ?? before ?? "unknown",
            to: "unknown",
            verdict: "not-run",
            reason: resolution.note,
          });
          continue;
        }
        changed = resolution.revised;
      } else {
        changed = lever.apply(args.inputs);
      }

      if (!changed) {
        /*
         * The lever does not apply to these inputs. That is not a failure of
         * the design and must not read as one.
         */
        entry.attempts.push({
          lever: lever.key,
          label: lever.label,
          variable: lever.variable,
          from: before ?? "unknown",
          to: before ?? "unknown",
          verdict: "not-run",
          reason: `${lever.variable} is not in this proposal, so there is nothing to move.`,
        });
        continue;
      }

      /*
       * A changed material has to reach every part made of it.
       *
       * The lever revises the beam, because the beam is what its yield
       * strength was chosen for. The column and the heat path are made of the
       * same material and keep the old modulus and conductivity unless they
       * are resolved again, so the re-run would judge a steel column beside an
       * aluminium beam -- and engineering.py fills in mild steel for a block
       * whose properties went missing, so the mismatch would read as a
       * measurement rather than as an error.
       */
      changed = await withMaterialFollowedThrough(args.inputs, changed, domain, labs, {
        pythonPath: args.pythonPath,
        signal: args.signal,
      });
      const after = readLeverValue(changed, lever.variable);

      /*
       * The same question, over the same ranges, with the same seed.
       *
       * The seed comes from the candidate id inside runStressMix, so the
       * changed design is sampled at the same combinations as the original --
       * a paired comparison. Different draws either side would mean a share
       * that moved because the dice moved.
       */
      let afterMix: StressMixReport;
      try {
        afterMix = await runStressMix({
          candidate: args.candidate,
          inputs: changed,
          ...(args.labs ? { labs: args.labs } : {}),
          ...(args.margin ? { margin: args.margin } : {}),
          trials,
          budgetMs: Math.max(0, budgetMs - (now() - startedAt)),
          ...(args.now ? { now } : {}),
          pythonPath: args.pythonPath,
          signal: args.signal,
        });
      } catch (error) {
        entry.attempts.push({
          lever: lever.key,
          label: lever.label,
          variable: lever.variable,
          from: before ?? "unknown",
          to: after ?? "unknown",
          verdict: "not-run",
          reason: "The re-run failed, so this lever was not judged.",
          error: error instanceof Error ? error.message : String(error),
        });
        continue;
      }

      const afterEntry = afterMix.subsystems.find((item) => item.subsystem === trigger.subsystem);
      const afterCorner = afterEntry?.corner;
      const afterSample = afterEntry?.sample;
      entry.labCalls += afterEntry?.labCalls ?? 0;

      if (!afterCorner || afterCorner.error !== undefined) {
        entry.attempts.push({
          lever: lever.key,
          label: lever.label,
          variable: lever.variable,
          from: before ?? "unknown",
          to: after ?? "unknown",
          ...(afterCorner ? { corner: afterCorner } : {}),
          ...(afterSample ? { sample: afterSample } : {}),
          verdict: "not-run",
          reason:
            afterCorner?.error ??
            `The corner could not be measured after the change (${afterMix.stoppedBecause}), so this lever was not judged.`,
          ...(afterEntry?.labCalls !== undefined ? { labCalls: afterEntry.labCalls } : {}),
        });
        if (afterMix.stoppedBecause === "budget") {
          report.stoppedBecause = "budget";
          break;
        }
        if (afterMix.stoppedBecause === "cancelled") {
          report.stoppedBecause = "cancelled";
          break;
        }
        continue;
      }

      const overlap =
        trigger.sample && afterSample ? intervalsOverlap(trigger.sample, afterSample) : undefined;
      const higher =
        trigger.sample && afterSample ? afterSample.wilsonLow > trigger.sample.wilsonHigh : false;

      /*
       * A verdict the lab could not classify is not a pass.
       *
       * stress-mix ranks an unreadable verdict in the middle, so `held` comes
       * back true with the verdict "unknown" and a note saying so. Treating
       * that as a corner that now holds would report a fix on the strength of
       * a lab that never drew a line -- the one thing this whole pipeline is
       * built not to do.
       */
      /*
       * `held` means "no worse than the design as proposed", not "passes".
       * On a design the lab already fails, an unchanged corner comes back
       * held: true with the same failing verdict and a note saying so. So a
       * flip also requires the lab to actually say something different --
       * otherwise a lever that changed nothing would be reported as the fix
       * for a corner that is exactly as bad as it was.
       */
      const cornerFlipped =
        afterCorner.held === true &&
        afterCorner.verdict !== "unknown" &&
        afterCorner.verdict !== beforeCorner.verdict;
      const separated = overlap === false && higher;

      let reason: string;
      if (cornerFlipped) {
        reason = `The worst-case corner holds after the change (${afterCorner.verdict}), where before it broke (${beforeCorner.verdict}).`;
      } else if (separated) {
        reason = `The corner still breaks (${afterCorner.verdict}), but the sampled share rose from ${trigger.sample!.share} to ${afterSample!.share} with 95% intervals that do not overlap.`;
      } else if (afterCorner.held === true && afterCorner.verdict === "unknown") {
        reason = `The lab drew no pass or fail line on the corner after the change ("unknown"), and no line drawn is not a pass.`;
      } else if (overlap === true) {
        reason = `The corner still breaks (${afterCorner.verdict}) and the two 95% intervals overlap, so this change is not shown to help.`;
      } else if (overlap === false && !higher) {
        reason = `The corner still breaks (${afterCorner.verdict}) and the sampled share fell, so this change made it worse.`;
      } else {
        reason = `The corner still breaks (${afterCorner.verdict}), and there is no pair of samples to compare, so this change is not shown to help.`;
      }

      const attempt: HardeningAttempt = {
        lever: lever.key,
        label: lever.label,
        variable: lever.variable,
        from: before ?? "unknown",
        to: after ?? "unknown",
        corner: afterCorner,
        ...(afterSample ? { sample: afterSample } : {}),
        verdict: cornerFlipped || separated ? "kept" : "rejected",
        reason,
        ...(overlap !== undefined ? { intervalsOverlap: overlap } : {}),
        ...(afterEntry?.labCalls !== undefined ? { labCalls: afterEntry.labCalls } : {}),
      };
      entry.attempts.push(attempt);

      if (attempt.verdict === "kept") {
        entry.kept = {
          lever: lever.key,
          label: lever.label,
          variable: lever.variable,
          from: before ?? "unknown",
          to: after ?? "unknown",
          corner: afterCorner,
          ...(afterSample ? { sample: afterSample } : {}),
          reason,
        };
        entry.afterCorner = afterCorner;
        if (afterSample) entry.afterSample = afterSample;
        /*
         * One lever at a time, and the first that is shown to help is the one
         * kept. Carrying on to rank them would be a search, and this is not
         * one: the change a person would make first is the change to report.
         */
        break;
      }
    }

    report.subsystems.push(entry);
  }

  if (notReached.length > 0) report.notReached = notReached;
  return report;
};

/** One plain sentence about the hardening pass, for the run's message log. */
export const describeHarden = (report: HardeningReport): string => {
  if (!report.attempted) {
    if (report.stoppedBecause === "nothing-to-harden") {
      return "Making it sturdier: not needed, no measured worst-case corner broke.";
    }
    return `Making it sturdier: not run (${report.stoppedBecause}).`;
  }

  if (report.stoppedBecause === "no-lever" && report.noLever) {
    return `Making it sturdier: nothing to try. ${report.noLever.why}`;
  }

  const kept = report.subsystems.filter((entry) => entry.kept);
  const tried = report.subsystems.filter((entry) => entry.attempts.length > 0);
  const missed =
    report.notReached && report.notReached.length > 0
      ? ` Not reached: ${report.notReached.join(", ")}.`
      : "";

  if (kept.length === 0) {
    const noLever = report.subsystems.filter((entry) => entry.noLever);
    if (tried.length === 0 && noLever.length > 0) {
      return `Making it sturdier: nothing to try for ${noLever
        .map((entry) => entry.label)
        .join(" or ")}.${missed}`;
    }
    return (
      `Making it sturdier: no change was shown to help ` +
      `${tried.map((entry) => entry.label).join(" or ")}. ` +
      `A worst-case corner that still breaks is not a pass.${missed}`
    );
  }

  const parts = kept.map(
    (entry) =>
      `${entry.label}: ${entry.kept!.label} (${entry.kept!.variable} ${entry.kept!.from} to ${
        entry.kept!.to
      })`
  );
  return (
    `Making it sturdier: kept ${parts.join("; ")}. ` +
    `Computational prediction from the same lab tools, not a tested build.${missed}`
  );
};
