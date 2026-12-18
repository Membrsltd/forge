// Wording for the Simulator Lab panel, kept apart from the markup so it can be
// tested on its own.
//
// Copy rule: a number is shown only when a lab produced it and says which run
// it came from. Anything else reads "not measured: <reason>".
import { notMeasured, type SimLabAttempt, type SimLabBudget, type SimLabLabs, type SimLabMeasurement, type SimLabRunState, type SimLabStatus, type SimLabTarget } from "./simlabContract.js";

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
const NOT_FINITE = "not measured: value not a finite number";

const filled = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const hasProvenance = (p: unknown): p is { lab: string; runId: string } =>
  typeof p === "object" && p !== null && filled((p as { lab?: unknown }).lab) && filled((p as { runId?: unknown }).runId);

/** The value part of a measurement line: "117 MPa" or "not measured: <reason>". */
export const formatMeasurementValue = (m: SimLabMeasurement): string => {
  if (typeof m.value === "number" && Number.isFinite(m.value) && hasProvenance(m.provenance)) {
    return `${m.value} ${m.unit}`;
  }
  if (m.value === null && typeof m.provenance === "string" && /^not measured: \S/.test(m.provenance)) {
    return m.provenance;
  }
  // A lab and run, but the number itself is NaN or infinite.
  if (typeof m.value === "number" && hasProvenance(m.provenance)) return NOT_FINITE;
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

/** "≤120": the limit alone, as the compact target row words it. */
export const formatTargetLimit = (t: SimLabTarget): string => `${t.comparator === "<=" ? "≤" : "≥"}${t.value}`;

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
  | { kind: "measured"; value: string; source: string; met: boolean; distance: string; shortBy: number }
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
    shortBy: met ? 0 : short,
  };
};

/** True only when every target has a measured, provenanced value that meets it. */
export const meetsEveryTarget = (attempt: SimLabAttempt, targets: SimLabTarget[]): boolean =>
  targets.length > 0 &&
  targets.every((t) => {
    const r = readTarget(t, attempt);
    return r.kind === "measured" && r.met;
  });

/** One completed round as the panel saw it: what the run had used by then. */
export interface SimLabRound {
  round: number;
  roundsSinceImprovement: number;
  modelCalls: number;
  wallClockMs: number;
}

export interface SeriesPoint {
  round: number;
  /** 0 when met; otherwise how far short, in the target's unit. */
  distance: number;
  text: string;
}

export type TargetSeries =
  | { target: SimLabTarget; points: SeriesPoint[]; notMeasured: null }
  | { target: SimLabTarget; points: []; notMeasured: string };

/**
 * Each target's best-so-far distance over the run: a point for every round
 * in which a kept attempt with a provenanced measurement beat the best so
 * far. A target that never had one is "not measured: <reason>", with no
 * points and no zero.
 */
export const targetSeries = (attempts: SimLabAttempt[], targets: SimLabTarget[]): TargetSeries[] =>
  targets.map((target) => {
    const points: SeriesPoint[] = [];
    let best: number | null = null;
    attempts.forEach((a, i) => {
      if (a.decision !== "kept") return;
      const r = readTarget(target, a);
      if (r.kind !== "measured") return;
      if (best === null || r.shortBy < best) {
        best = r.shortBy;
        points.push({ round: i + 1, distance: r.shortBy, text: `round ${i + 1}: ${r.distance} (${r.source})` });
      }
    });
    if (points.length > 0) return { target, points, notMeasured: null };
    let reason = "not measured: no lab reported it";
    for (let i = attempts.length - 1; i >= 0; i--) {
      const r = readTarget(target, attempts[i]!);
      reason = r.kind === "not-measured" ? r.reason : "not measured: no kept attempt has a measured value yet";
      break;
    }
    return { target, points: [], notMeasured: reason };
  });

/** Rounds since any target's best-so-far distance last improved; all of them if it never has. */
export const roundsSinceImprovement = (attempts: SimLabAttempt[], targets: SimLabTarget[]): number => {
  const last = Math.max(0, ...targetSeries(attempts, targets).flatMap((s) => s.points.map((p) => p.round)));
  return attempts.length - last;
};

/** Adds a round to the history when the status has one more attempt than the history has seen. */
export const recordRound = (
  history: SimLabRound[],
  status: { attempts: SimLabAttempt[]; budget: { used: { modelCalls: number; wallClockMs: number } } },
  targets: SimLabTarget[],
): SimLabRound[] => {
  const round = status.attempts.length;
  const last = history[history.length - 1];
  if (last && last.round === round) return history;
  const entry: SimLabRound = {
    round,
    roundsSinceImprovement: roundsSinceImprovement(status.attempts, targets),
    modelCalls: status.budget.used.modelCalls,
    wallClockMs: status.budget.used.wallClockMs,
  };
  // A history that runs backwards belongs to another run: start again.
  return last && round < last.round ? [entry] : [...history.slice(-49), entry];
};

/** How many rounds without improvement before a climbing run is called spinning. */
export const SPIN_AFTER_ROUNDS = 3;

/**
 * The spinning warning, or null. Only when there are attempts, the last two
 * rounds show rounds-without-improvement climbing to at least
 * SPIN_AFTER_ROUNDS, and cost (model calls or wall-clock used) climbing too.
 */
