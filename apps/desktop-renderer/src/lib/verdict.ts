// One place that decides how a score maps to a verdict, so every screen agrees.

export type VerdictTone = "go" | "hold" | "nogo" | "pending";

export type Verdict = {
  tone: VerdictTone;
  /** Short label shown in chips. */
  label: string;
  /** Plain-English meaning, shown next to the label. */
  meaning: string;
};

const VERDICTS: Record<VerdictTone, Verdict> = {
  go: { tone: "go", label: "Go", meaning: "Worth building a prototype" },
  hold: { tone: "hold", label: "Hold", meaning: "Promising, but resolve the open risks first" },
  nogo: { tone: "nogo", label: "No-go", meaning: "Not feasible as described" },
  pending: { tone: "pending", label: "Not analysed", meaning: "Run an analysis to get a verdict" },
};

// Matches the rule in the analysis pipeline: Go needs 78+ overall (and a
// passing scenario check); 55–77 is Hold.
export const GO_THRESHOLD = 78;
export const HOLD_THRESHOLD = 55;

export const verdictFromScore = (score: number | null | undefined): Verdict => {
  if (typeof score !== "number" || Number.isNaN(score)) {
    return VERDICTS.pending;
  }
  if (score >= GO_THRESHOLD) return VERDICTS.go;
  if (score >= HOLD_THRESHOLD) return VERDICTS.hold;
  return VERDICTS.nogo;
};

/** Prefer the verdict the analysis recorded; fall back to the score bands. */
export const resolveVerdict = (
  recorded: string | null | undefined,
  score: number | null | undefined
): Verdict => {
  const text = (recorded ?? "").trim().toLowerCase();
  if (text === "go" || text === "yes") return VERDICTS.go;
  if (text === "hold" || text === "maybe") return VERDICTS.hold;
  if (text === "no-go" || text === "no go" || text === "nogo" || text === "no") return VERDICTS.nogo;
  return verdictFromScore(score);
};

/** Confidence as a band — a bare percentage reads as more precise than it is. */
export const confidenceBand = (confidence: number | null | undefined) => {
  if (typeof confidence !== "number" || Number.isNaN(confidence)) return null;
  const value = confidence <= 1 ? confidence * 100 : confidence;
  if (value >= 75) return "High confidence";
  if (value >= 50) return "Medium confidence";
  return "Low confidence";
};
