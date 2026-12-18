import type { LabResults } from "../db.js";
import { realVariationLabs, dynamicsBlock, type VariationLabs } from "./variation.js";
import {
  runMargin,
  axesFor,
  dynamicsNoLine,
  NO_AXES,
  MAX_FACTOR,
  MIN_FACTOR,
  verdictReaderFor,
  type MarginAxis,
  type MarginReport,
  type MarginResult,
  type VerdictReader,
} from "./margin.js";
import { makeRandom, seedFromId, tidy } from "./util.js";
import { materialUnresolvedReason, untestedForMaterial, untestedLine } from "./engineering-inputs.js";

// Moved to util.ts; re-exported so stress-mix's importers stay unchanged.
export { makeRandom, seedFromId };

/**
 * Everything going wrong at once, and how often that matters.
 *
 * runMargin measures one axis at a time and then pairs two of them at half
 * their room. That leaves two questions it cannot answer. What happens at the
 * corner, where every axis of a subsystem is at its worst together? And across
 * the whole space inside those ranges, how often does the design actually hold,
 * rather than at the handful of points anybody thought to check?
 *
 * This answers both from the same ranges runMargin measured, and invents
 * nothing of its own:
 *
 * The axes are runMargin's axes, and the range of each is its measured flip
 * factor -- or, where nothing flipped, how far the sweep actually searched,
 * which is a weaker claim and is recorded as such. Both are clamped to the
 * stated range the sweep works inside, so no corner is built out of a factor
 * no sweep would ever have reached.
 *
 * The verdict is the lab's, per subsystem. A beam's corner is judged by the
 * beam lab and a column's by the column lab, because the two share no verdict
 * and a single answer for the whole candidate would be a different claim.
 *
 * The sample is seeded from the candidate's own id, so the same candidate
 * gives the same sample every run and a reviewer can reproduce it. Each trial
 * draws one factor per axis from inside that axis's range and runs the lab:
 * the result is measured, never extrapolated.
 *
 * And the share comes with a Wilson 95% interval, because a sample is not a
 * proof. Ten holds out of ten is 0.72 to 1.00, not certainty; zero out of ten
 * is 0.00 to 0.28, not impossibility. Reporting the share alone would dress a
 * small sample up as a guarantee.
 */

export const DEFAULT_STRESS_MIX_BUDGET_MS = 3 * 60_000;
export const DEFAULT_TRIALS = 24;
/** The label the share is always reported under, so it cannot drift. */
export const SHARE_LABEL = "share of sampled combinations within these ranges";
/** 95%, two-sided. */
const Z = 1.96;


const SUBSYSTEM_LABELS: Record<string, string> = {
  beam: "beam bending",
  column: "column buckling",
  conduction: "heat path",
  unitEconomics: "unit economics",
  circuit: "circuit",
  docking: "docking",
  dynamics: "time-domain run",
};

/** One axis's room, as measured, with the range it was measured inside. */
export type StressMixAxisRange = {
  axis: string;
  label: string;
  variable: string;
  direction: "up" | "down";
  minFactor: number;
  maxFactor: number;
  /**
   * The worst factor this axis is taken to: its measured flip, or how far the
   * sweep searched when nothing flipped. The second is not a limit, only the
   * end of what was looked at.
   */
  worstFactor: number;
  basis: string;
};

/** Every axis at its worst at once. */
export type StressMixCorner = {
  factors: Record<string, number>;
  /** The lab's own word, or "not-run" when it was never reached. */
  verdict: string;
  /**
   * Whether the corner came out no worse than the design did as proposed.
   *
   * Only meaningful when `verdict` is a real one: a corner the lab refused
   * carries `false` because the contract types this as a plain boolean, and
   * `verdict === "not-run"` (or `error`) is what distinguishes "did not hold"
   * from "was never measured".
   */
  held: boolean;
  note?: string;
  error?: string;
};

