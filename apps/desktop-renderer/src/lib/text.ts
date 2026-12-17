// Plain-text helpers shared by the screens that summarise a result.

/*
 * Words whose full stop does not end a sentence: "e.g.", "approx.", "vs.",
 * "Dr.", "No.", the citation words "et al.", "eq.", "ref.", "sec.", "vol.",
 * "pp.", "mk.", a "p." followed by a page number, and capital initials such
 * as the "S." of "U.S.". A sentence
 * that really ends on one of these is kept whole with the next, which is the
 * safe direction: a takeaway one sentence too long still reads, one cut at
 * "(e.g." does not. A lone lowercase letter is a unit ("50 h."), not an
 * initial, so it ends the sentence; so does a capital unit after a number
 * ("3 W.").
 */
const ABBREVIATION =
  /^(?:e\.g|i\.e|etc|approx|vs|cf|incl|esp|ca|fig|nos?|est|max|min|dr|mr|mrs|ms|st|inc|ltd|co|al|eq|ref|sec|vol|pp|mk)$/i;
const DOTTED = /^[a-z](?:\.[a-z])+$/i; // "U.S", "a.m"
const INITIAL = /^[A-Z]$/; // "A" of "Plan A.", "J" of "J. Smith"
const NUMBER = /\d$/;

const protects = (before: string, after: string) => {
  const words = before.split(/[\s(\[“"']+/);
  const word = words.pop() ?? "";
  if (ABBREVIATION.test(word) || DOTTED.test(word)) return true;
  if (word === "p" && /^\s+\d/.test(after)) return true; // "p. 45"
  return INITIAL.test(word) && !NUMBER.test(words.pop() ?? "");
};

/** The first sentence of a text, for a one-line takeaway; the whole text belongs in a Details. */
export const firstSentence = (value: string) => {
  const text = value.trim();
  // A sentence ends at . ! or ? followed by space and something that can start
  // one: a capital, a digit, a currency sign or an opening quote or bracket.
  // That alone leaves "2.5 kg" and "U.S. market" whole. A closing quote or
  // bracket straight after the stop belongs to the sentence it ends:
  // 'He said "ship it." Next…' and "(see above.) Then…".
  const end = /[.!?]+["'”’)\]]*(?=\s+["'“‘(\[]?[A-Z0-9£$€])/g;
  let match: RegExpExecArray | null;
  while ((match = end.exec(text))) {
    const stop = match.index + match[0].length;
    if (match[0].startsWith(".") && protects(text.slice(0, match.index), text.slice(stop))) continue;
    return text.slice(0, stop);
  }
  return text;
};
