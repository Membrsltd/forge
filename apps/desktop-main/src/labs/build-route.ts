// Turning the winning candidate into a route to building it.
//
// The prototype stage already writes a build plan, but it writes it from the
// idea brief: it never sees the candidate exploration invented, and it never
// sees a single number any lab measured. So a run could dock a molecule at
// -9.2 kcal/mol, compute its drug-likeness, size a bracket at a safety factor
// of 2.6 — and then hand the reader a plan that mentions none of it. The
// measurements and the plan were two documents about the same idea with
// nothing joining them.
//
// This produces the joining document: an ordered route to building the winning
// candidate in which every step either cites a measurement from this run or is
// marked as resting on something nobody measured.
//
// The grounding is checked here rather than trusted. A model asked to cite
// measurements will cite measurements, including ones that do not exist, and a
// fabricated citation is worse than none: it reads as evidence. So the list of
// available measurements is assembled in code from what the labs actually
// returned, the model may only cite keys from that list, and any citation
// outside it is removed from the step and recorded as an assumption instead.
// The same rule as the novelty override: a claim about what was measured is
// not the model's to make.

import type { LabResults, ParsedIdeaInput } from "../db.js";
import type { CandidateCoverage } from "./candidate-coverage.js";
import {
  describeConstraints,
  evaluateRouteConstraints,
  parseConstraints,
  parseDurationDays,
  parseMoneyUsd,
  type ConstraintViolation,
  type CostEstimate,
  type RouteVerdict,
  type StepConstraintInput,
  type TimeEstimate,
  type TypedConstraints,
} from "./constraints.js";

export type {
  ConstraintViolation,
  CostEstimate,
  RouteVerdict,
  TimeEstimate,
  TypedConstraints,
} from "./constraints.js";

type LLMClient = { chat: (messages: any, options?: any) => Promise<string> };

/** One measurement from this run, in a form a reader can check. */
export type Measurement = {
  /** The key as the labs recorded it, which is what a step cites. */
  key: string;
  /** What it is, in words. */
  label: string;
  /** What it came out at. */
  value: string;
};

export type BuildStep = {
  order: number;
  /** What to do. */
  action: string;
  /** How you know it worked. */
  successCriterion: string;
  /** Measurements from this run that the step rests on. Verified, not claimed. */
  grounding: Measurement[];
  /** What the step takes on trust because nothing in this run measured it. */
  assumptions: string[];
  /** Estimated cost in USD (null when unestimated or stripped). */
  costEstimate: CostEstimate;
  /** Estimated duration in days (null when unestimated or stripped). */
  timeEstimate: TimeEstimate;
  /** Constraint violations detected in code for this step. */
  violations: ConstraintViolation[];
};

export type BuildRoute = {
  candidateId: string;
  candidateTitle: string;
  /**
   * True when the thing being built has never been made, so every figure in
   * the route is a prediction rather than an observation.
   */
  prediction: boolean;
  steps: BuildStep[];
  /** Every measurement the route was allowed to draw on. */
  measured: Measurement[];
  /**
   * What the route as a whole rests on that nothing measured: the checks the
   * candidate was never tested on, plus any assumption a step declared, plus
   * any citation or constraint claim the model made up and had removed.
   */
  unmeasured: string[];
  /** Typed constraints parsed from `parsedIdea.constraints` (unstated stays unstated). */
  constraints: TypedConstraints;
  /** Code-computed walkability verdict against `constraints`. */
  verdict: RouteVerdict;
  /** Blocking constraint summary when `verdict === "blocked"`. */
  blockingConstraint?: string;
  /** All deduplicated constraint violations across steps and route totals. */
  constraintViolations: ConstraintViolation[];
  /** Gaps that prevented full verification (unstated constraints or missing estimates). */
  constraintGaps: string[];
  /** Cheapest 1-based step orders that respect the stated constraints. */
  cheapestStepOrder: number[];
  /** Sum of numeric step cost estimates in USD, or null when none were given. */
  totalEstimatedCostUsd: number | null;
  /** Sum of numeric step time estimates in days, or null when none were given. */
  totalEstimatedTimeDays: number | null;
  /** Absent when no route could be produced, with the reason. */
  error?: string;
};

