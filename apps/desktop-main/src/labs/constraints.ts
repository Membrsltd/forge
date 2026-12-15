// Turning what the inventor actually stated into typed constraints, and checking
// whether a build route can be walked within them.
//
// Until now, `parsedIdea.constraints` was passed into `planBuildRoute` as raw
// prose strings in a prompt and never checked again. A model told "budget $500,
// home garage only, no wet lab" could still emit a $15,000 Suzuki coupling in
// a chemistry lab and label it affordable.
//
// This module fixes that in two steps:
// 1. Parse the inventor's stated constraints into five typed slots — money,
//    time, equipment/facility, skills, and jurisdiction — marking anything
//    unstated as explicitly `unstated` rather than guessing a limit.
// 2. Check every build step and the route as a whole in code against those
//    typed constraints, compute a walkability verdict (`walkable`,
//    `walkable-with-gaps`, or `blocked`), name the blocking constraint, and
//    produce the cheapest step order that respects the limits.

export type ConstraintKind = "money" | "time" | "equipment" | "skills" | "jurisdiction";

export type Currency = "USD" | "GBP" | "EUR";

export type MoneyConstraint =
  | { status: "unstated" }
  | { status: "stated"; maxAmount: number; currency: Currency; maxUsd: number; sources: string[] };

export type TimeConstraint =
  | { status: "unstated" }
  | { status: "stated"; maxDays: number; display: string; sources: string[] };

export type EquipmentConstraint =
  | { status: "unstated" }
  | { status: "stated"; available: string[]; unavailable: string[]; restricted: boolean; sources: string[] };

export type SkillsConstraint =
  | { status: "unstated" }
  | { status: "stated"; available: string[]; lacking: string[]; restricted: boolean; sources: string[] };

export type JurisdictionConstraint =
  | { status: "unstated" }
  | { status: "stated"; regions: string[]; rules: string[]; restricted: boolean; sources: string[] };

export type TypedConstraints = {
  money: MoneyConstraint;
  time: TimeConstraint;
  equipment: EquipmentConstraint;
  skills: SkillsConstraint;
  jurisdiction: JurisdictionConstraint;
  /** Stated constraints that did not fit one of the five typed slots. */
  other: string[];
  stated: ConstraintKind[];
  unstated: ConstraintKind[];
};

export type CostEstimate = {
  usd: number | null;
  note?: string;
};

export type TimeEstimate = {
  days: number | null;
  note?: string;
};

export type ConstraintViolation = {
  kind: ConstraintKind;
  severity: "blocking" | "gap";
  reason: string;
  constraint?: string;
  required?: string;
};

export type RouteVerdict = "walkable" | "walkable-with-gaps" | "blocked";

export type StepConstraintInput = {
  order: number;
  action: string;
  costEstimate: CostEstimate;
  timeEstimate: TimeEstimate;
  requiredEquipment?: string[];
  requiredSkills?: string[];
  regulatory?: string[];
};

export type RouteConstraintEvaluation = {
  stepViolations: ConstraintViolation[][];
  constraintViolations: ConstraintViolation[];
  gaps: string[];
  verdict: RouteVerdict;
  blockingConstraint?: string;
  cheapestStepOrder: number[];
  totalEstimatedCostUsd: number | null;
  totalEstimatedTimeDays: number | null;
};

const FX_TO_USD: Record<Currency, number> = {
  USD: 1,
  GBP: 1.27,
  EUR: 1.09,
};

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const SCALE_WORDS: Record<string, number> = {
  hundred: 100,
  thousand: 1000,
  million: 1_000_000,
};

const round2 = (n: number): number => Math.round(n * 100) / 100;

const parseWordNumber = (phrase: string): number | null => {
  const tokens = phrase
    .toLowerCase()
    .replace(/-/g, " ")
    .split(/\s+/)
    .filter((token) => token && token !== "and");
  if (tokens.length === 0) return null;

  let total = 0;
  let current = 0;
  let matched = false;

  for (const token of tokens) {
    if (token in NUMBER_WORDS) {
      current += NUMBER_WORDS[token];
      matched = true;
    } else if (token === "hundred") {
      current = (current || 1) * 100;
      matched = true;
    } else if (token in SCALE_WORDS) {
      total += (current || 1) * SCALE_WORDS[token];
      current = 0;
      matched = true;
    } else {
      return null;
    }
  }
  return matched ? total + current : null;
};

const applyNumericSuffix = (raw: string, suffix?: string): number => {
  const base = Number(raw.replace(/,/g, ""));
  if (!Number.isFinite(base)) return NaN;
  const norm = (suffix ?? "").toLowerCase();
  if (norm === "k" || norm === "thousand") return base * 1_000;
  if (norm === "m" || norm === "million") return base * 1_000_000;
  return base;
};

