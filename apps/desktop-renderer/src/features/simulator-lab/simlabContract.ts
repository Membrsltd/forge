/*
 * The Simulator Lab contract, as the renderer sees it.
 *
 * STAND-IN. Member A owns the shared contract, and it does not exist yet.
 * Every consumer, the mock included, imports these names from
 * "./simlabContract.js" only, so this module is the one place to change when
 * A's file lands.
 *
 * A bare `export * from "<A's file>"` here is enough only if A's file exports
 * every name below under the same name and shape. That includes the
 * `notMeasured` function and the renderer-side types beyond the four shared
 * ones (SimLabSource, SimLabEvent, SimLabArchive and the rest). Anything A
 * leaves out or shapes differently has to stay defined here, or be adapted
 * here, next to the re-export.
 *
 * One rule runs through every type here: a number is only ever a measurement
 * when a lab produced it and says so. Anything a lab did not produce carries
 * `not measured: <reason>` instead of a value, and a prediction is labelled
 * as a prediction, never as a measurement.
 */

/** A lab's statement that it did not produce a value, and why. */
export type SimLabNotMeasured = `not measured: ${string}`;

/** Where a measured value came from. */
export interface SimLabProvenance {
  /** The lab that produced the value, e.g. "fea-static". */
  lab: string;
  /** The lab run that produced it. */
  runId: string;
  /** ISO-8601 time the run finished. */
  at: string;
}

/** A value a lab produced. */
export interface SimLabMeasured {
  name: string;
  value: number;
  unit: string;
  provenance: SimLabProvenance;
}

/** A quantity that was asked for and not produced. It has no value. */
export interface SimLabUnmeasured {
  name: string;
  value: null;
  unit: string;
  provenance: SimLabNotMeasured;
}

export type SimLabMeasurement = SimLabMeasured | SimLabUnmeasured;

export type SimLabDecision = "kept" | "rejected";

/** One completed attempt: what changed, why, how it was checked, and the call. */
export interface SimLabAttempt {
  change: string;
  /**
   * The molecule this attempt is about, drawn, when it is about one.
   *
   * An SVG from the chemistry toolkit with the atoms that differ from the
   * parent picked out. Absent for an attempt that is not about a molecule —
   * a change to a cost or a tolerance has no structure to draw — which is why
   * it is optional rather than empty.
   */
  structure?: string;
  why: string;
  /** The labs and tools the attempt ran through. */
  tools: string[];
  measurements: SimLabMeasurement[];
  decision: SimLabDecision;
  reason: string;
}

/** An attempt that has started and not yet been decided. */
export interface SimLabInFlightAttempt {
  /** Position the attempt will take in `SimLabStatus.attempts`. */
  index: number;
  change: string;
  why: string;
  tools: string[];
  /** ISO-8601 time the attempt started. */
  startedAt: string;
}

export interface SimLabTarget {
  name: string;
  comparator: "<=" | ">=";
  value: number;
  unit: string;
}

/** The three limits a run is held to. */
export interface SimLabBudget {
  wallClockMs: number;
  modelCalls: number;
  maxAttempts: number;
}

export interface SimLabBudgetUsed {
  wallClockMs: number;
  modelCalls: number;
  attempts: number;
}

export interface SimLabJob {
  id: string;
  projectId: string;
  goal: string;
  targets: SimLabTarget[];
  budget: SimLabBudget;
  /** ISO-8601. */
  createdAt: string;
}

/** How far the best design is from one target. */
export type SimLabTargetDistance =
  | {
      target: string;
      /** 0 when the target is met; otherwise how far short, in `unit`. */
      distance: number;
      unit: string;
      met: boolean;
      provenance: SimLabProvenance;
    }
  | {
      target: string;
      distance: null;
      unit: string;
      met: null;
      provenance: SimLabNotMeasured;
    };

export interface SimLabBestSoFar {
  /** Index into `SimLabStatus.attempts`. */
  attemptIndex: number;
  distances: SimLabTargetDistance[];
}

export type SimLabArchiveCell =
  | { blocker: string; column: string; state: "measured"; attemptIndex: number }
  | {
      blocker: string;
      column: string;
      state: "not-measured";
      attemptIndex: number;
      reason: SimLabNotMeasured;
    }
  | { blocker: string; column: string; state: "empty" };

