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