const MONEY_CONTEXT_RE = /\b(?:cost|budget|price|spend|spending|fund|funding|afford|capital|cap|sterling|worth|pay|paid)\b/i;
const UNLIMITED_BUDGET_RE = /\b(?:no|unlimited|without)\s+(?:budget\s+)?(?:limit|cap)\b|\bunlimited\s+budget\b/i;
const ZERO_BUDGET_RE = /\b(?:zero\s+budget|no\s+(?:budget|money|funding|funds)|free\s+only)\b|(?:^|[\s(])\$(?:\s*)0(?:\.0+)?(?![\d.,])/i;

/**
 * Parse a money amount and currency from text, converting to USD via fixed FX
 * constants. Returns null if no concrete money figure is present.
 *
 * When a range is written (e.g. "$500-$1,000" or "$500 to $1,000"), the upper
 * bound is returned because a budget cap or step ceiling is bounded above.
 */
export const parseMoneyUsd = (text: string): { amount: number; currency: Currency; usd: number } | null => {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (UNLIMITED_BUDGET_RE.test(trimmed)) return null;

  const matches: { amount: number; currency: Currency }[] = [];

  // Currency symbol ranges where the trailing bound may omit its symbol (e.g. "$500-1,000", "£200 to 400")
  const symbolRangeRe =
    /(US\s*\$|\$|£|€)\s*([\d,]+(?:\.\d+)?)\s*(k|m|million|thousand)?\s*(?:-|–|to)\s*(?:US\s*\$|\$|£|€)?\s*([\d,]+(?:\.\d+)?)\s*(k|m|million|thousand)?\b/gi;
  for (const m of trimmed.matchAll(symbolRangeRe)) {
    const sym = m[1].replace(/\s+/g, "").toUpperCase();
    const amount = applyNumericSuffix(m[4], m[5]);
    if (!Number.isFinite(amount) || amount < 0) continue;
    const currency: Currency = sym === "£" ? "GBP" : sym === "€" ? "EUR" : "USD";
    matches.push({ amount, currency });
  }

  // Currency symbols: US$, $, £, €
  const symbolRe = /(US\s*\$|\$|£|€)\s*([\d,]+(?:\.\d+)?)\s*(k|m|million|thousand)?\b/gi;
  for (const m of trimmed.matchAll(symbolRe)) {
    const sym = m[1].replace(/\s+/g, "").toUpperCase();
    const amount = applyNumericSuffix(m[2], m[3]);
    if (!Number.isFinite(amount) || amount < 0) continue;
    const currency: Currency = sym === "£" ? "GBP" : sym === "€" ? "EUR" : "USD";
    matches.push({ amount, currency });
  }

  // Explicit ISO currency codes: "500 USD", "USD 500", "300 GBP", "1000 EUR"
  const codeAfterRe = /\b([\d,]+(?:\.\d+)?)\s*(k|m|million|thousand)?\s*(USD|GBP|EUR)\b/gi;
  for (const m of trimmed.matchAll(codeAfterRe)) {
    const amount = applyNumericSuffix(m[1], m[2]);
    if (!Number.isFinite(amount) || amount < 0) continue;
    const currency = m[3].toUpperCase() as Currency;
    matches.push({ amount, currency });
  }
  const codeBeforeRe = /\b(USD|GBP|EUR)\s*([\d,]+(?:\.\d+)?)\s*(k|m|million|thousand)?\b/gi;
  for (const m of trimmed.matchAll(codeBeforeRe)) {
    const amount = applyNumericSuffix(m[2], m[3]);
    if (!Number.isFinite(amount) || amount < 0) continue;
    const currency = m[1].toUpperCase() as Currency;
    matches.push({ amount, currency });
  }

  // Spelled-out currency words with digits or English number words
  const wordUnitRe = /\b(?:([\d,]+(?:\.\d+)?)\s*(k|m|million|thousand)?|((?:(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|and)[\s-]+){1,5}))(dollars?|bucks?|euros?|pounds?|quid)\b/gi;
  for (const m of trimmed.matchAll(wordUnitRe)) {
    const unit = m[4].toLowerCase();
    // "pounds" is ambiguous with weight ("weighs under 5 pounds") unless
    // accompanied by explicit financial context.
    if (unit.startsWith("pound") && !MONEY_CONTEXT_RE.test(trimmed)) continue;

    let amount = NaN;
    if (m[1]) {
      amount = applyNumericSuffix(m[1], m[2]);
    } else if (m[3]) {
      const parsedWord = parseWordNumber(m[3]);
      if (parsedWord !== null) amount = parsedWord;
    }
    if (!Number.isFinite(amount) || amount < 0) continue;

    const currency: Currency = unit.startsWith("euro")
      ? "EUR"
      : unit.startsWith("pound") || unit === "quid"
        ? "GBP"
        : "USD";
    matches.push({ amount, currency });
  }

  if (matches.length > 0) {
    // Pick the upper bound when multiple amounts appear (e.g. "$500-$1,000").
    let chosen = matches[matches.length - 1];
    if (matches.length > 1) {
      chosen = matches.reduce((best, item) =>
        item.amount * FX_TO_USD[item.currency] >= best.amount * FX_TO_USD[best.currency] ? item : best
      );
    }
    return {
      amount: chosen.amount,
      currency: chosen.currency,
      usd: round2(chosen.amount * FX_TO_USD[chosen.currency]),
    };
  }

  if (ZERO_BUDGET_RE.test(trimmed)) {
    return { amount: 0, currency: "USD", usd: 0 };
  }

  return null;
};

const UNIT_DAYS: Record<string, { factor: number; label: string }> = {
  hr: { factor: 1 / 24, label: "hour" },
  hrs: { factor: 1 / 24, label: "hour" },
  hour: { factor: 1 / 24, label: "hour" },
  hours: { factor: 1 / 24, label: "hour" },
  d: { factor: 1, label: "day" },
  day: { factor: 1, label: "day" },
  days: { factor: 1, label: "day" },
  wk: { factor: 7, label: "week" },
  wks: { factor: 7, label: "week" },
  week: { factor: 7, label: "week" },
  weeks: { factor: 7, label: "week" },
  mo: { factor: 30, label: "month" },
  mos: { factor: 30, label: "month" },
  month: { factor: 30, label: "month" },
  months: { factor: 30, label: "month" },
  yr: { factor: 365, label: "year" },
  yrs: { factor: 365, label: "year" },
  year: { factor: 365, label: "year" },
  years: { factor: 365, label: "year" },
};

const formatDurationDisplay = (value: number, unitLabel: string): string => {
  const plural = value === 1 ? "" : "s";
  return `${value} ${unitLabel}${plural}`;
};

/**
 * Parse a duration expression into days. Supports digits, number words,
 * "weekend", and ranges ("1-2 months" -> upper bound 60 days).
 */
export const parseDurationDays = (text: string): { days: number; display: string } | null => {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const candidates: { days: number; display: string }[] = [];

  // Range with a shared trailing unit: "1-2 months", "2 to 4 weeks"
  const sharedRangeRe = /\b(\d+(?:\.\d+)?)\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*(hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?)\b/gi;
  for (const m of trimmed.matchAll(sharedRangeRe)) {
    const upper = Number(m[2]);
    const unit = UNIT_DAYS[m[3].toLowerCase()];
    if (Number.isFinite(upper) && upper >= 0 && unit) {
      candidates.push({
        days: round2(upper * unit.factor),
        display: formatDurationDisplay(upper, unit.label),
      });
    }
  }

  // Digit + unit: "90 days", "6 weeks", "6-week", "48 hours", "3 months"
  const digitUnitRe = /\b(\d+(?:\.\d+)?)(?:\s*-\s*|\s*)(hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?)\b/gi;
  for (const m of trimmed.matchAll(digitUnitRe)) {
    const num = Number(m[1]);
    const unit = UNIT_DAYS[m[2].toLowerCase()];
    if (Number.isFinite(num) && num >= 0 && unit) {
      candidates.push({
        days: round2(num * unit.factor),
        display: formatDurationDisplay(num, unit.label),
      });
    }
  }

  // Word number + unit: "two weeks", "two-week", "a month", "six months"
  const wordDurationRe = /\b((?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-]+(?:one|two|three|four|five|six|seven|eight|nine))?)[\s-]+(hours?|days?|weeks?|months?|years?)\b/gi;
  for (const m of trimmed.matchAll(wordDurationRe)) {
    const num = parseWordNumber(m[1]);
    const unit = UNIT_DAYS[m[2].toLowerCase()];
    if (num !== null && num >= 0 && unit) {
      candidates.push({
        days: round2(num * unit.factor),
        display: formatDurationDisplay(num, unit.label),
      });
    }
  }

  if (/\b(?:a\s+|one\s+|this\s+)?weekend\b/i.test(trimmed)) {
    candidates.push({ days: 2, display: "2 days" });
  }

  if (candidates.length === 0) return null;

  // Take the largest candidate within a single phrase so ranges ("1-2 months")
  // resolve to their upper bound.
  return candidates.reduce((best, item) => (item.days >= best.days ? item : best));
};

const PRODUCT_METRIC_RE = /\b(?:times\s+a\s+day|per\s+day|daily|half[\s-]?life|shelf[\s-]?life|battery[\s-]?life|service[\s-]?life|lifespan|lasts?|cook(?:s|ing)?|heat(?:s|ing)?|charge|latency|response\s+time|runtime|uptime|dosing|dose|every\s+\d+\s*(?:hours?|days?|minutes?))\b/i;
const TIMELINE_CUE_RE = /\b(?:timeline|deadline|schedule|time\s+limit|time\s+budget|time\s*frame|finish|complete|deliver|launch|build|ship|prototype|mvp|ready|hackathon|within|in\s+under|at\s+most|max(?:imum)?|no\s+more\s+than|less\s+than|under|sprint|runway|weekend|months?\s+to|weeks?\s+to|days?\s+to)\b|[<≤]=?/i;
const STANDALONE_DURATION_RE = /^\s*(?:within|under|in|max(?:imum)?|up\s+to|at\s+most|<|<=)?\s*(?:\d+(?:\.\d+)?(?:\s*(?:-|–|to)\s*\d+(?:\.\d+)?)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|two\s+to\s+four)\s+(?:hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?|weekend)\s*(?:project|timeline|deadline|sprint)?\s*$/i;

