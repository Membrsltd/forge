/**
 * A score computed from what the app measured, not written by the model.
 *
 * WHY THIS EXISTS
 *
 * The headline score used to come straight out of the language model:
 * `parseJsonFromResponse<AgentScorecard>(response).overall`. That number is an
 * opinion, and it is not reproducible. The same idea, submitted twice with
 * byte-identical text (both hashed to 239e4a20807c4cd0), scored 25/100 and
 * 19/100; a third run of the same idea earlier scored 14. An eleven-point
 * spread on identical input is not a measurement, and a product that asks
 * people to make real decisions cannot present it as one.
 *
 * It was also blending two different questions into one number. One real
 * report on a battery-free doorbell said feasibilityScore 90 and trlLevel 9 —
 * a finished, proven product — and then overall 43 with a No-go verdict. Those
 * cohere only if `overall` secretly means "is this a good investment", which
 * nothing in the interface said. So a thing that can certainly be built was
 * reported as a failure for being unoriginal, and across six consecutive runs
 * the app never once said yes to anything.
 *
 * WHAT THIS DOES INSTEAD
 *
 * Three separate numbers, each computed from measurements the app already
 * takes, each carrying the arithmetic that produced it:
 *
 *   buildable   can this be made real, from physics checks and how often the
 *               design meets its own targets across 20,000 seeded trials
 *   original    is it already done, from retrieved prior art
 *   confidence  how much of the above rested on measurement rather than on
 *               the model's say-so
 *
 * They are never averaged. Blending them is what produced "buildable but
 * unoriginal, therefore No-go".
 *
 * ON HONESTY ABOUT WEIGHTS
 *
 * Some thresholds here are editorial: there is no experiment that fixes how
 * much a dimensionally unsound formula should cost an idea. Those are named
 * POLICY, given a stated reason, and surfaced in the breakdown so a reader can
 * disagree with the judgment instead of being told it is a fact. The sin is
 * not having a threshold; it is presenting a threshold as a measurement. Every
 * other input to these numbers is something the app actually ran.
 */

/** A component of a score, carrying the numbers that produced it. */
export type ScoreComponent = {
  /** Short name, e.g. "requirement satisfaction". */
  label: string;
  /** This component's contribution, already weighted, in points. */
  points: number;
  /** The most this component could have contributed. */
  outOf: number;
  /** The arithmetic in words, so the number can be checked by hand. */
  basis: string;
  /** True when the threshold used is a stated judgment rather than a measurement. */
  policy?: boolean;
};

export type ComputedScore = {
  /** 0-100, or null when nothing was measured and a score would be invention. */
  value: number | null;
  components: ScoreComponent[];
  /** Why the score is null, when it is. */
  unmeasured?: string;
};

/** One way the idea could be made to work, found by re-running the model. */
export type RealityPath = {
  /** The input to change. */
  input: string;
  /** Where it sits now and where it would need to get to. */
  from: number;
  to: number;
  unit?: string;
  /** Joint feasibility before and after, as a percentage of trials. */
  allPassBefore: number;
  allPassAfter: number;
  /** Percentage points gained. */
  gain: number;
};

export type MeasuredEvidence = {
  /** Monte Carlo: the share of trials meeting every requirement at once. */
  allPassRate?: number;
  trials?: number;
  /** Per-requirement pass rates, 0-100. */
  requirementPassRates?: number[];
  /** Physics checks, after dimensional analysis. */
  physicsChecks?: { dimensionsMatch?: boolean; withinTolerance?: boolean; error?: string }[];
  /** Compounds the cheminformatics lab was asked about, and whether it parsed them. */
  compounds?: { parsed: boolean }[];
  /** Which labs ran, and which were asked for but skipped. */
  labsRan?: number;
  labsSkipped?: number;
  /** Retrieved prior art, graded by how much it overlaps. */
  priorArt?: { overlapLevel?: string }[];
  /** Independently retrieved sources behind the analysis. */
  sourceCount?: number;
};

/**
 * POLICY. A formula that fails dimensional analysis is the one hard signal in
 * this whole set: it means a claim in the analysis is not merely optimistic but
 * cannot be true in any units. It is weighted heaviest for that reason. The
 * exact figure is a judgment, not a measurement.
 */
const PHYSICS_WEIGHT = 35;
/**
 * POLICY. How often the design meets its own targets is the largest single
 * piece of real evidence the app produces — 20,000 seeded trials over the
 * model's own stated ranges — so it carries the most weight after physics.
 */
const REQUIREMENTS_WEIGHT = 45;
/**
 * POLICY. Margin on individual requirements, which distinguishes "fails
 * everything badly" from "fails one thing narrowly". Without it every idea
 * with a 0% joint pass rate would score identically, which is how three
 * different ideas all landed within a point of each other.
 */
const MARGIN_WEIGHT = 20;

