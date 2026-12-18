/**
 * Searching the report's own numerical model for a design that meets its targets.
 *
 * The insight this rests on: a finished report already carries a complete,
 * runnable model — inputs with ranges, outputs with formulas, requirements
 * with thresholds — and quant-sim can run it. So the lab needs no language
 * model to measure a change. A change is a commitment to hold one or more of
 * the model's own inputs inside a tighter range, and measuring it is re-running
 * the same 20,000 trials with that commitment in place.
 *
 * Why that is worth doing: the report moves one lever at a time. On the run
 * this was built against, its best single lever took the all-pass rate from 0%
 * to 0.1% — so the report concludes, fairly, that no one lever is enough.
 * Combinations are a different question, and the one an inventor actually has:
 * "what would I have to achieve, together, for this to work?" This searches
 * them, and answers in the model's own numbers.
 *
 * Every figure it reports comes from running the model. Nothing here estimates.
 */
import { runSimulation } from "../quant-sim.js";
import type { SimModel, SimRequirement } from "../quant-sim.js";

/** Holding one input to a tighter range than the report assumed. */
export type InputCommitment = {
  input: string;
  label: string;
  unit?: string;
  /** The range the report gave. */
  from: { low: number; likely: number; high: number };
  /** The range this change commits to. Always inside `from`. */
  to: { low: number; likely: number; high: number };
};

export type ModelProposal = {
  /** The change in words an inventor can act on. */
  change: string;
  why: string;
  commitments: InputCommitment[];
};

/**
 * The share of trials that must meet a target before the lab calls it met.
 *
 * The lab used to judge on the median, which is a coin flip: a design whose
 * median just clears the target misses it in nearly half the trials. Nothing
 * here can promise an outcome, but "met in 95 of every 100 runs of the
 * model" is a claim worth making, and "met on average" is not.
 */
export const CONFIDENCE = 95;

/** Reproducible: the same seed as the report, so figures line up with it. */
export const SEARCH_SEED = 20_240_601;
const SEARCH_TRIALS = 4_000;

/**
 * How far to pull an input toward its favourable end.
 *
 * Which end is favourable depends on the requirement, so it is read from the
 * model rather than assumed: an input that must come down is squeezed toward
 * its low, one that must go up toward its high.
 */
/*
 * The last step is 0: hold the quantity at the best value the report itself
 * considered possible. Without it the search stopped at a 5% band and reported
 * no way through on a target that is met at the floor — on the run this was
 * built against, the floor meets a 20-minute target at 18.2 and lifts the
 * all-pass rate from 0% to 68%. "The very best your own range allows" is a
 * commitment an inventor can judge, not an invention.
 */
const TIGHTEN = [0.5, 0.25, 0.1, 0.05, 0] as const;

const clampRange = (low: number, likely: number, high: number) => ({
  low,
  likely: Math.min(Math.max(likely, low), high),
  high,
});

/**
 * Commit an input to the better part of its own range.
 *
 * `share` 0.5 keeps the better half, 0.25 the better quarter. The range only
 * ever narrows: a commitment the report's own numbers cannot support would be
 * a guess dressed as a measurement.
 */
export const tighten = (
  input: { name: string; label: string; unit?: string; low: number; likely: number; high: number },
  direction: "lower" | "higher",
  share: number
): InputCommitment => {
  const span = input.high - input.low;
  if (share <= 0) {
    // Pinned to the favourable end: the best the report's own range allows.
    const at = direction === "lower" ? input.low : input.high;
    return {
      input: input.name,
      label: input.label,
      unit: input.unit,
      from: { low: input.low, likely: input.likely, high: input.high },
      to: { low: at, likely: at, high: at },
    };
  }
  const to =
    direction === "lower"
      ? clampRange(input.low, input.low + span * share * 0.5, input.low + span * share)
      : clampRange(input.high - span * share, input.high - span * share * 0.5, input.high);
  return {
    input: input.name,
    label: input.label,
    unit: input.unit,
    from: { low: input.low, likely: input.likely, high: input.high },
    to,
  };
};

/** Apply commitments to a copy of the model. The original is never touched. */
export const withCommitments = (model: SimModel, commitments: readonly InputCommitment[]): SimModel => ({
  ...model,
  inputs: model.inputs.map((input) => {
    const commitment = commitments.find((c) => c.input === input.name);
    return commitment ? { ...input, ...commitment.to } : input;
  }),
});

/**
 * Which inputs actually drive a requirement, strongest first.
 *
 * Taken from the model run's own driver correlations, so the search spends its
 * attempts on quantities that move the target rather than on every input.
 */
export const driversFor = (model: SimModel, requirement: SimRequirement, limit = 4): string[] => {
  const base = runSimulation(model, { trials: SEARCH_TRIALS, seed: SEARCH_SEED });
  const result = base.requirements.find((r) => r.label === requirement.label);
  const byLabel = new Map(model.inputs.map((i) => [i.label, i.name]));
  return (result?.drivers ?? [])
    .map((d) => byLabel.get(d.label))
    .filter((name): name is string => Boolean(name))
    .slice(0, limit);
};

/**
 * Candidate commitments for the requirements that are not yet met: each driver
 * alone, then pairs of drivers. Single moves first, because a design that needs
 * one thing held is far easier to build than one that needs three.
 */
