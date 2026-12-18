/**
 * The Simulator Lab contract: the one shared description of a Simulator Lab
 * job, its attempts, the simlab:events status payload, its caps and stop
 * reasons, the MAP-Elites archive, per-run metrics and persisted screening
 * rejections, plus the IPC channel names.
 *
 * Types only, no behaviour: like exports/types.ts this file imports nothing,
 * so the main process, the preload bridge and the renderer can all read it
 * without pulling in db.ts or any Node module. The only value here is the
 * invented-compound label, a plain string constant. The channel names are
 * string literal types and nothing else, so importing this file cannot
 * register or wire up a channel.
 *
 * Ids are strings and timestamps are ISO-8601 strings, as in db.ts. Durations
 * are milliseconds.
 */

// ---------------------------------------------------------------------------
// IPC channel names
// ---------------------------------------------------------------------------

/** Start a Simulator Lab job (invoke). Payload: SimLabStartRequest; returns SimLabJob. */
export type SimLabStartChannel = "simlab:start";
/** Pause a running job at its next checkpoint (invoke). Payload: job id; returns SimLabJob. */
export type SimLabPauseChannel = "simlab:pause";
/** Resume a paused job from its checkpoint (invoke). Payload: job id; returns SimLabJob. */
export type SimLabResumeChannel = "simlab:resume";
/** Stop a job for good; it ends with stop reason "user-stop" (invoke). Payload: job id; returns SimLabJob. */
export type SimLabStopChannel = "simlab:stop";
/** Read one job (invoke). Payload: job id; returns SimLabJob | null. */
export type SimLabGetChannel = "simlab:get";
/** List a project's jobs (invoke). Payload: project id; returns SimLabJob[]. */
export type SimLabListChannel = "simlab:list";
/** Main -> renderer push of a running job's progress. Payload: SimLabStatus. */
export type SimLabEventsChannel = "simlab:events";

/**
 * Every Simulator Lab channel name. A type only: no value carries these
 * names and no handler is registered for them here. Never turned into a
 * runtime list to register handlers from; the code that registers a channel
 * writes its name where it registers it.
 */
export type SimLabChannel =
  | SimLabStartChannel
  | SimLabPauseChannel
  | SimLabResumeChannel
  | SimLabStopChannel
  | SimLabGetChannel
  | SimLabListChannel
  | SimLabEventsChannel;

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

/**
 * Every compound the lab invents carries this label, word for word, wherever
 * it is stored or shown. The same wording the candidate tree already uses.
 */
export const PREDICTED_NEVER_MADE = "predicted, never made" as const;
export type PredictedNeverMade = typeof PREDICTED_NEVER_MADE;

/** A compound proposed by an attempt. It has never been synthesised. */
export type SimLabInventedCompound = {
  name: string;
  /** Structure, when the proposing tool gave one. */
  smiles?: string;
  label: PredictedNeverMade;
};

// ---------------------------------------------------------------------------
// Caps, presets, budgets, targets
// ---------------------------------------------------------------------------

/** The limits a job runs under. Reaching any one stops the job. */
export type SimLabCaps = {
  /** Wall-clock budget, in milliseconds. */
  wallClockMs: number;
  /** Most model (LLM) calls the job may make. */
  modelCalls: number;
  /** Most attempts the job may make. */
  maxAttempts: number;
  /** Rounds in a row with no improvement on any target before the job stops. */
  roundsWithoutImprovement: number;
};

/** "overnight" is the long, unattended preset. */
export type SimLabPreset = "quick" | "standard" | "overnight";

/** What a job has spent so far, against its SimLabCaps. */
export type SimLabBudgetsUsed = {
  wallClockMs: number;
  modelCalls: number;
  attempts: number;
  /** Expensive (full) evaluations actually run, after screening. */
  expensiveEvaluations: number;
};