const parseTimelineConstraint = (text: string): { days: number; display: string } | null => {
  if (PRODUCT_METRIC_RE.test(text)) return null;
  if (!TIMELINE_CUE_RE.test(text) && !STANDALONE_DURATION_RE.test(text)) return null;
  return parseDurationDays(text);
};

type TermSpec = {
  label: string;
  pattern: RegExp;
};

const EQUIPMENT_TERMS: TermSpec[] = [
  { label: "home garage", pattern: /\b(?:home\s+garage|garage\s+workshop|garage)\b/i },
  { label: "kitchen", pattern: /\bkitchen\b/i },
  { label: "home workshop", pattern: /\b(?:home\s+workshop|home\s+desk|home\s+bench|basement|shed)\b/i },
  { label: "laptop", pattern: /\b(?:laptop|desktop\s+pc|home\s+pc|personal\s+computer)\b/i },
  { label: "consumer GPU", pattern: /\bconsumer\s+gpu\b/i },
  { label: "basic hand tools", pattern: /\b(?:basic\s+hand\s+tools|hand\s+tools|workbench|drill\s+press)\b/i },
  { label: "3D printer", pattern: /\b(?:3d\s+printer|fdm\s+printer|sla\s+printer)\b/i },
  { label: "soldering iron", pattern: /\bsoldering\s+iron\b/i },
  { label: "oscilloscope", pattern: /\boscilloscope\b/i },
  { label: "multimeter", pattern: /\bmultimeter\b/i },
  { label: "makerspace", pattern: /\b(?:makerspace|maker\s+space|fab\s*lab|hackerspace)\b/i },
  { label: "CNC", pattern: /\bcnc(?:\s+(?:mill|router|machine|machining))?\b/i },
  { label: "lathe", pattern: /\b(?:metal\s+)?lathe\b/i },
  { label: "milling machine", pattern: /\bmilling\s+machine\b/i },
  { label: "laser cutter", pattern: /\blaser\s+cutter\b/i },
  { label: "fume hood", pattern: /\bfume\s+hood\b/i },
  { label: "wet lab", pattern: /\bwet[\s-]+lab\b/i },
  { label: "BSL-1", pattern: /\bbsl[\s-]?1\b/i },
  { label: "BSL-2", pattern: /\bbsl[\s-]?2\b/i },
  { label: "BSL-3", pattern: /\bbsl[\s-]?3\b/i },
  { label: "cleanroom", pattern: /\bclean[\s-]?room\b/i },
  { label: "HPLC", pattern: /\bhplc\b/i },
  { label: "LC-MS", pattern: /\blc[\s-]?ms\b/i },
  { label: "NMR", pattern: /\bnmr\b/i },
  { label: "mass spec", pattern: /\bmass\s+spec(?:trometer|trometry)?\b/i },
  { label: "autoclave", pattern: /\bautoclave\b/i },
  { label: "incubator", pattern: /\bincubator\b/i },
  { label: "animal facility", pattern: /\b(?:animal\s+facility|vivarium)\b/i },
  { label: "GPU cluster", pattern: /\b(?:gpu\s+cluster|hpc\s+cluster|compute\s+cluster)\b/i },
  { label: "CRO access", pattern: /\bcro\s+(?:access|lab|partner)\b/i },
];

const HOME_ONLY_EQUIPMENT = new Set([
  "home garage",
  "kitchen",
  "home workshop",
  "laptop",
  "consumer GPU",
  "basic hand tools",
]);

const INDUSTRIAL_OR_LAB_EQUIPMENT = new Set([
  "wet lab",
  "fume hood",
  "BSL-1",
  "BSL-2",
  "BSL-3",
  "cleanroom",
  "HPLC",
  "LC-MS",
  "NMR",
  "mass spec",
  "autoclave",
  "incubator",
  "animal facility",
  "GPU cluster",
  "CRO access",
  "makerspace",
  "CNC",
  "lathe",
  "milling machine",
]);

const SKILL_TERMS: TermSpec[] = [
  { label: "solo", pattern: /\bsolo(?:\s+(?:founder|builder|inventor|developer|engineer))?\b/i },
  { label: "software engineering", pattern: /\b(?:software\s+engineer(?:ing)?|developer|programmer|programming|coding|python)\b/i },
  { label: "electrical engineering", pattern: /\b(?:electrical\s+engineer(?:ing)?|electronics(?:\s+hobbyist)?|pcb\s+(?:design|layout)|embedded\s+firmware)\b/i },
  { label: "mechanical engineering", pattern: /\b(?:mechanical\s+engineer(?:ing)?|machinist|cad|fea|welding)\b/i },
  { label: "chemistry", pattern: /\b(?:chemist(?:ry)?|organic\s+synthesis|medicinal\s+chemistry|chemical\s+engineer(?:ing)?)\b/i },
  { label: "biology", pattern: /\b(?:biologist|biology|molecular\s+biology|cell\s+biology|biochemistry|wet[\s-]lab\s+(?:experience|skills|biology)|assay\s+development|animal\s+handling)\b/i },
  { label: "PhD", pattern: /\bph\.?d\.?\b/i },
  { label: "undergraduate", pattern: /\bundergraduate\b/i },
  { label: "hobbyist", pattern: /\b(?:beginner|amateur|hobbyist|diyer|self[\s-]taught)\b/i },
  { label: "regulatory affairs", pattern: /\b(?:regulatory\s+specialist|regulatory\s+affairs|fda\s+submission)\b/i },
  { label: "clinical", pattern: /\b(?:clinician|medical\s+doctor|physician)\b/i },
  { label: "technical background", pattern: /\btechnical\s+(?:background|skills|expertise)\b/i },
];

const RESTRICTION_WORDING_RE = /\b(?:only|just|solely|strictly|nothing\s+beyond|limited\s+to)\b/i;

const isNegatedAt = (text: string, index: number): boolean => {
  const prefix = text.slice(Math.max(0, index - 40), index);
  // Check the local clause since the last punctuation/conjunction boundary.
  const clause = prefix.split(/[.;!?]|,\s*(?:and|but)\b/i).pop() ?? prefix;
  return /\b(?:no|not\s+a|not|without|lack\s+of|lacking|don't\s+have|doesn't\s+have|cannot\s+access|can't\s+access|cannot\s+use|can't\s+use|unable\s+to|no\s+access\s+to|excluding|except|unavailable)\b[^,;]*$/i.test(
    clause
  );
};

const extractPositiveAndNegativeTerms = (
  text: string,
  terms: TermSpec[]
): { positive: string[]; negative: string[] } => {
  const positive: string[] = [];
  const negative: string[] = [];

  for (const spec of terms) {
    const match = spec.pattern.exec(text);
    if (!match) continue;
    if (isNegatedAt(text, match.index)) {
      negative.push(spec.label);
    } else {
      positive.push(spec.label);
    }
  }
  return { positive, negative };
};

const extractEquipment = (
  text: string
): { available: string[]; unavailable: string[]; restricted: boolean } | null => {
  const { positive, negative } = extractPositiveAndNegativeTerms(text, EQUIPMENT_TERMS);
  // Also catch explicit "no lab" / "without lab" / "no workshop" / "no manufacturing facility"
  if (/\b(?:no|without|don't\s+have|doesn't\s+have|cannot\s+access|can't\s+access|cannot\s+use|can't\s+use|unable\s+to\s+access|no\s+access\s+to)\s+(?:a\s+)?(?:lab|laboratory|workshop|facility|equipment)\b/i.test(text)) {
    if (!negative.includes("wet lab")) negative.push("lab");
  }
  if (positive.length === 0 && negative.length === 0) return null;

  const hasHomeOnly = positive.some((item) => HOME_ONLY_EQUIPMENT.has(item));
  const hasIndustrialOrLab = positive.some((item) => INDUSTRIAL_OR_LAB_EQUIPMENT.has(item));
  const restricted = RESTRICTION_WORDING_RE.test(text) || (hasHomeOnly && !hasIndustrialOrLab);

  return { available: positive, unavailable: negative, restricted };
};

