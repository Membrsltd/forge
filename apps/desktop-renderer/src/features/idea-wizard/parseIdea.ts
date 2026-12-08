import { DraftState, ParsedIdea } from "./types";

// Split free text into list items on line breaks, bullets, semicolons and
// sentence ends. Commas are left alone: splitting on them cuts sentences in
// half ("users need X, and pilots can Y" became two broken fragments).
const splitList = (value: string) => {
  return value
    .split(/\n|;|(?<=[.!?])\s+(?=[A-Z0-9£$€])/)
    .map((item) =>
      item
        .replace(/^\s*(?:[-*•–]|\d+[.)])\s*/, "")
        .replace(/^and\s+/i, "")
        .trim()
    )
    .filter((item) => item.length > 1);
};

const CONSTRAINT_CUE =
  /(\bunder\b|\bbelow\b|\bless than\b|\bat least\b|\bat most\b|\bno more than\b|\bup to\b|\bmust\b|\bneeds? to\b|\bshould\b|\bhas to\b|\bwithin\b|\bbudget\b|\bcost\b|[£$€]\s?\d|\d+\s?(?:%|mm|cm|m|kg|g|w|v|mah|hours?|days?|weeks?|months?|years?)\b|\bip\d{2}\b)/i;

/** When no limits were given separately, pick them out of the description. */
const constraintsFromDescription = (description: string) =>
  splitList(description).filter((sentence) => CONSTRAINT_CUE.test(sentence)).slice(0, 8);

const deriveRisks = (draft: DraftState) => {
  const risks: string[] = [];
  const text = `${draft.description} ${draft.constraints} ${draft.assumptions}`.toLowerCase();
  if (/\bsafe|safety|hazard|injur/.test(text)) {
    risks.push("Safety constraints flagged");
  }
  if (/regulat|complian|certif|medical|medicine|\bce\b|\bfda\b|ukca/.test(text)) {
    risks.push("Regulatory compliance required");
  }
  if (/\bcost|budget|[£$€]\s?\d|afford|cheap/.test(text)) {
    risks.push("Cost sensitivity noted");
  }
  if (/batter|power|charge|solar/.test(text)) {
    risks.push("Power and battery life to validate");
  }
  return risks;
};

export const parseIdea = (draft: DraftState): ParsedIdea => {
  const constraints = splitList(draft.constraints);
  return {
    title: draft.title.trim(),
    summary: draft.summary.trim(),
    constraints: constraints.length ? constraints : constraintsFromDescription(draft.description),
    assumptions: splitList(draft.assumptions),
    targetUsers: splitList(draft.targetUsers),
    environment: splitList(draft.environment),
    risks: deriveRisks(draft),
  };
};
