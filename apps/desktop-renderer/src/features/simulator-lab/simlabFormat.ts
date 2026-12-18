// Wording for the Simulator Lab panel, kept apart from the markup so it can be
// tested on its own.
//
// Copy rule: a number is shown only when a lab produced it and says which run
// it came from. Anything else reads "not measured: <reason>".
import type { SimLabMeasurement, SimLabRunState } from "./simlabContract.js";

/** "0 s", "45 s", "3 min 20 s", "1 h 5 min". */
export const formatDuration = (ms: number): string => {
  const total = Math.max(0, Math.floor(ms / 1000));
  if (total < 60) return `${total} s`;
  const h = Math.floor(total / 3600);
  const min = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return min > 0 ? `${h} h ${min} min` : `${h} h`;
  return s > 0 ? `${min} min ${s} s` : `${min} min`;
};

const NO_PROVENANCE = "not measured: no provenance recorded";

const hasProvenance = (p: unknown): p is { lab: string; runId: string } =>
  typeof p === "object" &&
  p !== null &&
  typeof (p as { lab?: unknown }).lab === "string" &&
  typeof (p as { runId?: unknown }).runId === "string";

/** The value part of a measurement line: "117 MPa" or "not measured: <reason>". */
export const formatMeasurementValue = (m: SimLabMeasurement): string => {
  if (typeof m.value === "number" && Number.isFinite(m.value) && hasProvenance(m.provenance)) {
    return `${m.value} ${m.unit}`;
  }
  if (m.value === null && typeof m.provenance === "string" && /^not measured: \S/.test(m.provenance)) {
    return m.provenance;
  }
  return NO_PROVENANCE;
};

/** Where a measured value came from, or null when it is not a measurement. */
export const formatMeasurementSource = (m: SimLabMeasurement): string | null =>
  typeof m.value === "number" && Number.isFinite(m.value) && hasProvenance(m.provenance)
    ? `${m.provenance.lab}, run ${m.provenance.runId}`
    : null;

export const formatRunState = (state: SimLabRunState, stoppedBecause: string | null): string => {
  switch (state) {
    case "idle":
      return "Not started";
    case "running":
      return "Running";
    case "paused":
      return "Paused";
    case "stopped":
      return `Run ended: ${stoppedBecause ?? "no reason given"}`;
  }
};