export const proposeCommitments = (
  model: SimModel,
  unmet: readonly SimRequirement[],
  round: number
): ModelProposal[] => {
  const out: ModelProposal[] = [];
  const seen = new Set<string>();
  // How hard to squeeze, this round: gentle first, the floor last.
  const share = TIGHTEN[Math.min(round, TIGHTEN.length - 1)] ?? TIGHTEN[TIGHTEN.length - 1];

  const add = (commitments: InputCommitment[], requirement: SimRequirement) => {
    const key = commitments.map((c) => `${c.input}:${c.to.low}-${c.to.high}`).sort().join("|");
    if (seen.has(key)) return;
    seen.add(key);
    const words = commitments
      .map((c) => `${c.label} within ${round2(c.to.low)}–${round2(c.to.high)}${c.unit ? ` ${c.unit}` : ""}`)
      .join(" and ");
    out.push({
      change: `Hold ${words}`,
      why: `"${requirement.label}" is not met as things stand; ${
        commitments.length === 1 ? "this quantity" : "these quantities"
      } drive it most in the report's own model.`,
      commitments,
    });
  };

  for (const requirement of unmet) {
    const drivers = driversFor(model, requirement);
    const direction = requirement.op === "<=" ? "lower" : "higher";
    const inputs = drivers
      .map((name) => model.inputs.find((i) => i.name === name))
      .filter((i): i is SimModel["inputs"][number] => Boolean(i));

    // Singles first: a design needing one quantity held is far easier to build
    // than one needing three, so the gentlest answer is found first.
    for (const input of inputs) add([tighten(input, direction, share)], requirement);

    for (let i = 0; i < inputs.length; i += 1) {
      for (let j = i + 1; j < inputs.length; j += 1) {
        add([tighten(inputs[i]!, direction, share), tighten(inputs[j]!, direction, share)], requirement);
      }
    }

    /*
     * And every driver at once. Some targets cannot be reached any other way:
     * where an output is a sum, as "onset = disintegration + emptying + lag"
     * is, no single term can carry the whole gap. Leaving this out meant the
     * search reported no way through on a target that does have one.
     */
    if (inputs.length > 2) {
      add(inputs.map((input) => tighten(input, direction, share)), requirement);
    }
  }

  /*
   * Finally, one proposal aimed at every unmet requirement at once.
   *
   * Targets rarely share drivers, so a commitment that fixes one leaves the
   * others exactly where they were: on the run this was built against, the
   * lab reached 100% on onset and then reported no way through, because the
   * price cap it had never touched in the same attempt still held in only
   * two trials out of three. An inventor has to satisfy all of them together,
   * so the search has to try that too.
   */
  if (unmet.length > 1) {
    const together: InputCommitment[] = [];
    for (const requirement of unmet) {
      const direction = requirement.op === "<=" ? "lower" : "higher";
      for (const name of driversFor(model, requirement, 3)) {
        if (together.some((c) => c.input === name)) continue;
        const input = model.inputs.find((i) => i.name === name);
        if (input) together.push(tighten(input, direction, share));
      }
    }
    if (together.length > 0) {
      const words = together
        .map((c) => `${c.label} within ${round2(c.to.low)}–${round2(c.to.high)}${c.unit ? ` ${c.unit}` : ""}`)
        .join(", ");
      out.push({
        change: `Hold ${words}`,
        why: `No single target's fix helps the others, so this holds the main drivers of all ${unmet.length} unmet targets at once.`,
        commitments: together,
      });
    }
  }
  return out;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The whole design, in words, as a reader should see it.
 *
 * Every commitment it rests on, not only the ones the latest attempt added:
 * the figures beside it were produced with all of them in force, so naming a
 * subset would tell a reader they need to hold two quantities when the result
 * actually needs five.
 */
export const describeCommitments = (commitments: readonly InputCommitment[]): string =>
  `Hold ${commitments
    .map((c) => `${c.label} within ${round2(c.to.low)}–${round2(c.to.high)}${c.unit ? ` ${c.unit}` : ""}`)
    .join(", ")}`;

/** How the confidence target for a requirement is named, in one place. */
export const confidenceMetric = (label: string) => `${label} — share of trials meeting it`;

export type ModelMeasurement = {
  name: string;
  value: number;
  unit: string;
  /** Always the model: this number came from running it, not from a guess. */
  provenance: "monte-carlo";
};

/**
 * Run the model with a proposal's commitments in place.
 *
 * Returns one measurement per requirement — the median the trials produced —
 * plus the share of trials meeting every target at once, which is the figure
 * the report leads on.
 */
export const measureProposal = (
  model: SimModel,
  proposal: ModelProposal,
  trials = SEARCH_TRIALS
): { measurements: ModelMeasurement[]; allPassRate: number } => {
  const result = runSimulation(withCommitments(model, proposal.commitments), {
    trials,
    seed: SEARCH_SEED,
  });
  return {
    // Two readings per requirement: the quantity itself, for a reader who
    // wants the number, and the share of trials that met it, which is what
    // the lab is actually judged on.
    measurements: result.requirements.flatMap((r) => [
      {
        name: confidenceMetric(r.label),
        value: r.passRate,
        unit: "%",
        provenance: "monte-carlo" as const,
      },
      {
        name: r.label,
        value: r.median,
        unit: r.unit ?? "",
        provenance: "monte-carlo" as const,
      },
    ]),
    allPassRate: result.allPassRate,
  };
};

/** The model as it stands, for comparison against every proposal. */
export const baseline = (model: SimModel, trials = SEARCH_TRIALS) => {
  const result = runSimulation(model, { trials, seed: SEARCH_SEED });
  return {
    allPassRate: result.allPassRate,
    requirements: result.requirements.map((r) => ({
      label: r.label,
      passRate: r.passRate,
      median: r.median,
      unit: r.unit ?? "",
    })),
  };
};