const extractSkills = (
  text: string
): { available: string[]; lacking: string[]; restricted: boolean } | null => {
  const { positive, negative } = extractPositiveAndNegativeTerms(text, SKILL_TERMS);

  const teamMatch = /\bteam\s+of\s+(\d+)\b/i.exec(text);
  if (teamMatch) positive.push(`team of ${teamMatch[1]}`);

  if (positive.length === 0 && negative.length === 0) return null;

  const restricted =
    RESTRICTION_WORDING_RE.test(text) ||
    negative.includes("technical background") ||
    positive.includes("hobbyist");

  return { available: positive, lacking: negative, restricted };
};

const REGION_SPECS: { label: string; patterns: RegExp[] }[] = [
  {
    label: "US",
    patterns: [/\bUS\b/, /\bU\.S\.A?\.?/, /\bUSA\b/i, /\bUnited\s+States\b/i, /\bin\s+the\s+us\b/i, /\bus\s+(?:market|only)\b/i],
  },
  { label: "UK", patterns: [/\bUK\b/, /\bU\.K\.?/, /\bUnited\s+Kingdom\b/i, /\bin\s+the\s+uk\b/i, /\buk\s+(?:market|only)\b/i] },
  { label: "EU", patterns: [/\bEU\b/, /\bE\.U\.?/, /\bEuropean\s+Union\b/i, /\beu\s+(?:market|only)\b/i] },
  { label: "Canada", patterns: [/\bCanada\b/i] },
  { label: "Australia", patterns: [/\bAustralia\b/i] },
  { label: "Germany", patterns: [/\bGermany\b/i] },
  { label: "France", patterns: [/\bFrance\b/i] },
  { label: "Japan", patterns: [/\bJapan\b/i] },
  { label: "India", patterns: [/\bIndia\b/i] },
  { label: "China", patterns: [/\bChina\b/i] },
  { label: "California", patterns: [/\bCalifornia\b/i] },
  { label: "Texas", patterns: [/\bTexas\b/i] },
  { label: "New York", patterns: [/\bNew\s+York\b/i] },
];

const JURISDICTION_RULES: TermSpec[] = [
  { label: "FDA", pattern: /\bFDA\b/i },
  { label: "EMA", pattern: /\bEMA\b/i },
  { label: "MHRA", pattern: /\bMHRA\b/i },
  { label: "CE mark", pattern: /\bCE\s+mark(?:ing)?\b/i },
  { label: "FCC", pattern: /\bFCC\b/i },
  { label: "UL", pattern: /\bUL\b/ },
  { label: "RoHS", pattern: /\bRoHS\b/i },
  { label: "REACH", pattern: /\bREACH\b/ },
  { label: "HIPAA", pattern: /\bHIPAA\b/i },
  { label: "GDPR", pattern: /\bGDPR\b/i },
  { label: "OSHA", pattern: /\bOSHA\b/i },
  { label: "EPA", pattern: /\bEPA\b/i },
  { label: "DEA", pattern: /\bDEA\b/i },
  { label: "GMP", pattern: /\bGMP\b/ },
  { label: "GLP", pattern: /\bGLP\b/ },
  { label: "ISO 13485", pattern: /\bISO\s*13485\b/i },
  { label: "OTC only", pattern: /\b(?:OTC|over[\s-]the[\s-]counter)\s+only\b/i },
  { label: "Class I", pattern: /\bClass\s+I\b(?!\s*I)/ },
  { label: "Class II", pattern: /\bClass\s+II\b(?!\s*I)/ },
  { label: "Class III", pattern: /\bClass\s+III\b/ },
  { label: "no animal testing", pattern: /\b(?:no\s+animal\s+(?:testing|trials?|studies)|cruelty[\s-]free)\b/i },
  { label: "no human trials", pattern: /\b(?:no\s+human\s+trials?|no\s+clinical\s+trials?)\b/i },
  { label: "no controlled substances", pattern: /\bno\s+controlled\s+substances?\b/i },
  { label: "ITAR / export controlled", pattern: /\b(?:ITAR|export[\s-]controlled)\b/i },
];

const extractJurisdiction = (
  text: string
): { regions: string[]; rules: string[]; restricted: boolean } | null => {
  const regions: string[] = [];
  for (const spec of REGION_SPECS) {
    if (spec.patterns.some((re) => re.test(text))) {
      regions.push(spec.label);
    }
  }

  const rules: string[] = [];
  for (const spec of JURISDICTION_RULES) {
    if (spec.pattern.test(text)) {
      rules.push(spec.label);
    }
  }

  if (regions.length === 0 && rules.length === 0) return null;

  const restricted =
    regions.length > 0 ||
    rules.some((rule) => rule.startsWith("no ") || rule === "OTC only" || RESTRICTION_WORDING_RE.test(text));

  return { regions, rules, restricted };
};

const uniqueStrings = (items: string[]): string[] => [...new Set(items.filter(Boolean))];

/**
 * Parse raw constraint strings from `parsedIdea.constraints` into five typed
 * slots: money, time, equipment/facility, skills, and jurisdiction.
 *
 * Anything the user never mentioned remains `{ status: "unstated" }` — this
 * function never guesses a budget, timeline, lab, skill set, or jurisdiction.
 */
