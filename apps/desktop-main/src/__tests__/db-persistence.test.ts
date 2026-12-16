import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

/**
 * Persistence against a real database file in a temporary user-data directory,
 * opened through createDatabase exactly as the app opens it at startup. Only
 * Electron's `app.getPath` is replaced, so it points at the temp directory.
 */
let mockUserDataDir = "";
jest.mock("electron", () => ({
  app: { getPath: () => mockUserDataDir },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  },
}));

import {
  CURRENT_SCHEMA_VERSION,
  appendJobLog,
  applyMigrationsForTest,
  completeJob,
  createDatabase,
  createJob,
  createProject,
  deleteProject,
  failInterruptedJobs,
  getDraft,
  getJob,
  getJobById,
  getLatestJob,
  getLatestReport,
  getReportByJob,
  listJobs,
  listProjects,
  saveDraft,
  saveReport,
  updateJobStage,
} from "../db.js";
import type { DraftInput, ReportPayload } from "../db.js";
import { DATABASE_FILE, migratePreviousUserData } from "../userdata-migration.js";

const draftInput: DraftInput = {
  title: "Solar kettle",
  summary: "Boils a litre of water with sunlight alone",
  description: "A parabolic dish focuses sunlight on a blackened kettle.",
  constraints: "Under 40 USD; under 3 kg",
  assumptions: "Clear sky, 800 W/m2",
  targetUsers: "Campers",
  environment: "Outdoors",
};

/** The smallest payload the reader accepts: it insists on reportVersion 1. */
const report = (summary: string): ReportPayload =>
  ({ reportVersion: 1, generatedAt: "2026-12-16T10:00:00.000Z", summary }) as unknown as ReportPayload;

const STAGES = ["parse", "evidence", "technical", "scoring"];

/** Schema exactly as migration 1 shipped it. */
const SCHEMA_V1 = `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE idea_drafts (
    project_id TEXT PRIMARY KEY, data_json TEXT NOT NULL, updated_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );
  CREATE TABLE analysis_runs (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT,
    status TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );
`;

/** Schema as migrations 1 to 3 shipped it (adds parsed ideas and jobs). */
const SCHEMA_V3 = `${SCHEMA_V1}
  CREATE TABLE parsed_ideas (
    project_id TEXT PRIMARY KEY, data_json TEXT NOT NULL, updated_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );
  CREATE TABLE analysis_jobs (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL, status TEXT NOT NULL, started_at TEXT NOT NULL,
    ended_at TEXT, logs_json TEXT NOT NULL, stages_json TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );
`;

const ALL_TABLES = [
  "analysis_jobs",
  "analysis_reports",
  "analysis_runs",
  "analysis_usage",
  "decision_log",
  "evidence",
  "experiments",
  "export_bundles",
  "idea_drafts",
  "parsed_ideas",
  "patent_cache",
  "project_settings",
  "projects",
  "report_media",
  "simulation_attempts",
  "simulation_providers",
];

const tablesOf = (db: Database.Database) =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as {
    name: string;
  }[]).map((row) => row.name);

const versionOf = (db: Database.Database) => db.pragma("user_version", { simple: true }) as number;

/** Writes a database at an older schema version, the way an older build left it. */
const writeOldDatabase = (file: string, schema: string, version: number, seed: (db: Database.Database) => void) => {
  const old = new Database(file);
  old.exec(schema);
  old.pragma(`user_version = ${version}`);
  seed(old);
  old.close();
};

