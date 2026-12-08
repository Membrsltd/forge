// Helpers that turn one free-text idea into the fields the analysis needs,
// so nobody has to fill in a form before they can get a result.

const firstSentence = (text: string) => {
  const cleaned = text.replace(/\s+/g, " ").trim();
  const match = cleaned.match(/^(.+?[.!?])(\s|$)/);
  return (match ? match[1] : cleaned).trim();
};

const stripLeadIn = (text: string) =>
  text
    .replace(/^(i (want|would like|'d like|am trying) to (build|make|create|invent|design)|my idea is|the idea is|idea:|an idea for|what if (we|i) (built|made|had))\s*/i, "")
    .replace(/^(an?|the)\s+/i, "")
    .trim();

/** A short, readable project name from the first few words of an idea. */
export const deriveTitle = (ideaText: string, maxLength = 56) => {
  const sentence = stripLeadIn(firstSentence(ideaText)).replace(/[.!?]+$/, "");
  if (!sentence) return "Untitled idea";
  // Stop at the first clause break so the name stays a noun phrase.
  const clause = sentence.split(/\s+(?:that|which|to help|so that|for people|—|–|-|:|,)\s+/i)[0] || sentence;
  let title = clause.trim();
  if (title.length > maxLength) {
    const cut = title.slice(0, maxLength);
    title = cut.slice(0, Math.max(cut.lastIndexOf(" "), 24)).trim();
  }
  return title.charAt(0).toUpperCase() + title.slice(1);
};

/** One or two sentences that summarise the idea. */
export const deriveSummary = (ideaText: string, maxLength = 280) => {
  const cleaned = ideaText.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLength) return cleaned;
  const first = firstSentence(cleaned);
  if (first.length <= maxLength) return first;
  const cut = cleaned.slice(0, maxLength);
  return `${cut.slice(0, cut.lastIndexOf(" ")).trim()}…`;
};
