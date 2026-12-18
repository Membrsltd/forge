/**
 * The lab grading its own predictions against measurements it did not train on.
 *
 * Every time the generator proposes a molecule that turns out to exist, a free
 * test arrives with it: the lab can predict that molecule's potency and then
 * look up what somebody actually measured. No held-out set has to be set
 * aside, because rediscovery supplies one.
 *
 * This exists because cross-validation lied. Leave-one-out on the measured
 * COX-2 molecules reported an RMSE of 1.09 log units, which is optimistic for
 * a reason that is obvious once seen: the set is dense with analogue series,
 * so the molecule left out still has its near-twin in the training data and is
 * easy to predict. On the first genuinely held-out molecule — CHEMBL499347,
 * which the generator proposed without being shown it — the model said pChEMBL
 * 9.95 against a measured 8.29. Wrong by 1.66 log units, a factor of 46, and
 * wrong in the direction that matters: it called the molecule far more potent
 * than it is.
 *
 * A number a model produces about itself is worth less than a number the world
 * produces about it. This reports the second kind.
 */

/** One prediction, set against what was actually measured. */
export type AuditPoint = {
  chemblId: string;
  predictedPchembl: number;
  measuredPchembl: number;
  /** Signed, in log units. Positive means the model was too optimistic. */
  errorLogUnits: number;
};

export const auditPoint = (
  chemblId: string,
  predictedPchembl: number,
  measuredNm: number
): AuditPoint | null => {
  // pChEMBL is -log10 of the molar value; the assay reports nanomolar.
  if (!Number.isFinite(measuredNm) || measuredNm <= 0) return null;
  if (!Number.isFinite(predictedPchembl)) return null;
  const measuredPchembl = 9 - Math.log10(measuredNm);
  return {
    chemblId,
    predictedPchembl,
    measuredPchembl,
    errorLogUnits: predictedPchembl - measuredPchembl,
  };
};

export type AuditSummary = {
  checked: number;
  /** Median unsigned error, in log units. */
  medianErrorLogUnits: number | null;
  /** The same as a fold on IC50, which is how a chemist reads it. */
  medianFold: number | null;
  /** How often it was too optimistic, which is the costly direction. */
  tooOptimistic: number;
  words: string;
};

/**
 * What the audit says so far.
 *
 * Median rather than mean: a single badly placed molecule should not be able
 * to set the figure either way, and with a handful of points a mean does
 * exactly that.
 */
export const summariseAudit = (points: readonly AuditPoint[]): AuditSummary => {
  if (points.length === 0) {
    return {
      checked: 0,
      medianErrorLogUnits: null,
      medianFold: null,
      tooOptimistic: 0,
      // Not "accurate" and not "inaccurate". Nothing has been checked.
      words: "Nothing it proposed turned out to be a known molecule, so none of its predictions has been graded.",
    };
  }
  const errors = points.map((p) => Math.abs(p.errorLogUnits)).sort((a, b) => a - b);
  const middle = Math.floor(errors.length / 2);
  const median =
    errors.length % 2 === 1 ? errors[middle]! : (errors[middle - 1]! + errors[middle]!) / 2;
  const fold = 10 ** median;
  const tooOptimistic = points.filter((p) => p.errorLogUnits > 0).length;
  return {
    checked: points.length,
    medianErrorLogUnits: median,
    medianFold: fold,
    tooOptimistic,
    words:
      `Graded against ${points.length} molecule${points.length === 1 ? "" : "s"} it proposed that turned out ` +
      `to exist: its predictions were off by a median factor of ${Math.round(fold)} on IC50` +
      (tooOptimistic > points.length / 2
        ? `, usually too potent, which is the direction that wastes a synthesis.`
        : `.`),
  };
};
