/**
 * What to make of a molecule the lab assembled itself.
 *
 * Generating structures is easy and nearly worthless on its own: fragments
 * recombine into millions of graphs, and a drug-likeness score will happily
 * crown a small dull one. The question that gives a generated molecule any
 * standing is whether anybody has made it.
 *
 * - If ChEMBL knows the structure, the lab has rediscovered real chemistry.
 *   There may be a measurement, and either way this is evidence about the
 *   generator itself: a method that keeps proposing molecules real chemists
 *   actually made is a method worth listening to on the ones they have not.
 * - If ChEMBL does not know it, nobody has tested it. It is a proposal to
 *   synthesise, and its activity is unknown — not low, not promising, unknown.
 *
 * The rule this file exists to enforce: a molecule with no measurement must
 * never outrank one with a measurement, however well it computes.
 */
import type {
  ActivityModel,
  ActivityPrediction,
  DerivedCore,
  GeneratedMolecule,
  SimilarityRanking,
} from "../labs/lab-runner.js";
import type { AuditSummary } from "./self-audit.js";

export type GeneratedVerdict =
  | {
      kind: "rediscovered";
      /** What it turned out to be. */
      chemblId: string;
      url: string;
      /** Clinical phase, when ChEMBL records one. */
      maxPhase: number | null;
    }
  | { kind: "untested" }
  /**
   * ChEMBL was asked and did not answer, so nobody knows whether this is known.
   *
   * A different thing from "untested", and it has to stay different. A failed
   * lookup returns the same nothing as a lookup that found no record, so a
   * timeout used to be described as "not in ChEMBL: nobody has made or tested
   * it" — a claim about the world on the strength of a service being slow.
   */
  | { kind: "unchecked"; reason: string };

export type AssessedMolecule = {
  molecule: GeneratedMolecule;
  verdict: GeneratedVerdict;
};

/**
 * How a generated molecule should be described, in one line.
 *
 * The standing comes first, before any computed figure, because a reader who
 * sees "QED 0.81" first has already formed a view by the time they reach the
 * part that says nobody has ever tested it.
 */
export const describeGenerated = (
  { molecule, verdict }: AssessedMolecule,
  /*
   * What the similarity figure is worth, measured against this target's own
   * published data. Given, it is stated beside the figure; a reader who is
   * shown "similarity 0.76" and nothing else has no way to weigh it, and on
   * the one target measured so far the honest answer is "weak" — rho 0.42
   * over 120 molecules, which is a hint and not a prediction.
   */
  ranking?: SimilarityRanking
): string => {
  const worth =
    ranking && ranking.spearmanRho !== null
      ? ` That similarity is a ${ranking.strength} guide to potency for this target: it ranks ` +
        `${ranking.molecules} measured molecules at rho ${ranking.spearmanRho.toFixed(2)}.`
      : "";
  const shape =
    `similarity ${molecule.similarityToNearestSeed.toFixed(2)} to the nearest measured molecule, ` +
    `MW ${molecule.molecularWeight.toFixed(1)}, QED ${molecule.qedDrugLikeness.toFixed(3)}`;
  if (verdict.kind === "rediscovered") {
    return (
      `Assembled here, and already known: ${verdict.chemblId}` +
      (verdict.maxPhase !== null && verdict.maxPhase > 0 ? `, which reached phase ${verdict.maxPhase}` : "") +
      `. The lab proposed a molecule somebody had already made. ${shape}.${worth}`
    );
  }
  /*
   * A shape score of 1.00 against something measured, on a structure ChEMBL
   * does not hold, almost always means a positional isomer: Morgan
   * fingerprints at radius 2 see the same local environments when two
   * substituents swap places, while a flexmatch correctly says it is a
   * different molecule. Both facts are true and together they read as new
   * matter, which it is not quite. Said here so a chemist is not left to
   * infer it from two numbers that appear to disagree.
   */
  const isomer =
    molecule.similarityToNearestSeed >= 0.99
      ? " Its shape score of 1.00 against a measured molecule most likely means it is a positional isomer of one, rather than new matter."
      : "";
  if (verdict.kind === "unchecked") {
    return (
      `Assembled here. Whether anyone has made it is not known: ${verdict.reason} ` +
      `Its activity is unknown either way. ${shape}.${isomer}${worth}`
    );
  }
  return `Assembled here and not in ChEMBL: nobody has made or tested it, so its activity is unknown. ${shape}.${isomer}${worth}`;
};