/**
 * How each recorded number should be read, for the keys the labs produce.
 *
 * A key with no entry here is still offered to the model under its own name
 * rather than dropped: an unlabelled measurement is less useful than a labelled
 * one, but silently withholding it would narrow the route for no reason.
 */
const LABELS: Record<string, { label: string; unit?: string }> = {
  qed: { label: "drug-likeness (QED, 0–1)" },
  logP: { label: "lipophilicity (logP)" },
  molecularWeight: { label: "molecular weight", unit: "g/mol" },
  lipinskiBreaks: { label: "Lipinski rule violations" },
  smilesParsed: { label: "structure parses as a valid molecule" },
  bestAffinityKcalPerMol: { label: "best docked binding affinity", unit: "kcal/mol" },
  receptorLabel: { label: "protein docked against" },
  receptorSource: { label: "where the receptor structure came from" },
  receptorUniprot: { label: "UniProt accession of the receptor" },
  chemblActivities: { label: "measured bioactivities in ChEMBL" },
  faersReports: { label: "post-market adverse-event reports (FAERS)" },
  trials: { label: "registered clinical trials" },
  materialName: { label: "material resolved in the reference table" },
  materialDensity: { label: "material density", unit: "kg/m³" },
  dimensionsMatch: { label: "formula is dimensionally consistent with the target" },
  ratioActualOverTarget: { label: "computed value as a multiple of the target" },
  siValue: { label: "computed value in SI units" },
  withinTolerance: { label: "computed value is within tolerance of the target" },
  vout: { label: "output voltage", unit: "V" },
  voutMax: { label: "peak output voltage", unit: "V" },
  targetVoltage: { label: "target output voltage", unit: "V" },
  rippleVolts: { label: "output ripple, peak to peak", unit: "V" },
  settlingTimeS: { label: "settling time", unit: "s" },
  totalPowerW: { label: "total resistor power", unit: "W" },
  cornerFrequencyHz: { label: "-3 dB corner frequency", unit: "Hz" },
  filterShape: { label: "filter shape" },
  peakGainDb: { label: "peak gain", unit: "dB" },
  circuitBackend: { label: "circuit solver used" },
  somMedian: { label: "serviceable obtainable market, median" },
  tamMedian: { label: "total addressable market, median" },
  currency: { label: "currency of the market figures" },
  ltvToCac: { label: "lifetime value over customer acquisition cost" },
  paybackMonths: { label: "payback period", unit: "months" },
  secFilings: { label: "public filings mentioning this market (SEC EDGAR)" },
  secTopCompanies: { label: "companies filing against this market" },
  solved: { label: "equation solved symbolically" },
  solutions: { label: "solutions found" },
  claimVerdict: { label: "verdict on the claim the idea rests on" },
  claimCounterexample: { label: "counterexample to the claim" },
  relationVerdict: { label: "verdict on a relation in the measurements" },
  relation: { label: "relation found in the measurements" },
  sampleSizePerArm: { label: "trial size needed per arm" },
  safetyFactor: { label: "safety factor" },
  deflectionMm: { label: "maximum deflection", unit: "mm" },
  stressMPa: { label: "maximum bending stress", unit: "MPa" },
  eulerCriticalLoadKN: { label: "Euler critical buckling load", unit: "kN" },
  heatFlowW: { label: "conductive heat flow", unit: "W" },
  boltz2RelativeScore: { label: "Boltz-2 relative score (ordering only, not a potency)" },
  boltz2BinderProbability: { label: "Boltz-2 binder probability (uncalibrated)" },
  boltz2Rank: { label: "Boltz-2 rank within the shortlist" },
};

/**
 * Keys that record how a measurement was made, or restate one in prose, rather
 * than being a measurement a build step can rest on.
 */