/** What a seeded sweep of the space inside those ranges found. */
export type StressMixSample = {
  seed: number;
  trials: number;
  held: number;
  broke: number;
  notRun?: number;
  /** held / (held + broke): the trials the lab actually judged. */
  share: number;
  wilsonLow: number;
  wilsonHigh: number;
  label: string;
};

export type StressMixSubsystem = {
  subsystem: string;
  label: string;
  nominalVerdict: string;
  axes: StressMixAxisRange[];
  corner?: StressMixCorner;
  sample?: StressMixSample;
  labCalls: number;
  noLine?: string;
  error?: string;
};

export type StressMixReport = {
  candidateId: string;
  candidateTitle: string;
  attempted: boolean;
  subsystems: StressMixSubsystem[];
  stoppedBecause: "complete" | "budget" | "cancelled" | "no-axes";
  notReached?: string[];
  noAxes?: { domain: string; why: string };
  error?: string;
};

/**
 * Wilson's score interval for a proportion.
 *
 * The normal approximation gives 0 to 0 for zero successes and 1 to 1 for all
 * of them, which claims certainty a sample of this size cannot support. Wilson
 * does not, which is why it is here.
 */
export const wilsonInterval = (successes: number, trials: number): { low: number; high: number } => {
  /*
   * No observations is no information, so the interval is the whole range.
   *
   * Returning 0 to 0 would state with certainty that nothing ever holds, on
   * the strength of nothing -- the same false certainty this function exists
   * to avoid. runStressMix omits the sample entirely in that case, so this is
   * the answer for any other caller.
   */
  if (trials <= 0) return { low: 0, high: 1 };
  const p = successes / trials;
  const denominator = 1 + (Z * Z) / trials;
  const centre = (p + (Z * Z) / (2 * trials)) / denominator;
  const half =
    (Z / denominator) * Math.sqrt((p * (1 - p)) / trials + (Z * Z) / (4 * trials * trials));
  return { low: tidy(Math.max(0, centre - half)), high: tidy(Math.min(1, centre + half)) };
};

/** The stated range an axis is swept inside, which a corner may not exceed. */
const rangeFor = (axis: MarginAxis): { minFactor: number; maxFactor: number } =>
  axis.direction === "up" ? { minFactor: 1, maxFactor: MAX_FACTOR } : { minFactor: MIN_FACTOR, maxFactor: 1 };

/**
 * The worst factor an axis is taken to, from what runMargin measured.
 *
 * A measured flip is the real edge. Where nothing flipped, the end of the
 * search is the most that can honestly be said, and it is clamped the same way
 * so no corner is built from a factor outside the range actually swept.
 */
const worstFactorFrom = (margin: MarginResult, axis: MarginAxis): number | undefined => {
  const measured = margin.flipFactor ?? margin.searchedTo;
  if (measured === undefined) return undefined;
  const { minFactor, maxFactor } = rangeFor(axis);
  return tidy(Math.min(maxFactor, Math.max(minFactor, measured)));
};