/** A target the job is trying to meet, seeded from the source report. */
export type SimLabTarget = {
  id: string;
  /** The measurement name this target is judged on (SimLabMeasurement.name). */
  metric: string;
  comparator: "<=" | ">=" | "=";
  value: number;
  unit: string;
  /** For "=": how far either side still counts as met. */
  tolerance?: number;
  /** The blocker or finding in the source report this target was seeded from. */
  seededFrom: string;
};

/** How far the best result so far is from one target. 0 means met. */
export type SimLabTargetDistance = {
  targetId: string;
  distance: number;
  unit: string;
  met: boolean;
};

// ---------------------------------------------------------------------------
// Attempts
// ---------------------------------------------------------------------------

/**
 * The labs: the keys of LabResults["ran"] in db.ts, copied here because this
 * file imports nothing. __tests__/fixtures/simlab-measurement-types.ts fails
 * to compile if the two lists drift apart.
 */
export type SimLabLab =
  | "bioactivity"
  | "trials"
  | "targets"
  | "cheminfo"
  | "docking"
  | "circuit"
  | "physics"
  | "fda"
  | "protein"
  | "papers"
  | "market"
  | "unitEconomics"
  | "secEdgar"
  | "github"
  | "worldBank"
  | "math"
  | "engineering"
  | "europePmc"
  | "explorer"
  | "materials";

/**
 * The Simulator Lab's evaluation cascade, cheapest first. "docking" is also a
 * lab above; the union keeps one copy.
 */
export type SimLabCascadeStage =
  | "hard-constraints"
  | "rdkit"
  | "monte-carlo"
  | "cached-online-db"
  | "docking"
  | "surrogate";

/**
 * Anything that can produce a measurement: a lab or a cascade stage. A closed
 * union, so "" or "   " can never name a tool. Used for measurement
 * provenance, attempt and in-flight tools, and labs available or missing.
 */
export type SimLabTool = SimLabLab | SimLabCascadeStage;

/** Splits a string literal into a union of its characters. */
type CharsOf<S extends string, Acc extends string = never> = S extends `${infer C}${infer Rest}`
  ? CharsOf<Rest, Acc | C>
  : Acc;

/**
 * What a not-measured reason may start with: an ASCII letter, a digit, or
 * common punctuation. Never whitespace. Types can only list characters, not
 * exclude them, so a reason starting with any other character (a non-ASCII
 * letter such as "Δ") is rejected too; put a word in front of it.
 */
