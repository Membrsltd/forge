/**
 * Saving and reading back a Simulator Lab job.
 *
 * No new table and no migration: a lab job is stored in the existing
 * `experiments` table (schema version 11), which already has a project, an
 * analysis job, a JSON column and timestamps -- the same shape a lab job
 * needs. Rows are told apart by a `kind` field inside the JSON, so the two
 * never mix: listExperiments in db.ts ignores anything that is not an
 * experiment, and this module reads only rows of kind "simlab-job".
 *
 * The payload is A's SimLabJob and SimLabAttempt from simlab/types.ts,
 * written as they are. That matters for the figures: a measured value keeps
 * its unit and the lab that produced it, and an unmeasured one keeps its
 * "not measured: <reason>" text word for word, so nothing turns into a zero
 * or loses its reason across a restart. Every measurement is checked on the
 * way in and on the way out with validateMeasurement (simlab-honesty.ts), so
 * a row that has been tampered with cannot come back as a bare number.
 *
 * No IPC channel is added here.
 */
import type Database from "better-sqlite3";
import { validateMeasurement } from "./simlab-honesty.js";
import type { SimLabAttempt, SimLabJob } from "../simlab/types.js";

/** The `kind` that marks an experiments row as a Simulator Lab job. */
export const SIMLAB_ROW_KIND = "simlab-job";

/** One stored lab job: the job itself and every attempt made so far. */
export type SimLabStoredJob = {
  job: SimLabJob;
  /** Oldest first, as the job records them. */
  attempts: SimLabAttempt[];
};

type SimLabRowPayload = { kind: typeof SIMLAB_ROW_KIND; job: SimLabJob; attempts: SimLabAttempt[] };

/** True when an experiments row's JSON holds a lab job rather than an experiment. */
export const isSimLabRow = (dataJson: string): boolean => {
  try {
    return (JSON.parse(dataJson) as { kind?: unknown })?.kind === SIMLAB_ROW_KIND;
  } catch {
    return false;
  }
};

/** Checks every measurement of every attempt, naming where a bad one sits. */
const checkAttempts = (attempts: readonly SimLabAttempt[], where: string): SimLabAttempt[] =>
  attempts.map((attempt, i) => ({
    ...attempt,
    measurements: attempt.measurements.map((m, j) => validateMeasurement(m, `${where} attempt[${i}].measurements[${j}]`)),
  }));

/**
 * Writes a lab job and its attempts, replacing what was there for that id.
 * The row's project and analysis job come from the job itself, so a deleted
 * project takes its lab jobs with it, as the table's foreign keys already do.
 */
export const saveSimLabJob = (db: Database.Database, stored: SimLabStoredJob): SimLabStoredJob => {
  const attempts = checkAttempts(stored.attempts, "saving");
  const payload: SimLabRowPayload = { kind: SIMLAB_ROW_KIND, job: stored.job, attempts };
  const existing = db
    .prepare("SELECT created_at FROM experiments WHERE id = ? AND project_id = ?")
    .get(stored.job.id, stored.job.projectId) as { created_at: string } | undefined;
  const createdAt = existing?.created_at ?? stored.job.createdAt;
  db.prepare(
    `INSERT INTO experiments (id, project_id, job_id, data_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       data_json = excluded.data_json,
       updated_at = excluded.updated_at`
  ).run(stored.job.id, stored.job.projectId, stored.job.source.jobId, JSON.stringify(payload), createdAt, stored.job.updatedAt);
  return { job: stored.job, attempts };
};

/** One lab job by id, or null when the project has no such job. */
export const getSimLabJob = (db: Database.Database, projectId: string, jobId: string): SimLabStoredJob | null => {
  if (!projectId || !jobId) return null;
  const row = db
    .prepare("SELECT data_json FROM experiments WHERE id = ? AND project_id = ?")
    .get(jobId, projectId) as { data_json: string } | undefined;
  if (!row || !isSimLabRow(row.data_json)) return null;
  const payload = JSON.parse(row.data_json) as SimLabRowPayload;
  return { job: payload.job, attempts: checkAttempts(payload.attempts ?? [], "reading") };
};

/** Every lab job of a project, newest first, experiments left out. */
export const listSimLabJobs = (db: Database.Database, projectId: string): SimLabStoredJob[] => {
  if (!projectId) return [];
  const rows = db
    .prepare("SELECT data_json FROM experiments WHERE project_id = ? ORDER BY updated_at DESC")
    .all(projectId) as { data_json: string }[];
  return rows
    .filter((row) => isSimLabRow(row.data_json))
    .map((row) => {
      const payload = JSON.parse(row.data_json) as SimLabRowPayload;
      return { job: payload.job, attempts: checkAttempts(payload.attempts ?? [], "reading") };
    });
};
