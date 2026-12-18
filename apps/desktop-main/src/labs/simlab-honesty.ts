/**
 * The Simulator Lab's honesty rules, enforced in code so no prompt, model or
 * caller can talk its way past them. Built on the shared contract in
 * simlab/types.ts, which this file uses unchanged:
 *
 * 1. The scorer refuses an unmeasured entry ("not measured: <reason>") with
 *    a clear error. It never scores one as zero and never drops one quietly.
 * 2. A measurement with a value must name the tool or database that produced
 *    it (a SimLabTool); anything else is rejected.
 * 3. Every number in a SimLabAttempt carries provenance: the only numbers
 *    allowed are its counters (index, round) and sourced measurement values.
 * 4. Every invented compound keeps the existing label, "predicted, never
 *    made", word for word (PREDICTED_NEVER_MADE in simlab/types.ts).
 * 5. findUnbackedClaims finds wording that says the work was checked outside
 *    the computer, or that the lab found something on its own. The lab does
 *    neither, so no module or copy may say it does; a test runs this over the
 *    labs and simlab sources.
 *
 * Inputs are `unknown` where they may come from JSON or a model's reply,
 * because the type system cannot vouch for those.
 */
import {
  PREDICTED_NEVER_MADE,
  type SimLabAttempt,
  type SimLabInventedCompound,
  type SimLabMeasurement,
  type SimLabNotMeasured,
  type SimLabTarget,
  type SimLabTargetDistance,
  type SimLabTool,
} from "../simlab/types.js";

/** Which rule a value broke. */
export type SimLabHonestyCode =
  | "unmeasured-in-score"
  | "missing-measurement"
  | "ambiguous-measurement"
  | "unit-mismatch"
  | "no-provenance"
  | "invalid-measurement"
  | "unsourced-number"
  | "unlabelled-invention"
  | "invalid-attempt";

/** Thrown when a value breaks one of the honesty rules. `code` says which. */
export class SimLabHonestyError extends Error {
  readonly code: SimLabHonestyCode;
  constructor(code: SimLabHonestyCode, message: string) {
    super(message);
    this.name = "SimLabHonestyError";
    this.code = code;
  }
}

/**
 * The tools and databases a value may name as its provenance: every
 * SimLabTool, at run time. The check below fails to compile if SimLabTool
 * gains a name this list lacks.
 */
export const SIMLAB_TOOLS = [
  "bioactivity",
  "trials",
  "targets",
  "cheminfo",
  "docking",
  "circuit",
  "physics",
  "fda",
  "protein",
  "papers",
  "market",
  "unitEconomics",
  "secEdgar",
  "github",
  "worldBank",
  "math",
  "engineering",
  "europePmc",
  "explorer",
  "materials",
  // The evaluation cascade (A's SimLabCascadeStage): these name a stage that
  // produced a figure, not a lab. "docking" is both and is listed once above.
  "hard-constraints",
  "rdkit",
  "monte-carlo",
  "cached-online-db",
  "surrogate",
] as const satisfies readonly SimLabTool[];

const everyToolListed: [Exclude<SimLabTool, (typeof SIMLAB_TOOLS)[number]>] extends [never] ? true : false = true;
void everyToolListed;

const TOOL_SET: ReadonlySet<string> = new Set(SIMLAB_TOOLS);

/** The runtime form of SimLabNotMeasured: a reason that starts with a letter or digit. */
const NOT_MEASURED = /^not measured: [A-Za-z0-9]/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const describe = (value: unknown): string => {
  if (typeof value === "string") return JSON.stringify(value);
  if (value === undefined) return "none";
  return String(value);
};

// ---------------------------------------------------------------------------
// (2) Validator: a value names its tool or database
// ---------------------------------------------------------------------------

/**
 * Returns `input` as a SimLabMeasurement if it keeps the rules, and throws a
 * SimLabHonestyError if not. `at` names where it sits, for the message.
 */
