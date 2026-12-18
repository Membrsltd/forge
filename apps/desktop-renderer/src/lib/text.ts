// Plain-text helpers shared by the screens that summarise a result.

/*
 * The one-line takeaway is the first sentence of a reason, and it must never
 * be cut mid-phrase. So a full stop ends the sentence only when both sides
 * agree that one sentence ends and another begins:
 *
 * - after it comes a space and a capital, accented capitals included, perhaps
 *   behind an opening quote or bracket. A digit or a lowercase word never
 *   starts a sentence here, which keeps "Figs. 2", "p. 45", "No. 5", "2.5 kg"
 *   and "U.S. market" whole without listing them;
 * - before it is a plain word, not a short capitalised word ("Prof.", "Dr.",
 *   "Mk.", "J.", "Plan A.") unless that is a unit straight after a number
 *   ("3 W."), not a dotted abbreviation ("U.S.", "e.g.", "a.m.") and not one
 *   of a few common lowercase abbreviations ("et al.", "approx.", "v.").
 *
 * When unsure it runs on, and anything past MAX_TAKEAWAY characters ends in
 * an ellipsis at a word boundary. The whole text belongs in a Details.
 */
export const MAX_TAKEAWAY = 180;

const ABBREVIATION = /^(?:etc|approx|vs|v|cf|al|incl|esp|ca|est|min|max|fig|figs|eq|eqs|ref|refs|sec|vol|pp|mk|no|nos)$/i;
const DOTTED = /^\p{L}(?:\.\p{L})+$/u; // "U.S", "e.g", "a.m"
const SHORT_CAPITALISED = /^\p{Lu}\p{L}{0,3}$/u; // "Prof", "Dr", "Mk", "J", "A"
const NUMBER = /\d$/;
const OPENERS = /^["'“‘(\[]+/;
const CLOSERS = /["'”’)\]]+$/;

const protects = (before: string) => {
  const tokens = before.trim().split(/\s+/);
  const word = (tokens.pop() ?? "").replace(OPENERS, "").replace(CLOSERS, "");
  if (ABBREVIATION.test(word) || DOTTED.test(word)) return true;
  // "3 W." is a unit and ends the sentence; "Prof." or "Plan A." does not.
  return SHORT_CAPITALISED.test(word) && !NUMBER.test(tokens.pop() ?? "");
};

const cap = (line: string) => {
  if (line.length <= MAX_TAKEAWAY) return line;
  const cut = line.slice(0, MAX_TAKEAWAY - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > 0 ? cut.slice(0, space) : cut).replace(/[\s,;:(\-–—]+$/, "")}…`;
};

/** The first sentence of a text, for a one-line takeaway; the whole text belongs in a Details. */
export const firstSentence = (value: string) => {
  const text = value.trim();
  // A stop, any closing quote or bracket that belongs to it, then a space and
  // the capital that starts the next sentence.
  const end = /[.!?]+["'”’)\]]*(?=\s+["'“‘(\[]?\p{Lu})/gu;
  let match: RegExpExecArray | null;
  while ((match = end.exec(text))) {
    if (match[0].startsWith(".") && protects(text.slice(0, match.index))) continue;
    return cap(text.slice(0, match.index + match[0].length));
  }
  return cap(text);
};

/*
 * With no AI connected the pipeline's reason is its scoring formula
 * ("Weighted composite (technical 30%, ..."). That says how the number was
 * made, not what it means for the idea, so the takeaway says that plainly
 * instead; the formula stays in the full reason inside a Details.
 */
const SCORING_FORMULA = /^Weighted composite \(/i;

/** The one-line takeaway for a verdict card: the reason's first sentence, or a plain line when the reason is only the scoring formula. */
export const takeaway = (reason: string, verdictMeaning: string) => {
  const line = firstSentence(reason);
  if (!SCORING_FORMULA.test(line)) return line;
  const meaning = verdictMeaning.charAt(0).toLowerCase() + verdictMeaning.slice(1);
  return `A rough score from the built-in checks alone, as no AI was connected: ${meaning}.`;
};

/** The parts of a report payload a takeaway reason can come from. Every field is optional, so either page's payload fits. */
export type ReasonSource = {
  scorecard?: {
    rationale?: { overall?: string } | Record<string, string | undefined>;
    technicalPlausibility?: number;
    noveltyRisk?: number;
    complexity?: number;
    costRealism?: number;
    assumptionImpact?: number;
  };
  technical?: { rationale?: string };
  executiveBrief?: { verdictSummary?: string };
  summary?: string;
  decision?: { rationale?: string };
};

const SCORE_AREAS = [
  ["technicalPlausibility", "Buildable"],
  ["noveltyRisk", "Original"],
  ["complexity", "Simple to build"],
  ["costRealism", "Cost realistic"],
  ["assumptionImpact", "Resilient"],
] as const;

/*
 * The reason a verdict card leads with, picked in one order for the result
 * page and the report so they never disagree: the scorecard's own reason,
 * the technical reason, the report's summaries, then the decision's text
 * (the pipeline writes it as "Score N/100. Scenario check …", which only
 * repeats the numbers beside it, so it comes late and stays in the Details),
 * and last the weakest scored area.
 */
export const takeawayReason = (payload: ReasonSource) => {
  const overall = (payload.scorecard?.rationale as { overall?: string } | undefined)?.overall;
  const picked = [
    overall,
    payload.technical?.rationale,
    payload.executiveBrief?.verdictSummary,
    payload.summary,
    payload.decision?.rationale,
  ]
    .map((value) => value?.trim())
    .find(Boolean);
  if (picked) return picked;
  const weakest = SCORE_AREAS.map(([key, label]) => ({ label, value: payload.scorecard?.[key] ?? 0 })).sort(
    (left, right) => left.value - right.value,
  )[0];
  return `The weakest area is “${weakest.label.toLowerCase()}” at ${weakest.value}/100.`;
};