const BOOKKEEPING = new Set([
  "smiles",
  "material",
  "materialFound",
  "verdict",
  "claim",
  "claimConclusion",
  "relationConclusion",
  "claimProofMethod",
  "claimPointsTested",
  "claimUndefinedAt",
  "circuitSummary",
  "nodeVoltages",
  "boltz2NotCalibrated",
  "boltz2OfShortlist",
  "boltz2RankedBest",
  // Boltz-2's absolute figures are explicitly not calibrated to anything, so
  // they must not become the ground under a build step. Its relative score and
  // rank survive above, because ordering is what it is good for.
  "boltz2EstimatedIc50Um",
  "boltz2KcalPerMol",
  "boltz2LigandIptm",
]);

const renderValue = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "number") return String(Number(value.toPrecision(6)));
  if (Array.isArray(value)) return value.length ? value.map((item) => String(item)).join(", ") : "none";
  if (typeof value === "object") return "";
  return String(value).slice(0, 120);
};

/**
 * The measurements this candidate actually has, assembled from what the labs
 * returned. This is the whole universe a step is allowed to cite.
 */
export const availableMeasurements = (realNumbers: Record<string, unknown>): Measurement[] => {
  const out: Measurement[] = [];
  for (const [key, raw] of Object.entries(realNumbers ?? {})) {
    if (BOOKKEEPING.has(key)) continue;
    const rendered = renderValue(raw);
    if (!rendered) continue;
    const entry = LABELS[key];
    out.push({
      key,
      label: entry?.label ?? key,
      value: entry?.unit ? `${rendered} ${entry.unit}` : rendered,
    });
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
};

const round2 = (n: number): number => Math.round(n * 100) / 100;

const SELF_ASSESSMENT_KEYS = [
  "affordable",
  "withinBudget",
  "withinTime",
  "withinConstraints",
  "respectsConstraints",
  "constraintsSatisfied",
  "feasible",
  "walkable",
  "compliant",
  "budgetFit",
  "timeFit",
  "verdict",
  "blocked",
] as const;

const NOTE_COMPLIANCE_CLAIM_RE =
  /\b(?:affordable|inexpensive|cheap|within\s+(?:the\s+)?(?:stated\s+)?budget|under\s+budget|fits?\s+(?:the\s+)?budget|within\s+(?:the\s+)?(?:stated\s+)?(?:timeline|time\s+limit|deadline|schedule)|on\s+schedule|fits?\s+(?:the\s+)?deadline|respects?\s+(?:all\s+)?constraints?|walkable|compliant)\b/i;

export type RawBuildStep = {
  action?: unknown;
  success?: unknown;
  grounding?: unknown;
  assumptions?: unknown;
  costUsd?: unknown;
  cost?: unknown;
  costNote?: unknown;
  timeDays?: unknown;
  time?: unknown;
  timeNote?: unknown;
  requiredEquipment?: unknown;
  equipment?: unknown;
  requiredSkills?: unknown;
  skills?: unknown;
  regulatory?: unknown;
  jurisdiction?: unknown;
  violations?: unknown;
  [key: string]: unknown;
};

const toStringList = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [])
    .map((item) => String(item ?? "").trim().slice(0, 120))
    .filter(Boolean);