export const validateMeasurement = (input: unknown, at = "measurement"): SimLabMeasurement => {
  if (!isRecord(input)) throw new SimLabHonestyError("invalid-measurement", `${at} is not a measurement object.`);
  const { measured, name, value, unit, provenance } = input;
  const label = typeof name === "string" && name.trim() ? `"${name}"` : "(unnamed)";

  // Any value at all must name a tool or database, whatever else the entry says.
  if ("value" in input && value !== undefined) {
    if (typeof provenance !== "string" || !TOOL_SET.has(provenance)) {
      if (measured === false) {
        throw new SimLabHonestyError(
          "invalid-measurement",
          `${at} ${label} is marked not measured but carries a value (${describe(value)}). An unmeasured quantity has no value.`
        );
      }
      throw new SimLabHonestyError(
        "no-provenance",
        `${at} ${label} has a value but no provenance naming the tool or database that produced it ` +
          `(provenance: ${describe(provenance)}). Name one of: ${SIMLAB_TOOLS.join(", ")}.`
      );
    }
  }

  if (typeof name !== "string" || !name.trim()) {
    throw new SimLabHonestyError("invalid-measurement", `${at} has no name.`);
  }

  if (measured === true) {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new SimLabHonestyError("invalid-measurement", `${at} ${label} is marked measured but its value is ${describe(value)}, not a finite number.`);
    }
    if (typeof unit !== "string" || !unit.trim()) {
      throw new SimLabHonestyError("invalid-measurement", `${at} ${label} has a value but no unit.`);
    }
    return { measured: true, name, value, unit, provenance: provenance as SimLabTool };
  }

  if (measured === false) {
    if (typeof provenance !== "string" || !NOT_MEASURED.test(provenance)) {
      throw new SimLabHonestyError(
        "invalid-measurement",
        `${at} ${label} is marked not measured, so its provenance must be "not measured: <reason>" with a real reason (got ${describe(provenance)}).`
      );
    }
    if ("unit" in input && unit !== undefined) {
      throw new SimLabHonestyError("invalid-measurement", `${at} ${label} is marked not measured but carries a unit.`);
    }
    return { measured: false, name, provenance: provenance as SimLabNotMeasured };
  }

  throw new SimLabHonestyError("invalid-measurement", `${at} ${label} does not say whether it was measured (measured: true or false).`);
};

// ---------------------------------------------------------------------------
// (1) Scorer: refuses unmeasured entries
// ---------------------------------------------------------------------------

/**
 * How far each target is from being met, from the measurements alone.
 *
 * Refuses, with a SimLabHonestyError, rather than guess:
 * - any unmeasured entry in `measurements`, whether or not a target asks for
 *   it: it is never scored as zero and never dropped;
 * - a target no measurement answers, or more than one does;
 * - a measurement in a different unit from its target (no silent conversion);
 * - any measurement that fails validateMeasurement.
 */
export const scoreMeasurements = (
  measurements: readonly SimLabMeasurement[],
  targets: readonly SimLabTarget[]
): SimLabTargetDistance[] => {
  const checked = measurements.map((m, i) => validateMeasurement(m, `measurements[${i}]`));

  const unmeasured = checked.filter((m) => !m.measured);
  if (unmeasured.length > 0) {
    const list = unmeasured.map((m) => `"${m.name}" (${m.provenance})`).join("; ");
    throw new SimLabHonestyError(
      "unmeasured-in-score",
      `Cannot score: ${list}. An unmeasured value is never scored as zero and never left out; ` +
        `measure it, or score without it explicitly by removing it first and saying why.`
    );
  }

  return targets.map((target) => {
    const matches = checked.filter((m) => m.name === target.metric);
    if (matches.length === 0) {
      throw new SimLabHonestyError(
        "missing-measurement",
        `Cannot score target ${target.id}: no measurement named "${target.metric}". A target with nothing measured is never scored as zero.`
      );
    }
    if (matches.length > 1) {
      throw new SimLabHonestyError(
        "ambiguous-measurement",
        `Cannot score target ${target.id}: ${matches.length} measurements are named "${target.metric}", and none is preferred over the others.`
      );
    }
    const m = matches[0];
    if (!m.measured) throw new SimLabHonestyError("unmeasured-in-score", `Cannot score target ${target.id}: "${m.name}" was not measured.`);
    if (m.unit !== target.unit) {
      throw new SimLabHonestyError(
        "unit-mismatch",
        `Cannot score target ${target.id}: "${m.name}" is in ${m.unit} and the target is in ${target.unit}. Convert explicitly first.`
      );
    }
    let distance: number;
    if (target.comparator === "<=") distance = Math.max(0, m.value - target.value);
    else if (target.comparator === ">=") distance = Math.max(0, target.value - m.value);
    else distance = Math.max(0, Math.abs(m.value - target.value) - (target.tolerance ?? 0));
    return { targetId: target.id, distance, unit: target.unit, met: distance === 0 };
  });
};

// ---------------------------------------------------------------------------
// (4) Invented compounds: "predicted, never made"
// ---------------------------------------------------------------------------

/** An invented compound, labelled "predicted, never made" (PREDICTED_NEVER_MADE). */
export const labelInventedCompound = (compound: { name: string; smiles?: string }): SimLabInventedCompound => ({
  ...compound,
  label: PREDICTED_NEVER_MADE,
});

// ---------------------------------------------------------------------------
// (3) Every number in an attempt carries provenance
// ---------------------------------------------------------------------------

/** The attempt's only numbers that are not figures: its position in the job. */
const COUNTERS = new Set(["index", "round"]);

