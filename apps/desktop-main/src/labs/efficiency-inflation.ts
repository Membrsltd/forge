/**
 * Guards against buying potency with size or grease.
 *
 * A molecule is easy to improve by adding atoms or lipophilicity: the raw
 * potency goes up and nothing looks wrong. Ligand efficiency (LE) and
 * lipophilic efficiency (LLE) are what show the cost, so this module tracks
 * them together, per attempt, against the attempt's parent in the same
 * matched series. A matched series is one line of descent: the parent and the
 * attempt differ by the change the attempt made, so their efficiencies are
 * comparable. Two compounds from different matched series are not compared at
 * all; that is refused rather than guessed at.
 *
 * The rule: an attempt that raises heavy-atom count or Crippen logP must show
 * a measured gain in BOTH LE and LLE. A gain in one alone is not a gain, and
 * is rejected in plain words naming which of heavy atoms or Crippen logP rose
 * and which efficiency did not improve, with the numbers.
 *
 * An efficiency nobody measured -- every invented compound, and any compound
 * with no measured potency -- is never read as a gain and never as zero. Such
 * an attempt is held with the not-measured reason repeated word for word, so
 * the reader sees why rather than a number.
 *
 * Efficiencies come from efficiency.ts, the measurements are A's shared
 * SimLabMeasurement, the verdict's decision is A's SimLabDecision, and the
 * checks are item 3's (simlab-honesty.ts). No IPC is added.
 */
import type { EfficiencyResult } from "./efficiency.js";
import { SimLabHonestyError, validateMeasurement } from "./simlab-honesty.js";
import type { SimLabDecision, SimLabMeasurement } from "../simlab/types.js";

const LE = "ligand efficiency";
const LLE = "lipophilic efficiency";

/** One compound in a matched series: its descriptors and its efficiencies. */
export type SeriesMember = {
  /** The attempt or compound this is, for the message. */
  id: string;
  /**
   * The matched series it belongs to. Two members with different series are
   * never compared: the efficiencies of unrelated scaffolds say nothing about
   * one change.
   */
  series: string;
  /** RDKit's heavy_atoms for this compound. */
  heavyAtoms: number;
  /** RDKit's logp_crippen for this compound. */
  crippenLogP: number;
  /** What efficiency.ts measured, or could not measure, for it. */
  efficiency: EfficiencyResult;
};

/** What the check found. */
export type EfficiencyInflationKind =
  /** Neither heavy atoms nor Crippen logP rose, so there is nothing to pay for. */
  | "no-inflation"
  /** Bigger or greasier, and both efficiencies improved: paid for. */
  | "gain-in-both"
  /** Bigger or greasier, and neither efficiency improved. */
  | "inflated"
  /** Bigger or greasier, and only one of the two improved. */
  | "partial-gain"
  /** An efficiency on one side was not measured, so no gain can be claimed. */
  | "not-measured";

/** The verdict on one attempt against its parent in the same matched series. */
export type EfficiencyInflationVerdict = {
  verdict: "accepted" | "rejected";
  kind: EfficiencyInflationKind;
  /** A's decision for the attempt: "keep" only when nothing is owed or it was paid for. */
  decision: SimLabDecision;
  /** Which of "heavy atoms" and "Crippen logP" rose, in that order. */
  inflatedBy: ("heavy atoms" | "Crippen logP")[];
  /** Whether each efficiency improved on the parent. False when either side was not measured. */
  gained: { ligandEfficiency: boolean; lipophilicEfficiency: boolean };
  /** The not-measured reasons, word for word, when kind is "not-measured". */
  notMeasured: string[];
  /** Why, in plain words. */
  reason: string;
  /** The efficiencies compared, for a reader who wants the figures. */
  measurements: { parent: SimLabMeasurement[]; attempt: SimLabMeasurement[] };
};

/** Four significant figures, trailing zeros dropped: 0.4795, 5.69. */
const show = (value: number): string => String(Number(value.toPrecision(4)));

const measuredValue = (result: EfficiencyResult, name: string): number | null => {
  const found = result.measured.find((m) => m.name === name);
  return found && found.measured ? found.value : null;
};

/** Every not-measured reason on a member, in the order efficiency.ts reports them. */
const reasonsOf = (member: SeriesMember): string[] =>
  member.efficiency.unmeasured.filter((m) => !m.measured).map((m) => (m.measured ? "" : m.provenance));

/**
 * Judges one attempt against its parent in the same matched series.
 *
 * Throws a SimLabHonestyError when the two are not in the same matched
 * series, because there is no honest comparison to make. Everything else is a
 * verdict: nothing here silently keeps an attempt.
 */