const parseStepCost = (raw: RawBuildStep, assumptions: string[]): CostEstimate => {
  const rawNote = typeof raw.costNote === "string" && raw.costNote.trim() ? raw.costNote.trim().slice(0, 120) : undefined;
  let note = rawNote;
  if (rawNote && NOTE_COMPLIANCE_CLAIM_RE.test(rawNote)) {
    assumptions.push(`costNote claimed "${rawNote.slice(0, 80)}" — stripped; affordability is checked in code`);
    note = undefined;
  }
  const candidate = raw.costUsd !== undefined && raw.costUsd !== null && raw.costUsd !== "" ? raw.costUsd : raw.cost;
  if (candidate === undefined || candidate === null || candidate === "") {
    return note ? { usd: null, note } : { usd: null };
  }

  if (typeof candidate === "number") {
    if (Number.isFinite(candidate) && candidate >= 0) {
      const usd = round2(candidate);
      return note ? { usd, note } : { usd };
    }
    assumptions.push(
      `cost was claimed as "${String(candidate)}" without a valid non-negative number — stripped; affordability is checked in code`
    );
    return note ? { usd: null, note } : { usd: null };
  }

  const text = String(candidate).trim();
  if (!text) return note ? { usd: null, note } : { usd: null };

  // Plain or comma-formatted numeric string in `costUsd` is USD directly.
  if (
    raw.costUsd !== undefined &&
    raw.costUsd !== null &&
    raw.costUsd !== "" &&
    /^\s*(?:\d+(?:\.\d+)?|\d{1,3}(?:,\d{3})*(?:\.\d+)?)\s*$/.test(text)
  ) {
    const num = Number(text.replace(/,/g, ""));
    if (Number.isFinite(num) && num >= 0) {
      const usd = round2(num);
      return note ? { usd, note } : { usd };
    }
  }

  const parsed = parseMoneyUsd(text);
  if (parsed) {
    const resolvedNote = note ?? (parsed.currency !== "USD" ? text.slice(0, 120) : undefined);
    return resolvedNote ? { usd: parsed.usd, note: resolvedNote } : { usd: parsed.usd };
  }

  assumptions.push(
    `cost was claimed as "${text.slice(0, 80)}" without a numeric estimate — stripped; affordability is checked in code`
  );
  return note ? { usd: null, note } : { usd: null };
};

const parseStepTime = (raw: RawBuildStep, assumptions: string[]): TimeEstimate => {
  const rawNote = typeof raw.timeNote === "string" && raw.timeNote.trim() ? raw.timeNote.trim().slice(0, 120) : undefined;
  let note = rawNote;
  if (rawNote && NOTE_COMPLIANCE_CLAIM_RE.test(rawNote)) {
    assumptions.push(`timeNote claimed "${rawNote.slice(0, 80)}" — stripped; timeline fit is checked in code`);
    note = undefined;
  }
  const candidate = raw.timeDays !== undefined && raw.timeDays !== null && raw.timeDays !== "" ? raw.timeDays : raw.time;
  if (candidate === undefined || candidate === null || candidate === "") {
    return note ? { days: null, note } : { days: null };
  }

  if (typeof candidate === "number") {
    if (Number.isFinite(candidate) && candidate >= 0) {
      const days = round2(candidate);
      return note ? { days, note } : { days };
    }
    assumptions.push(
      `time was claimed as "${String(candidate)}" without a valid non-negative number — stripped; timeline fit is checked in code`
    );
    return note ? { days: null, note } : { days: null };
  }

  const text = String(candidate).trim();
  if (!text) return note ? { days: null, note } : { days: null };

  if (raw.timeDays !== undefined && raw.timeDays !== null && raw.timeDays !== "" && /^\s*\d+(?:\.\d+)?\s*$/.test(text)) {
    const num = Number(text);
    if (Number.isFinite(num) && num >= 0) {
      const days = round2(num);
      return note ? { days, note } : { days };
    }
  }

  const parsed = parseDurationDays(text);
  if (parsed) {
    const resolvedNote = note ?? text.slice(0, 120);
    return { days: parsed.days, note: resolvedNote };
  }

  assumptions.push(
    `time was claimed as "${text.slice(0, 80)}" without a numeric estimate — stripped; timeline fit is checked in code`
  );
  return note ? { days: null, note } : { days: null };
};

const resolveTypedConstraints = (input?: TypedConstraints | readonly string[]): TypedConstraints => {
  if (!input) return parseConstraints([]);
  if (Array.isArray(input)) return parseConstraints(input);
  return input as TypedConstraints;
};

/**
 * Check a model's proposed route against what was really measured and against
 * the inventor's typed constraints.
 *
 * Every citation is resolved against the measurement list. One that resolves
 * stays on the step as grounding. One that does not is removed and recorded as
 * an assumption, named so a reader can see what was claimed.
 *
 * Cost, time, and constraint fit follow the same rule: the model may propose
 * numeric cost/time estimates and resource requirements, may not claim
 * affordability or compliance directly, and every step is checked in code
 * against the typed constraints.
 */
