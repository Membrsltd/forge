/*
 * Compile-time cases for simlab/types.ts. Not a test suite: it is compiled by
 * `npm run typecheck:main` (src/**) and by simlab-types.test.ts, and both fail
 * if any line marked @ts-expect-error compiles, because TypeScript then
 * reports the directive as unused (TS2578).
 *
 * The rules under test:
 * - a measurement either names the tool that produced its value, or says
 *   "not measured: <reason>" with a real reason and no value, never both;
 * - the channel names exist only as types, never as runtime values.
 *
 * Each rejected case sits on one line where the error is reported on the
 * declaration, because TypeScript reports a union mismatch there rather than
 * on the offending property.
 */
import type { LabResults } from "../../db.js";
import type {
  SimLabCascadeStage,
  SimLabChannel,
  SimLabLab,
  SimLabMeasurement,
  SimLabTool,
} from "../../simlab/types.js";
import * as simlab from "../../simlab/types.js";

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
  provenance: "not measured: docking lab not installed",
};

export const allChannels: SimLabChannel[] = [
  "simlab:start",
  "simlab:pause",
  "simlab:resume",
  "simlab:stop",
  "simlab:get",
  "simlab:list",
  "simlab:events",
];

// --- Rejected: provenance. ---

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

// @ts-expect-error "not measured" without ": <reason>" is not the required form
export const bareNotMeasured: SimLabMeasurement = { measured: false, name: "binding affinity", provenance: "not measured" };

// @ts-expect-error "not measured: " gives no reason
export const notMeasuredNoReason: SimLabMeasurement = { measured: false, name: "binding affinity", provenance: "not measured: " };

// --- Rejected: a value beside a not-measured provenance (the fabricated number). ---

// @ts-expect-error a number cannot be marked as not measured
export const numberMarkedNotMeasured: SimLabMeasurement = { measured: true, name: "peak temperature", value: 61.2, unit: "C", provenance: "not measured: lab down" };

// @ts-expect-error an unmeasured quantity cannot carry a value
export const unmeasuredWithValue: SimLabMeasurement = { measured: false, name: "binding affinity", value: 7.1, provenance: "not measured: docking lab not installed" };

// @ts-expect-error null is not the unmeasured form; an unmeasured quantity has no value at all
export const unmeasuredNullValue: SimLabMeasurement = { measured: false, name: "binding affinity", value: null, provenance: "not measured: docking lab not installed" };

// @ts-expect-error a measured value must be a number, never null
export const measuredNullValue: SimLabMeasurement = { measured: true, name: "peak temperature", value: null, unit: "C", provenance: "physics" };

// @ts-expect-error the measured flag is required, so a value cannot hide behind a missing discriminant
export const noFlag: SimLabMeasurement = { name: "peak temperature", value: 61.2, unit: "C", provenance: "physics" };

// @ts-expect-error a measured value needs a unit and a provenance
export const unsourced: SimLabMeasurement = { measured: true, name: "peak temperature", value: 61.2 };

// @ts-expect-error there is no separate notMeasured field; the reason lives in provenance
export const separateField: SimLabMeasurement = { measured: false, name: "binding affinity", notMeasured: "not measured: x" };

// @ts-expect-error an unmeasured quantity has no unit
export const unmeasuredUnit: SimLabMeasurement = { measured: false, name: "binding affinity", unit: "kcal/mol", provenance: "not measured: docking lab not installed" };

// --- Rejected: channels exist only as types. ---

// @ts-expect-error only the seven simlab channels exist
export const badChannel: SimLabChannel = "simlab:delete";

// @ts-expect-error no runtime constant is exported for a channel
export const startConst = simlab.SIMLAB_START;

// @ts-expect-error no runtime channel table is exported
export const channelTable = simlab.SIMLAB_CHANNELS;