export const spinningWarning = (history: SimLabRound[], attempts: number): string | null => {
  if (attempts === 0 || history.length < 2) return null;
  const prev = history[history.length - 2]!;
  const last = history[history.length - 1]!;
  if (last.round <= prev.round) return null;
  if (last.roundsSinceImprovement <= prev.roundsSinceImprovement) return null;
  if (last.roundsSinceImprovement < SPIN_AFTER_ROUNDS) return null;
  const calls = last.modelCalls > prev.modelCalls;
  const clock = last.wallClockMs > prev.wallClockMs;
  if (!calls && !clock) return null;
  const climbed = [
    calls ? `model calls ${prev.modelCalls} → ${last.modelCalls}` : null,
    clock ? `wall-clock ${formatDuration(prev.wallClockMs)} → ${formatDuration(last.wallClockMs)}` : null,
  ].filter(Boolean);
  return `This looks like it is spinning: ${last.roundsSinceImprovement} rounds without improvement while cost keeps climbing (${climbed.join(", ")}).`;
};

/** The budget form's fields, as typed. Wall-clock is in whole seconds. */
export type BudgetField = "wallClockS" | "modelCalls" | "maxAttempts";
export type BudgetDraft = Record<BudgetField, string>;
export const EMPTY_BUDGET_DRAFT: BudgetDraft = { wallClockS: "", modelCalls: "", maxAttempts: "" };
export const BUDGET_LABELS: Record<BudgetField, string> = {
  wallClockS: "Wall-clock",
  modelCalls: "Model calls",
  maxAttempts: "Max attempts",
};

/**
 * Checks what was typed. An empty field leaves that limit unchanged; any
 * other value must be a whole number above zero and within the ceiling.
 */
export const validateBudget = (
  draft: BudgetDraft,
  ceiling: SimLabBudget,
):
  | { ok: true; budget: Partial<SimLabBudget> }
  | { ok: false; fieldErrors: Partial<Record<BudgetField, string>>; message: string | null } => {
  const budget: Partial<SimLabBudget> = {};
  const fieldErrors: Partial<Record<BudgetField, string>> = {};
  for (const field of ["wallClockS", "modelCalls", "maxAttempts"] as const) {
    const raw = draft[field].trim();
    if (raw === "") continue;
    const label = BUDGET_LABELS[field];
    const unit = field === "wallClockS" ? " of seconds" : "";
    if (!/^[0-9]+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
      fieldErrors[field] = `${label} must be a whole number${unit} above zero.`;
      continue;
    }
    const n = Number(raw);
    if (n <= 0) {
      fieldErrors[field] = `${label} must be above zero.`;
      continue;
    }
    if (field === "wallClockS") {
      if (n * 1000 > ceiling.wallClockMs) fieldErrors[field] = `${label} must be at most ${formatCap(ceiling.wallClockMs)}.`;
      else budget.wallClockMs = n * 1000;
    } else if (n > ceiling[field]) {
      fieldErrors[field] = `${label} must be at most ${ceiling[field]}.`;
    } else {
      budget[field] = n;
    }
  }
  if (Object.keys(fieldErrors).length > 0) return { ok: false, fieldErrors, message: null };
  if (Object.keys(budget).length === 0) return { ok: false, fieldErrors, message: "Enter at least one new limit." };
  return { ok: true, budget };
};

/** What one screened-out candidate's margin line shows. */
export type MarginView =
  | { logged: true; value: number; unit: string; target: string; predictedBy: string | null }
  | { logged: false; text: `margin not logged: ${string}`; predictedBy: string | null };

const NOT_LOGGED = "margin not logged: ";
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

/**
 * Reads a screen's logged margin without trusting its shape: a margin is
 * logged only when its value is a finite number with a unit and a target.
 * Anything else reads "margin not logged: <reason>", using the source's own
 * note when it is text, and never an empty line.
 */
export const readMargin = (margin: unknown): MarginView => {
  const m = (margin && typeof margin === "object" ? margin : {}) as Record<string, unknown>;
  const predictedBy = nonEmpty(m.predictedBy) ? m.predictedBy.trim() : null;
  if (typeof m.value === "number" && Number.isFinite(m.value) && nonEmpty(m.unit) && nonEmpty(m.target)) {
    return { logged: true, value: m.value, unit: m.unit, target: m.target, predictedBy };
  }
  const note = nonEmpty(m.note) ? m.note.trim() : "";
  const reason = note.startsWith(NOT_LOGGED.trim()) ? note.slice(NOT_LOGGED.trim().length).trim() : note;
  return { logged: false, text: `${NOT_LOGGED}${reason || "no margin recorded"}`, predictedBy };
};

/**
 * A measured value counts only when it came from a lab this run lists as
 * available. A value credited to a lab the run lists as not available, or to
 * a lab it does not list at all, is turned into "not measured: <reason>", so
 * it is never shown, scored or counted.
 */
export const vetMeasurement = (m: SimLabMeasurement, labs: SimLabLabs | undefined): SimLabMeasurement => {
  if (formatMeasurementSource(m) === null) return m;
  const lab = (m.provenance as { lab: string }).lab.trim();
  const named = (l: { id: string; name: string }) => l.id === lab || l.name === lab;
  if (labs?.available?.some(named)) return m;
  const missing = labs?.notAvailable?.find(named);
  return {
    name: m.name,
    unit: m.unit,
    value: null,
    provenance: notMeasured(
      missing
        ? `the ${missing.name} lab is not available this run: ${missing.reason}`
        : `${lab} is not one of the labs available this run`,
    ),
  };
};

/** The status with every attempt's measurements vetted against the run's labs. */
export const vetStatus = (status: SimLabStatus): SimLabStatus => ({
  ...status,
  attempts: status.attempts.map((a) => ({ ...a, measurements: a.measurements.map((m) => vetMeasurement(m, status.labs)) })),
});
