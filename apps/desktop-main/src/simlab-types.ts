/**
 * The shared Simulator Lab types: the one contract the main process, the
 * preload bridge and the renderer agree on for a Simulator Lab job.
 *
 * Types only. Nothing here registers an IPC handler, opens a channel or runs
 * a lab: the channel names below are string literal types, not values, so
 * importing this file cannot wire anything up by accident.
 *
 * The capability probe is not redefined here. `SimLabCaps` carries the
 * `LabCapabilities` that `probeLabs` in labs/lab-runner.ts already returns,
 * so there is one answer to "what can this machine run", not two.
 */
import type { LabCapabilities } from "./labs/lab-runner.js";

/**
 * A number a lab actually produced. The only shape that may carry a value.
 */
export type SimLabMeasured = {
  /** Discriminant: this measurement came out of a run. */
  measured: true;
  /** What was measured, in words. Never a value or a unit smuggled into the name. */
  name: string;
  /**
   * The figure the lab returned, as returned. Never an estimate, a default,
   * a model's guess or a figure carried over from another attempt.
   */
  value: number;
  /**
   * The unit `value` is in ("K", "MPa", "%", "1" for dimensionless). Never
   * left empty to dodge saying, and never converted without saying so.
   */
  unit: string;
  /**
   * Where `value` came from: the lab and run that produced it, so a reader
   * can go and find it. Never a citation that was not opened, and never
   * "computed" on its own.
   */
  provenance: string;
  /** Absent: a measured value has no reason for not being measured. */
  notMeasured?: never;
};

/**
 * A quantity the attempt needed but no lab produced. It carries a reason and
 * nothing else, so a number cannot be filled in where none was measured.
 */
export type SimLabNotMeasured = {
  /** Discriminant: nothing ran that produced this. */
  measured: false;
  /** What would have been measured, in words. */
  name: string;
  /**
   * Why it was not measured, in the fixed form "not measured: <reason>"
   * (the lab is not installed, the run timed out, the input was missing).
   * Never empty after the colon, and never a placeholder for a number.
   */
  notMeasured: `not measured: ${string}`;
  /** Absent: an unmeasured quantity has no value. */
  value?: never;
  /** Absent: an unmeasured quantity has no unit. */
  unit?: never;
  /** Absent: an unmeasured quantity has no source to name. */
  provenance?: never;
};

/**
 * One quantity an attempt reports: either measured with a value, unit and
 * provenance, or not measured with a reason. Never both, never neither; the
 * type does not allow a value without provenance or alongside a reason.
 */
export type SimLabMeasurement = SimLabMeasured | SimLabNotMeasured;

/**
 * What the lab did with an attempt once its measurements were in. "keep"
 * means it became the new baseline, "revert" means it was undone,
 * "inconclusive" means the measurements could not decide either way.
 */
export type SimLabDecision = "keep" | "revert" | "inconclusive";

/**
 * One step of a Simulator Lab job: a single change, tried and measured.
 */
export type SimLabAttempt = {
  /**
   * The one change this attempt made, stated so it could be made again.
   * Never a summary of several changes, and never the outcome.
   */
  change: string;
  /**
   * Why this change was tried, as reasoned before it ran. Never written
   * after the fact to fit the result.
   */
  why: string;
  /**
   * The labs and tools the attempt actually ran, by name. Never a tool that
   * was only planned, or one that failed to start.
   */
  tools: string[];
  /**
   * Every quantity the attempt reports, measured or not. Never a number
   * that did not come from a run listed in `tools`.
   */
  measurements: SimLabMeasurement[];
  /** What was done with the change. Never decided on anything but `measurements`. */
  decision: SimLabDecision;
  /**
   * Why `decision` was taken, citing the measurements it rests on. Never a
   * reason that leans on a quantity marked not measured.
   */
  reason: string;
};

/**
 * Where a job is in its life. "idle" has not started, "running" and
 * "paused" are live, "stopped" was ended by the user, "done" ran to the end
 * of its budget or goal, "failed" ended on an error.
 * Never used as a verdict on the idea: a "done" job may have found nothing.
 */
export type SimLabStatus = "idle" | "running" | "paused" | "stopped" | "done" | "failed";

/**
 * One Simulator Lab job: a goal and the attempts made toward it.
 */
export type SimLabJob = {
  /** Opaque id for the job. Never parsed for meaning and never reused. */
  id: string;
  /**
   * What the job is trying to achieve, in the user's words. Never rewritten
   * by the lab to match what it managed to do.
   */
  goal: string;
  /** Where the job is now. Never inferred from `attempts`. */
  status: SimLabStatus;
  /** Every attempt so far, oldest first. Never pruned of the ones that failed. */
  attempts: SimLabAttempt[];
  /** When the job was created, ISO 8601. Never used as an id. */
  createdAt: string;
  /** When the job last changed, ISO 8601. Never used to order attempts. */
  updatedAt: string;
  /**
   * Why the job failed, present only when `status` is "failed". Never set
   * for a job that is merely done without a result.
   */
  error?: string;
};

/**
 * What this machine can run for the Simulator Lab, as probed.
 */
export type SimLabCaps = {
  /**
   * The probe result from `probeLabs`, unaltered. Never filled in by hand,
   * and never taken as proof a given run will succeed.
   */
  labs: LabCapabilities;
  /**
   * When the probe ran, ISO 8601. Never treated as current after the user
   * changes the Python path or installs a lab.
   */
  probedAt: string;
};

/**
 * The Simulator Lab IPC channel names. String literal types only: no handler
 * is registered and no value is exported, so nothing listens on these yet.
 * Never used as a runtime list to register handlers from.
 */
export type SimLabChannel =
  | "simlab:start"
  | "simlab:pause"
  | "simlab:resume"
  | "simlab:stop"
  | "simlab:get"
  | "simlab:list"
  | "simlab:events";
