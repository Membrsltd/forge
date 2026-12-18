/*
 * A scripted, in-memory Simulator Lab run for building the renderer before the
 * real one exists. No IPC: it ticks on a timer and plays a fixed script.
 *
 * It keeps the contract's rule about measurements. The values below are mock
 * values, and their run ids say so ("mock-run-…"); where the script has no
 * value -- the cost lab is not available, a mesh did not converge -- the
 * measurement is `not measured: <reason>` with no number, and every distance
 * and archive cell built from it says the same. Screening rejections carry a
 * predicted margin labelled `basis: "predicted"`, never a measurement.
 *
 * Consumers type against "./simlabContract.js"; only the place that creates
 * the source imports this file.
 */
import {
  notMeasured,
  type SimLabArchive,
  type SimLabArchiveCell,
  type SimLabAttempt,
  type SimLabBestSoFar,
  type SimLabBudget,
  type SimLabCaps,
  type SimLabEvent,
  type SimLabInFlightAttempt,
  type SimLabJob,
  type SimLabLabs,
  type SimLabMeasurement,
  type SimLabProgress,
  type SimLabScreeningRejection,
  type SimLabSource,
  type SimLabStatus,
  type SimLabTarget,
  type SimLabTargetDistance,
} from "./simlabContract.js";

