import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * Simulator Lab persistence (schema version 14) against a real database file in
 * a temporary user-data directory, opened through createDatabase exactly as the
 * app opens it. Only Electron is replaced, as in db-persistence.test.ts.
 */
let mockUserDataDir = "";
jest.mock("electron", () => ({
  app: { getPath: () => mockUserDataDir },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value, "utf8"),
    decryptString: (value: Buffer) => value.toString("utf8"),
  },
}));

import {
  CURRENT_SCHEMA_VERSION,
  appendSimLabAttempt,
  appendSimLabRejection,
  applyMigrationsForTest,
  completeJob,
  completeSimLabRun,
  createDatabase,
  createJob,
  createProject,
  createSimLabRun,
  deleteProject,
  getSimLabRun,
  listSimLabAttempts,
  listSimLabRejections,
  listSimLabRuns,
  markInterruptedSimLabRunsResumable,
  saveReport,
  saveSimLabCheckpoint,
  updateSimLabStatus,
} from "../db.js";
import type { ReportPayload, SimLabRunRecord, SimLabRunStatus } from "../db.js";
import type {
  SimLabAttempt,
  SimLabCaps,
  SimLabCheckpoint,
  SimLabJob,
  SimLabMetrics,
  SimLabStopReason,
  SimLabTarget,
} from "../simlab/types.js";

const STAGES = ["parse", "evidence", "technical", "scoring"];

const report = (summary: string): ReportPayload =>
  ({ reportVersion: 1, generatedAt: "2026-12-18T10:00:00.000Z", summary }) as unknown as ReportPayload;

const caps: SimLabCaps = {
  wallClockMs: 8 * 60 * 60 * 1000,
  modelCalls: 400,
  maxAttempts: 120,
  roundsWithoutImprovement: 6,
};

const targets: SimLabTarget[] = [
  { id: "t-temp", metric: "peak temperature", comparator: "<=", value: 55, unit: "C", seededFrom: "Overheats under load" },
  { id: "t-mass", metric: "mass", comparator: "<=", value: 1.2, unit: "kg", seededFrom: "Too heavy to wall-mount" },
];

const metrics: SimLabMetrics = {
  attempts: 2,
  expensiveEvaluationsSavedByScreening: 5,
  archiveCellsFilled: 2,
  bestSoFarHistory: [
    {
      elapsedMs: 60_000,
      attempts: 1,
      distances: [
        { targetId: "t-temp", distance: 6.2, unit: "C", met: false },
        { targetId: "t-mass", distance: 0, unit: "kg", met: true },
      ],
    },
    {
      elapsedMs: 120_000,
      attempts: 2,
      distances: [
        { targetId: "t-temp", distance: 1.1, unit: "C", met: false },
        { targetId: "t-mass", distance: 0, unit: "kg", met: true },
      ],
    },
  ],
  roundsSinceLastImprovement: 0,
};

const checkpointFor = (attemptId: string): SimLabCheckpoint => ({
  savedAt: "2026-12-18T10:02:00.000Z",
  round: 2,
  lastAttemptIndex: 2,
  archive: [
    {
      blocker: "Overheats under load",
      mechanism: "conduction path",
      costBand: "low",
      eliteAttemptId: attemptId,
      distances: [{ targetId: "t-temp", distance: 1.1, unit: "C", met: false }],
      visits: 2,
      filledAt: "2026-12-18T10:01:00.000Z",
      updatedAt: "2026-12-18T10:02:00.000Z",
    },
  ],
  bestSoFar: { attemptId, distances: [{ targetId: "t-temp", distance: 1.1, unit: "C", met: false }] },
  budgetsUsed: { wallClockMs: 120_000, modelCalls: 9, attempts: 2, expensiveEvaluations: 2 },
  pendingAttemptIds: ["a-3"],
});