/**
 * How well the generator did, as a figure that can be argued with.
 *
 * The share of its proposals that turned out to be real molecules. This is the
 * only honest claim available about structures nobody has assayed: not that
 * they work, but that the method which produced them has a known record of
 * landing on chemistry that exists.
 */
export const rediscoveryRate = (
  assessed: readonly AssessedMolecule[]
): { rediscovered: number; proposed: number; unchecked: number; share: number | null } => {
  /*
   * Only the molecules that were actually looked up count. One whose lookup
   * failed is neither a hit nor a miss, and counting it as a miss would make a
   * slow afternoon look like a generator that had stopped finding real chemistry.
   */
  const checked = assessed.filter((a) => a.verdict.kind !== "unchecked");
  const proposed = checked.length;
  const rediscovered = checked.filter((a) => a.verdict.kind === "rediscovered").length;
  return {
    rediscovered,
    proposed,
    unchecked: assessed.length - checked.length,
    // Null rather than 0 for an empty run: nothing was proposed, so nothing
    // was missed, and 0% would read as a failure that never happened.
    share: proposed === 0 ? null : (rediscovered / proposed) * 100,
  };
};

/**
 * Generated molecules in the order a reader should see them.
 *
 * Rediscovered first, whatever they compute, then the untested by how close
 * they sit to something measured. Sorting the whole list on a computed score
 * would put an untested molecule above a measured one the moment its QED was
 * higher, which is the single most misleading thing this lab could do.
 */
export const rankGenerated = (assessed: readonly AssessedMolecule[]): AssessedMolecule[] =>
  [...assessed].sort((a, b) => {
    const known = (x: AssessedMolecule) => (x.verdict.kind === "rediscovered" ? 0 : 1);
    if (known(a) !== known(b)) return known(a) - known(b);
    return b.molecule.similarityToNearestSeed - a.molecule.similarityToNearestSeed;
  });

/**
 * A predicted potency, with everything a reader needs to discount it.
 *
 * Three things travel with the number and none is optional. What the model's
 * own validation says, what the world said the last time its predictions were
 * checked against a measurement, and that it is a prediction at all. A bare
 * "pIC50 9.9" beside a molecule nobody has made is the most misleading thing
 * this lab could print, and it would look like its most impressive.
 *
 * A refusal is reported in full rather than omitted. "Nothing measured is
 * close enough to it" is a finding about the molecule, not a gap in the
 * output.
 */