export interface MockScheduler {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export interface MockSimLabOptions {
  /** Milliseconds between ticks. Each attempt takes two ticks; a screening, one. */
  tickMs?: number;
  /** Clock, in epoch milliseconds. */
  now?: () => number;
  /** Repeating timer; defaults to setInterval. Tests pass their own. */
  scheduler?: MockScheduler;
  budget?: Partial<SimLabBudget>;
  /** Steps to play instead of the built-in script, e.g. a run that stalls. */
  script?: MockScriptStep[];
}

const MODEL_CALLS_PER_ATTEMPT = 2;
const MODEL_CALLS_PER_SCREENING = 1;
const WALL_CLOCK_USED_UP = "budget: wall-clock time used up";

const TARGETS: SimLabTarget[] = [
  { name: "peak stress", comparator: "<=", value: 120, unit: "MPa" },
  { name: "mass", comparator: "<=", value: 250, unit: "g" },
  { name: "unit cost", comparator: "<=", value: 4, unit: "USD" },
];

const BLOCKERS = TARGETS.map((t) => t.name);
const MECHANISMS = ["rib", "wall thickness", "fillet", "material"];

const LABS: SimLabLabs = {
  available: [
    { id: "fea-static", name: "Static stress (FEA)" },
    { id: "mass-props", name: "Mass properties" },
  ],
  notAvailable: [
    { id: "cost-model", name: "Unit cost", reason: "no supplier quotes configured" },
    { id: "thermal", name: "Thermal", reason: "lab not installed" },
  ],
};

const COST_NOT_MEASURED = notMeasured("cost lab not available: no supplier quotes configured");

const CEILING: SimLabBudget = { wallClockMs: 4 * 60 * 60 * 1000, modelCalls: 2000, maxAttempts: 200 };
const DEFAULT_BUDGET: SimLabBudget = { wallClockMs: 10 * 60 * 1000, modelCalls: 40, maxAttempts: 12 };

type Reading = { stress: number | string; mass: number | string };

/** One step of a mock run: an attempt with its readings, or a screening. */
export type MockScriptStep = ScriptStep;

type ScriptStep =
  | {
      kind: "attempt";
      blocker: string;
      mechanism: string;
      change: string;
      why: string;
      reading: Reading;
      decision: SimLabAttempt["decision"];
      reason: string;
    }
  | { kind: "screen"; rejection: SimLabScreeningRejection };

const SCRIPT: ScriptStep[] = [
  {
    kind: "attempt",
    blocker: "peak stress",
    mechanism: "rib",
    change: "Add two 2 mm ribs under the mounting boss",
    why: "Peak stress sits at the root of the mounting boss",
    reading: { stress: 168, mass: 231 },
    decision: "kept",
    reason: "Peak stress fell and mass stayed under 250 g",
  },
  {
    kind: "attempt",
    blocker: "mass",
    mechanism: "wall thickness",
    change: "Thicken the side wall from 2.0 mm to 2.6 mm",
    why: "Spread the load away from the boss",
    reading: { stress: 142, mass: 268 },
    decision: "rejected",
    reason: "Mass went over the 250 g target",
  },
  {
    kind: "screen",
    rejection: {
      change: "Switch the housing to glass-filled nylon",
      reason: "Predicted to miss the cost target, and the cost lab is not available to check",
      predictedMargin: { target: "unit cost", value: -0.6, unit: "USD", basis: "predicted", predictedBy: "cost screen (rule of thumb)" },
    },
  },
  {
    kind: "attempt",
    blocker: "peak stress",
    mechanism: "fillet",
    change: "Raise the boss fillet radius from 0.5 mm to 1.5 mm",
    why: "The stress peak is at a sharp internal corner",
    reading: { stress: 121, mass: 233 },
    decision: "kept",
    reason: "Peak stress fell to within 1 MPa of the target",
  },
  {
    kind: "attempt",
    blocker: "peak stress",
    mechanism: "fillet",
    change: "Fillet 2.0 mm and taper the ribs",
    why: "Close the last 1 MPa",
    reading: { stress: "mesh did not converge at the tapered rib", mass: 234 },
    decision: "rejected",
    reason: "Peak stress was not measured, so the change cannot be kept",
  },
  {
    kind: "attempt",
    blocker: "peak stress",
    mechanism: "rib",
    change: "Shorten the rib span by 4 mm",
    why: "Move the rib end out of the stress peak",
    reading: { stress: 117, mass: 229 },
    decision: "kept",
    reason: "Peak stress and mass both meet their targets; unit cost is not measured",
  },
  {
    kind: "attempt",
    blocker: "unit cost",
    mechanism: "wall thickness",
    change: "Thin the side wall to 1.8 mm to use less material",
    why: "Less material should lower unit cost",
    reading: { stress: 131, mass: 221 },
    decision: "rejected",
    reason: "Peak stress went back over the target, and unit cost could not be measured to show a saving",
  },
  {
    kind: "screen",
    rejection: {
      change: "Remove one of the two ribs",
      reason: "Predicted to put peak stress back over the target",
      predictedMargin: { target: "peak stress", value: -22, unit: "MPa", basis: "predicted", predictedBy: "stress surrogate model" },
    },
  },
];

const TOOLS = LABS.available.map((l) => l.id);

const measure = (name: string, unit: string, v: number | string, lab: string, runId: string, at: string): SimLabMeasurement =>
  typeof v === "number"
    ? { name, value: v, unit, provenance: { lab, runId, at } }
    : { name, value: null, unit, provenance: notMeasured(v) };

const measurementsFor = (reading: Reading, runNo: number, at: string): SimLabMeasurement[] => [
  measure("peak stress", "MPa", reading.stress, "fea-static", `mock-run-${runNo}-fea`, at),
  measure("mass", "g", reading.mass, "mass-props", `mock-run-${runNo}-mass`, at),
  { name: "unit cost", value: null, unit: "USD", provenance: COST_NOT_MEASURED },
];

const distanceTo = (target: SimLabTarget, m: SimLabMeasurement | undefined): SimLabTargetDistance => {
  if (!m) {
    return { target: target.name, distance: null, unit: target.unit, met: null, provenance: notMeasured("no lab reported it") };
  }
  if (m.value === null) {
    return { target: target.name, distance: null, unit: target.unit, met: null, provenance: m.provenance };
  }
  const short = target.comparator === "<=" ? m.value - target.value : target.value - m.value;
  const distance = Math.max(0, short);
  return { target: target.name, distance, unit: target.unit, met: distance === 0, provenance: m.provenance };
};

const isBudget = (b: SimLabBudget): boolean =>
  (Object.keys(CEILING) as Array<keyof SimLabBudget>).every(
    (k) => Number.isInteger(b[k]) && b[k] > 0 && b[k] <= CEILING[k],
  );

export function createMockSimLabSource(options: MockSimLabOptions = {}): SimLabSource {
  const tickMs = options.tickMs ?? 1500;
  const script = options.script ?? SCRIPT;
  const now = options.now ?? (() => Date.now());
  const scheduler: MockScheduler = options.scheduler ?? {
    set: (fn, ms) => setInterval(fn, ms),
    clear: (h) => clearInterval(h as ReturnType<typeof setInterval>),
  };

  const budget: SimLabBudget = { ...DEFAULT_BUDGET, ...options.budget };
  if (!isBudget(budget)) throw new RangeError("mock Simulator Lab: budget out of range");

  const job: SimLabJob = {
    id: "mock-job-1",
    projectId: "mock-project",
    goal: "Make the bracket housing survive a 1.5 m drop without going over mass or cost",
    targets: TARGETS.map((t) => ({ ...t })),
    budget: { ...budget },
    createdAt: new Date(now()).toISOString(),
  };

  const listeners = new Set<(e: SimLabEvent) => void>();
  const attempts: SimLabAttempt[] = [];
  const placed: Array<{ blocker: string; mechanism: string }> = [];
  const screeningRejections: SimLabScreeningRejection[] = [];
  let state: SimLabStatus["state"] = "idle";
  let stoppedBecause: string | null = null;
  let inFlight: (SimLabInFlightAttempt & { step: Extract<ScriptStep, { kind: "attempt" }> }) | null = null;
  let cursor = 0;
  let modelCalls = 0;
  let elapsedMs = 0;
  let runningSince: number | null = null;
  let timer: unknown = null;

  const elapsed = () => elapsedMs + (runningSince === null ? 0 : now() - runningSince);

  const archive = (): SimLabArchive => {
    const cells: SimLabArchiveCell[] = [];
    for (const blocker of BLOCKERS) {
      for (const column of MECHANISMS) {
        let pick = -1;
        placed.forEach((p, i) => {
          if (p.blocker !== blocker || p.mechanism !== column) return;
          if (pick === -1 || attempts[i]!.decision === "kept") pick = i;
        });
        if (pick === -1) {
          cells.push({ blocker, column, state: "empty" });
          continue;
        }
        const m = attempts[pick]!.measurements.find((x) => x.name === blocker);
        if (m && m.value !== null) {
          cells.push({ blocker, column, state: "measured", attemptIndex: pick });
        } else {
          const reason = m && m.value === null ? m.provenance : notMeasured("no lab reported it");
          cells.push({ blocker, column, state: "not-measured", attemptIndex: pick, reason });
        }
      }
    }
    return { columnAxis: "mechanism", blockers: [...BLOCKERS], columns: [...MECHANISMS], cells };
  };

  const bestSoFar = (): SimLabBestSoFar | null => {
    for (let i = attempts.length - 1; i >= 0; i--) {
      if (attempts[i]!.decision !== "kept") continue;
      const ms = attempts[i]!.measurements;
      return { attemptIndex: i, distances: TARGETS.map((t) => distanceTo(t, ms.find((m) => m.name === t.name))) };
    }
    return null;
  };

  const snapshot = (): SimLabStatus => {
    const grid = archive();
    const best = bestSoFar();
    const progress: SimLabProgress = {
      attemptsTried: attempts.length,
      kept: attempts.filter((a) => a.decision === "kept").length,
      rejected: attempts.filter((a) => a.decision === "rejected").length,
      screenedOut: screeningRejections.length,
      targetsMet: best ? best.distances.filter((d) => d.met === true).length : 0,
      targetsNotMet: best ? best.distances.filter((d) => d.met === false).length : 0,
      targetsNotMeasured: best ? best.distances.filter((d) => d.met === null).length : TARGETS.length,
      archive: {
        measured: grid.cells.filter((c) => c.state === "measured").length,
        notMeasured: grid.cells.filter((c) => c.state === "not-measured").length,
        empty: grid.cells.filter((c) => c.state === "empty").length,
      },
    };
    const flight: SimLabInFlightAttempt | null = inFlight
      ? { index: inFlight.index, change: inFlight.change, why: inFlight.why, tools: [...inFlight.tools], startedAt: inFlight.startedAt }
      : null;
    return structuredClone({
      jobId: job.id,
      state,
      stoppedBecause,
      inFlight: flight,
      elapsedMs: elapsed(),
      attempts,
      budget: {
        limits: budget,
        used: { wallClockMs: elapsed(), modelCalls, attempts: attempts.length + (inFlight ? 1 : 0) },
      },
      bestSoFar: best,
      archive: grid,
      labs: LABS,
      progress,
      screeningRejections,
    });
  };

  const emit = (e: SimLabEvent) => {
    for (const l of [...listeners]) l(e);
  };
  const emitStatus = () => emit({ type: "status", status: snapshot() });

  const startTimer = () => {
    if (timer === null && state === "running" && listeners.size > 0) timer = scheduler.set(tick, tickMs);
  };
  const stopTimer = () => {
    if (timer !== null) scheduler.clear(timer);
    timer = null;
  };

  /** Stops the run's clock, keeping the time it has used. */
  const holdClock = () => {
    if (runningSince !== null) elapsedMs += now() - runningSince;
    runningSince = null;
  };
  /** Starts the clock again, but only while running and someone is watching. */
  const runClock = () => {
    if (runningSince === null && state === "running" && listeners.size > 0) runningSince = now();
  };

  /** An attempt the wall-clock limit cut off: kept on the record as rejected, with nothing measured. */
  const recordCutOff = (flight: NonNullable<typeof inFlight>) => {
    const cutOff = notMeasured("the run hit its wall-clock limit before the lab reported");
    const attempt: SimLabAttempt = {
      change: flight.change,
      why: flight.why,
      tools: [...flight.tools],
      measurements: [
        { name: "peak stress", value: null, unit: "MPa", provenance: cutOff },
        { name: "mass", value: null, unit: "g", provenance: cutOff },
        { name: "unit cost", value: null, unit: "USD", provenance: COST_NOT_MEASURED },
      ],
      decision: "rejected",
      reason: "Stopped by the wall-clock limit before the lab reported; nothing was measured",
    };
    attempts.push(attempt);
    placed.push({ blocker: flight.step.blocker, mechanism: flight.step.mechanism });
    emit({ type: "attempt", index: flight.index, attempt: structuredClone(attempt) });
  };

  const finish = (reason: string) => {
    if (state === "stopped") return;
    holdClock();
    if (inFlight && reason === WALL_CLOCK_USED_UP) recordCutOff(inFlight);
    inFlight = null;
    state = "stopped";
    stoppedBecause = reason;
    stopTimer();
    emit({ type: "stopped", reason });
    emitStatus();
  };

  const overBudget = (nextCalls: number, startsAttempt: boolean): string | null => {
    if (elapsed() >= budget.wallClockMs) return WALL_CLOCK_USED_UP;
    if (startsAttempt && attempts.length >= budget.maxAttempts) return "budget: max attempts reached";
    if (modelCalls + nextCalls > budget.modelCalls) return "budget: model calls used up";
    return null;
  };

  function tick() {
    if (state !== "running") return;
    if (elapsed() >= budget.wallClockMs) return finish(WALL_CLOCK_USED_UP);

    if (inFlight) {
      const { step, index } = inFlight;
      const at = new Date(now()).toISOString();
      const attempt: SimLabAttempt = {
        change: step.change,
        why: step.why,
        tools: [...TOOLS],
        measurements: measurementsFor(step.reading, index + 1, at),
        decision: step.decision,
        reason: step.reason,
      };
      attempts.push(attempt);
      placed.push({ blocker: step.blocker, mechanism: step.mechanism });
      inFlight = null;
      emit({ type: "attempt", index, attempt: structuredClone(attempt) });
      emitStatus();
      return;
    }

    const step = script[cursor];
    if (!step) return finish("no more candidates to try");

    const calls = step.kind === "attempt" ? MODEL_CALLS_PER_ATTEMPT : MODEL_CALLS_PER_SCREENING;
    const blocked = overBudget(calls, step.kind === "attempt");
    if (blocked) return finish(blocked);

    cursor++;
    modelCalls += calls;
    if (step.kind === "screen") {
      screeningRejections.push(structuredClone(step.rejection));
      emit({ type: "screened", rejection: structuredClone(step.rejection) });
    } else {
      inFlight = {
        index: attempts.length,
        change: step.change,
        why: step.why,
        tools: [...TOOLS],
        startedAt: new Date(now()).toISOString(),
        step,
      };
    }
    emitStatus();
  }

  return {
    job,
    mock: true,
    caps: (): SimLabCaps => ({
      canPause: true,
      canResume: true,
      canStop: true,
      canSetBudget: true,
      budgetCeiling: { ...CEILING },
      archiveColumnAxes: ["mechanism"],
    }),
    getStatus: snapshot,
    subscribe(listener) {
      listeners.add(listener);
      listener({ type: "status", status: snapshot() });
      if (state === "idle") {
        state = "running";
        runClock();
        emitStatus();
      }
      runClock();
      startTimer();
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0) return;
        // Nobody is watching: hold the run where it is until someone is.
        stopTimer();
        holdClock();
      };
    },
    pause() {
      if (state !== "running") return;
      holdClock();
      state = "paused";
      stopTimer();
      emitStatus();
    },
    resume() {
      if (state !== "paused") return;
      state = "running";
      runClock();
      startTimer();
      emitStatus();
    },
    stop() {
      finish("stopped by user");
    },
    setBudget(next) {
      if (state === "stopped") return;
      const merged = { ...budget, ...next };
      if (!isBudget(merged)) throw new RangeError("mock Simulator Lab: budget out of range");
      Object.assign(budget, merged);
      Object.assign(job.budget, merged);
      emitStatus();
    },
  };
}