/**
 * POLICY. The four things that make up "how much was actually checked", and
 * what each is worth out of 100. Lab coverage carries the most because a lab
 * returning a real result is the strongest evidence here that something was
 * verified rather than asserted.
 */
const COVERAGE_WEIGHT = 40;
const PHYSICS_CHECK_WEIGHT = 20;
const SIMULATION_WEIGHT = 20;
const SOURCES_WEIGHT = 20;
/** POLICY. Sources needed for full marks on retrieval breadth. */
const SOURCES_FOR_FULL_MARKS = 10;
/**
 * POLICY. Labs needed for full marks on corroboration. Three different tools
 * agreeing is meaningfully stronger than one; past that the returns fall off.
 */
const LABS_FOR_FULL_MARKS = 3;

const clamp = (value: number, low = 0, high = 100) => Math.min(high, Math.max(low, value));
const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Can this be made real?
 *
 * Deliberately excludes novelty, cost-competitiveness and market size. An idea
 * that is perfectly buildable and already on sale scores high here and low on
 * originality, which is the honest description of a battery-free doorbell.
 */
export const buildabilityScore = (evidence: MeasuredEvidence): ComputedScore => {
  const components: ScoreComponent[] = [];

  const checks = (evidence.physicsChecks ?? []).filter((check) => !check.error);
  if (checks.length > 0) {
    // A check with no target still tells us the dimensions are sound, so it
    // counts toward soundness but not toward agreement with a target.
    const sound = checks.filter((check) => check.dimensionsMatch !== false).length;
    const share = sound / checks.length;
    components.push({
      label: "physics soundness",
      points: round1(share * PHYSICS_WEIGHT),
      outOf: PHYSICS_WEIGHT,
      basis: `${sound} of ${checks.length} formulas are dimensionally consistent (${Math.round(share * 100)}%)`,
      policy: true,
    });
  }

  if (typeof evidence.allPassRate === "number") {
    // Linear in the measured rate. No curve, because any curve would be a
    // second invented judgment on top of the weight.
    const share = clamp(evidence.allPassRate, 0, 100) / 100;
    components.push({
      label: "requirement satisfaction",
      points: round1(share * REQUIREMENTS_WEIGHT),
      outOf: REQUIREMENTS_WEIGHT,
      basis: `${evidence.allPassRate}% of ${evidence.trials ?? "?"} trials met every requirement at once`,
    });
  }

  const rates = evidence.requirementPassRates ?? [];
  if (rates.length > 0) {
    // The mean per-requirement rate. An idea failing one requirement out of
    // five is in a different position from one failing all five, and the joint
    // rate alone cannot tell them apart.
    const mean = rates.reduce((sum, rate) => sum + clamp(rate, 0, 100), 0) / rates.length;
    components.push({
      label: "per-requirement margin",
      points: round1((mean / 100) * MARGIN_WEIGHT),
      outOf: MARGIN_WEIGHT,
      basis: `requirements pass individually at a mean of ${Math.round(mean)}% (${rates.map((rate) => `${Math.round(rate)}%`).join(", ")})`,
    });
  }

  if (components.length === 0) {
    return {
      value: null,
      components,
      unmeasured: "No physics check or numerical simulation ran, so there is nothing to score. An idea is not buildable or unbuildable until something has been computed about it.",
    };
  }

  // Rescale to the weights that actually applied, so a missing lab lowers
  // confidence rather than silently capping the score.
  const earned = components.reduce((sum, component) => sum + component.points, 0);
  const available = components.reduce((sum, component) => sum + component.outOf, 0);
  return { value: Math.round(clamp((earned / available) * 100)), components };
};

/**
 * Is it already done?
 *
 * Counts retrieved prior art by how closely it overlaps. High-overlap art is
 * the only thing that genuinely removes originality; adjacent work does not.
 */
export const originalityScore = (evidence: MeasuredEvidence): ComputedScore => {
  const art = evidence.priorArt;
  if (!art) {
    return {
      value: null,
      components: [],
      unmeasured: "No prior-art search ran, so originality is unknown rather than high.",
    };
  }
  const level = (entry: { overlapLevel?: string }) => String(entry.overlapLevel ?? "").toLowerCase();
  const high = art.filter((entry) => level(entry) === "high").length;
  const medium = art.filter((entry) => level(entry) === "medium").length;

  /**
   * POLICY. One piece of high-overlap art — something that does the same thing
   * by the same mechanism — is treated as most of the way to "already done",
   * because for an inventor it is: 40 points off for the first, and the rest
   * scaling after it. Medium overlap costs a quarter of that. These ratios are
   * a judgment and are shown as one.
   */
  const penalty = high > 0 ? 40 + (high - 1) * 15 : 0;
  const mediumPenalty = medium * 10;
  const value = Math.round(clamp(100 - penalty - mediumPenalty));

  return {
    value,
    components: [
      /**
       * The starting point, stated. Originality works downwards from "nothing
       * like this was found", and leaving that 100 implicit meant the itemised
       * lines read -55 and 0 under a headline of 45, accounting for none of
       * it. The same fault as the confidence score: arithmetic shown that does
       * not add up is worse than arithmetic withheld.
       */
      {
        label: "no prior art found",
        points: 100,
        outOf: 100,
        basis: `${art.length} retrieved source${art.length === 1 ? "" : "s"} examined for overlap; this is the starting point before they are counted`,
      },
      {
        label: "high-overlap prior art",
        points: -penalty,
        outOf: 0,
        basis: high === 0 ? "none found" : `${high} source${high === 1 ? "" : "s"} doing the same thing by the same mechanism`,
        policy: true,
      },
      {
        label: "adjacent prior art",
        points: -mediumPenalty,
        outOf: 0,
        basis: medium === 0 ? "none found" : `${medium} source${medium === 1 ? "" : "s"} covering overlapping territory`,
        policy: true,
      },
    ],
  };
};

