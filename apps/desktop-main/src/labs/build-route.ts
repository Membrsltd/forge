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

export type BuildRouteSurvival = Pick<
  NonNullable<LabResults["explorer"]>,
  "variation" | "redesign" | "redesignPath" | "margin" | "stressMix" | "hardening"
>;

export type BuildRouteDesignChange = {
  stage: "repair" | "hardening";
  subsystem?: string;
  label: string;
  variable: string;
  from: number | string;
  to: number | string;
  why: string;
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
  /** Kept design changes derived in code from survival testing. */
  designChanges?: BuildRouteDesignChange[];
  /** Plain-words note on which design the route describes and what its figures predate. */
  designNote?: string;
  /** Failure modes or corners that still break after any kept changes. */
  knownBreaks?: string[];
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

type SurvivalSummary = {
  designChanges: BuildRouteDesignChange[];
  designNote?: string;
  knownBreaks: string[];
  unmeasured: string[];
  survivalGaps: string[];
};

const BASELINE_BEFORE_CHANGES_UNMEASURED =
  "baseline figures in realNumbers were measured on the design as first proposed, before the kept changes were applied; re-measure the changed design rather than treating old figures as its performance";

const formatRepairWhy = (fixed: string[], breaksBefore: number, breaksAfter: number): string =>
  fixed.length
    ? `fixed ${fixed.join(", ")} (breaks ${breaksBefore} -> ${breaksAfter})`
    : `reduced breaks from ${breaksBefore} to ${breaksAfter}`;

const deriveSurvivalSummary = (survival?: BuildRouteSurvival): SurvivalSummary => {
  if (!survival) {
    return { designChanges: [], knownBreaks: [], unmeasured: [], survivalGaps: [] };
  }

  const designChanges: BuildRouteDesignChange[] = [];
  if (survival.redesign?.kept) {
    const kept = survival.redesign.kept;
    designChanges.push({
      stage: "repair",
      label: kept.label,
      variable: kept.variable,
      from: kept.from,
      to: kept.to,
      why: formatRepairWhy(kept.fixed, kept.breaksBefore, kept.breaksAfter),
    });
  } else if (survival.redesignPath?.steps?.length) {
    const ordered = [...survival.redesignPath.steps].sort((a, b) => a.order - b.order);
    for (const step of ordered) {
      designChanges.push({
        stage: "repair",
        label: step.label,
        variable: step.variable,
        from: step.from,
        to: step.to,
        why: formatRepairWhy(step.fixed, step.breaksBefore, step.breaksAfter),
      });
    }
  }

  for (const sub of survival.hardening?.subsystems ?? []) {
    if (!sub.kept) continue;
    designChanges.push({
      stage: "hardening",
      ...(sub.subsystem ? { subsystem: sub.subsystem } : {}),
      label: sub.kept.label,
      variable: sub.kept.variable,
      from: sub.kept.from,
      to: sub.kept.to,
      why: sub.kept.reason || sub.trigger,
    });
  }

  const repairKept = Boolean(survival.redesign?.kept) || (survival.redesignPath?.steps?.length ?? 0) > 0;
  const knownBreaks: string[] = [];
  const survivalGaps: string[] = [];

  for (const item of survival.redesignPath?.stillBreaking ?? []) {
    knownBreaks.push(
      item.underConditions.length ? `${item.label} (under ${item.underConditions.join(", ")})` : item.label
    );
  }

  if (!repairKept) {
    for (const item of survival.variation?.broke ?? []) {
      const prefix = item.subsystem ? `${item.subsystem}: ` : "";
      const conds = item.underConditions.length ? ` (under ${item.underConditions.join(", ")})` : "";
      knownBreaks.push(`${prefix}${item.label}${conds}`);
    }
  }

  for (const item of survival.variation?.untested ?? []) {
    survivalGaps.push(`untested part (${item.subsystem}): ${item.why}`);
  }

  const stressBySub = new Map((survival.stressMix?.subsystems ?? []).map((s) => [s.subsystem, s]));
  const hardeningBySub = new Map((survival.hardening?.subsystems ?? []).map((s) => [s.subsystem, s]));
  const subKeys = [...new Set([...stressBySub.keys(), ...hardeningBySub.keys()])];

  for (const subKey of subKeys) {
    const sSub = stressBySub.get(subKey);
    const hSub = hardeningBySub.get(subKey);
    const label = hSub?.label || sSub?.label || subKey;
    const corner = hSub?.kept ? (hSub.afterCorner ?? hSub.kept.corner) : (sSub?.corner ?? hSub?.beforeCorner);
    if (!corner) {
      const err = hSub?.error || sSub?.error;
      if (err) survivalGaps.push(`worst-case corner for ${label} could not be evaluated: ${err}`);
      continue;
    }
    if (corner.error || corner.verdict === "not-run") {
      const detail = corner.error ? `: ${corner.error}` : corner.note ? ` (${corner.note})` : "";
      survivalGaps.push(`worst-case corner for ${label} was not run${detail}`);
    } else if (!corner.held) {
      const detail = corner.note ? `: ${corner.note}` : ` (verdict: ${corner.verdict})`;
      knownBreaks.push(`worst-case corner for ${label} breaks${detail}`);
    }
  }

  if (survival.redesignPath?.stoppedBecause === "budget" || survival.redesignPath?.stoppedBecause === "cancelled") {
    survivalGaps.push(`redesign path stopped early (${survival.redesignPath.stoppedBecause})`);
  }
  if (survival.margin?.stoppedBecause === "budget" || survival.margin?.stoppedBecause === "cancelled") {
    const suffix = survival.margin.notReached?.length ? `; not reached: ${survival.margin.notReached.join(", ")}` : "";
    survivalGaps.push(`margin sweep stopped early (${survival.margin.stoppedBecause})${suffix}`);
  }
  if (survival.stressMix?.stoppedBecause === "budget" || survival.stressMix?.stoppedBecause === "cancelled") {
    const suffix = survival.stressMix.notReached?.length ? `; not reached: ${survival.stressMix.notReached.join(", ")}` : "";
    survivalGaps.push(`stress-mix check stopped early (${survival.stressMix.stoppedBecause})${suffix}`);
  }
  if (survival.hardening?.stoppedBecause === "budget" || survival.hardening?.stoppedBecause === "cancelled") {
    const suffix = survival.hardening.notReached?.length ? `; not reached: ${survival.hardening.notReached.join(", ")}` : "";
    survivalGaps.push(`hardening stopped early (${survival.hardening.stoppedBecause})${suffix}`);
  }

  const dedupedBreaks = [...new Set(knownBreaks)];
  const dedupedGaps = [...new Set(survivalGaps)];
  const unmeasured = designChanges.length
    ? [...new Set([BASELINE_BEFORE_CHANGES_UNMEASURED, ...dedupedGaps])]
    : dedupedGaps;

  let designNote: string | undefined;
  if (designChanges.length) {
    designNote = `This route is for the proposal with ${designChanges.length} kept design ${designChanges.length === 1 ? "change" : "changes"} applied, not the original proposal. The figures in realNumbers were measured on the design as first proposed, before these changes were made, so they are not the changed design's figures and the changed part must be re-measured. All of this remains a computational prediction, not a tested build.`;
  } else if (dedupedBreaks.length || dedupedGaps.length) {
    designNote =
      "No design changes were kept from survival testing, so this route is for the design as first proposed, with unresolved breaks or unmeasured survival stages noted alongside it. All of this remains a computational prediction, not a tested build.";
  }

  return {
    designChanges,
    designNote,
    knownBreaks: dedupedBreaks,
    unmeasured,
    survivalGaps: dedupedGaps,
  };
};

const REMEASURE_VERB_RE =
  /\b(?:re-?measur\w*|re-?test\w*|re-?run\w*|re-?evaluat\w*|re-?verif\w*|re-?check\w*|re-?simulat\w*)\b/i;
const MEASURE_VERB_RE = /\b(?:measur\w*|test\w*|verif\w*|validat\w*|characteris\w*|characteriz\w*|bench\s*test\w*)\b/i;
const CHANGED_REF_RE = /\b(?:changed|modified|updated|repaired|hardened|revised|redesigned|new)\b/i;

const hasRemeasureStep = (steps: BuildStep[], changes: BuildRouteDesignChange[]): boolean => {
  const tokens = changes
    .flatMap((c) => [c.variable, c.subsystem, String(c.to)])
    .filter((t): t is string => Boolean(t && t.trim().length >= 2))
    .map((t) => t.toLowerCase());
  return steps.some((step) => {
    const text = `${step.action} ${step.successCriterion}`;
    if (REMEASURE_VERB_RE.test(text)) return true;
    if (!MEASURE_VERB_RE.test(text)) return false;
    if (CHANGED_REF_RE.test(text)) return true;
    const lower = text.toLowerCase();
    return tokens.some((token) => lower.includes(token));
  });
};

const buildSurvivalPromptSection = (summary: SurvivalSummary): string => {
  const parts: string[] = [];
  if (summary.designChanges.length) {
    const list = summary.designChanges
      .map(
        (c) =>
          `- [${c.stage}${c.subsystem ? ` / ${c.subsystem}` : ""}] ${c.label}: ${c.variable} from ${c.from} to ${c.to} (${c.why})`
      )
      .join("\n");
    parts.push(
      `The design to build is the proposal WITH these kept changes applied (not the original proposal):\n${list}\nEvery step in the route must use these changed ("to") values rather than the original ("from") values.\n${summary.designNote ?? ""}\nDo not invent new figures for the changed design. Include a step to re-measure the changed part.`
    );
  }
  if (summary.knownBreaks.length) {
    parts.push(
      `Known breaks that still fail after the changes (do not claim they are fixed): ${summary.knownBreaks.join("; ")}.`
    );
  }
  if (summary.survivalGaps.length) {
    parts.push(`Unmeasured survival stages or parts: ${summary.survivalGaps.join("; ")}.`);
  }
  return parts.length ? `\n\n${parts.join("\n\n")}` : "";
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
  survival?: BuildRouteSurvival;
  client: LLMClient;
  signal?: AbortSignal;
}): Promise<BuildRoute> => {
  const measurements = availableMeasurements(args.candidate.realNumbers);
  const survivalSummary = deriveSurvivalSummary(args.survival);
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
    unmeasured: [
      ...new Set([
        ...(args.candidate.tested?.missing ?? []).map((missing) => `never measured for this candidate: ${missing}`),
        ...survivalSummary.unmeasured,
      ]),
    ],
    constraints,
    verdict: "blocked",
    blockingConstraint: error,
    constraintViolations: [],
    constraintGaps: [],
    cheapestStepOrder: [],
    totalEstimatedCostUsd: null,
    totalEstimatedTimeDays: null,
    ...(survivalSummary.designChanges.length ? { designChanges: survivalSummary.designChanges } : {}),
    ...(survivalSummary.designNote ? { designNote: survivalSummary.designNote } : {}),
    ...(survivalSummary.knownBreaks.length ? { knownBreaks: survivalSummary.knownBreaks } : {}),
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
  const survivalNote = buildSurvivalPromptSection(survivalSummary);

  const prompt = `Idea: "${args.parsedIdea.title}"\n${args.parsedIdea.summary.slice(0, 400)}\nTyped constraints (do not guess or invent any marked unstated):\n${describeConstraints(constraints)}

The approach to build is "${args.candidate.title}"${args.candidate.smiles ? ` (structure: ${args.candidate.smiles})` : ""}. ${args.candidate.rationale ?? ""}

These are the only measurements from this run. Each is given by key:
${measurementList}${gaps}${predictionNote}${survivalNote}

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
  if (!route.steps.length) {
    return empty("The build route came back with no usable steps.");
  }

  const extraUnmeasured = [...survivalSummary.unmeasured];
  if (survivalSummary.designChanges.length && !hasRemeasureStep(route.steps, survivalSummary.designChanges)) {
    extraUnmeasured.push(
      `route has no step to re-measure the changed design after applying: ${survivalSummary.designChanges
        .map((c) => `${c.variable} (${c.from} -> ${c.to})`)
        .join(", ")}`
    );
  }

  if (
    !survivalSummary.designChanges.length &&
    !survivalSummary.designNote &&
    !survivalSummary.knownBreaks.length &&
    !extraUnmeasured.length
  ) {
    return route;
  }

  return {
    ...route,
    unmeasured: [...new Set([...route.unmeasured, ...extraUnmeasured])],
    ...(survivalSummary.designChanges.length ? { designChanges: survivalSummary.designChanges } : {}),
    ...(survivalSummary.designNote ? { designNote: survivalSummary.designNote } : {}),
    ...(survivalSummary.knownBreaks.length ? { knownBreaks: survivalSummary.knownBreaks } : {}),
  };
};

/** The route as text, for the report and for the stages that read it. */
export const describeBuildRoute = (route: BuildRoute): string => {
  const survivalLines: string[] = [];
  if (route.designNote) {
    survivalLines.push(`  Design note: ${route.designNote}`);
  }
  if (Array.isArray(route.designChanges) && route.designChanges.length) {
    survivalLines.push(`  Design changes applied:`);
    for (const change of route.designChanges) {
      survivalLines.push(
        `    - [${change.stage}${change.subsystem ? ` / ${change.subsystem}` : ""}] ${change.label}: ${change.variable} ${change.from} -> ${change.to} (${change.why})`
      );
    }
  }
  if (Array.isArray(route.knownBreaks) && route.knownBreaks.length) {
    survivalLines.push(`  Known breaks: ${route.knownBreaks.join("; ")}`);
  }

  if (route.error) {
    return survivalLines.length ? [`Build route: ${route.error}`, ...survivalLines].join("\n") : `Build route: ${route.error}`;
  }
  const lines: string[] = [
    `Build route for "${route.candidateTitle}"${route.prediction ? " — a computational prediction: nobody has made or tested this, so every figure below is predicted, not observed" : ""}:`,
    ...survivalLines,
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
  const hasDesignChanges = Boolean(route.designChanges?.length);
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
    const groundedLabel = hasDesignChanges ? "Grounded in (measured before design changes)" : "Grounded in";
    lines.push(
      step.grounding.length
        ? `     ${groundedLabel}: ${step.grounding.map((item) => `${item.label} = ${item.value}`).join("; ")}`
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