export const parseConstraints = (raw: readonly string[] | null | undefined): TypedConstraints => {
  const list = (raw ?? []).map((item) => String(item ?? "").trim()).filter(Boolean);

  let bestMoney: Extract<MoneyConstraint, { status: "stated" }> | null = null;
  const moneySources: string[] = [];

  let bestTime: Extract<TimeConstraint, { status: "stated" }> | null = null;
  const timeSources: string[] = [];

  const eqAvailable: string[] = [];
  const eqUnavailable: string[] = [];
  const eqSources: string[] = [];
  let eqRestricted = false;

  const skAvailable: string[] = [];
  const skLacking: string[] = [];
  const skSources: string[] = [];
  let skRestricted = false;

  const jurRegions: string[] = [];
  const jurRules: string[] = [];
  const jurSources: string[] = [];
  let jurRestricted = false;

  const other: string[] = [];

  for (const entry of list) {
    let matchedAny = false;

    const moneyParsed = parseMoneyUsd(entry);
    if (moneyParsed) {
      matchedAny = true;
      moneySources.push(entry);
      if (!bestMoney || moneyParsed.usd < bestMoney.maxUsd) {
        bestMoney = {
          status: "stated",
          maxAmount: moneyParsed.amount,
          currency: moneyParsed.currency,
          maxUsd: moneyParsed.usd,
          sources: [],
        };
      }
    }

    const timeParsed = parseTimelineConstraint(entry);
    if (timeParsed) {
      matchedAny = true;
      timeSources.push(entry);
      if (!bestTime || timeParsed.days < bestTime.maxDays) {
        bestTime = {
          status: "stated",
          maxDays: timeParsed.days,
          display: timeParsed.display,
          sources: [],
        };
      }
    }

    const eqParsed = extractEquipment(entry);
    if (eqParsed) {
      matchedAny = true;
      eqAvailable.push(...eqParsed.available);
      eqUnavailable.push(...eqParsed.unavailable);
      eqSources.push(entry);
      eqRestricted = eqRestricted || eqParsed.restricted;
    }

    const skParsed = extractSkills(entry);
    if (skParsed) {
      matchedAny = true;
      skAvailable.push(...skParsed.available);
      skLacking.push(...skParsed.lacking);
      skSources.push(entry);
      skRestricted = skRestricted || skParsed.restricted;
    }

    const jurParsed = extractJurisdiction(entry);
    if (jurParsed) {
      matchedAny = true;
      jurRegions.push(...jurParsed.regions);
      jurRules.push(...jurParsed.rules);
      jurSources.push(entry);
      jurRestricted = jurRestricted || jurParsed.restricted;
    }

    if (!matchedAny) {
      other.push(entry);
    }
  }

  const money: MoneyConstraint = bestMoney
    ? { ...bestMoney, sources: uniqueStrings(moneySources) }
    : { status: "unstated" };
  const time: TimeConstraint = bestTime
    ? { ...bestTime, sources: uniqueStrings(timeSources) }
    : { status: "unstated" };

  const equipment: EquipmentConstraint = eqSources.length
    ? {
        status: "stated",
        available: uniqueStrings(eqAvailable),
        unavailable: uniqueStrings(eqUnavailable),
        restricted: eqRestricted,
        sources: uniqueStrings(eqSources),
      }
    : { status: "unstated" };

  const skills: SkillsConstraint = skSources.length
    ? {
        status: "stated",
        available: uniqueStrings(skAvailable),
        lacking: uniqueStrings(skLacking),
        restricted: skRestricted,
        sources: uniqueStrings(skSources),
      }
    : { status: "unstated" };

  const jurisdiction: JurisdictionConstraint = jurSources.length
    ? {
        status: "stated",
        regions: uniqueStrings(jurRegions),
        rules: uniqueStrings(jurRules),
        restricted: jurRestricted,
        sources: uniqueStrings(jurSources),
      }
    : { status: "unstated" };

  const kinds: ConstraintKind[] = ["money", "time", "equipment", "skills", "jurisdiction"];
  const statusMap: Record<ConstraintKind, "stated" | "unstated"> = {
    money: money.status,
    time: time.status,
    equipment: equipment.status,
    skills: skills.status,
    jurisdiction: jurisdiction.status,
  };

  return {
    money,
    time,
    equipment,
    skills,
    jurisdiction,
    other: uniqueStrings(other),
    stated: kinds.filter((kind) => statusMap[kind] === "stated"),
    unstated: kinds.filter((kind) => statusMap[kind] === "unstated"),
  };
};