const attemptFor = (runId: string, index: number, round: number, decision: "keep" | "reject"): SimLabAttempt => ({
  id: `a-${index}`,
  jobId: runId,
  index,
  round,
  change: `Swap the bracket to 6061-T6 (variant ${index})`,
  why: "Higher conductivity moves heat to the wall plate",
  tools: ["hard-constraints", "physics", "surrogate"],
  measurements: [
    { measured: true, name: "peak temperature", value: 56.1, unit: "C", provenance: "physics" },
    { measured: false, name: "binding affinity", value: null, unit: "kcal/mol", provenance: "not measured: no compound in this change" },
  ],
  decision,
  reason: decision === "keep" ? "Closer to the temperature target" : "Heavier with no gain",
  cell: { blocker: "Overheats under load", mechanism: "conduction path", costBand: "low" },
  startedAt: "2026-12-18T10:00:30.000Z",
  finishedAt: "2026-12-18T10:01:00.000Z",
});

const columnsOf = (db: Database.Database, table: string) =>
  (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

const foreignKeysOf = (db: Database.Database, table: string) =>
  db.prepare(`PRAGMA foreign_key_list(${table})`).all() as { table: string; from: string; to: string; on_delete: string }[];

/** The leading column of every index on a table. */
const indexedColumnsOf = (db: Database.Database, table: string) =>
  (db.prepare(`PRAGMA index_list(${table})`).all() as { name: string }[]).map(
    (index) => (db.prepare(`PRAGMA index_info(${index.name})`).all() as { name: string }[])[0]?.name
  );

describe("Simulator Lab persistence", () => {
  let root: string;
  const open: Database.Database[] = [];

  const startApp = () => {
    const db = createDatabase();
    open.push(db);
    return db;
  };

  const quit = (db: Database.Database) => {
    db.close();
    open.splice(open.indexOf(db), 1);
  };

  /** A project with a finished analysis job and its report: what a Simulator Lab run starts from. */
  const projectWithReport = (db: Database.Database, name = "Wall heater") => {
    const project = createProject(db, name);
    const job = createJob(db, project.id, STAGES);
    completeJob(db, job.id, "completed");
    const saved = saveReport(db, project.id, job.id, report("Overheats under load"));
    return { project, job, reportId: saved.id };
  };

  const runInput = (from: ReturnType<typeof projectWithReport>) => ({
    projectId: from.project.id,
    source: { jobId: from.job.id, reportId: from.reportId },
    preset: "overnight" as const,
    caps,
    targets,
  });

  const newRun = (db: Database.Database, from: ReturnType<typeof projectWithReport>) =>
    createSimLabRun(db, runInput(from));

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "forge-simlab-db-"));
    mockUserDataDir = path.join(root, "Forge");
  });

  afterEach(() => {
    for (const db of open.splice(0)) if (db.open) db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  describe("migration 14", () => {
    it("is the current schema version", () => {
      expect(CURRENT_SCHEMA_VERSION).toBe(14);
      const db = new Database(":memory:");
      applyMigrationsForTest(db);
      expect(db.pragma("user_version", { simple: true })).toBe(14);
      db.close();
    });

    it("creates simlab_runs and simlab_attempts with the specified columns", () => {
      const db = startApp();
      expect(columnsOf(db, "simlab_runs")).toEqual(
        expect.arrayContaining([
          "id", "project_id", "job_id", "status", "preset", "caps_json", "targets_json",
          "checkpoint_json", "metrics_json", "stop_reason", "started_at", "ended_at",
        ])
      );
      expect(columnsOf(db, "simlab_attempts")).toEqual(
        expect.arrayContaining(["id", "run_id", "round", "attempt_json", "decision", "created_at"])
      );
    });

    it("cascades runs from projects and attempts from runs", () => {
      const db = startApp();
      expect(foreignKeysOf(db, "simlab_runs")).toEqual(
        expect.arrayContaining([expect.objectContaining({ table: "projects", from: "project_id", on_delete: "CASCADE" })])
      );
      expect(foreignKeysOf(db, "simlab_attempts")).toEqual(
        expect.arrayContaining([expect.objectContaining({ table: "simlab_runs", from: "run_id", on_delete: "CASCADE" })])
      );
    });

    it("indexes runs by project and attempts by run", () => {
      const db = startApp();
      expect(indexedColumnsOf(db, "simlab_runs")).toContain("project_id");
      expect(indexedColumnsOf(db, "simlab_attempts")).toContain("run_id");
    });

    it("brings a version-13 database to 14 and keeps what it held", () => {
      fs.mkdirSync(mockUserDataDir, { recursive: true });
      let db = startApp();
      const from = projectWithReport(db);
      // Wind the file back to how a version-13 build left it.
      db.pragma("foreign_keys = OFF");
      db.exec("DROP TABLE simlab_attempts; DROP TABLE simlab_runs;");
      db.pragma("user_version = 13");
      quit(db);

      db = startApp();
      expect(db.pragma("user_version", { simple: true })).toBe(14);
      expect(columnsOf(db, "simlab_runs")).toContain("checkpoint_json");
      expect(newRun(db, from).projectId).toBe(from.project.id);
    });
  });

  describe("runs", () => {
    it("creates a run and reads it back, by id and in its project's list, as a SimLabJob", () => {
      const db = startApp();
      const from = projectWithReport(db);
      const run = newRun(db, from);

      expect(run).toMatchObject({
        projectId: from.project.id,
        source: { jobId: from.job.id, reportId: from.reportId },
        status: "queued",
        preset: "overnight",
        caps,
        targets,
        budgetsUsed: { wallClockMs: 0, modelCalls: 0, attempts: 0, expensiveEvaluations: 0 },
        metrics: {
          attempts: 0,
          expensiveEvaluationsSavedByScreening: 0,
          archiveCellsFilled: 0,
          bestSoFarHistory: [],
          roundsSinceLastImprovement: 0,
        },
        checkpoint: null,
        stopReason: null,
        endedAt: null,
      });
      expect(getSimLabRun(db, run.id)).toEqual(run);
      expect(listSimLabRuns(db, from.project.id)).toEqual([run]);

      // A stored run is a SimLabJob apart from its widened status and endedAt.
      const { status: _status, endedAt: _endedAt, ...rest } = run;
      const asJob: Omit<SimLabJob, "status"> = rest;
      expect(asJob.id).toBe(run.id);
    });

    it("returns null for a run that does not exist, and an empty list for a project with none", () => {
      const db = startApp();
      const from = projectWithReport(db);
      expect(getSimLabRun(db, "no-such-run")).toBeNull();
      expect(listSimLabRuns(db, from.project.id)).toEqual([]);
    });

    it("lists a project's runs newest first and only that project's", () => {
      jest.useFakeTimers({ now: new Date("2026-12-18T09:00:00.000Z") });
      try {
        const db = startApp();
        const from = projectWithReport(db);
        const other = projectWithReport(db, "Other");
        const first = newRun(db, from);
        jest.setSystemTime(new Date("2026-12-18T09:05:00.000Z"));
        const second = newRun(db, from);
        newRun(db, other);
        expect(listSimLabRuns(db, from.project.id).map((r) => r.id)).toEqual([second.id, first.id]);
      } finally {
        jest.useRealTimers();
      }
    });

    it("updates a run's status and keeps it", () => {
      const db = startApp();
      const run = newRun(db, projectWithReport(db));
      for (const status of ["running", "paused", "running"] as SimLabRunStatus[]) {
        expect(updateSimLabStatus(db, run.id, status).status).toBe(status);
        expect(getSimLabRun(db, run.id)?.status).toBe(status);
      }
    });

    it("saves a checkpoint with the run's metrics and budgets used, replacing the last one", () => {
      const db = startApp();
      const run = newRun(db, projectWithReport(db));
      saveSimLabCheckpoint(db, run.id, { ...checkpointFor("a-1"), round: 1 }, { ...metrics, attempts: 1 });
      const saved = saveSimLabCheckpoint(db, run.id, checkpointFor("a-2"), metrics);

      expect(saved.checkpoint).toEqual(checkpointFor("a-2"));
      expect(saved.metrics).toEqual(metrics);
      expect(saved.budgetsUsed).toEqual(checkpointFor("a-2").budgetsUsed);
      expect(getSimLabRun(db, run.id)).toEqual(saved);
    });

    it("completes a run with its stop reason, or fails it with its error, and records when it ended", () => {
      const db = startApp();
      const from = projectWithReport(db);
      const stopReason: SimLabStopReason = { kind: "no-measurable-progress", rounds: 6 };

      const done = completeSimLabRun(db, newRun(db, from).id, { stopReason });
      expect(done).toMatchObject({ status: "completed", stopReason });
      expect(done.endedAt).not.toBeNull();
      expect(getSimLabRun(db, done.id)).toEqual(done);

      const failed = completeSimLabRun(db, newRun(db, from).id, { error: "Physics lab crashed" });
      expect(failed).toMatchObject({ status: "failed", error: "Physics lab crashed", stopReason: null });
      expect(failed.endedAt).not.toBeNull();
      expect(getSimLabRun(db, failed.id)).toEqual(failed);
    });

    it("refuses changes to a run that does not exist", () => {
      const db = startApp();
      expect(() => updateSimLabStatus(db, "no-such-run", "running")).toThrow(/not found/i);
      expect(() => saveSimLabCheckpoint(db, "no-such-run", checkpointFor("a-1"), metrics)).toThrow(/not found/i);
      expect(() => completeSimLabRun(db, "no-such-run", { stopReason: { kind: "user-stop" } })).toThrow(/not found/i);
    });
  });

  describe("attempts", () => {
    it("appends attempts and lists them back in order, whole", () => {
      const db = startApp();
      const run = newRun(db, projectWithReport(db));
      const attempts = [attemptFor(run.id, 1, 1, "keep"), attemptFor(run.id, 2, 1, "reject"), attemptFor(run.id, 3, 2, "keep")];
      for (const attempt of attempts) appendSimLabAttempt(db, attempt);

      expect(listSimLabAttempts(db, run.id)).toEqual(attempts);
      const row = db
        .prepare("SELECT run_id, round, decision FROM simlab_attempts WHERE id = ?")
        .get("a-2") as { run_id: string; round: number; decision: string };
      expect(row).toEqual({ run_id: run.id, round: 1, decision: "reject" });
    });

    it("keeps each run's attempts apart", () => {
      const db = startApp();
      const from = projectWithReport(db);
      const one = newRun(db, from);
      const two = newRun(db, from);
      appendSimLabAttempt(db, attemptFor(one.id, 1, 1, "keep"));
      appendSimLabAttempt(db, { ...attemptFor(two.id, 1, 1, "reject"), id: "b-1" });
      expect(listSimLabAttempts(db, one.id).map((a) => a.id)).toEqual(["a-1"]);
      expect(listSimLabAttempts(db, two.id).map((a) => a.id)).toEqual(["b-1"]);
    });

    it("refuses an attempt for a run that does not exist, and writes nothing", () => {
      const db = startApp();
      expect(() => appendSimLabAttempt(db, attemptFor("no-such-run", 1, 1, "keep"))).toThrow(/not found/i);
      expect((db.prepare("SELECT COUNT(*) AS n FROM simlab_attempts").get() as { n: number }).n).toBe(0);
    });
  });

  describe("deleting a project", () => {
    it("removes its runs and their attempts, and leaves other projects' alone", () => {
      const db = startApp();
      const doomed = projectWithReport(db, "Doomed");
      const kept = projectWithReport(db, "Kept");
      const doomedRun = newRun(db, doomed);
      const keptRun = newRun(db, kept);
      appendSimLabAttempt(db, attemptFor(doomedRun.id, 1, 1, "keep"));
      appendSimLabAttempt(db, { ...attemptFor(keptRun.id, 1, 1, "keep"), id: "k-1" });

      deleteProject(db, doomed.project.id);

      expect(getSimLabRun(db, doomedRun.id)).toBeNull();
      expect(listSimLabAttempts(db, doomedRun.id)).toEqual([]);
      expect((db.prepare("SELECT COUNT(*) AS n FROM simlab_attempts WHERE run_id = ?").get(doomedRun.id) as { n: number }).n).toBe(0);
      expect(getSimLabRun(db, keptRun.id)).not.toBeNull();
      expect(listSimLabAttempts(db, keptRun.id).map((a) => a.id)).toEqual(["k-1"]);
    });
  });

  describe("after the app closes", () => {
    it("reads the run, its checkpoint and its attempts back after closing and reopening the database", () => {
      let db = startApp();
      const from = projectWithReport(db);
      const run = newRun(db, from);
      updateSimLabStatus(db, run.id, "running");
      appendSimLabAttempt(db, attemptFor(run.id, 1, 1, "keep"));
      const saved = saveSimLabCheckpoint(db, run.id, checkpointFor("a-1"), metrics);
      quit(db);

      db = startApp();
      expect(getSimLabRun(db, run.id)).toEqual(saved);
      expect(getSimLabRun(db, run.id)?.checkpoint).toEqual(checkpointFor("a-1"));
      expect(listSimLabAttempts(db, run.id)).toEqual([attemptFor(run.id, 1, 1, "keep")]);
    });

    it("marks only running and paused runs resumable, keeps their checkpoints, and leaves finished ones alone", () => {
      let db = startApp();
      const from = projectWithReport(db);
      const running = newRun(db, from);
      const paused = newRun(db, from);
      const completed = newRun(db, from);
      const failed = newRun(db, from);
      const queued = newRun(db, from);
      updateSimLabStatus(db, running.id, "running");
      saveSimLabCheckpoint(db, running.id, checkpointFor("a-1"), metrics);
      updateSimLabStatus(db, paused.id, "paused");
      saveSimLabCheckpoint(db, paused.id, checkpointFor("a-2"), metrics);
      updateSimLabStatus(db, completed.id, "running");
      saveSimLabCheckpoint(db, completed.id, checkpointFor("a-3"), metrics);
      const completedBefore = completeSimLabRun(db, completed.id, { stopReason: { kind: "all-targets-met" } });
      const failedBefore = completeSimLabRun(db, failed.id, { error: "Physics lab crashed" });
      quit(db);

      db = startApp();
      expect(markInterruptedSimLabRunsResumable(db)).toBe(2);

      expect(getSimLabRun(db, running.id)).toMatchObject({ status: "resumable", checkpoint: checkpointFor("a-1") });
      expect(getSimLabRun(db, paused.id)).toMatchObject({ status: "resumable", checkpoint: checkpointFor("a-2") });
      expect(getSimLabRun(db, completed.id)).toEqual(completedBefore);
      expect(getSimLabRun(db, failed.id)).toEqual(failedBefore);
      expect(getSimLabRun(db, queued.id)?.status).toBe("queued");

      // A second start finds nothing left to mark.
      expect(markInterruptedSimLabRunsResumable(db)).toBe(0);
    });
  });

  describe("the report", () => {
    it("is not written to by any Simulator Lab write", () => {
      const db = startApp();
      const from = projectWithReport(db);
      const payloadOf = () =>
        db.prepare("SELECT id, data_json, created_at FROM analysis_reports WHERE id = ?").get(from.reportId);
      const before = payloadOf();
      const reportsBefore = (db.prepare("SELECT COUNT(*) AS n FROM analysis_reports").get() as { n: number }).n;

      const run: SimLabRunRecord = newRun(db, from);
      updateSimLabStatus(db, run.id, "running");
      appendSimLabAttempt(db, attemptFor(run.id, 1, 1, "keep"));
      saveSimLabCheckpoint(db, run.id, checkpointFor("a-1"), metrics);
      updateSimLabStatus(db, run.id, "paused");
      markInterruptedSimLabRunsResumable(db);
      completeSimLabRun(db, run.id, { stopReason: { kind: "user-stop" } });

      expect(payloadOf()).toEqual(before);
      expect((db.prepare("SELECT COUNT(*) AS n FROM analysis_reports").get() as { n: number }).n).toBe(reportsBefore);
    });
  });

  describe("what the seed found, kept with the run", () => {
    it("stores the context, blockers and design constraints the seed produced", () => {
      // Without these the lab forgets why it was opened: the targets alone do
      // not say what it must respect or what it already knows is taken.
      const db = startApp();
      const run = createSimLabRun(db, {
        ...runInput(projectWithReport(db)),
        context: [
          { kind: "cost", label: "Blocking constraint on the build route", detail: "money: over budget" },
        ],
        blockers: [
          { targetId: "blocker-1", metric: "Hold time", bestCase: 61, shortfallKind: "multiple", shortByMultiple: 1.18 },
        ],
        designConstraints: [
          { source: "prior art", overlap: "high", detail: "Passive vaccine carrier", routeAround: "Passive vaccine carrier" },
        ],
      });

      const read = getSimLabRun(db, run.id);
      expect(read?.context).toEqual(run.context);
      expect(read?.blockers?.[0]?.shortByMultiple).toBe(1.18);
      expect(read?.designConstraints?.[0]?.overlap).toBe("high");
    });

    it("leaves them absent on a run seeded without them, rather than inventing empties", () => {
      const db = startApp();
      const run = createSimLabRun(db, runInput(projectWithReport(db)));
      const read = getSimLabRun(db, run.id);
      expect(read?.context ?? null).toBeNull();
      expect(read?.blockers ?? null).toBeNull();
    });
  });

  describe("screening rejections", () => {
    const rejection = (candidate: string, stage: string, margin: number | null, uncertainty: number | null) => ({
      runId: "",
      candidate,
      stage,
      predictedMargin: margin,
      surrogateUncertainty: uncertainty,
      reason: `${stage} ruled it out`,
    });

    it("has its own table, cascading from the run", () => {
      const db = startApp();
      const columns = (db.prepare("PRAGMA table_info(simlab_rejections)").all() as { name: string }[]).map(
        (column) => column.name
      );
      expect(columns).toEqual(
        expect.arrayContaining([
          "id",
          "run_id",
          "candidate",
          "stage",
          "predicted_margin",
          "surrogate_uncertainty",
          "reason",
          "created_at",
        ])
      );

      const keys = db.prepare("PRAGMA foreign_key_list(simlab_rejections)").all() as {
        table: string;
        on_delete: string;
      }[];
      expect(keys).toEqual([expect.objectContaining({ table: "simlab_runs", on_delete: "CASCADE" })]);
    });

    it("keeps a surrogate's margin and uncertainty, and reads them back as numbers", () => {
      const db = startApp();
      const run = createSimLabRun(db, runInput(projectWithReport(db)));
      appendSimLabRejection(db, { ...rejection("thicker buffer", "surrogate", -30, 4), runId: run.id });

      const read = listSimLabRejections(db, run.id);
      expect(read).toHaveLength(1);
      expect(read[0]).toMatchObject({
        candidate: "thicker buffer",
        stage: "surrogate",
        predictedMargin: -30,
        surrogateUncertainty: 4,
      });
    });

    it("stores a rejection that carries no margin without inventing one", () => {
      // Only a surrogate predicts a margin; an equipment blocker has none, and
      // a 0 here would read as "predicted to land exactly on target".
      const db = startApp();
      const run = createSimLabRun(db, runInput(projectWithReport(db)));
      appendSimLabRejection(db, { ...rejection("wet-lab step", "hard-constraints", null, null), runId: run.id });

      const read = listSimLabRejections(db, run.id);
      expect(read[0]?.predictedMargin).toBeNull();
      expect(read[0]?.surrogateUncertainty).toBeNull();
    });

    it("goes when its run's project goes", () => {
      const db = startApp();
      const from = projectWithReport(db);
      const run = createSimLabRun(db, runInput(from));
      appendSimLabRejection(db, { ...rejection("thicker buffer", "surrogate", -30, 4), runId: run.id });

      db.prepare("DELETE FROM projects WHERE id = ?").run(from.project.id);
      expect((db.prepare("SELECT COUNT(*) AS n FROM simlab_rejections").get() as { n: number }).n).toBe(0);
    });

    it("lists a run's rejections oldest first, and only that run's", () => {
      const db = startApp();
      const from = projectWithReport(db);
      const one = createSimLabRun(db, runInput(from));
      const two = createSimLabRun(db, runInput(from));
      appendSimLabRejection(db, { ...rejection("first", "rdkit", null, null), runId: one.id });
      appendSimLabRejection(db, { ...rejection("second", "surrogate", -12, 3), runId: one.id });
      appendSimLabRejection(db, { ...rejection("other run", "docking", null, null), runId: two.id });

      expect(listSimLabRejections(db, one.id).map((item) => item.candidate)).toEqual(["first", "second"]);
      expect(listSimLabRejections(db, two.id).map((item) => item.candidate)).toEqual(["other run"]);
    });

    it("refuses a rejection for a run that does not exist", () => {
      const db = startApp();
      expect(() => appendSimLabRejection(db, { ...rejection("x", "rdkit", null, null), runId: "nope" })).toThrow(
        /not found/i
      );
    });
  });

  describe("a run that has already finished", () => {
    it("does not let a late checkpoint overwrite a completed run", () => {
      // A worker can finish and still have one last checkpoint in flight. The
      // finished run is the record of what happened and must not be rewritten.
      const db = startApp();
      const run = newRun(db, projectWithReport(db));
      updateSimLabStatus(db, run.id, "running");
      saveSimLabCheckpoint(db, run.id, checkpointFor("a-1"), metrics);
      const finished = completeSimLabRun(db, run.id, { stopReason: { kind: "all-targets-met" } });

      const after = saveSimLabCheckpoint(db, run.id, checkpointFor("a-99"), {
        ...metrics,
        attempts: 999,
      });

      expect(after.status).toBe(finished.status);
      expect(after.checkpoint?.bestSoFar.attemptId).toBe("a-1");
      expect(after.metrics?.attempts).toBe(metrics.attempts);
      expect(after.endedAt).toBe(finished.endedAt);
    });

    it("does not let a late checkpoint overwrite a failed run either", () => {
      const db = startApp();
      const run = newRun(db, projectWithReport(db));
      updateSimLabStatus(db, run.id, "running");
      const failed = completeSimLabRun(db, run.id, { error: "the docking lab went away" });

      const after = saveSimLabCheckpoint(db, run.id, checkpointFor("a-99"), metrics);

      expect(after.status).toBe("failed");
      expect(after.error).toBe(failed.error);
      expect(after.checkpoint?.bestSoFar.attemptId).not.toBe("a-99");
    });

    it("still accepts a checkpoint for a run that is only paused", () => {
      const db = startApp();
      const run = newRun(db, projectWithReport(db));
      updateSimLabStatus(db, run.id, "paused");

      const after = saveSimLabCheckpoint(db, run.id, checkpointFor("a-7"), metrics);
      expect(after.checkpoint?.bestSoFar.attemptId).toBe("a-7");
    });
  });
});