export const checkEfficiencyInflation = (
  attempt: SeriesMember,
  parent: SeriesMember
): EfficiencyInflationVerdict => {
  if (attempt.series !== parent.series) {
    throw new SimLabHonestyError(
      "invalid-attempt",
      `Cannot compare efficiency across matched series: attempt ${attempt.id} is in "${attempt.series}" and its parent ${parent.id} is in "${parent.series}". ` +
        `LE and LLE are only comparable down one matched series.`
    );
  }

  const atomsRose = attempt.heavyAtoms > parent.heavyAtoms;
  const logPRose = attempt.crippenLogP > parent.crippenLogP;
  const inflatedBy: ("heavy atoms" | "Crippen logP")[] = [];
  if (atomsRose) inflatedBy.push("heavy atoms");
  if (logPRose) inflatedBy.push("Crippen logP");

  const measurements = {
    parent: parent.efficiency.measured.map((m, i) => validateMeasurement(m, `parent.measured[${i}]`)),
    attempt: attempt.efficiency.measured.map((m, i) => validateMeasurement(m, `attempt.measured[${i}]`)),
  };

  const rose = inflatedBy
    .map((what) =>
      what === "heavy atoms"
        ? `heavy atoms rose from ${parent.heavyAtoms} to ${attempt.heavyAtoms}`
        : `Crippen logP rose from ${show(parent.crippenLogP)} to ${show(attempt.crippenLogP)}`
    )
    .join(" and ");

  // Nothing was added, so nothing is owed. Said before the measured check:
  // an attempt that makes a molecule smaller owes no efficiency gain, even
  // when its potency was never measured.
  if (inflatedBy.length === 0) {
    return {
      verdict: "accepted",
      kind: "no-inflation",
      decision: "keep",
      inflatedBy,
      gained: {
        ligandEfficiency: false,
        lipophilicEfficiency: false,
      },
      notMeasured: reasonsOf(attempt),
      reason:
        `Not inflated: neither heavy atoms nor Crippen logP rose against ${parent.id} in the same matched series ` +
        `(heavy atoms ${parent.heavyAtoms} to ${attempt.heavyAtoms}, Crippen logP ${show(parent.crippenLogP)} to ${show(attempt.crippenLogP)}).`,
      measurements,
    };
  }

  const pairs = [
    { name: LE, parent: measuredValue(parent.efficiency, LE), attempt: measuredValue(attempt.efficiency, LE) },
    { name: LLE, parent: measuredValue(parent.efficiency, LLE), attempt: measuredValue(attempt.efficiency, LLE) },
  ];

  // Either side unmeasured: no gain can be claimed, in either direction. An
  // unmeasured efficiency is not a zero to beat and not a gain to bank.
  const missing = pairs.filter((p) => p.parent === null || p.attempt === null);
  if (missing.length > 0) {
    const whose = missing.some((p) => p.attempt === null) ? "the attempt" : "the parent";
    const side = missing.some((p) => p.attempt === null) ? attempt : parent;
    const notMeasured = reasonsOf(side);
    const which = missing.map((p) => p.name).join(" and ");
    return {
      verdict: "rejected",
      kind: "not-measured",
      decision: "reject",
      inflatedBy,
      gained: { ligandEfficiency: false, lipophilicEfficiency: false },
      notMeasured,
      reason:
        `Held: ${rose} against ${parent.id} in the same matched series, but ${which} ` +
        `${missing.length > 1 ? "were" : "was"} not measured for ${whose} (${side.id}), so this attempt cannot claim a gain. ` +
        `Reason given: ${notMeasured.join("; ")}. An unmeasured efficiency is never read as a gain, and never as zero.`,
      measurements,
    };
  }

  const gains = pairs.map((p) => ({ ...p, gained: (p.attempt as number) > (p.parent as number) }));
  const gained = {
    ligandEfficiency: gains[0].gained,
    lipophilicEfficiency: gains[1].gained,
  };
  const figures = gains.map((g) => `${g.name} ${show(g.parent as number)} to ${show(g.attempt as number)}`).join(", ");

  if (gained.ligandEfficiency && gained.lipophilicEfficiency) {
    return {
      verdict: "accepted",
      kind: "gain-in-both",
      decision: "keep",
      inflatedBy,
      gained,
      notMeasured: [],
      reason: `Paid for: ${rose} against ${parent.id} in the same matched series, and both efficiencies improved (${figures}).`,
      measurements,
    };
  }

  const improved = gains.filter((g) => g.gained);
  const stalled = gains.filter((g) => !g.gained);
  const stalledText = stalled
    .map((g) => `${g.name} did not (${show(g.parent as number)} to ${show(g.attempt as number)})`)
    .join(", and ");

  if (improved.length > 0) {
    return {
      verdict: "rejected",
      kind: "partial-gain",
      decision: "reject",
      inflatedBy,
      gained,
      notMeasured: [],
      reason:
        `Rejected: ${rose} against ${parent.id} in the same matched series. ` +
        `${improved.map((g) => `${g.name} improved (${show(g.parent as number)} to ${show(g.attempt as number)})`).join(", and ")}, but ${stalledText}. ` +
        `A gain in one efficiency alone is not a gain: both must improve to pay for the extra ${inflatedBy.join(" and ")}.`,
      measurements,
    };
  }

  return {
    verdict: "rejected",
    kind: "inflated",
    decision: "reject",
    inflatedBy,
    gained,
    notMeasured: [],
    reason:
      `Rejected: ${rose} against ${parent.id} in the same matched series, and neither efficiency improved: ${stalledText}. ` +
      `Extra ${inflatedBy.join(" and ")} has to be paid for in both efficiencies.`,
    measurements,
  };
};