const findNumbers = (value: unknown, path: string, out: string[]): void => {
  if (typeof value === "number" || typeof value === "bigint") {
    out.push(path);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => findNumbers(item, `${path}[${i}]`, out));
    return;
  }
  if (isRecord(value)) {
    for (const [key, child] of Object.entries(value)) findNumbers(child, path ? `${path}.${key}` : key, out);
  }
};

/**
 * Returns `input` as a SimLabAttempt if every number in it carries
 * provenance, and throws a SimLabHonestyError if not:
 * - each measurement passes validateMeasurement (a value names its tool or
 *   database);
 * - each invented compound is labelled "predicted, never made";
 * - no other number appears anywhere in the attempt, at any depth, apart from
 *   its counters (index, round).
 */
export const validateAttempt = (input: unknown): SimLabAttempt => {
  if (!isRecord(input)) throw new SimLabHonestyError("invalid-attempt", "The attempt is not an object.");
  if (!Array.isArray(input.measurements)) throw new SimLabHonestyError("invalid-attempt", "The attempt has no measurements list.");

  input.measurements.forEach((m, i) => validateMeasurement(m, `measurements[${i}]`));

  if (input.inventedCompounds !== undefined) {
    if (!Array.isArray(input.inventedCompounds)) {
      throw new SimLabHonestyError("invalid-attempt", "inventedCompounds is not a list.");
    }
    input.inventedCompounds.forEach((c, i) => {
      if (!isRecord(c) || c.label !== PREDICTED_NEVER_MADE) {
        const name = isRecord(c) && typeof c.name === "string" ? `"${c.name}"` : "(unnamed)";
        throw new SimLabHonestyError(
          "unlabelled-invention",
          `inventedCompounds[${i}] ${name} must be labelled "predicted, never made" (got ${describe(isRecord(c) ? c.label : c)}).`
        );
      }
    });
  }

  const numbers: string[] = [];
  for (const [key, child] of Object.entries(input)) {
    if (key === "measurements") {
      // A measured value was validated above; nothing else in a measurement may be a number.
      (child as unknown[]).forEach((m, i) => {
        if (!isRecord(m)) return;
        for (const [field, v] of Object.entries(m)) if (field !== "value") findNumbers(v, `measurements[${i}].${field}`, numbers);
      });
      continue;
    }
    if (COUNTERS.has(key) && typeof child === "number") continue;
    findNumbers(child, key, numbers);
  }
  if (numbers.length > 0) {
    throw new SimLabHonestyError(
      "unsourced-number",
      `The attempt has numbers with no provenance at ${numbers.join(", ")}. ` +
        `A figure belongs in measurements, naming the tool or database that produced it.`
    );
  }

  return input as SimLabAttempt;
};

// ---------------------------------------------------------------------------
// (5) No claims of outside checking or of finding things on its own
// ---------------------------------------------------------------------------

/**
 * Wording that claims more than the lab does. Kept as patterns, not phrases,
 * so this file does not itself contain the claims it looks for.
 */
const CLAIM_PATTERNS: RegExp[] = [
  /\bautonomous(?:ly)?\b[^.\n]{0,40}?\bdiscover/i,
  /\bdiscover(?:ed|y|ies|s)?\b[^.\n]{0,40}?\bautonomous(?:ly)?\b/i,
  /\breal[- ]world[- ]validat/i,
  /\bvalidated in the real[- ]world\b/i,
  /\b(?:experimentally|clinically|empirically|lab|wet[- ]lab)[- ]validated\b/i,
  /\bvalidated (?:experimentally|clinically|empirically|in (?:vitro|vivo|the lab|the clinic))\b/i,
  /\bproven in (?:the )?(?:lab|clinic|field|real[- ]world)\b/i,
];

/** A claim is let through only when the same sentence negates it ("does not claim ..."). */
const NEGATION = /\b(?:not|never|no|nor|none|nothing|without|cannot|can't|isn't|aren't|doesn't|don't|won't)\b/i;

/** One line of `source` that claims outside checking or independent finding. */
export type SimLabUnbackedClaim = { line: number; text: string };

/** Every line of `source` that makes such a claim, one entry per line. */
export const findUnbackedClaims = (source: string): SimLabUnbackedClaim[] => {
  const found: SimLabUnbackedClaim[] = [];
  source.split("\n").forEach((text, i) => {
    for (const pattern of CLAIM_PATTERNS) {
      const match = pattern.exec(text);
      if (!match) continue;
      const before = text.slice(0, match.index);
      const sentence = before.slice(Math.max(before.lastIndexOf(". "), before.lastIndexOf("; ")) + 1);
      if (NEGATION.test(sentence)) continue;
      found.push({ line: i + 1, text: text.trim() });
      return;
    }
  });
  return found;
};