export const groundRoute = (args: {
  candidate: { id: string; title: string; novel?: boolean; tested?: CandidateCoverage };
  measurements: Measurement[];
  constraints?: TypedConstraints | readonly string[];
  steps: RawBuildStep[];
}): BuildRoute => {
  const byKey = new Map(args.measurements.map((measurement) => [measurement.key, measurement]));
  const constraints = resolveTypedConstraints(args.constraints);
  const unmeasured: string[] = [];
  const stepInputs: StepConstraintInput[] = [];
  const baseSteps: Omit<BuildStep, "violations">[] = [];

  args.steps.slice(0, 12).forEach((raw) => {
    const action = String(raw.action ?? "").trim().slice(0, 400);
    if (!action) return;
    const cited = (Array.isArray(raw.grounding) ? raw.grounding : []).map((item) => String(item).trim());
    const grounding: Measurement[] = [];
    const assumptions = (Array.isArray(raw.assumptions) ? raw.assumptions : [])
      .map((item) => String(item).trim().slice(0, 240))
      .filter(Boolean);

    for (const key of cited) {
      const measurement = byKey.get(key);
      if (measurement) {
        if (!grounding.some((item) => item.key === measurement.key)) grounding.push(measurement);
      } else if (key) {
        // Named rather than dropped silently, so the reader can see that the
        // route claimed a figure this run does not have.
        assumptions.push(`"${key.slice(0, 80)}" was cited as measured, but nothing in this run measured it`);
      }
    }

    for (const key of SELF_ASSESSMENT_KEYS) {
      if (raw[key] !== undefined && raw[key] !== null && raw[key] !== "") {
        assumptions.push(`"${key}" was claimed by the model, but constraint fit is checked in code rather than trusted`);
      }
    }

    const costEstimate = parseStepCost(raw, assumptions);
    const timeEstimate = parseStepTime(raw, assumptions);
    const order = baseSteps.length + 1;

    const requiredEquipment = toStringList(raw.requiredEquipment ?? raw.equipment);
    const requiredSkills = toStringList(raw.requiredSkills ?? raw.skills);
    const regulatory = toStringList(raw.regulatory ?? raw.jurisdiction);

    stepInputs.push({
      order,
      action,
      costEstimate,
      timeEstimate,
      requiredEquipment,
      requiredSkills,
      regulatory,
    });

    baseSteps.push({
      // Numbered by position in the finished route, not in what came back: a
      // skipped step must not leave a hole, or the route starts at 2.
      order,
      action,
      successCriterion: String(raw.success ?? "").trim().slice(0, 300) || "No success criterion was given for this step.",
      grounding,
      assumptions,
      costEstimate,
      timeEstimate,
    });
    unmeasured.push(...assumptions);
  });

  // A check the candidate was never tested on is something the whole route
  // rests on, whether or not any step admitted it.
  for (const missing of args.candidate.tested?.missing ?? []) {
    unmeasured.push(`never measured for this candidate: ${missing}`);
  }

  const evaluation = evaluateRouteConstraints(stepInputs, constraints);
  const steps: BuildStep[] = baseSteps.map((step, idx) => ({
    ...step,
    violations: evaluation.stepViolations[idx] ?? [],
  }));

  return {
    candidateId: args.candidate.id,
    candidateTitle: args.candidate.title,
    prediction: args.candidate.novel === true,
    steps,
    measured: args.measurements,
    unmeasured: [...new Set(unmeasured)],
    constraints,
    verdict: evaluation.verdict,
    ...(evaluation.blockingConstraint ? { blockingConstraint: evaluation.blockingConstraint } : {}),
    constraintViolations: evaluation.constraintViolations,
    constraintGaps: evaluation.gaps,
    cheapestStepOrder: evaluation.cheapestStepOrder,
    totalEstimatedCostUsd: evaluation.totalEstimatedCostUsd,
    totalEstimatedTimeDays: evaluation.totalEstimatedTimeDays,
  };
};

const parseJsonLoose = <T>(reply: string): T => {
  const match = reply.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("No JSON in reply");
  return JSON.parse(match[0]) as T;
};

/**
 * Ask for a build route for the winning candidate, then ground it.
 *
 * The model is given the measurements by key and told it may cite nothing
 * else, and is asked to say outright what each step assumes. Both halves
 * matter: a route that cites everything and admits nothing is the failure
 * mode, because the gaps are where the work actually is.
 */
