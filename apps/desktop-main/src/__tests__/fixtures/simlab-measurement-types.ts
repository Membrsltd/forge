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
import type { SimLabMeasurement, SimLabTool } from "../../simlab/types.js";

// --- SimLabTool is exactly the labs db.ts records as run. ---

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
export const toolsMatchLabs: Equal<SimLabTool, keyof LabResults["ran"]> = true;

// --- Accepted: a tool measured it, or it was not measured and says why. ---

export const measuredByTool: SimLabMeasurement = {
  name: "peak temperature",
  value: 61.2,
  unit: "C",
  provenance: "physics",
};

export const notMeasured: SimLabMeasurement = {
  name: "binding affinity",
  value: null,
  unit: "kcal/mol",
  provenance: "not measured: docking lab not installed",
};

// --- Rejected. ---

export const blankProvenance: SimLabMeasurement = {
  name: "peak temperature",
  value: 61.2,
  unit: "C",
  // @ts-expect-error blank provenance names no tool
  provenance: "",
};

export const whitespaceProvenance: SimLabMeasurement = {
  name: "peak temperature",
  value: 61.2,
  unit: "C",
  // @ts-expect-error whitespace-only provenance names no tool
  provenance: "   ",
};

export const bareNotMeasured: SimLabMeasurement = {
  name: "binding affinity",
  value: null,
  unit: "kcal/mol",
  // @ts-expect-error "not measured" without ": <reason>" is not the required form
  provenance: "not measured",
};

export const notMeasuredNoReason: SimLabMeasurement = {
  name: "binding affinity",
  value: null,
  unit: "kcal/mol",
  // @ts-expect-error "not measured: " gives no reason
  provenance: "not measured: ",
};

// @ts-expect-error a number cannot be marked as not measured
export const numberMarkedNotMeasured: SimLabMeasurement = {
  name: "peak temperature",
  value: 61.2,
  unit: "C",
  provenance: "not measured: lab down",
};