const formatUsd = (usd: number): string => `$${usd.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

const formatCurrencyCap = (money: Extract<MoneyConstraint, { status: "stated" }>): string => {
  if (money.currency === "USD") return formatUsd(money.maxAmount);
  const symbol = money.currency === "GBP" ? "£" : "€";
  return `${symbol}${money.maxAmount.toLocaleString("en-US", { maximumFractionDigits: 2 })} (~${formatUsd(money.maxUsd)})`;
};

/** Render typed constraints as plain text, marking unstated slots explicitly. */
export const describeConstraints = (constraints: TypedConstraints): string => {
  const lines: string[] = [];

  lines.push(
    constraints.money.status === "stated"
      ? `- money: max ${formatCurrencyCap(constraints.money)}`
      : `- money: unstated (do not assume or invent)`
  );
  lines.push(
    constraints.time.status === "stated"
      ? `- time: max ${constraints.time.display} (${constraints.time.maxDays} days)`
      : `- time: unstated (do not assume or invent)`
  );

  if (constraints.equipment.status === "stated") {
    const parts: string[] = [];
    if (constraints.equipment.available.length) parts.push(`available: ${constraints.equipment.available.join(", ")}`);
    if (constraints.equipment.unavailable.length) parts.push(`unavailable: ${constraints.equipment.unavailable.join(", ")}`);
    if (constraints.equipment.restricted) parts.push("restricted to stated facilities/tools");
    lines.push(`- equipment/facility: ${parts.join("; ")}`);
  } else {
    lines.push(`- equipment/facility: unstated (do not assume or invent)`);
  }

  if (constraints.skills.status === "stated") {
    const parts: string[] = [];
    if (constraints.skills.available.length) parts.push(`available: ${constraints.skills.available.join(", ")}`);
    if (constraints.skills.lacking.length) parts.push(`lacking: ${constraints.skills.lacking.join(", ")}`);
    if (constraints.skills.restricted) parts.push("restricted to stated skills");
    lines.push(`- skills: ${parts.join("; ")}`);
  } else {
    lines.push(`- skills: unstated (do not assume or invent)`);
  }

  if (constraints.jurisdiction.status === "stated") {
    const parts: string[] = [];
    if (constraints.jurisdiction.regions.length) parts.push(`regions: ${constraints.jurisdiction.regions.join(", ")}`);
    if (constraints.jurisdiction.rules.length) parts.push(`rules: ${constraints.jurisdiction.rules.join(", ")}`);
    if (constraints.jurisdiction.restricted) parts.push("restricted");
    lines.push(`- jurisdiction: ${parts.join("; ")}`);
  } else {
    lines.push(`- jurisdiction: unstated (do not assume or invent)`);
  }

  if (constraints.other.length) {
    lines.push(`- other stated requirements: ${constraints.other.join("; ")}`);
  }

  return lines.join("\n");
};

// ---------------------------------------------------------------------------
// Deterministic capability & regulatory taxonomies for checking build steps
// ---------------------------------------------------------------------------

type EquipmentCategory =
  | "wet_lab"
  | "bio_lab"
  | "animal_facility"
  | "cleanroom"
  | "machine_shop"
  | "electronics_lab"
  | "maker_bench"
  | "compute_cluster";

const EQUIPMENT_CATEGORIES: Record<EquipmentCategory, { label: string; pattern: RegExp }> = {
  wet_lab: {
    label: "wet lab / chemical synthesis equipment",
    pattern:
      /\b(?:wet[\s-]+lab|fume\s+hood|chemical\s+synthesis|synthesi[sz]e|suzuki\s+coupling|rotovap|rotary\s+evaporator|chromatography|hplc|lc[\s-]?ms|gc[\s-]?ms|nmr|mass\s+spec(?:trometer|trometry)?|lyophilizer|schlenk\s+line|reagent\s+hood)\b/i,
  },
  bio_lab: {
    label: "biology lab / cell assay equipment",
    pattern:
      /\b(?:bsl[\s-]?[123]|cell\s+culture|incubator|autoclave|pcr|biosafety\s+cabinet|laminar\s+flow|flow\s+cytometer|elisa|enzymatic\s+(?:inhibition\s+)?assay|in\s+vitro\s+assay|plate\s+reader|bio[\s-]?lab)\b/i,
  },
  animal_facility: {
    label: "animal facility / vivarium",
    pattern:
      /\b(?:animal\s+facility|vivarium|dose\s+(?:rats?|mice|rodents?)|rodents?|mice|rats|murine|in\s+vivo|animal\s+(?:trial|study|studies|testing)|iacuc)\b/i,
  },
  cleanroom: {
    label: "cleanroom / semiconductor fab",
    pattern:
      /\b(?:clean[\s-]?room|photolithography|lithography|wafer\s+fab|sputtering|cvd|ald|e[\s-]?beam|electron\s+microscope|sem|tem)\b/i,
  },
  machine_shop: {
    label: "machine shop / CNC / heavy fabrication",
    pattern:
      /\b(?:cnc|5[\s-]?axis|wire\s+edm|injection\s+mold(?:ing)?|die\s+casting|waterjet|metal\s+lathe|lathe|milling\s+machine|tig\s+welder)\b/i,
  },
  electronics_lab: {
    label: "electronics test bench",
    pattern:
      /\b(?:oscilloscope|spectrum\s+analyzer|network\s+analyzer|vna|reflow\s+oven|smt\s+pick[\s-]and[\s-]place|logic\s+analyzer|soldering\s+iron|multimeter)\b/i,
  },
  maker_bench: {
    label: "maker bench / basic workshop tools",
    pattern:
      /\b(?:3d\s+printer|fdm|sla|laser\s+cutter|hand\s+tools|drill\s+press|workbench|home\s+garage|garage|kitchen|home\s+workshop|makerspace|laptop|desktop\s+pc|consumer\s+gpu)\b/i,
  },
  compute_cluster: {
    label: "GPU / HPC compute cluster",
    pattern: /\b(?:gpu\s+cluster|h100|a100|multi[\s-]?gpu|hpc\s+cluster|supercomputer)\b/i,
  },
};

const HIGH_BARRIER_EQUIPMENT = new Set<EquipmentCategory>([
  "wet_lab",
  "bio_lab",
  "animal_facility",
  "cleanroom",
  "compute_cluster",
]);

const equipmentCategoriesForText = (text: string): EquipmentCategory[] => {
  const out: EquipmentCategory[] = [];
  for (const [cat, spec] of Object.entries(EQUIPMENT_CATEGORIES) as [EquipmentCategory, { pattern: RegExp }][]) {
    if (spec.pattern.test(text)) out.push(cat);
  }
  return out;
};

type SkillCategory =
  | "chemistry"
  | "biology"
  | "clinical_regulatory"
  | "electrical"
  | "mechanical"
  | "software";

const SKILL_CATEGORIES: Record<SkillCategory, { label: string; pattern: RegExp }> = {
  chemistry: {
    label: "chemistry / chemical synthesis",
    pattern:
      /\b(?:organic\s+synthesis|medicinal\s+chemistry|chemical\s+engineer(?:ing)?|analytical\s+chemistry|chemist(?:ry)?|synthesi[sz]e|synthesis|suzuki\s+coupling|formulation)\b/i,
  },
  biology: {
    label: "biology / wet-lab assays",
    pattern:
      /\b(?:molecular\s+biology|cell\s+biology|microbiology|biochemistry|biologist|biology|wet[\s-]lab\s+(?:biology|experience|skills)|assay\s+development|cell\s+culture|enzymatic\s+(?:inhibition\s+)?assay|animal\s+handling|dose\s+(?:rats?|mice))\b/i,
  },
  clinical_regulatory: {
    label: "clinical / regulatory affairs",
    pattern:
      /\b(?:clinical\s+trial|regulatory\s+(?:affairs|specialist)|fda\s+submission|510\(k\)|ind\s+filing|medical\s+device\s+qa|patent\s+law|irb\s+approval)\b/i,
  },
  electrical: {
    label: "electrical engineering / PCB design",
    pattern:
      /\b(?:electrical\s+engineer(?:ing)?|pcb\s+(?:design|layout)|rf\s+engineering|power\s+electronics|circuit\s+design|embedded\s+firmware|soldering)\b/i,
  },
  mechanical: {
    label: "mechanical engineering / machining",
    pattern: /\b(?:mechanical\s+engineer(?:ing)?|cad|fea|cnc\s+machining|machining|machinist|welding|thermal\s+engineering)\b/i,
  },
  software: {
    label: "software engineering",
    pattern: /\b(?:software\s+engineer(?:ing)?|programming|programmer|developer|python|machine\s+learning|web\s+development|coding)\b/i,
  },
};

const skillCategoriesForText = (text: string): SkillCategory[] => {
  const out: SkillCategory[] = [];
  for (const [cat, spec] of Object.entries(SKILL_CATEGORIES) as [SkillCategory, { pattern: RegExp }][]) {
    if (spec.pattern.test(text)) out.push(cat);
  }
  return out;
};

const PROHIBITION_CHECKS: { rule: string; label: string; violationPattern: RegExp }[] = [
  {
    rule: "no animal testing",
    label: "animal testing",
    violationPattern:
      /\b(?:animal\s+test(?:ing)?|dose\s+(?:rats?|mice|rodents?)|rodents?|mice|rats|murine|in\s+vivo|animal\s+(?:study|studies|trial|trials)|vivarium)\b/i,
  },
  {
    rule: "no human trials",
    label: "human / clinical trials",
    violationPattern: /\b(?:clinical\s+trials?|human\s+(?:trials?|subjects?)|phase\s+i+\b|irb\b)\b/i,
  },
  {
    rule: "no controlled substances",
    label: "controlled substances",
    violationPattern: /\b(?:controlled\s+substances?|schedule\s+i+\b|dea\s+(?:schedule|license|permit))\b/i,
  },
  {
    rule: "OTC only",
    label: "prescription-only pathway",
    violationPattern: /\b(?:prescription[\s-]only|rx[\s-]only|new\s+drug\s+application|fda\s+nda)\b/i,
  },
];

const REGIONAL_REGULATORS: { region: string; pattern: RegExp }[] = [
  { region: "US", pattern: /\b(?:FDA|FCC|DEA|OSHA|EPA|510\(k\)|IND|FDA\s+NDA|new\s+drug\s+application|UL)\b/ },
  { region: "EU", pattern: /\b(?:EMA|CE\s+mark(?:ing)?|REACH|GDPR)\b/i },
  { region: "UK", pattern: /\b(?:MHRA|UKCA)\b/i },
];

const REGULATORY_CUE_PATTERN =
  /\b(?:FDA|EMA|MHRA|CE\s+mark(?:ing)?|FCC|UL|RoHS|REACH|HIPAA|GDPR|OSHA|EPA|DEA|GMP|GLP|ISO\s*13485|510\(k\)|IND|FDA\s+NDA|new\s+drug\s+application|clinical\s+trials?|human\s+trials?|animal\s+test(?:ing)?|dose\s+(?:rats?|mice)|in\s+vivo|controlled\s+substances?|ITAR)\b/i;

const matchesTextItem = (required: string, candidate: string): boolean => {
  const a = required.trim().toLowerCase();
  const b = candidate.trim().toLowerCase();
  return Boolean(a && b && (a === b || a.includes(b) || b.includes(a)));
};

const checkEquipmentForStep = (
  step: StepConstraintInput,
  equipment: EquipmentConstraint,
  violations: ConstraintViolation[],
  gaps: string[]
): void => {
  const explicitItems = (step.requiredEquipment ?? []).map((item) => item.trim()).filter(Boolean);
  const actionCategories = equipmentCategoriesForText(step.action);

  if (explicitItems.length === 0 && actionCategories.length === 0) return;

  if (equipment.status === "unstated") {
    const label = explicitItems[0] ?? EQUIPMENT_CATEGORIES[actionCategories[0]].label;
    gaps.push(`equipment/facility is unstated, so step ${step.order}'s need for ${label} cannot be verified`);
    return;
  }

  const availableCats = new Set(equipment.available.flatMap((item) => equipmentCategoriesForText(item)));
  // A home garage or makerspace covers basic maker bench tools, and a makerspace
  // also covers standard electronics bench tools when not explicitly excluded.
  if (equipment.available.some((item) => /\b(?:home\s+garage|home\s+workshop|makerspace)\b/i.test(item))) {
    availableCats.add("maker_bench");
  }
  if (equipment.available.some((item) => /\bmakerspace\b/i.test(item))) {
    availableCats.add("electronics_lab");
  }

  const unavailableCats = new Set(equipment.unavailable.flatMap((item) => equipmentCategoriesForText(item)));
  const hasOnlyHomeCeiling =
    equipment.available.length > 0 &&
    equipment.available.every((item) => HOME_ONLY_EQUIPMENT.has(item));

  const seenReasons = new Set<string>();
  const addBlocking = (reason: string, required: string) => {
    if (seenReasons.has(reason)) return;
    seenReasons.add(reason);
    violations.push({
      kind: "equipment",
      severity: "blocking",
      reason,
      constraint: equipment.sources.join("; ") || equipment.available.join(", "),
      required,
    });
  };

  for (const item of explicitItems) {
    const itemCats = equipmentCategoriesForText(item);
    const hitsUnavailable =
      equipment.unavailable.some((u) => matchesTextItem(item, u) || (u === "lab" && /\blab\b/i.test(item))) ||
      itemCats.some((cat) => unavailableCats.has(cat));

    if (hitsUnavailable) {
      addBlocking(`Step ${step.order} requires "${item}", which is stated as unavailable`, item);
      continue;
    }

    const satisfiedByAvailable =
      equipment.available.some((a) => matchesTextItem(item, a)) ||
      itemCats.some((cat) => availableCats.has(cat));

    if (satisfiedByAvailable) continue;

    if (
      equipment.restricted ||
      (hasOnlyHomeCeiling && itemCats.some((cat) => HIGH_BARRIER_EQUIPMENT.has(cat)))
    ) {
      addBlocking(
        `Step ${step.order} requires "${item}", which exceeds the stated equipment/facility`,
        item
      );
    } else {
      gaps.push(`step ${step.order} requires "${item}", which is not listed in stated equipment`);
    }
  }

  for (const cat of actionCategories) {
    const label = EQUIPMENT_CATEGORIES[cat].label;
    const hitsUnavailable =
      unavailableCats.has(cat) ||
      (equipment.unavailable.includes("lab") && (cat === "wet_lab" || cat === "bio_lab"));

    if (hitsUnavailable) {
      addBlocking(`Step ${step.order} requires ${label}, which is stated as unavailable`, label);
      continue;
    }

    if (availableCats.has(cat)) continue;

    if (equipment.restricted || (hasOnlyHomeCeiling && HIGH_BARRIER_EQUIPMENT.has(cat))) {
      addBlocking(
        `Step ${step.order} requires ${label}, which exceeds the stated equipment/facility`,
        label
      );
    } else {
      gaps.push(`step ${step.order} uses ${label}, which is not listed in stated equipment`);
    }
  }
};