/**
 * How much of this rested on measurement?
 *
 * Kept separate from the scores on purpose. A thin analysis should not look
 * like a bad idea; it should look like an uncertain one. Mixing coverage into
 * the score is part of what made the old number unreadable.
 */
export const confidenceScore = (evidence: MeasuredEvidence): ComputedScore => {
  /**
   * How much was actually checked, out of a fixed 100.
   *
   * The denominator is fixed deliberately. It used to be the sum of whichever
   * components happened to be present, which meant a check that never ran was
   * removed from the total rather than counted as zero — so the less the app
   * verified, the higher its confidence could go. A run with no lab coverage
   * recorded scored 100 out of 100 on the strength of three components worth
   * 60. That is precisely backwards for a number whose job is to say how much
   * is known.
   *
   * Every component is therefore always listed, scoring zero when the thing
   * did not happen, and the four weights sum to 100 so the itemised lines add
   * up to the headline. If they did not, showing the arithmetic would be worse
   * than not showing it.
   */
  const components: ScoreComponent[] = [];
  const ran = evidence.labsRan ?? 0;
  const skipped = evidence.labsSkipped ?? 0;

  /**
   * Counted, not expressed as a share of the labs that exist.
   *
   * The run records a boolean per lab, and that record cannot tell "this lab
   * did not apply" apart from "this lab was asked and failed". Dividing by all
   * of them would mark a physics idea down for not needing a docking lab,
   * which is not a confidence problem. So this counts the independent tools
   * that returned a real result: an idea checked by three different labs has
   * more corroboration than one checked by a single lab, whatever else was
   * applicable.
   */
  components.push({
    label: "labs that returned a result",
    points: round1(clamp(ran / LABS_FOR_FULL_MARKS, 0, 1) * COVERAGE_WEIGHT),
    outOf: COVERAGE_WEIGHT,
    basis: ran > 0
      ? `${ran} independent lab${ran === 1 ? "" : "s"} produced a result` +
        (skipped > 0 ? `, ${skipped} asked for and unavailable` : "")
      : "no lab returned a result, so nothing here is backed by one",
    policy: true,
  });

  const checks = (evidence.physicsChecks ?? []).filter((check) => !check.error);
  components.push({
    label: "physics checked",
    points: checks.length > 0 ? PHYSICS_CHECK_WEIGHT : 0,
    outOf: PHYSICS_CHECK_WEIGHT,
    basis: checks.length > 0 ? `${checks.length} formulas evaluated with units` : "no formula was checked",
    policy: true,
  });

  components.push({
    label: "numerical simulation",
    points: typeof evidence.allPassRate === "number" ? SIMULATION_WEIGHT : 0,
    outOf: SIMULATION_WEIGHT,
    basis: typeof evidence.allPassRate === "number"
      ? `${(evidence.trials ?? 0).toLocaleString("en-GB")} trials run`
      : "no simulation ran",
    policy: true,
  });

  const sources = evidence.sourceCount ?? 0;
  components.push({
    label: "independent sources",
    points: round1(clamp(sources / SOURCES_FOR_FULL_MARKS, 0, 1) * SOURCES_WEIGHT),
    outOf: SOURCES_WEIGHT,
    basis: sources > 0 ? `${sources} retrieved` : "none retrieved",
    policy: true,
  });

  // Reported, never scored: whether the chemistry toolkit could read the
  // structures is useful context and not a measure of how much was checked.
  const compounds = evidence.compounds ?? [];
  if (compounds.length > 0) {
    const parsed = compounds.filter((compound) => compound.parsed).length;
    components.push({
      label: "structures verified",
      points: 0,
      outOf: 0,
      basis: `${parsed} of ${compounds.length} structures parsed by the chemistry toolkit`,
    });
  }

  const earned = components.reduce((sum, component) => sum + component.points, 0);
  return { value: Math.round(clamp(earned)), components };
};