export const planBuildRoute = async (args: {
  parsedIdea: ParsedIdeaInput;
  candidate: {
    id: string;
    title: string;
    rationale?: string;
    domain?: LabResults["domain"];
    score: number;
    novel?: boolean;
    smiles?: string;
    realNumbers: Record<string, unknown>;
    outcomes?: string[];
    tested?: CandidateCoverage;
  };
  constraints?: TypedConstraints | readonly string[];
  client: LLMClient;
  signal?: AbortSignal;
}): Promise<BuildRoute> => {
  const measurements = availableMeasurements(args.candidate.realNumbers);
  // An explicit typed constraint set wins when the caller supplies one; the
  // parsed free text of the brief remains the fallback.
  const constraints =
    args.constraints !== undefined
      ? resolveTypedConstraints(args.constraints)
      : parseConstraints(args.parsedIdea.constraints);
  const empty = (error: string): BuildRoute => ({
    candidateId: args.candidate.id,
    candidateTitle: args.candidate.title,
    prediction: args.candidate.novel === true,
    steps: [],
    measured: measurements,
    unmeasured: (args.candidate.tested?.missing ?? []).map((missing) => `never measured for this candidate: ${missing}`),
    constraints,
    verdict: "blocked",
    blockingConstraint: error,
    constraintViolations: [],
    constraintGaps: [],
    cheapestStepOrder: [],
    totalEstimatedCostUsd: null,
    totalEstimatedTimeDays: null,
    error,
  });

  const measurementList = measurements.length
    ? measurements.map((measurement) => `- ${measurement.key}: ${measurement.label} = ${measurement.value}`).join("\n")
    : "(nothing was measured for this candidate)";
  const gaps = args.candidate.tested?.missing.length
    ? `\n\nThis candidate was never tested on: ${args.candidate.tested.missing.join("; ")}. Any step that depends on one of those must say so in its assumptions.`
    : "";
  const predictionNote = args.candidate.novel
    ? `\n\nThis has never been made or tested by anyone. Every figure above is a computational prediction. Step one must therefore be to produce the thing itself and confirm it is what was predicted; do not write a route that assumes it already exists.`
    : "";

  const prompt = `Idea: "${args.parsedIdea.title}"\n${args.parsedIdea.summary.slice(0, 400)}\nTyped constraints (do not guess or invent any marked unstated):\n${describeConstraints(constraints)}

The approach to build is "${args.candidate.title}"${args.candidate.smiles ? ` (structure: ${args.candidate.smiles})` : ""}. ${args.candidate.rationale ?? ""}

These are the only measurements from this run. Each is given by key:
${measurementList}${gaps}${predictionNote}

Write an ordered route to actually building and testing this, 4 to 8 steps. For each step:
- "action": what someone does, naming real materials, methods, equipment or suppliers. Be specific enough to start.
- "success": how they know the step worked, as a number or an observable outcome wherever possible.
- "grounding": the keys from the list above that this step rests on, as an array of exact key strings. Use only keys from the list. If a step rests on no measurement from this run, return an empty array — do not cite a key that is not listed, and do not invent one.
- "assumptions": an array of plain statements of what this step takes on trust because nothing in this run measured it. Say these plainly; a step with no assumptions should return an empty array, but most real steps have at least one.
- "costUsd": numeric estimated cost in USD (or null if unknown). Do not write words like "affordable" or "cheap" or claim a step is within budget — code verifies affordability against the stated constraints.
- "timeDays": numeric estimated duration in days (or null if unknown).
- "requiredEquipment": array of equipment or facilities needed (e.g. ["wet lab", "HPLC"] or ["3D printer"]).
- "requiredSkills": array of skills needed (e.g. ["organic synthesis"] or ["soldering"]).
- "regulatory": array of regulatory filings, approvals, or test rules involved (e.g. ["FDA 510(k)"] or ["animal testing"]).

Return ONLY JSON: {"steps": [{"action": "...", "success": "...", "grounding": ["key"], "assumptions": ["..."], "costUsd": 100, "timeDays": 3, "requiredEquipment": [], "requiredSkills": [], "regulatory": []}]}`;

  let parsed: { steps?: RawBuildStep[] };
  try {
    const reply = await args.client.chat(
      [
        {
          role: "system",
          content:
            "You write practical build routes grounded in measurements you are given. You never cite a measurement that was not provided, you state assumptions plainly, and you give numeric cost/time estimates without claiming affordability or constraint compliance. Return only JSON.",
        },
        { role: "user", content: prompt },
      ],
      { signal: args.signal, maxTokens: 4000 }
    );
    parsed = parseJsonLoose<{ steps?: RawBuildStep[] }>(String(reply));
  } catch (error) {
    return empty(`The build route could not be produced: ${error instanceof Error ? error.message.slice(0, 120) : "unknown error"}.`);
  }
  if (!Array.isArray(parsed.steps) || parsed.steps.length === 0) {
    return empty("The build route came back with no steps.");
  }

  const route = groundRoute({ candidate: args.candidate, measurements, constraints, steps: parsed.steps });
  return route.steps.length ? route : empty("The build route came back with no usable steps.");
};

