// Plain-text helpers shared by the screens that summarise a result.

/*
 * Words whose full stop does not end a sentence: "e.g.", "approx.", "vs.",
 * and initials such as the "S." of "U.S.". A sentence that really ends on one
 * of these is kept whole with the next, which is the safe direction: a
 * takeaway one sentence too long still reads, one cut at "(e.g." does not.
 */
const ABBREVIATION =
  /^(?:e\.g|i\.e|etc|approx|vs|cf|incl|esp|ca|fig|nos?|est|max|min|dr|mr|mrs|ms|st|inc|ltd|co|[a-z](?:\.[a-z])*)$/i;

/** The first sentence of a text, for a one-line takeaway; the whole text belongs in a Details. */
export const firstSentence = (value: string) => {
  const text = value.trim();
  // A sentence ends at . ! or ? followed by space and something that can start
  // one: a capital, a digit, a currency sign or an opening quote or bracket.
  // That alone leaves "2.5 kg" and "U.S. market" whole.
  const end = /[.!?]+(?=\s+["'“‘(\[]?[A-Z0-9£$€])/g;
  let match: RegExpExecArray | null;
  while ((match = end.exec(text))) {
    if (match[0].startsWith(".")) {
      const word = text.slice(0, match.index).split(/[\s(\[“"']/).pop() ?? "";
      if (ABBREVIATION.test(word)) continue;
    }
    return text.slice(0, match.index + match[0].length);
  }
  return text;
};
