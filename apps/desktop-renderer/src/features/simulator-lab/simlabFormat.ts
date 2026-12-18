// Wording for the Simulator Lab panel, kept apart from the markup so it can be
// tested on its own.
//
// Copy rule: a number is shown only when a lab produced it and says which run
// it came from. Anything else reads "not measured: <reason>".
import type { SimLabAttempt, SimLabMeasurement, SimLabRunState, SimLabTarget } from "./simlabContract.js";

/**
 * "0 s", "45 s", "3 min 20 s", "1 h 5 min". Under an hour it is shown to the
 * second; from an hour up, in hours and minutes.
 *
 * `round` says which way a part-unit goes. Elapsed time rounds down, so it
 * never claims time not yet used. A cap rounds up, so it is never shown lower
 * than it really is: a 1.5 s cap reads "2 s", never "1 s".
 */
export const formatDuration = (ms: number, round: "down" | "up" = "down"): string => {
  const to = round === "up" ? Math.ceil : Math.floor;
  const clamped = Math.max(0, ms);
  const seconds = to(clamped / 1000);
  if (seconds < 3600) {
    if (seconds < 60) return `${seconds} s`;
    const min = Math.floor(seconds / 60);
    const s = seconds % 60;
    return s > 0 ? `${min} min ${s} s` : `${min} min`;
  }
  const minutes = to(clamped / 60000);
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
};

/** A budget cap: rounded up, so it is never shown lower than it is. */
export const formatCap = (ms: number): string => formatDuration(ms, "up");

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
    ? `from ${m.provenance.lab}, run ${m.provenance.runId}`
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

/** "≤ 120 MPa". */
export const formatTargetValue = (t: SimLabTarget): string =>
  `${t.comparator === "<=" ? "≤" : "≥"} ${t.value} ${t.unit}`;

/** Drops float noise from a subtraction: 0.30000000000000004 reads 0.3. */
const tidy = (x: number): number => Number(x.toPrecision(12));

/**
 * How one target stands against an attempt. A distance is worked out only
 * from a measurement that has a provenance and the target's own unit;
 * anything else is "not measured: <reason>" and has no distance at all.
 */
export type TargetReading =
  | { kind: "measured"; value: string; source: string; met: boolean; distance: string }
  | { kind: "not-measured"; reason: string };

export const readTarget = (target: SimLabTarget, attempt: SimLabAttempt): TargetReading => {
  const m = attempt.measurements.find((x) => x.name === target.name);
  if (!m) return { kind: "not-measured", reason: "not measured: no lab reported it" };
  const source = formatMeasurementSource(m);
  if (source === null) return { kind: "not-measured", reason: formatMeasurementValue(m) };
  const value = m.value as number;
  if (m.unit !== target.unit) {
    return { kind: "not-measured", reason: `not measured: in ${m.unit}, but the target is in ${target.unit}` };
  }
  const short = tidy(target.comparator === "<=" ? value - target.value : target.value - value);
  const met = short <= 0;
  return {
    kind: "measured",
    value: formatMeasurementValue(m),
    source,
    met,
    distance: met ? "met" : `short by ${short} ${target.unit}`,
  };
};

/** True only when every target has a measured, provenanced value that meets it. */
export const meetsEveryTarget = (attempt: SimLabAttempt, targets: SimLabTarget[]): boolean =>
  targets.length > 0 &&
  targets.every((t) => {
    const r = readTarget(t, attempt);
    return r.kind === "measured" && r.met;
  });