export const describePrediction = (
  prediction: ActivityPrediction | undefined,
  model: ActivityModel | undefined,
  audit?: AuditSummary
): string => {
  if (!prediction || !model || !model.usable) return "";
  if (prediction.predictedPchembl === null) {
    return prediction.reason ? ` Potency ${prediction.reason}.` : "";
  }
  const nanomolar = 10 ** (9 - prediction.predictedPchembl);
  const rounded = nanomolar >= 10 ? Math.round(nanomolar) : Number(nanomolar.toPrecision(2));
  /*
   * The interval, not the point estimate, is the honest part.
   *
   * A predicted 0.11 nM reads as a finding. The same prediction with a 90%
   * interval 2.4 log units wide reads as what it is: the true value is
   * somewhere across a factor of several hundred either way. The half-widths
   * come from the model's own held-out errors and assume nothing about their
   * shape, so the span is defensible where a fabricated plus-or-minus is not.
   */
  const half = model.intervalHalfWidths?.["90"] ?? null;
  const span =
    half === null
      ? ""
      : (() => {
          const low = 10 ** (9 - (prediction.predictedPchembl + half));
          const high = 10 ** (9 - (prediction.predictedPchembl - half));
          const show = (v: number) => (v >= 10 ? Math.round(v).toString() : Number(v.toPrecision(2)).toString());
          return ` Nine times in ten the real figure would fall between ${show(low)} and ${show(high)} nM, which is the width of the claim.`;
        })();
  /*
   * The model's own error first, because it bounds the figure, and the graded
   * error after it, because that is the one measured against molecules the
   * model never saw and is usually the larger of the two.
   */
  const bounds =
    model.accuracyInWords !== undefined
      ? ` Its ${model.molecules}-molecule model ${model.accuracyInWords}`
      : ` Its model's error is ${model.rmse.toFixed(2)} log units`;
  /*
   * A model that beats the noise in its own training data has not learned
   * more; it has been scored on molecules it had effectively already seen.
   * Said here because this sentence is where the accuracy is claimed, and a
   * figure flattered by leakage is worse than a wide one.
   */
  const leakage = model.belowNoiseFloor
    ? ` That error is below the ${model.noiseFloor.toFixed(2)} log units of noise in public assay data, so treat it as a lower bound rather than an accuracy.`
    : "";
  const graded =
    audit && audit.checked > 0 && audit.medianFold !== null
      ? `, and where it has been checked against molecules it never saw it was out by a median factor of ${Math.round(
          audit.medianFold
        )}`
      : ", and it has never yet been checked against a molecule it did not see";
  return ` Predicted potency about ${rounded} nM — a prediction, not a measurement.${span}${bounds}${graded}.${leakage}`;
};

/**
 * How far the search was allowed to roam, in words.
 *
 * Effort buys reach and reach costs confidence, and a reader cannot see which
 * they got from the molecules alone. On three seeds the shared core is 24
 * atoms, 92% of the smallest, and the products are near-copies; on seven it is
 * 11 atoms, 46%, and they move further. Both are legitimate results and they
 * do not mean the same thing.
 */
export const describeReach = (
  core: DerivedCore | null,
  seeds: number,
  method: "crem" | "brics" = "brics",
  cremRadius: number | null = null
): string => {
  /*
   * The two generators reach differently and the sentence has to say which
   * ran. CReM does not keep the shared core — it swaps a fragment for one seen
   * in the same context elsewhere in ChEMBL — so reporting "keeping the 11
   * atoms all of them share" on a CReM product states a constraint that was
   * never applied. The core is still computed either way, which is exactly how
   * the wrong sentence came to be printed.
   */
  if (method === "crem") {
    const reach =
      cremRadius === null
        ? ""
        : cremRadius >= 3
          ? ", reaching as far as the method allows and least certain"
          : cremRadius === 1
            ? ", staying close to what the seeds already are"
            : "";
    return `Built from ${seeds} measured molecules by swapping fragments for others seen in the same chemical context across ChEMBL${reach}.`;
  }
  if (core === null) {
    return `Built from ${seeds} measured molecules, which shared too little to constrain a search.`;
  }
  const share = Math.round(core.shareOfSmallestSeed * 100);
  const reach =
    share >= 80
      ? "so these are close analogues and little else was possible"
      /*
       * Forty, not fifty. Seven COX-2 seeds share 46% of the smallest, and
       * what came out still carried the parents' ring system with substituents
       * moved — close analogues, not scaffold hops. A threshold of fifty put
       * that measured case in the "scaffold open to change" band and overstated
       * how far the search had actually gone.
       */
      : share >= 40
        ? "so substituents could move, though the ring system could not"
        : "so the scaffold itself was open to change, which reaches furthest and is least certain";
  return `Built from ${seeds} measured molecules, keeping the ${core.atoms} atoms all of them share — ${share}% of the smallest — ${reach}.`;
};