/** The route as text, for the report and for the stages that read it. */
export const describeBuildRoute = (route: BuildRoute): string => {
  if (route.error) return `Build route: ${route.error}`;
  const lines: string[] = [
    `Build route for "${route.candidateTitle}"${route.prediction ? " — a computational prediction: nobody has made or tested this, so every figure below is predicted, not observed" : ""}:`,
  ];
  if (route.verdict) {
    const verdictDetail =
      route.verdict === "blocked" && route.blockingConstraint ? ` — ${route.blockingConstraint}` : "";
    lines.push(`  Verdict: ${route.verdict}${verdictDetail}`);
  }
  if (Array.isArray(route.constraintGaps) && route.constraintGaps.length) {
    lines.push(`  Constraint gaps: ${route.constraintGaps.join("; ")}`);
  }
  const totals: string[] = [];
  if (route.totalEstimatedCostUsd !== null && route.totalEstimatedCostUsd !== undefined) {
    totals.push(`$${route.totalEstimatedCostUsd.toLocaleString("en-US", { maximumFractionDigits: 2 })}`);
  }
  if (route.totalEstimatedTimeDays !== null && route.totalEstimatedTimeDays !== undefined) {
    totals.push(`${route.totalEstimatedTimeDays} days`);
  }
  if (totals.length) {
    lines.push(`  Estimated totals: ${totals.join(", ")}`);
  }
  if (Array.isArray(route.cheapestStepOrder) && route.cheapestStepOrder.length) {
    lines.push(`  Cheapest respecting step order: ${route.cheapestStepOrder.join(" -> ")}`);
  }
  for (const step of route.steps) {
    lines.push(`  ${step.order}. ${step.action}`);
    lines.push(`     Done when: ${step.successCriterion}`);
    const estimates: string[] = [];
    if (step.costEstimate?.usd !== null && step.costEstimate?.usd !== undefined) {
      estimates.push(`~$${step.costEstimate.usd}`);
    }
    if (step.timeEstimate?.days !== null && step.timeEstimate?.days !== undefined) {
      estimates.push(`~${step.timeEstimate.days} days`);
    }
    if (estimates.length) lines.push(`     Estimated: ${estimates.join(", ")}`);
    lines.push(
      step.grounding.length
        ? `     Grounded in: ${step.grounding.map((item) => `${item.label} = ${item.value}`).join("; ")}`
        : `     Grounded in: nothing measured in this run — this step rests on judgement alone.`
    );
    if (step.assumptions.length) lines.push(`     Assumes: ${step.assumptions.join("; ")}`);
    if (step.violations?.length) {
      lines.push(`     Constraint violations: ${step.violations.map((v) => v.reason).join("; ")}`);
    }
  }
  if (route.unmeasured.length) {
    lines.push(
      `  Unmeasured, and therefore where the risk sits: ${route.unmeasured.join("; ")}. Treat each as work to do, not as a detail.`
    );
  }
  return lines.join("\n");
};