export const runStressMix = async (args: {
  candidate: { id: string; title: string; domain?: LabResults["domain"] };
  inputs: Record<string, unknown>;
  labs?: VariationLabs;
  /**
   * The margin report for this same design, when the caller already has one.
   *
   * The survival chain measures the margins immediately before this runs, and
   * sweeping them again doubles every lab call inside a shared budget -- and
   * with a lab that is not perfectly repeatable the two sweeps could disagree,
   * leaving a corner built on ranges nothing else in the report mentions.
   */
  margin?: MarginReport;
  /** Combinations to sample per subsystem. */
  trials?: number;
  budgetMs?: number;
  /** Injectable clock, so a budget can be tested without waiting. */
  now?: () => number;
  pythonPath?: string;
  signal?: AbortSignal;
}): Promise<StressMixReport> => {
  const labs = args.labs ?? realVariationLabs;
  const now = args.now ?? Date.now;
  const startedAt = now();
  const budgetMs = args.budgetMs ?? DEFAULT_STRESS_MIX_BUDGET_MS;
  const trials = args.trials ?? DEFAULT_TRIALS;
  const options = { pythonPath: args.pythonPath, signal: args.signal };
  const domain = args.candidate.domain;

  const report: StressMixReport = {
    candidateId: args.candidate.id,
    candidateTitle: args.candidate.title,
    attempted: false,
    subsystems: [],
    stoppedBecause: "complete",
  };

  const overBudget = () => now() - startedAt >= budgetMs;
  const axes = axesFor(String(domain), args.inputs);

  if (axes.length === 0) {
    return {
      ...report,
      stoppedBecause: "no-axes",
      noAxes: {
        domain: String(domain ?? "unknown"),
        why: dynamicsNoLine(args.inputs) ?? NO_AXES[String(domain)] ?? NO_AXES.general,
      },
    };
  }

  /*
   * The ranges come from runMargin, measured on the same inputs.
   *
   * Re-deriving them here would be a second opinion about the same thing, and
   * the two could disagree; worse, a corner built on a guess would look exactly
   * like one built on a measurement.
   */
  const margin =
    args.margin ??
    (await runMargin({
    candidate: args.candidate,
    inputs: args.inputs,
    labs,
      ...(args.budgetMs !== undefined ? { budgetMs } : {}),
      ...(args.now ? { now } : {}),
      pythonPath: args.pythonPath,
      signal: args.signal,
    }));

  if (!margin.attempted || margin.noAxes) {
    /*
     * The reason has to be the real one. A sweep that failed on a missing lab
     * is not a domain with nothing to sweep: engineering has three axes, and
     * saying otherwise blames the design for a missing tool in the one field a
     * reader is given to explain it.
     */
    const why =
      margin.noAxes?.why ??
      margin.error ??
      NO_AXES[String(domain)] ??
      NO_AXES.general;
    /*
     * A material that could not be resolved is a per-subsystem fact, and it is
     * reported as one.
     *
     * Every axis of this design was refused for the same reason, so the sweep
     * has nothing to combine -- but collapsing that into one domain-level
     * sentence leaves the record with no entry for the beam or the column at
     * all, and a reader cannot tell which parts went unmeasured. Each affected
     * subsystem gets its own entry saying it is untested, carrying the
     * resolver's own words. None of them gets a verdict: engineering.py would
     * answer for mild steel, and that is a verdict on a different design.
     */
    const untested = untestedForMaterial(args.inputs);
    return {
      ...report,
      subsystems: untested.map(({ subsystem, reason }) => ({
        subsystem,
        label: SUBSYSTEM_LABELS[subsystem] ?? subsystem,
        nominalVerdict: "unknown",
        axes: [],
        labCalls: 0,
        noLine: untestedLine(reason),
      })),
      stoppedBecause: "no-axes",
      noAxes: { domain: String(domain ?? "unknown"), why },
      ...(margin.error ? { error: margin.error } : {}),
    };
  }

  const subsystemKeys = [...new Set(axes.map((axis) => axis.subsystem))];
  const notReached: string[] = [];

  for (const key of subsystemKeys) {
    const mine = axes.filter((axis) => axis.subsystem === key);
    const label = SUBSYSTEM_LABELS[key] ?? key;

    /*
     * A subsystem the candidate does not have is not reported at all.
     *
     * The axis table is per domain, so engineering always offers a heat path;
     * a proposal with only a beam and a column has no heat path to combine
     * anything for, and an entry saying so would be noise about a part that
     * does not exist. An axis whose apply() declines at the nominal factor is
     * how that absence shows up.
     */
    if (!mine.some((axis) => axis.apply(args.inputs, 1) !== undefined)) continue;

    /*
     * Checked before the ranges, not after: a cancelled or out-of-time run has
     * no measured ranges either, and reporting that as "no line" would blame
     * the design for the clock.
     */
    if (args.signal?.aborted) {
      if (report.stoppedBecause === "complete") report.stoppedBecause = "cancelled";
      notReached.push(key);
      continue;
    }
    if (overBudget()) {
      if (report.stoppedBecause === "complete") report.stoppedBecause = "budget";
      notReached.push(key);
      continue;
    }

    // Only the axes runMargin actually measured room for can bound a corner.
    const ranges: StressMixAxisRange[] = [];
    /** Axes the handed-over margin named that these inputs cannot move. */
    const droppedAsInapplicable: string[] = [];
    const byAxis = new Map<string, MarginAxis>();
    for (const axis of mine) {
      const measured = margin.margins.find((entry) => entry.axis === axis.key);
      if (!measured || measured.noLine || measured.error) continue;
      const worstFactor = worstFactorFrom(measured, axis);
      if (worstFactor === undefined) continue;
      /*
       * And the axis has to actually move these inputs.
       *
       * In the survival chain the margin and the inputs come from the same
       * sweep, so an axis that reached the margin necessarily applies here.
       * The `margin` parameter does not guarantee that: a caller can hand over
       * a margin measured on a different proposal, and then the corner moves
       * every axis at once and cannot be assembled at all.
       *
       * Dropping the axis keeps the corner measurable over the axes that do
       * apply. The branch it replaces was not dishonest -- it recorded verdict
       * "not-run", held false and the lab's own reason -- so this is about
       * measuring what can be measured, not about correcting a false claim.
       */
      if (axis.apply(args.inputs, worstFactor) === undefined) {
        droppedAsInapplicable.push(axis.label);
        continue;
      }
      ranges.push({
        axis: axis.key,
        label: axis.label,
        variable: axis.variable,
        direction: axis.direction,
        ...rangeFor(axis),
        worstFactor,
        basis: axis.basis,
      });
      byAxis.set(axis.key, axis);
    }

    const rawNoLineReason = margin.margins.find((entry) => entry.subsystem === key && entry.noLine)?.noLine;
    /*
     * One spelling for "untested", whichever path reaches it.
     *
     * A subsystem can arrive here with a material reason while another is
     * still measurable -- a pine beam with a modulus and no yield strength
     * beside a column the lab can judge -- and that read as a bare sentence
     * while the all-refused path above said "Untested:". Only a material
     * reason gets the prefix: the other reasons that come through here are
     * about a missing limit or a lab that failed, which are not this.
     */
    const materialReason = materialUnresolvedReason(args.inputs[key]);
    const noLineReason =
      rawNoLineReason && materialReason && rawNoLineReason === materialReason
        ? untestedLine(rawNoLineReason)
        : rawNoLineReason;
    if (ranges.length === 0) {
      /*
       * Why there is nothing to combine, from what actually happened. A
       * subsystem whose sweep crashed has an operating parameter; the lab
       * failed. Reporting that as "this domain has nothing to sweep" would
       * blame the design for a missing tool.
       *
       * The inapplicable-axis case is the same mistake one step along: the
       * domain does take operating parameters, and the real reason is that the
       * margin handed in was measured on another proposal. Saying "nothing to
       * sweep" there blames this design for the caller's mismatch.
       */
      const inapplicable =
        droppedAsInapplicable.length > 0
          ? `The margin handed in names ${droppedAsInapplicable.join(" and ")}, which ${
              droppedAsInapplicable.length === 1 ? "is" : "are"
            } not in this proposal, so there is no range to combine within.`
          : undefined;
      report.subsystems.push({
        subsystem: key,
        label,
        /*
         * And no verdict: the nominal read happens below this branch, so a
         * verdict copied from the margin here is one nobody measured on this
         * design -- the margin may have been measured on a different one.
         */
        nominalVerdict: "unknown",
        axes: [],
        labCalls: 0,
        ...(noLineReason ? { noLine: noLineReason } : {}),
        ...(!noLineReason && margin.error ? { error: margin.error } : {}),
        ...(!noLineReason && !margin.error && inapplicable ? { error: inapplicable } : {}),
        ...(!noLineReason && !margin.error && !inapplicable ? { noLine: NO_AXES.general } : {}),
      });
      continue;
    }

    const read = verdictReaderFor(domain, key, labs, options);
    const nominalVerdict = margin.margins.find((entry) => entry.subsystem === key)?.nominalVerdict ?? "unknown";
    if (!read) {
      report.subsystems.push({
        subsystem: key,
        label,
        nominalVerdict,
        axes: ranges,
        labCalls: 0,
        noLine: NO_AXES.general,
      });
      continue;
    }

    report.attempted = true;
    let labCalls = 0;
    const entry: StressMixSubsystem = { subsystem: key, label, nominalVerdict, axes: ranges, labCalls: 0 };

    /*
     * The corner's own baseline.
     *
     * "Held" means the lab's verdict is no worse than the one it gave the
     * design as proposed, so a design that was already marginal is not called
     * broken for staying marginal.
     */
    /*
     * Guarded like every other lab call. Unguarded, a lab that refuses this one
     * read threw out of runStressMix entirely, taking with it every subsystem
     * that was fine -- and on the analysis path, the whole secondarySurvival
     * record for a winner whose variation, redesign and margins had all already
     * been measured.
     */
    let nominalMeasured: Awaited<ReturnType<VerdictReader>>;
    try {
      nominalMeasured = await read(args.inputs);
    } catch (error) {
      entry.error = `The lab would not measure this subsystem as proposed: ${
        error instanceof Error ? error.message.slice(0, 140) : "failed"
      }.`;
      entry.labCalls = labCalls;
      report.subsystems.push(entry);
      continue;
    }
    const nominalRank = "noLine" in nominalMeasured ? 2 : nominalMeasured.rank;
    const verdictOf = async (factors: Record<string, number>) => {
      let moved: Record<string, unknown> | undefined = args.inputs;
      for (const [axisKey, factor] of Object.entries(factors)) {
        moved = moved ? byAxis.get(axisKey)!.apply(moved, factor) : undefined;
      }
      if (!moved) return { skipped: "these axes do not apply to the candidate's own inputs" } as const;
      labCalls += 1;
      const measured = await read(moved);
      if ("noLine" in measured) return { skipped: measured.noLine } as const;
      return { verdict: measured.verdict, held: measured.rank >= nominalRank } as const;
    };

    // The corner: every axis of this subsystem at its worst, together.
    const cornerFactors: Record<string, number> = {};
    for (const range of ranges) cornerFactors[range.axis] = range.worstFactor;
    try {
      const measured = await verdictOf(cornerFactors);
      entry.corner =
        "skipped" in measured
          ? {
              factors: cornerFactors,
              verdict: "not-run",
              held: false,
              note: "The lab drew no line for this corner, so nothing is claimed about it.",
              error: measured.skipped,
            }
          : {
              factors: cornerFactors,
              verdict: measured.verdict,
              held: measured.held,
              note: measured.held
                ? measured.verdict === nominalVerdict
                  ? `Every axis at its worst together and the lab still calls it "${measured.verdict}", which is what it called the design as proposed.`
                  : `Every axis at its worst together and the lab still calls it "${measured.verdict}".`
                : `Every axis at its worst together and the lab calls it "${measured.verdict}", against "${nominalVerdict}" as proposed.`,
            };
    } catch (error) {
      entry.corner = {
        factors: cornerFactors,
        verdict: "not-run",
        held: false,
        note: "The lab refused this corner, so nothing is claimed about it.",
        error: error instanceof Error ? error.message.slice(0, 140) : "failed",
      };
    }

    /*
     * The sample: points drawn from inside the ranges, not at their edges.
     *
     * Each trial takes one factor per axis between nominal and that axis's
     * worst, so the combinations are ones the design could really meet rather
     * than only the extreme the corner already covers.
     */
    const seed = seedFromId(args.candidate.id);
    const random = makeRandom(seed);
    let held = 0;
    let broke = 0;
    let notRun = 0;
    let ran = 0;
    /*
     * The first refusal's own message. Only the all-refused error below
     * carries it: a sample with some refusals keeps its record exactly as it
     * was (counts, no reason field), because that record is pinned.
     */
    let firstRefusal: string | undefined;

    for (let trial = 0; trial < trials; trial += 1) {
      if (args.signal?.aborted) {
        if (report.stoppedBecause === "complete") report.stoppedBecause = "cancelled";
        break;
      }
      if (overBudget()) {
        if (report.stoppedBecause === "complete") report.stoppedBecause = "budget";
        break;
      }
      const factors: Record<string, number> = {};
      for (const range of ranges) {
        const span = range.worstFactor - 1;
        factors[range.axis] = tidy(1 + random() * span);
      }
      ran += 1;
      try {
        const measured = await verdictOf(factors);
        if ("skipped" in measured) notRun += 1;
        else if (measured.held) held += 1;
        else broke += 1;
      } catch (error) {
        notRun += 1;
        firstRefusal ??= error instanceof Error ? error.message.slice(0, 140) : "failed";
      }
    }

    /*
     * A share needs something to be a share of.
     *
     * When every sampled combination was refused -- a solver that died after
     * the margins were measured -- there is no proportion and no interval.
     * Reporting share 0 with a 95% interval of 0 to 0 would be a zero-width
     * certainty drawn from zero measurements, which is the exact claim Wilson
     * is here to prevent. The counts are real, so they are reported as what
     * they are: trials the lab would not judge.
     */
    const judged = held + broke;
    if (ran > 0 && judged === 0) {
      entry.error =
        `The lab refused all ${ran} sampled combination${ran === 1 ? "" : "s"}, so there is no share to report.` +
        (firstRefusal ? ` The lab said: ${firstRefusal}.` : "");
    }

    if (ran > 0 && judged > 0) {
      const wilson = wilsonInterval(held, judged);
      entry.sample = {
        seed,
        trials: ran,
        held,
        broke,
        ...(notRun > 0 ? { notRun } : {}),
        share: judged > 0 ? tidy(held / judged) : 0,
        wilsonLow: wilson.low,
        wilsonHigh: wilson.high,
        label: SHARE_LABEL,
      };
    }

    /*
     * Outside the block above, because a run that managed no trials at all is
     * exactly the one that most needs saying so. The budget expiring between
     * the corner and the first trial used to leave stoppedBecause "budget" with
     * no sample and nothing in notReached -- the module's headline claim gone
     * from both the record and the prose, with no explanation.
     */
    if (ran < trials) notReached.push(`${key}: ${trials - ran} of ${trials} combinations`);

    entry.labCalls = labCalls;
    report.subsystems.push(entry);
  }

  /*
   * The dynamics block, named even when it offers no axis to combine.
   *
   * The loop above walks the subsystems the AXES produced, so a dynamics block
   * whose figure and operator have no monotonic entry was absent from the
   * report altogether whenever anything else could be swept -- a bracket on a
   * damped mount reported on the beam and said nothing about the mount. The
   * `noLine` field is the channel the record already has for exactly this.
   */
  if (dynamicsBlock(args.inputs) && !report.subsystems.some((entry) => entry.subsystem === "dynamics")) {
    const why = dynamicsNoLine(args.inputs);
    if (why) {
      report.subsystems.push({
        subsystem: "dynamics",
        label: SUBSYSTEM_LABELS.dynamics ?? "dynamics",
        nominalVerdict: "unknown",
        axes: [],
        labCalls: 0,
        noLine: why,
      });
    }
  }

  if (notReached.length > 0) report.notReached = notReached;
  if (!report.attempted && margin.error) report.error = margin.error;
  return report;
};