type ReasonStart = CharsOf<
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789([{<\"'`#-+.?!*/_~%@=&^$:;|>"
>;

/**
 * A not-measured reason: at least one character, starting with a letter,
 * digit or common punctuation, so "" and "   " are not reasons. A reason held
 * in a plain string variable needs to be typed as this, or narrowed with a
 * type guard written where it is built (e.g. a test on its first character),
 * before it can be used.
 */
export type SimLabNotMeasuredReason = `${ReasonStart}${string}`;

/** Provenance written when a value was not measured: "not measured: <reason>". */
export type SimLabNotMeasured = `not measured: ${SimLabNotMeasuredReason}`;

/**
 * Where a measurement came from. Required on every measurement: either the
 * tool that produced the value, or "not measured: <reason>".
 */
export type SimLabProvenance = SimLabTool | SimLabNotMeasured;

/** A number a tool actually produced. The only form that may carry a value. */
export type SimLabMeasuredValue = {
  /**
   * Discriminant: true means a tool ran and returned `value`. Never set to
   * true for a figure that was estimated, assumed, carried over from another
   * attempt or supplied by a model.
   */
  measured: true;
  /**
   * What was measured, in words; targets match on it (SimLabTarget.metric).
   * Never a value or a unit folded into the name.
   */
  name: string;
  /**
   * The figure the tool returned, as returned. Never an estimate, a default,
   * a placeholder or a model's guess, and never null: a quantity with no
   * figure is a SimLabUnmeasuredValue.
   */
  value: number;
  /**
   * The unit `value` is in. Never left empty to avoid saying, and never
   * changed by a conversion that is not recorded.
   */
  unit: string;
  /**
   * The tool that produced `value`. Never the "not measured: <reason>" form:
   * the type is the closed list of tools, so a value cannot sit beside a
   * not-measured provenance.
   */
  provenance: SimLabTool;
};

/**
 * A quantity the attempt needed and no tool produced. It carries a reason and
 * no number, so nothing can be filled in where nothing was measured.
 */
export type SimLabUnmeasuredValue = {
  /**
   * Discriminant: false means no tool produced this quantity. Never used to
   * hide a value that was measured but looked wrong; that is a measured
   * value, reported as it came out.
   */
  measured: false;
  /**
   * What would have been measured, in words, so the gap is named. Never used
   * to carry a guessed figure ("yield stress ~250 MPa") in place of a value.
   */
  name: string;
  /**
   * Why it was not measured, as "not measured: <reason>" (the lab is not
   * installed, the run timed out, an input was missing). Never a tool name,
   * and never an empty or blank reason.
   */
  provenance: SimLabNotMeasured;
  /** Absent: an unmeasured quantity has no value, not even null. */
  value?: never;
  /** Absent: an unmeasured quantity has no unit. */
  unit?: never;
};

/**
 * One measurement: a number with its unit and the tool that produced it, or
 * "not measured: <reason>" and no value. The `measured` flag discriminates;
 * there is no third shape, and a value never sits beside a not-measured
 * provenance.
 */
export type SimLabMeasurement = SimLabMeasuredValue | SimLabUnmeasuredValue;

export type SimLabDecision = "keep" | "reject";

/** One change the lab tried, what it measured, and whether it kept it. */
export type SimLabAttempt = {
  id: string;
  jobId: string;
  /** 1-based order within the job. */
  index: number;
  round: number;
  /** The change made to the design. */
  change: string;
  /** Why this change was expected to help. */
  why: string;
  /** Tools (labs and cascade stages) the attempt ran. */
  tools: SimLabTool[];
  measurements: SimLabMeasurement[];
  decision: SimLabDecision;
  /** Why it was kept or rejected. */
  reason: string;
  /** The archive cell this attempt falls in. */
  cell: SimLabArchiveCellKey;
  /** Compounds the change proposes; each is labelled "predicted, never made". */
  inventedCompounds?: SimLabInventedCompound[];
  startedAt: string;
  finishedAt: string;
};

/** An attempt that has started and not yet finished. */
export type SimLabAttemptInFlight = {
  id: string;
  index: number;
  round: number;
  change: string;
  tools: SimLabTool[];
  startedAt: string;
};

// ---------------------------------------------------------------------------
// Stop reasons
// ---------------------------------------------------------------------------

export type SimLabStopReason =
  | { kind: "all-targets-met" }
  | { kind: "user-stop" }
  | { kind: "no-measurable-progress"; rounds: number }
  | { kind: "wall-clock-budget"; limitMs: number }
  | { kind: "model-call-budget"; limit: number }
  | { kind: "max-attempts"; limit: number }
  | { kind: "cost-climbing-without-improvement"; rounds: number };

export type SimLabStopReasonKind = SimLabStopReason["kind"];

// ---------------------------------------------------------------------------
// MAP-Elites archive
// ---------------------------------------------------------------------------

export type SimLabCostBand = "low" | "medium" | "high";

/** The bins an attempt is filed under. */
export type SimLabArchiveCellKey = {
  /** The blocker the attempt attacked. */
  blocker: string;
  /** The mechanism it used to attack it. */
  mechanism: string;
  costBand: SimLabCostBand;
};

/** One archive cell and the best (elite) attempt in it. */
export type SimLabArchiveCell = SimLabArchiveCellKey & {
  eliteAttemptId: string;
  /** The elite's distance to each target. */
  distances: SimLabTargetDistance[];
  /** Attempts that have landed in this cell. */
  visits: number;
  filledAt: string;
  updatedAt: string;
};

// ---------------------------------------------------------------------------
// Metrics
// ---------------------------------------------------------------------------

/** Best-so-far distances at one moment of the run. */
export type SimLabBestSoFarPoint = {
  elapsedMs: number;
  attempts: number;
  distances: SimLabTargetDistance[];
};

export type SimLabMetrics = {
  attempts: number;
  /** Expensive evaluations the screening step avoided by rejecting early. */
  expensiveEvaluationsSavedByScreening: number;
  archiveCellsFilled: number;
  /** Best-so-far distance per target, over time. */
  bestSoFarHistory: SimLabBestSoFarPoint[];
  roundsSinceLastImprovement: number;
};

// ---------------------------------------------------------------------------
// Screening
// ---------------------------------------------------------------------------

/**
 * A proposed change the surrogate screen rejected before an expensive
 * evaluation ran. Persisted, so the predicted margin and the surrogate's
 * uncertainty can be checked later.
 */
export type SimLabScreeningRejection = {
  id: string;
  jobId: string;
  round: number;
  change: string;
  cell: SimLabArchiveCellKey;
  /** The target the prediction was made against. */
  targetId: string;
  /** Predicted margin to the target; negative means predicted to miss. */
  predictedMargin: number;
  /** The surrogate's uncertainty on that prediction, in the same unit. */
  surrogateUncertainty: number;
  unit: string;
  /** The surrogate model or tool that made the prediction. */
  surrogate: string;
  reason: string;
  rejectedAt: string;
};

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------

export type SimLabJobStatus = "queued" | "running" | "paused" | "stopped" | "failed";

/** Where a job came from: the analysis job and report it was started on. */
export type SimLabJobSource = {
  jobId: string;
  reportId: string;
};

/** Enough saved state to resume a paused or interrupted job. */
export type SimLabCheckpoint = {
  savedAt: string;
  round: number;
  /** Index of the last attempt that finished before the checkpoint. */
  lastAttemptIndex: number;
  archive: SimLabArchiveCell[];
  bestSoFar: SimLabBestSoFar;
  budgetsUsed: SimLabBudgetsUsed;
  /** Attempts that had started but not finished; they are rerun on resume. */
  pendingAttemptIds: string[];
};

export type SimLabBestSoFar = {
  /** null until an attempt has been kept. */
  attemptId: string | null;
  distances: SimLabTargetDistance[];
};

export type SimLabJob = {
  id: string;
  projectId: string;
  source: SimLabJobSource;
  status: SimLabJobStatus;
  preset: SimLabPreset;
  caps: SimLabCaps;
  /** Targets seeded from the source report. */
  targets: SimLabTarget[];
  budgetsUsed: SimLabBudgetsUsed;
  metrics: SimLabMetrics;
  /** null before the first checkpoint is written. */
  checkpoint: SimLabCheckpoint | null;
  /** Set once status is "stopped". */
  stopReason: SimLabStopReason | null;
  /** Set once status is "failed". */
  error?: string;
  createdAt: string;
  updatedAt: string;
};

/** Payload of simlab:start. Caps left out come from the preset. */
export type SimLabStartRequest = {
  projectId: string;
  source: SimLabJobSource;
  preset: SimLabPreset;
  caps?: Partial<SimLabCaps>;
};

// ---------------------------------------------------------------------------
// Status (simlab:events payload)
// ---------------------------------------------------------------------------

/** A lab the job wanted and could not use, and why. */
export type SimLabMissingLab = {
  lab: SimLabTool;
  reason: string;
};

export type SimLabStatus = {
  jobId: string;
  projectId: string;
  status: SimLabJobStatus;
  /** The attempt most recently started, or null between attempts. */
  attemptInFlight: SimLabAttemptInFlight | null;
  /** Every attempt currently running. */
  runningAttempts: SimLabAttemptInFlight[];
  /** Best so far, with its distance to each target. */
  bestSoFar: SimLabBestSoFar;
  labsAvailable: SimLabTool[];
  labsMissing: SimLabMissingLab[];
  elapsedMs: number;
  /** Attempts finished so far. */
  attempts: number;
  budgetUsed: SimLabBudgetsUsed;
  caps: SimLabCaps;
  /** Set once the job has stopped. */
  stopReason: SimLabStopReason | null;
};
