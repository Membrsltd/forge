/*
 * Compile-time cases for SimLabMeasurement's provenance. Not a test suite:
 * it is compiled by `npm run typecheck:main` (src/**) and by
 * simlab-types.test.ts, and both fail if any line marked @ts-expect-error
 * compiles, because TypeScript then reports the directive as unused (TS2578).
 *
 * The rule under test: a measurement cannot be recorded without saying which
 * tool produced it, or saying "not measured: <reason>" with a real reason and
 * no value.
 */
import type { LabResults } from "../../db.js";
import type {
  SimLabAttemptInFlight,
  SimLabCascadeStage,
  SimLabLab,
  SimLabMeasurement,
  SimLabMissingLab,
  SimLabTool,
} from "../../simlab/types.js";

// --- SimLabLab is exactly the labs db.ts records as run; SimLabTool adds the cascade. ---

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
export const labsMatchDb: Equal<SimLabLab, keyof LabResults["ran"]> = true;
export const toolIsLabOrStage: Equal<SimLabTool, SimLabLab | SimLabCascadeStage> = true;
export const cascadeStages: Equal<
  SimLabCascadeStage,
  "hard-constraints" | "rdkit" | "monte-carlo" | "cached-online-db" | "docking" | "surrogate"
> = true;

// --- Accepted: a tool measured it, or it was not measured and says why. ---

export const measuredByTool: SimLabMeasurement = {
  measured: true,
  name: "peak temperature",
  value: 61.2,
  unit: "C",
  provenance: "physics",
};

export const notMeasured: SimLabMeasurement = {
  measured: false,
  name: "binding affinity",
  value: null,
  unit: "kcal/mol",
  provenance: "not measured: docking lab not installed",
};

// --- Accepted: a reason may start with a digit or common punctuation. ---

export const reasonStartsWithDigit: SimLabMeasurement = {
  measured: false,
  name: "yield",
  value: null,
  unit: "%",
  provenance: "not measured: 3 retries of the rdkit stage failed",
};

export const reasonStartsWithBracket: SimLabMeasurement = {
  measured: false,
  name: "binding affinity",
  value: null,
  unit: "kcal/mol",
  provenance: "not measured: (timeout after 30 s)",
};

export const reasonStartsWithQuote: SimLabMeasurement = {
  measured: false,
  name: "binding affinity",
  value: null,
  unit: "kcal/mol",
  provenance: 'not measured: "docking" lab not installed',
};

// --- Accepted: cascade stages name tools everywhere a lab can. ---

export const measuredByStage: SimLabMeasurement = {
  measured: true,
  name: "failure probability",
  value: 0.031,
  unit: "",
  provenance: "monte-carlo",
};

export const inFlight: SimLabAttemptInFlight = {
  id: "a1",
  index: 1,
  round: 1,
  change: "swap to 6061-T6",
  tools: ["hard-constraints", "rdkit", "cached-online-db", "surrogate", "physics"],
  startedAt: "2026-12-18T00:00:00.000Z",
};

export const missingStage: SimLabMissingLab = { lab: "docking", reason: "GPU runtime not installed" };

// A tool name read off an attempt can label a measurement with no cast.
export const fromAttemptTool = (tool: SimLabTool, value: number): SimLabMeasurement => ({
  measured: true,
  name: "peak temperature",
  value,
  unit: "C",
  provenance: inFlight.tools[0] ?? tool,
});

// --- Rejected. ---

export const blankProvenance: SimLabMeasurement = {
  measured: true,
  name: "peak temperature",
  value: 61.2,
  unit: "C",
  // @ts-expect-error blank provenance names no tool
  provenance: "",
};

export const whitespaceProvenance: SimLabMeasurement = {
  measured: true,
  name: "peak temperature",
  value: 61.2,
  unit: "C",
  // @ts-expect-error whitespace-only provenance names no tool
  provenance: "   ",
};

export const bareNotMeasured: SimLabMeasurement = {
  measured: false,
  name: "binding affinity",
  value: null,
  unit: "kcal/mol",
  // @ts-expect-error "not measured" without ": <reason>" is not the required form
  provenance: "not measured",
};

export const notMeasuredNoReason: SimLabMeasurement = {
  measured: false,
  name: "binding affinity",
  value: null,
  unit: "kcal/mol",
  // @ts-expect-error "not measured: " gives no reason
  provenance: "not measured: ",
};

// @ts-expect-error a number cannot be marked as not measured
export const numberMarkedNotMeasured: SimLabMeasurement = {
  measured: true,
  name: "peak temperature",
  value: 61.2,
  unit: "C",
  provenance: "not measured: lab down",
};

export const reasonStartsWithSpace: SimLabMeasurement = {
  measured: false,
  name: "binding affinity",
  value: null,
  unit: "kcal/mol",
  // @ts-expect-error a reason starting with whitespace (two spaces after the colon) is rejected
  provenance: "not measured:  lab down",
};

export const unknownTool: SimLabMissingLab = {
  // @ts-expect-error a missing lab must be a known lab or cascade stage
  lab: "phys",
  reason: "typo",
};