const checkSkillsForStep = (
  step: StepConstraintInput,
  skills: SkillsConstraint,
  violations: ConstraintViolation[],
  gaps: string[]
): void => {
  const explicitItems = (step.requiredSkills ?? []).map((item) => item.trim()).filter(Boolean);
  const actionCategories = skillCategoriesForText(step.action);

  if (explicitItems.length === 0 && actionCategories.length === 0) return;

  if (skills.status === "unstated") {
    const label = explicitItems[0] ?? SKILL_CATEGORIES[actionCategories[0]].label;
    gaps.push(`skills are unstated, so step ${step.order}'s need for ${label} cannot be verified`);
    return;
  }

  const availableCats = new Set(skills.available.flatMap((item) => skillCategoriesForText(item)));
  const lackingCats = new Set(skills.lacking.flatMap((item) => skillCategoriesForText(item)));
  const lacksAnyTechnical = skills.lacking.includes("technical background");

  const seenReasons = new Set<string>();
  const addBlocking = (reason: string, required: string) => {
    if (seenReasons.has(reason)) return;
    seenReasons.add(reason);
    violations.push({
      kind: "skills",
      severity: "blocking",
      reason,
      constraint: skills.sources.join("; ") || skills.available.join(", "),
      required,
    });
  };

  for (const item of explicitItems) {
    const itemCats = skillCategoriesForText(item);
    const hitsLacking =
      skills.lacking.some((l) => matchesTextItem(item, l)) ||
      itemCats.some((cat) => lackingCats.has(cat)) ||
      (lacksAnyTechnical && itemCats.length > 0);

    if (hitsLacking) {
      addBlocking(`Step ${step.order} requires "${item}" skill, which the inventor stated they lack`, item);
      continue;
    }

    const satisfied =
      skills.available.some((a) => matchesTextItem(item, a)) ||
      itemCats.some((cat) => availableCats.has(cat));

    if (satisfied) continue;

    if (skills.restricted) {
      addBlocking(`Step ${step.order} requires "${item}" skill, outside the stated skills`, item);
    } else {
      gaps.push(`step ${step.order} requires "${item}", which is outside stated skills`);
    }
  }

  for (const cat of actionCategories) {
    const label = SKILL_CATEGORIES[cat].label;
    if (lackingCats.has(cat) || lacksAnyTechnical) {
      addBlocking(`Step ${step.order} requires ${label}, which the inventor stated they lack`, label);
      continue;
    }
    if (availableCats.has(cat)) continue;

    if (skills.restricted) {
      addBlocking(`Step ${step.order} requires ${label}, outside the stated skills`, label);
    } else {
      gaps.push(`step ${step.order} requires ${label}, which is outside stated skills`);
    }
  }
};

const checkJurisdictionForStep = (
  step: StepConstraintInput,
  jurisdiction: JurisdictionConstraint,
  violations: ConstraintViolation[],
  gaps: string[]
): void => {
  const explicitItems = (step.regulatory ?? []).map((item) => item.trim()).filter(Boolean);
  const combinedText = [step.action, ...explicitItems].join(" ");
  const hasCue = explicitItems.length > 0 || REGULATORY_CUE_PATTERN.test(step.action);

  if (!hasCue) return;

  if (jurisdiction.status === "unstated") {
    const label = explicitItems[0] ?? (REGULATORY_CUE_PATTERN.exec(step.action)?.[0] || "regulatory approval");
    gaps.push(`jurisdiction is unstated, so step ${step.order}'s regulatory path (${label}) cannot be verified`);
    return;
  }

  // Check explicit prohibitions such as "no animal testing" or "no human trials".
  for (const check of PROHIBITION_CHECKS) {
    if (jurisdiction.rules.includes(check.rule) && check.violationPattern.test(combinedText)) {
      violations.push({
        kind: "jurisdiction",
        severity: "blocking",
        reason: `Step ${step.order} involves ${check.label}, which violates "${check.rule}"`,
        constraint: check.rule,
        required: check.label,
      });
    }
  }

  // Check regional regulator mismatch when the inventor stated specific region(s).
  if (jurisdiction.regions.length > 0) {
    const allowedRegions = new Set(jurisdiction.regions);
    for (const reg of REGIONAL_REGULATORS) {
      if (!allowedRegions.has(reg.region) && reg.pattern.test(combinedText)) {
        const match = reg.pattern.exec(combinedText)?.[0] ?? reg.region;
        violations.push({
          kind: "jurisdiction",
          severity: "blocking",
          reason: `Step ${step.order} targets ${reg.region} regulator (${match}), outside stated jurisdiction (${jurisdiction.regions.join(", ")})`,
          constraint: jurisdiction.regions.join(", "),
          required: `${reg.region} (${match})`,
        });
      }
    }
  }
};

/**
 * Check a single build step against the inventor's typed constraints.
 * Returns both hard `violations` (severity: "blocking") and verification `gaps`.
 */