/** Blocker (rows) by mechanism or cost band (columns). */
export interface SimLabArchive {
  columnAxis: "mechanism" | "cost-band";
  blockers: string[];
  columns: string[];
  /** One cell per blocker x column, row by row. */
  cells: SimLabArchiveCell[];
}

export interface SimLabLab {
  id: string;
  name: string;
}

export interface SimLabUnavailableLab extends SimLabLab {
  reason: string;
}

export interface SimLabLabs {
  available: SimLabLab[];
  notAvailable: SimLabUnavailableLab[];
}

/** Counts of what the run has done. These are tallies, not measurements. */
export interface SimLabProgress {
  attemptsTried: number;
  kept: number;
  rejected: number;
  screenedOut: number;
  targetsMet: number;
  targetsNotMet: number;
  targetsNotMeasured: number;
  archive: { measured: number; notMeasured: number; empty: number };
}

/** A screen's statement that it logged no margin, and why. */
export type SimLabMarginNotLogged = `margin not logged: ${string}`;

/**
 * A margin a screen or model predicted before any lab ran. Never a
 * measurement. When the screen logged no margin, `value` is null and `note`
 * says why.
 */
export type SimLabPredictedMargin =
  | {
      /** The target or threshold the candidate was judged against. */
      target: string;
      value: number;
      unit: string;
      basis: "predicted";
      /** The screen or model that made the prediction. */
      predictedBy: string;
    }
  | {
      target: string;
      value: null;
      unit: string;
      basis: "predicted";
      predictedBy: string | null;
      note: SimLabMarginNotLogged;
    };

/** A candidate turned away at screening, before it reached a lab. */
export interface SimLabScreeningRejection {
  change: string;
  reason: string;
  predictedMargin: SimLabPredictedMargin;
}

export type SimLabRunState = "idle" | "running" | "paused" | "stopped";

export interface SimLabStatus {
  jobId: string;
  state: SimLabRunState;
  /** Why the run stopped; null while it has not. */
  stoppedBecause: string | null;
  inFlight: SimLabInFlightAttempt | null;
  elapsedMs: number;
  attempts: SimLabAttempt[];
  budget: { limits: SimLabBudget; used: SimLabBudgetUsed };
  bestSoFar: SimLabBestSoFar | null;
  archive: SimLabArchive;
  labs: SimLabLabs;
  progress: SimLabProgress;
  screeningRejections: SimLabScreeningRejection[];
}

/** What a Simulator Lab source can do. */
export interface SimLabCaps {
  canPause: boolean;
  canResume: boolean;
  canStop: boolean;
  canSetBudget: boolean;
  /** The highest value `setBudget` accepts for each limit. */
  budgetCeiling: SimLabBudget;
  archiveColumnAxes: Array<SimLabArchive["columnAxis"]>;
}

export type SimLabEvent =
  | { type: "status"; status: SimLabStatus }
  | { type: "attempt"; index: number; attempt: SimLabAttempt }
  | { type: "screened"; rejection: SimLabScreeningRejection }
  | { type: "stopped"; reason: string };

/** A live Simulator Lab run, as the renderer drives it. */
export interface SimLabSource {
  readonly job: SimLabJob;
  /**
   * True only for the built-in mock, which stands in until the labs' own
   * channels are connected. The panel then says plainly that it is running
   * on a mock source. A source backed by the labs leaves this out.
   */
  readonly mock?: true;
  caps(): SimLabCaps;
  getStatus(): SimLabStatus;
  /** Sends the current status at once, then every event. Returns unsubscribe. */
  subscribe(listener: (event: SimLabEvent) => void): () => void;
  /*
   * The controls may answer at once or later (a source behind IPC). A throw
   * or a rejected promise means the action did not happen.
   */
  pause(): void | Promise<void>;
  resume(): void | Promise<void>;
  stop(): void | Promise<void>;
  setBudget(budget: Partial<SimLabBudget>): void | Promise<void>;
}

/** Builds the marker a quantity carries when no lab produced it. */
export const notMeasured = (reason: string): SimLabNotMeasured => `not measured: ${reason}`;