describe("database persistence on disk", () => {
  let root: string;
  const open: Database.Database[] = [];

  /** Opens the database the way the app does at startup. */
  const startApp = () => {
    const db = createDatabase();
    open.push(db);
    return db;
  };

  const quit = (db: Database.Database) => {
    db.close();
    open.splice(open.indexOf(db), 1);
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "forge-db-"));
    mockUserDataDir = path.join(root, "Forge");
  });

  afterEach(() => {
    jest.useRealTimers();
    for (const db of open.splice(0)) if (db.open) db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  describe("drafts", () => {
    it("loads a saved draft back, field for field, after the app restarts", () => {
      let db = startApp();
      const project = createProject(db, "Kettle");
      saveDraft(db, project.id, draftInput);
      quit(db);

      db = startApp();
      const loaded = getDraft(db, project.id);
      expect(loaded).toMatchObject({ ...draftInput, id: project.id, projectId: project.id });
      expect(listProjects(db)[0].draftUpdatedAt).toBe(loaded?.updatedAt);
    });

    it("keeps one draft per project, holding the last save", () => {
      const db = startApp();
      const project = createProject(db, "Kettle");
      saveDraft(db, project.id, draftInput);
      saveDraft(db, project.id, { ...draftInput, title: "Solar kettle, mark 2" });

      expect(getDraft(db, project.id)?.title).toBe("Solar kettle, mark 2");
      const count = db.prepare("SELECT COUNT(*) AS n FROM idea_drafts WHERE project_id = ?").get(project.id) as {
        n: number;
      };
      expect(count.n).toBe(1);
    });

    it("returns no draft for a project that never saved one", () => {
      const db = startApp();
      const project = createProject(db, "Empty");
      expect(getDraft(db, project.id)).toBeNull();
    });

    it("deletes the draft with its project, and leaves other projects' drafts alone", () => {
      const db = startApp();
      const doomed = createProject(db, "Doomed");
      const kept = createProject(db, "Kept");
      saveDraft(db, doomed.id, draftInput);
      saveDraft(db, kept.id, { ...draftInput, title: "Kept idea" });

      deleteProject(db, doomed.id);

      expect(getDraft(db, doomed.id)).toBeNull();
      expect(getDraft(db, kept.id)?.title).toBe("Kept idea");
      expect(listProjects(db).map((p) => p.id)).toEqual([kept.id]);
    });

    it("refuses a missing draft with a message about the input, not the database", () => {
      const db = startApp();
      const project = createProject(db, "Kettle");
      expect(() => saveDraft(db, project.id, undefined as unknown as DraftInput)).toThrow(/object is required/);
      expect(getDraft(db, project.id)).toBeNull();
    });

    it("treats a draft whose stored JSON is damaged as absent rather than crashing", () => {
      const db = startApp();
      const project = createProject(db, "Kettle");
      saveDraft(db, project.id, draftInput);
      db.prepare("UPDATE idea_drafts SET data_json = ? WHERE project_id = ?").run("{not json", project.id);
      expect(getDraft(db, project.id)).toBeNull();
    });
  });

  describe("jobs", () => {
    it("walks a job from running to completed and keeps every step across a restart", () => {
      let db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);
      expect(job.status).toBe("running");
      expect(job.endedAt).toBeNull();
      expect(job.stages).toEqual({ parse: "pending", evidence: "pending", technical: "pending", scoring: "pending" });

      updateJobStage(db, job.id, "parse", "running");
      appendJobLog(db, job.id, { timestamp: "t1", stage: "parse", status: "running", message: "Reading the idea" });
      updateJobStage(db, job.id, "parse", "completed");
      appendJobLog(db, job.id, { timestamp: "t2", stage: "parse", status: "completed", message: "Parsed" });
      completeJob(db, job.id, "completed");
      quit(db);

      db = startApp();
      const stored = getJob(db, job.id);
      expect(stored.status).toBe("completed");
      expect(stored.endedAt).not.toBeNull();
      expect(stored.stages).toEqual({ parse: "completed", evidence: "pending", technical: "pending", scoring: "pending" });
      expect(stored.logs.map((entry) => entry.message)).toEqual(["Reading the idea", "Parsed"]);
    });

    it("lists a project's jobs newest first and returns the newest as latest", () => {
      jest.useFakeTimers({ now: new Date("2026-12-16T09:00:00.000Z") });
      const db = startApp();
      const project = createProject(db, "Kettle");
      const first = createJob(db, project.id, STAGES);
      jest.setSystemTime(new Date("2026-12-16T09:05:00.000Z"));
      const second = createJob(db, project.id, STAGES);

      expect(listJobs(db, project.id).map((j) => j.id)).toEqual([second.id, first.id]);
      expect(getLatestJob(db, project.id)?.id).toBe(second.id);
    });

    it("marks a job that was running when the app closed as failed on the next start, and says why", () => {
      let db = startApp();
      const project = createProject(db, "Kettle");
      const interrupted = createJob(db, project.id, STAGES);
      const finished = createJob(db, project.id, STAGES);
      completeJob(db, finished.id, "completed");
      quit(db);

      db = startApp();
      expect(failInterruptedJobs(db)).toBe(1);

      const failed = getJob(db, interrupted.id);
      expect(failed.status).toBe("failed");
      expect(failed.endedAt).not.toBeNull();
      expect(failed.logs[failed.logs.length - 1].message).toMatch(/closed while this analysis was running/);
      expect(getJob(db, finished.id).status).toBe("completed");

      // A second start finds nothing left to fail.
      expect(failInterruptedJobs(db)).toBe(0);
    });

    it("tells an unknown job apart from a missing one", () => {
      const db = startApp();
      expect(getJobById(db, "no-such-job")).toBeNull();
      expect(() => getJob(db, "no-such-job")).toThrow("Job not found");
    });

    it("removes a project's jobs when the project is deleted", () => {
      const db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);
      deleteProject(db, project.id);
      expect(getJobById(db, job.id)).toBeNull();
    });
  });

  describe("reports", () => {
    it("reads a saved report back by job and as the latest, after a restart", () => {
      let db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);
      const saved = saveReport(db, project.id, job.id, report("Boils in 14 minutes"));
      quit(db);

      db = startApp();
      expect(getReportByJob(db, job.id)).toEqual(saved);
      expect(getLatestReport(db, project.id)).toEqual(saved);
    });

    it("returns the newest report as the latest when a project has several", () => {
      jest.useFakeTimers({ now: new Date("2026-12-16T09:00:00.000Z") });
      const db = startApp();
      const project = createProject(db, "Kettle");
      const firstJob = createJob(db, project.id, STAGES);
      saveReport(db, project.id, firstJob.id, report("First run"));
      jest.setSystemTime(new Date("2026-12-16T10:00:00.000Z"));
      const secondJob = createJob(db, project.id, STAGES);
      saveReport(db, project.id, secondJob.id, report("Second run"));

      expect(getLatestReport(db, project.id)?.payload.summary).toBe("Second run");
      expect(getReportByJob(db, firstJob.id)?.payload.summary).toBe("First run");
    });

    it("does not hand back a report it cannot read as one", () => {
      const db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);
      saveReport(db, project.id, job.id, report("Fine"));
      db.prepare("UPDATE analysis_reports SET data_json = ? WHERE job_id = ?").run("{truncated", job.id);
      expect(getReportByJob(db, job.id)).toBeNull();
      expect(getLatestReport(db, project.id)).toBeNull();
    });

    it("removes a project's reports when the project is deleted", () => {
      const db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);
      saveReport(db, project.id, job.id, report("Gone"));
      deleteProject(db, project.id);
      expect(getReportByJob(db, job.id)).toBeNull();
    });
  });

  describe("upgrading a database left by an older build", () => {
    it("brings a version-1 database to the current version and keeps its project and draft", () => {
      fs.mkdirSync(mockUserDataDir, { recursive: true });
      writeOldDatabase(path.join(mockUserDataDir, DATABASE_FILE), SCHEMA_V1, 1, (old) => {
        old.prepare("INSERT INTO projects VALUES ('p1', 'Old idea', '2024-01-01T00:00:00.000Z', '2024-01-01T00:00:00.000Z')").run();
        old.prepare("INSERT INTO idea_drafts VALUES ('p1', ?, '2024-01-01T00:00:00.000Z')").run(JSON.stringify(draftInput));
      });

      const db = startApp();
      expect(versionOf(db)).toBe(CURRENT_SCHEMA_VERSION);
      expect(tablesOf(db)).toEqual(ALL_TABLES);
      expect(listProjects(db).map((p) => p.name)).toEqual(["Old idea"]);
      expect(getDraft(db, "p1")).toMatchObject(draftInput);

      // And the upgraded database works for what came later.
      const job = createJob(db, "p1", STAGES);
      saveReport(db, "p1", job.id, report("After the upgrade"));
      expect(getLatestReport(db, "p1")?.payload.summary).toBe("After the upgrade");
    });

    it("brings a version-3 database forward and keeps the jobs it already held", () => {
      fs.mkdirSync(mockUserDataDir, { recursive: true });
      writeOldDatabase(path.join(mockUserDataDir, DATABASE_FILE), SCHEMA_V3, 3, (old) => {
        old.prepare("INSERT INTO projects VALUES ('p1', 'Old idea', '2024-01-01T00:00:00.000Z', '2024-01-01T00:00:00.000Z')").run();
        old
          .prepare("INSERT INTO analysis_jobs VALUES ('j1', 'p1', 'completed', '2024-01-01T00:00:00.000Z', '2024-01-01T00:10:00.000Z', ?, ?)")
          .run(JSON.stringify([{ timestamp: "t", stage: "parse", status: "completed", message: "ok" }]), JSON.stringify({ parse: "completed" }));
      });

      const db = startApp();
      expect(versionOf(db)).toBe(CURRENT_SCHEMA_VERSION);
      expect(tablesOf(db)).toEqual(ALL_TABLES);
      expect(getJob(db, "j1")).toMatchObject({ status: "completed", stages: { parse: "completed" } });
      expect(getJob(db, "j1").logs).toHaveLength(1);
    });

    it("can run the migrations again over a current database without changing it", () => {
      const db = new Database(":memory:");
      applyMigrationsForTest(db);
      const before = tablesOf(db);
      applyMigrationsForTest(db);
      expect(versionOf(db)).toBe(CURRENT_SCHEMA_VERSION);
      expect(tablesOf(db)).toEqual(before);
      db.close();
    });
  });

  describe("user data from before the rename", () => {
    const seedRealDatabase = (file: string) => {
      const old = new Database(file);
      applyMigrationsForTest(old);
      const project = createProject(old, "From the old app");
      saveDraft(old, project.id, draftInput);
      old.close();
      return project.id;
    };

    it("opens the old app's projects after the user data is carried over at startup", () => {
      const oldDir = path.join(root, "feasibilityai");
      fs.mkdirSync(oldDir);
      const projectId = seedRealDatabase(path.join(oldDir, "feasibilityai.db"));

      // Startup order in main.ts: carry the old directory over, then open the database.
      const result = migratePreviousUserData(mockUserDataDir);
      expect(result).toMatchObject({ migrated: true });

      const db = startApp();
      expect(listProjects(db).map((p) => p.name)).toEqual(["From the old app"]);
      expect(getDraft(db, projectId)).toMatchObject(draftInput);
      // The old directory is left as it was.
      expect(fs.existsSync(path.join(oldDir, "feasibilityai.db"))).toBe(true);
    });

    it("adopts a database still under the old file name in the current directory", () => {
      fs.mkdirSync(mockUserDataDir, { recursive: true });
      const projectId = seedRealDatabase(path.join(mockUserDataDir, "feasibilityai.db"));

      const db = startApp();
      expect(getDraft(db, projectId)?.title).toBe(draftInput.title);
      expect(fs.existsSync(path.join(mockUserDataDir, "feasibilityai.db"))).toBe(false);
      expect(fs.existsSync(path.join(mockUserDataDir, DATABASE_FILE))).toBe(true);
    });

    it("keeps writes that were still in the old database's journal when it is adopted", () => {
      fs.mkdirSync(mockUserDataDir, { recursive: true });
      const scratch = path.join(root, "scratch.db");
      const live = new Database(scratch);
      live.pragma("journal_mode = WAL");
      live.pragma("wal_autocheckpoint = 0");
      applyMigrationsForTest(live);
      const project = createProject(live, "Only in the journal");
      // Copy the files while the connection is still open, as a crash would leave them.
      for (const suffix of ["", "-wal", "-shm"]) {
        if (fs.existsSync(`${scratch}${suffix}`)) {
          fs.copyFileSync(`${scratch}${suffix}`, path.join(mockUserDataDir, `feasibilityai.db${suffix}`));
        }
      }
      live.close();
      expect(fs.existsSync(path.join(mockUserDataDir, "feasibilityai.db-wal"))).toBe(true);

      const db = startApp();
      expect(listProjects(db).map((p) => p.id)).toEqual([project.id]);
    });
  });

  describe("a missing or damaged database file", () => {
    it("creates the user-data directory and a fresh database on first start", () => {
      expect(fs.existsSync(mockUserDataDir)).toBe(false);
      const db = startApp();
      expect(fs.existsSync(path.join(mockUserDataDir, DATABASE_FILE))).toBe(true);
      expect(versionOf(db)).toBe(CURRENT_SCHEMA_VERSION);
      expect(tablesOf(db)).toEqual(ALL_TABLES);
      expect(listProjects(db)).toEqual([]);
    });

    if (process.platform !== "win32") {
      it("makes the database file readable by its owner only", () => {
        startApp();
        const mode = fs.statSync(path.join(mockUserDataDir, DATABASE_FILE)).mode & 0o777;
        expect(mode).toBe(0o600);
      });
    }

    it("treats an empty database file, left by a crash at creation, as a new database", () => {
      fs.mkdirSync(mockUserDataDir, { recursive: true });
      fs.writeFileSync(path.join(mockUserDataDir, DATABASE_FILE), "");
      const db = startApp();
      expect(versionOf(db)).toBe(CURRENT_SCHEMA_VERSION);
      expect(tablesOf(db)).toEqual(ALL_TABLES);
    });

    it("refuses to open a file that is not a database, and leaves its bytes untouched", () => {
      fs.mkdirSync(mockUserDataDir, { recursive: true });
      const file = path.join(mockUserDataDir, DATABASE_FILE);
      const garbage = Buffer.from("this is not an SQLite database, but it is someone's file\n".repeat(200));
      fs.writeFileSync(file, garbage);

      expect(() => startApp()).toThrow();
      expect(fs.readFileSync(file).equals(garbage)).toBe(true);
    });
  });

  describe("re-opening", () => {
    it("re-opens an existing database any number of times without changing its data or schema", () => {
      let db = startApp();
      const project = createProject(db, "Kettle");
      saveDraft(db, project.id, draftInput);
      const job = createJob(db, project.id, STAGES);
      completeJob(db, job.id, "completed");
      saveReport(db, project.id, job.id, report("Kept"));
      const tables = tablesOf(db);
      quit(db);

      for (let i = 0; i < 3; i += 1) {
        db = startApp();
        expect(versionOf(db)).toBe(CURRENT_SCHEMA_VERSION);
        expect(tablesOf(db)).toEqual(tables);
        expect(listProjects(db)).toHaveLength(1);
        expect(listJobs(db, project.id)).toHaveLength(1);
        expect(getDraft(db, project.id)?.title).toBe(draftInput.title);
        expect(getLatestReport(db, project.id)?.payload.summary).toBe("Kept");
        quit(db);
      }
    });
  });
});