export const checkStepConstraints = (
  step: StepConstraintInput,
  constraints: TypedConstraints
): { violations: ConstraintViolation[]; gaps: string[] } => {
  const violations: ConstraintViolation[] = [];
  const gaps: string[] = [];

  // 1. Money
  if (constraints.money.status === "stated") {
    if (step.costEstimate.usd === null) {
      gaps.push(`step ${step.order} has no numeric cost estimate to check against stated budget`);
    } else if (step.costEstimate.usd > constraints.money.maxUsd) {
      violations.push({
        kind: "money",
        severity: "blocking",
        reason: `Step ${step.order} estimated cost (${formatUsd(step.costEstimate.usd)}) exceeds stated budget (${formatCurrencyCap(constraints.money)})`,
        constraint: formatCurrencyCap(constraints.money),
        required: formatUsd(step.costEstimate.usd),
      });
    }
  } else if (step.costEstimate.usd === null || step.costEstimate.usd > 0) {
    gaps.push(`budget is unstated, so step ${step.order}'s affordability cannot be verified`);
  }

  // 2. Time
  if (constraints.time.status === "stated") {
    if (step.timeEstimate.days === null) {
      gaps.push(`step ${step.order} has no numeric time estimate to check against stated timeline`);
    } else if (step.timeEstimate.days > constraints.time.maxDays) {
      violations.push({
        kind: "time",
        severity: "blocking",
        reason: `Step ${step.order} estimated duration (${step.timeEstimate.days} days) exceeds stated timeline (${constraints.time.display})`,
        constraint: `${constraints.time.display} (${constraints.time.maxDays} days)`,
        required: `${step.timeEstimate.days} days`,
      });
    }
  } else if (step.timeEstimate.days === null || step.timeEstimate.days > 0) {
    gaps.push(`timeline is unstated, so step ${step.order}'s duration cannot be verified`);
  }

  // 3. Equipment / facility
  checkEquipmentForStep(step, constraints.equipment, violations, gaps);

  // 4. Skills
  checkSkillsForStep(step, constraints.skills, violations, gaps);

  // 5. Jurisdiction
  checkJurisdictionForStep(step, constraints.jurisdiction, violations, gaps);

  return { violations, gaps: uniqueStrings(gaps) };
};

/**
 * Compute the cheapest ordering of step numbers (`order`) that avoids blocked
 * steps and fits within stated cumulative money and time caps.
 */
export const cheapestRespectingOrder = (
  steps: StepConstraintInput[],
  stepViolations: ConstraintViolation[][],
  constraints: TypedConstraints
): number[] => {
  const maxUsd = constraints.money.status === "stated" ? constraints.money.maxUsd : Infinity;
  const maxDays = constraints.time.status === "stated" ? constraints.time.maxDays : Infinity;

  const eligible = steps.filter((step, idx) => {
    const hasBlocking = (stepViolations[idx] ?? []).some((v) => v.severity === "blocking");
    if (hasBlocking) return false;
    if (constraints.money.status === "stated" && step.costEstimate.usd === null) return false;
    if (constraints.time.status === "stated" && step.timeEstimate.days === null) return false;
    return true;
  });

  const sorted = [...eligible].sort((a, b) => {
    const costA = a.costEstimate.usd ?? Infinity;
    const costB = b.costEstimate.usd ?? Infinity;
    if (costA !== costB) return costA - costB;

    const daysA = a.timeEstimate.days ?? Infinity;
    const daysB = b.timeEstimate.days ?? Infinity;
    if (daysA !== daysB) return daysA - daysB;

    return a.order - b.order;
  });

  const chosen: number[] = [];
  let cumUsd = 0;
  let cumDays = 0;

  for (const step of sorted) {
    const nextUsd = round2(cumUsd + (step.costEstimate.usd ?? 0));
    const nextDays = round2(cumDays + (step.timeEstimate.days ?? 0));
    if (nextUsd > maxUsd || nextDays > maxDays) continue;

    chosen.push(step.order);
    cumUsd = nextUsd;
    cumDays = nextDays;
  }

  return chosen;
};

/**
 * Evaluate every step and the cumulative route against the inventor's typed
 * constraints, returning per-step violations, route verdict (`walkable`,
 * `walkable-with-gaps`, or `blocked`), the blocking constraint summary, and
 * the cheapest step order that respects the limits.
 */
export const evaluateRouteConstraints = (
  steps: StepConstraintInput[],
  constraints: TypedConstraints
): RouteConstraintEvaluation => {
  const stepViolations: ConstraintViolation[][] = [];
  const allViolations: ConstraintViolation[] = [];
  const allGaps: string[] = [];

  for (const step of steps) {
    const result = checkStepConstraints(step, constraints);
    stepViolations.push(result.violations);
    allViolations.push(...result.violations);
    allGaps.push(...result.gaps);
  }

  const costValues = steps.map((s) => s.costEstimate.usd).filter((v): v is number => v !== null);
  const totalEstimatedCostUsd = costValues.length > 0 ? round2(costValues.reduce((sum, v) => sum + v, 0)) : null;

  const dayValues = steps.map((s) => s.timeEstimate.days).filter((v): v is number => v !== null);
  const totalEstimatedTimeDays = dayValues.length > 0 ? round2(dayValues.reduce((sum, v) => sum + v, 0)) : null;

  if (
    constraints.money.status === "stated" &&
    totalEstimatedCostUsd !== null &&
    totalEstimatedCostUsd > constraints.money.maxUsd
  ) {
    allViolations.push({
      kind: "money",
      severity: "blocking",
      reason: `Total estimated cost (${formatUsd(totalEstimatedCostUsd)}) exceeds stated budget (${formatCurrencyCap(constraints.money)})`,
      constraint: formatCurrencyCap(constraints.money),
      required: formatUsd(totalEstimatedCostUsd),
    });
  }

  if (
    constraints.time.status === "stated" &&
    totalEstimatedTimeDays !== null &&
    totalEstimatedTimeDays > constraints.time.maxDays
  ) {
    allViolations.push({
      kind: "time",
      severity: "blocking",
      reason: `Total estimated time (${totalEstimatedTimeDays} days) exceeds stated timeline (${constraints.time.display})`,
      constraint: `${constraints.time.display} (${constraints.time.maxDays} days)`,
      required: `${totalEstimatedTimeDays} days`,
    });
  }

  const dedupedViolations: ConstraintViolation[] = [];
  const seenViolationKeys = new Set<string>();
  for (const v of allViolations) {
    const key = `${v.kind}:${v.severity}:${v.reason}`;
    if (!seenViolationKeys.has(key)) {
      seenViolationKeys.add(key);
      dedupedViolations.push(v);
    }
  }

  const gaps = uniqueStrings(allGaps);
  const blocking = dedupedViolations.filter((v) => v.severity === "blocking");

  let verdict: RouteVerdict;
  let blockingConstraint: string | undefined;

  if (steps.length === 0) {
    verdict = "blocked";
    blockingConstraint = "no build steps were produced";
  } else if (blocking.length > 0) {
    verdict = "blocked";
    const byKind = new Map<ConstraintKind, ConstraintViolation>();
    for (const v of blocking) {
      if (!byKind.has(v.kind)) byKind.set(v.kind, v);
    }
    blockingConstraint = [...byKind.entries()].map(([kind, v]) => `${kind}: ${v.reason}`).join("; ");
  } else if (gaps.length > 0) {
    verdict = "walkable-with-gaps";
  } else {
    verdict = "walkable";
  }

  const cheapestStepOrder = cheapestRespectingOrder(steps, stepViolations, constraints);

  return {
    stepViolations,
    constraintViolations: dedupedViolations,
    gaps,
    verdict,
    ...(blockingConstraint ? { blockingConstraint } : {}),
    cheapestStepOrder,
    totalEstimatedCostUsd,
    totalEstimatedTimeDays,
  };
};