/** The report as text, for the record and for the stages that read it. */
export const describeStressMix = (report: StressMixReport): string => {
  if (report.error) return `Several things at once: ${report.error}`;
  if (report.noAxes) return `Several things at once: not run — ${report.noAxes.why}`;
  if (!report.attempted) {
    const missed =
      report.notReached && report.notReached.length > 0 ? ` Not reached: ${report.notReached.join("; ")}.` : "";
    /*
     * The subsystems' own reasons, which this used to throw away.
     *
     * A run that reached no subsystem has none; a run where every subsystem
     * had nothing to combine has one each, and dropping them printed
     * "not run (complete)" -- a sentence that is both self-contradictory and
     * carries no reason at all.
     */
    const reasons = report.subsystems
      .map((entry) => (entry.noLine ?? entry.error ? `${entry.label}: ${entry.noLine ?? entry.error}` : undefined))
      .filter((line): line is string => line !== undefined);
    const why = reasons.length > 0 ? ` ${reasons.join(" ")}` : "";
    return `Several things at once: not run (${report.stoppedBecause}).${why}${missed}`;
  }

  const lines: string[] = [`Everything going wrong at once for "${report.candidateTitle}":`];
  for (const entry of report.subsystems) {
    if (entry.noLine) {
      lines.push(`  ${entry.label}: nothing to combine — ${entry.noLine}`);
      continue;
    }
    if (entry.error && entry.axes.length === 0) {
      lines.push(`  ${entry.label}: not measured — ${entry.error}`);
      continue;
    }
    const worst = entry.axes.map((axis) => `${axis.label} at ${axis.worstFactor}x`).join(", ");
    lines.push(`  ${entry.label} (${worst}):`);
    if (entry.corner) {
      /*
       * A corner is judged against the verdict the design already had, so
       * "held" means no worse than as proposed -- which is not the same as
       * passing. A proposal the lab already calls "fails" would otherwise be
       * reported as holding at its worst corner.
       */
      const notRun = entry.corner.verdict === "not-run" || entry.corner.error !== undefined;
      const sameAsProposed = entry.corner.held && entry.corner.verdict === entry.nominalVerdict;
      const standing = notRun
        ? // The lab was never reached, so there is no verdict to report. Calling
          // this a failure would attribute one to a design nothing measured.
          "not measured"
        : entry.corner.held
          ? sameAsProposed
            ? `no worse than as proposed ("${entry.nominalVerdict}")`
            : "holds"
          : "FAILS";
      lines.push(`    worst case: ${standing}. ${entry.corner.note ?? ""}`.trimEnd());
    }
    if (entry.error) {
      lines.push(`    ${entry.error}`);
    }
    if (entry.sample) {
      const percent = Math.round(entry.sample.share * 100);
      const judged = entry.sample.held + entry.sample.broke;
      const refused = entry.sample.notRun ?? 0;
      lines.push(
        `    ${entry.sample.held} of ${judged} judged combinations came out no worse than as proposed ` +
          `("${entry.nominalVerdict}") (${percent}%, 95% interval ${entry.sample.wilsonLow} to ` +
          `${entry.sample.wilsonHigh}): ${entry.sample.label}.` +
          // Named, not dropped: a denominator smaller than the sample needs
          // saying so, or the share reads as covering every combination drawn.
          (refused > 0
            ? ` ${refused} of the ${entry.sample.trials} drawn were refused by the lab and are in neither figure.`
            : "")
      );
    }
  }
  if (report.notReached && report.notReached.length > 0) {
    lines.push(`  Not reached (${report.stoppedBecause}): ${report.notReached.join("; ")}.`);
  }
  return lines.join("\n");
};
