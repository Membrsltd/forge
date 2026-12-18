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
/** Off unless a test turns it on: the OS keychain is not available. */
let mockEncryptionAvailable = false;
/** A reversible stand-in for the OS keychain whose output never contains the input. */
const mockScramble = (bytes: Buffer) => Buffer.from(bytes.map((byte) => byte ^ 0x5a)).reverse();
jest.mock("electron", () => ({
  app: { getPath: () => mockUserDataDir },
  safeStorage: {
    isEncryptionAvailable: () => mockEncryptionAvailable,
    encryptString: (value: string) => mockScramble(Buffer.from(value, "utf8")),
    decryptString: (value: Buffer) => mockScramble(value).toString("utf8"),
  },
}));

import {
  CURRENT_SCHEMA_VERSION,
  acceptDisclaimer,
  addDecisionLogEntry,
  appendJobLog,
  applyMigrationsForTest,
  completeJob,
  createDatabase,
  createJob,
  createProject,
  deleteProject,
  deleteSimulationProvider,
  failInterruptedJobs,
  getDraft,
  getJob,
  getJobById,
  getLatestJob,
  getLatestReport,
  getParsedIdea,
  getPatentCache,
  getProjectSettings,
  getReportByJob,
  getSimulationProvider,
  listDecisionLog,
  listEvidenceSnapshots,
  listExperiments,
  listExportBundles,
  listJobs,
  listProjectMedia,
  listProjects,
  listReportMedia,
  listSimulationAttempts,
  listSimulationProviders,
  recordRun,
  saveDraft,
  saveEvidence,
  saveExperiment,
  saveExportBundle,
  saveParsedIdea,
  savePatentCache,
  saveReport,
  saveReportMedia,
  saveSimulationAttempts,
  saveSimulationProvider,
  updateJobStage,
} from "../db.js";
import type { ParsedIdeaInput } from "../db.js";
import { loadConfig, saveConfig } from "../env.js";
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
  "simlab_attempts",
  "simlab_rejections",
  "simlab_runs",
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
    mockEncryptionAvailable = false;
    for (const db of open.splice(0)) if (db.open) db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  describe("drafts", () => {
    it("names a draft's own fields when it is given no draft (QA-062)", () => {
      const db = startApp();
      const project = createProject(db, "Kettle");
      expect(() => saveDraft(db, project.id, undefined as never)).toThrow(
        "A draft object is required (title, summary, description, constraints, assumptions, targetUsers, environment)."
      );
    });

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

    it("marks the stage a cut-off run was in as failed and the ones it never reached as skipped (QA-063)", () => {
      let db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);
      updateJobStage(db, job.id, "parse", "completed");
      updateJobStage(db, job.id, "evidence", "running");
      quit(db);

      db = startApp();
      expect(failInterruptedJobs(db)).toBe(1);
      expect(getJob(db, job.id).stages).toEqual({
        parse: "completed",
        evidence: "failed",
        technical: "skipped",
        scoring: "skipped",
      });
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

  describe("drafts: update and legacy rows", () => {
    it("updates a draft in place and moves its project to the top of the list", () => {
      jest.useFakeTimers({ now: new Date("2026-12-16T09:00:00.000Z") });
      const db = startApp();
      const first = createProject(db, "First");
      jest.setSystemTime(new Date("2026-12-16T09:01:00.000Z"));
      const second = createProject(db, "Second");
      expect(listProjects(db).map((p) => p.id)).toEqual([second.id, first.id]);

      jest.setSystemTime(new Date("2026-12-16T09:02:00.000Z"));
      saveDraft(db, first.id, draftInput);
      jest.setSystemTime(new Date("2026-12-16T09:03:00.000Z"));
      const updated = saveDraft(db, first.id, { ...draftInput, constraints: "Under 30 USD" });

      expect(getDraft(db, first.id)).toMatchObject({ constraints: "Under 30 USD", updatedAt: updated.updatedAt });
      expect(listProjects(db).map((p) => p.id)).toEqual([first.id, second.id]);
    });

    it("fills the fields a legacy draft never stored with empty strings", () => {
      const db = startApp();
      const project = createProject(db, "Old");
      // An early build stored only these three fields.
      db.prepare("INSERT INTO idea_drafts VALUES (?, ?, ?)").run(
        project.id,
        JSON.stringify({ title: "Old idea", summary: "s", constraints: "c" }),
        "2024-01-01T00:00:00.000Z"
      );
      const draft = getDraft(db, project.id);
      expect(draft).toMatchObject({ title: "Old idea", summary: "s", constraints: "c" });
      for (const field of ["description", "assumptions", "targetUsers", "environment"] as const) {
        expect(draft?.[field]).toBe("");
      }
    });

    it("reads a draft stored as JSON null as an empty draft, not one missing every field", () => {
      const db = startApp();
      const project = createProject(db, "Old");
      db.prepare("INSERT INTO idea_drafts VALUES (?, 'null', ?)").run(project.id, "2024-01-01T00:00:00.000Z");
      expect(getDraft(db, project.id)).toMatchObject({
        title: "", summary: "", description: "", constraints: "", assumptions: "", targetUsers: "", environment: "",
      });
    });
  });

  describe("parsed ideas", () => {
    const parsedInput: ParsedIdeaInput = {
      title: "Solar kettle",
      summary: "Boils water with sunlight",
      constraints: ["Under 40 USD"],
      assumptions: ["Clear sky"],
      targetUsers: ["Campers"],
      environment: ["Outdoors"],
      risks: ["Burns"],
    };

    it("saves, replaces and reads back a parsed idea across a restart", () => {
      let db = startApp();
      const project = createProject(db, "Kettle");
      saveParsedIdea(db, project.id, parsedInput);
      saveParsedIdea(db, project.id, { ...parsedInput, risks: ["Burns", "Glare"] });
      quit(db);

      db = startApp();
      expect(getParsedIdea(db, project.id)).toMatchObject({ ...parsedInput, risks: ["Burns", "Glare"] });
      const count = db.prepare("SELECT COUNT(*) AS n FROM parsed_ideas").get() as { n: number };
      expect(count.n).toBe(1);
      expect(() => saveParsedIdea(db, project.id, null as unknown as ParsedIdeaInput)).toThrow(/object is required/);
    });

    it("fills the lists a legacy parsed idea never stored with empty lists", () => {
      const db = startApp();
      const project = createProject(db, "Old");
      db.prepare("INSERT INTO parsed_ideas VALUES (?, ?, ?)").run(
        project.id,
        JSON.stringify({ title: "Old", summary: "s", constraints: ["c"] }),
        "2024-01-01T00:00:00.000Z"
      );
      const idea = getParsedIdea(db, project.id);
      expect(idea).toMatchObject({ title: "Old", constraints: ["c"] });
      for (const field of ["assumptions", "targetUsers", "environment", "risks"] as const) {
        expect(idea?.[field]).toEqual([]);
      }
    });

    it("treats a parsed idea with damaged JSON as absent", () => {
      const db = startApp();
      const project = createProject(db, "Old");
      db.prepare("INSERT INTO parsed_ideas VALUES (?, '{oops', ?)").run(project.id, "2024-01-01T00:00:00.000Z");
      expect(getParsedIdea(db, project.id)).toBeNull();
    });
  });

  describe("job logs and status transitions", () => {
    it("keeps job logs in the order they were appended, across a restart", () => {
      let db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);
      for (const [i, stage] of STAGES.entries()) {
        appendJobLog(db, job.id, { timestamp: `t${i}`, stage, status: "completed", message: `${stage} done` });
      }
      quit(db);

      db = startApp();
      expect(getJob(db, job.id).logs.map((entry) => entry.message)).toEqual(STAGES.map((stage) => `${stage} done`));
    });

    it("moves through running, cancelled and failed as the pipeline reports them", () => {
      const db = startApp();
      const project = createProject(db, "Kettle");
      const cancelled = createJob(db, project.id, STAGES);
      updateJobStage(db, cancelled.id, "parse", "running");
      updateJobStage(db, cancelled.id, "parse", "cancelled");
      completeJob(db, cancelled.id, "cancelled");
      const failed = createJob(db, project.id, STAGES);
      updateJobStage(db, failed.id, "evidence", "failed");
      completeJob(db, failed.id, "failed");

      expect(getJob(db, cancelled.id)).toMatchObject({ status: "cancelled", stages: { parse: "cancelled" } });
      expect(getJob(db, failed.id)).toMatchObject({ status: "failed", stages: { evidence: "failed" } });
      expect(getJob(db, failed.id).endedAt).not.toBeNull();
    });

    it("refuses every change to a job that does not exist, and creates no row", () => {
      const db = startApp();
      const entry = { timestamp: "t", stage: "parse", status: "running", message: "m" };
      expect(() => appendJobLog(db, "ghost", entry)).toThrow("Job not found");
      expect(() => updateJobStage(db, "ghost", "parse", "running")).toThrow("Job not found");
      expect(() => completeJob(db, "ghost", "completed")).toThrow("Job not found");
      const count = db.prepare("SELECT COUNT(*) AS n FROM analysis_jobs").get() as { n: number };
      expect(count.n).toBe(0);
    });

    it("refuses a job for a project that does not exist", () => {
      const db = startApp();
      expect(() => createJob(db, "no-such-project", STAGES)).toThrow(/FOREIGN KEY/);
    });

    it("also fails a queued job on the next start, not only a running one", () => {
      let db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);
      db.prepare("UPDATE analysis_jobs SET status = 'queued' WHERE id = ?").run(job.id);
      quit(db);
      db = startApp();
      expect(failInterruptedJobs(db)).toBe(1);
      expect(getJob(db, job.id).status).toBe("failed");
    });

    it("reads a job whose logs or stages are not a list or object as empty, and can still log to it", () => {
      const db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);
      db.prepare("UPDATE analysis_jobs SET logs_json = 'null', stages_json = '\"oops\"' WHERE id = ?").run(job.id);

      expect(getJob(db, job.id)).toMatchObject({ logs: [], stages: {} });
      appendJobLog(db, job.id, { timestamp: "t", stage: "parse", status: "running", message: "after damage" });
      updateJobStage(db, job.id, "parse", "running");
      expect(getJob(db, job.id)).toMatchObject({ stages: { parse: "running" } });
      expect(getJob(db, job.id).logs.map((entry) => entry.message)).toEqual(["after damage"]);
    });

    it("fails every interrupted job on the next start even when one of them has damaged logs", () => {
      let db = startApp();
      const project = createProject(db, "Kettle");
      const damaged = createJob(db, project.id, STAGES);
      const healthy = createJob(db, project.id, STAGES);
      db.prepare("UPDATE analysis_jobs SET logs_json = 'null' WHERE id = ?").run(damaged.id);
      quit(db);

      db = startApp();
      expect(failInterruptedJobs(db)).toBe(2);
      expect(getJob(db, damaged.id).status).toBe("failed");
      expect(getJob(db, healthy.id).status).toBe("failed");
      expect(getJob(db, damaged.id).logs.at(-1)?.message).toMatch(/closed while this analysis was running/);
    });
  });

  describe("report media, export bundles, evidence and settings", () => {
    it("lists media and export bundles newest first and drops them with their project", () => {
      jest.useFakeTimers({ now: new Date("2026-12-16T09:00:00.000Z") });
      const db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);
      const media = { projectId: project.id, jobId: job.id, kind: "image" as const, mime: "image/png" };
      saveReportMedia(db, { ...media, label: "old", filePath: "/m/old.png" });
      saveExportBundle(db, { projectId: project.id, jobId: job.id, format: "zip", filePath: "/e/old.zip" });
      jest.setSystemTime(new Date("2026-12-16T10:00:00.000Z"));
      saveReportMedia(db, { ...media, label: "new", filePath: "/m/new.png" });
      saveExportBundle(db, { projectId: project.id, jobId: job.id, format: "folder", filePath: "/e/new" });

      expect(listReportMedia(db, job.id).map((m) => m.label)).toEqual(["new", "old"]);
      expect(listProjectMedia(db, project.id).map((m) => m.filePath)).toEqual(["/m/new.png", "/m/old.png"]);
      expect(listExportBundles(db, project.id).map((b) => b.format)).toEqual(["folder", "zip"]);

      deleteProject(db, project.id);
      expect(listReportMedia(db, job.id)).toEqual([]);
      expect(listExportBundles(db, project.id)).toEqual([]);
    });

    it("keeps evidence snapshots newest first and drops hits it cannot read", () => {
      jest.useFakeTimers({ now: new Date("2026-12-16T09:00:00.000Z") });
      const db = startApp();
      const project = createProject(db, "Kettle");
      saveEvidence(db, project.id, [{ id: "a", title: "Paper A" }]);
      jest.setSystemTime(new Date("2026-12-16T10:00:00.000Z"));
      saveEvidence(db, project.id, [{ id: "b", title: "Paper B", snippet: "s", score: 2 }, { title: "no id" }, null]);
      const snapshots = listEvidenceSnapshots(db, project.id);
      expect(snapshots.map((snapshot) => snapshot.hits.map((hit) => hit.id))).toEqual([["b"], ["a"]]);
      expect(snapshots[1].hits[0]).toEqual({ id: "a", title: "Paper A", snippet: "", score: 0 });
    });

    it("remembers that the disclaimer was accepted, and records each run", () => {
      let db = startApp();
      const project = createProject(db, "Kettle");
      expect(getProjectSettings(db, project.id).disclaimerAcceptedAt).toBeNull();
      const accepted = acceptDisclaimer(db, project.id);
      recordRun(db, project.id, "completed");
      quit(db);
      db = startApp();
      expect(getProjectSettings(db, project.id).disclaimerAcceptedAt).toBe(accepted.disclaimerAcceptedAt);
      expect(listProjects(db)[0].lastRunAt).not.toBeNull();
    });
  });

  describe("lists that hold one damaged row", () => {
    it("still lists the other simulation attempts", () => {
      const db = startApp();
      const project = createProject(db, "Kettle");
      const attempt = { label: "A", hypothesis: "h", approach: "x", viability: 0.5, blockers: [], nextSteps: [] };
      saveSimulationAttempts(db, project.id, [attempt, { ...attempt, label: "B" }]);
      db.prepare("UPDATE simulation_attempts SET data_json = '{oops' WHERE data_json LIKE '%\"label\":\"A\"%'").run();
      expect(listSimulationAttempts(db, project.id).map((a) => a.label)).toEqual(["B"]);
    });

    it("still lists the other experiments", () => {
      const db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);
      saveExperiment(db, { id: "e1", projectId: project.id, jobId: job.id, title: "One", status: "planned" });
      saveExperiment(db, { id: "e2", projectId: project.id, jobId: job.id, title: "Two", status: "planned" });
      db.prepare("UPDATE experiments SET data_json = '{oops' WHERE id = 'e1'").run();
      expect(listExperiments(db, project.id).map((e) => e.title)).toEqual(["Two"]);
    });

    it("still lists the other decisions", () => {
      const db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);
      const first = addDecisionLogEntry(db, { projectId: project.id, jobId: job.id, decision: "Build it" });
      addDecisionLogEntry(db, { projectId: project.id, jobId: job.id, decision: "Price it" });
      db.prepare("UPDATE decision_log SET data_json = '{oops' WHERE id = ?").run(first.id);
      expect(listDecisionLog(db, project.id).map((d) => d.decision)).toEqual(["Price it"]);
    });
  });

  describe("simulation attempts, experiments and decisions", () => {
    it("stores an attempt once however often it is saved, ignoring case and surrounding spaces", () => {
      const db = startApp();
      const project = createProject(db, "Kettle");
      const attempt = { label: "Dish", hypothesis: "h", approach: "Parabolic", viability: 0.4, blockers: ["glare"], nextSteps: [] };
      saveSimulationAttempts(db, project.id, [attempt]);
      saveSimulationAttempts(db, project.id, [{ ...attempt, label: "  DISH", approach: "parabolic  " }]);
      expect(listSimulationAttempts(db, project.id)).toHaveLength(1);
      expect(listSimulationAttempts(db, project.id)[0]).toMatchObject({ label: "Dish", blockers: ["glare"] });
    });

    it("updates an experiment in place, keeping when it was created, and filters by job", () => {
      jest.useFakeTimers({ now: new Date("2026-12-16T09:00:00.000Z") });
      const db = startApp();
      const project = createProject(db, "Kettle");
      const jobA = createJob(db, project.id, STAGES);
      const jobB = createJob(db, project.id, STAGES);
      const created = saveExperiment(db, { id: "e1", projectId: project.id, jobId: jobA.id, title: "Boil test", status: "planned" });
      saveExperiment(db, { id: "e2", projectId: project.id, jobId: jobB.id, title: "Other", status: "planned" });
      jest.setSystemTime(new Date("2026-12-16T10:00:00.000Z"));
      saveExperiment(db, { id: "e1", projectId: project.id, jobId: jobA.id, title: "Boil test", status: "passed", outcome: "14 min" });

      const [stored] = listExperiments(db, project.id, jobA.id);
      expect(stored).toMatchObject({ id: "e1", status: "passed", outcome: "14 min", createdAt: created.createdAt });
      expect(stored.updatedAt).toBe("2026-12-16T10:00:00.000Z");
      expect(listExperiments(db, project.id).map((e) => e.id)).toEqual(["e1", "e2"]);
    });

    it("lists decisions newest first and by job", () => {
      jest.useFakeTimers({ now: new Date("2026-12-16T09:00:00.000Z") });
      const db = startApp();
      const project = createProject(db, "Kettle");
      const jobA = createJob(db, project.id, STAGES);
      const jobB = createJob(db, project.id, STAGES);
      addDecisionLogEntry(db, { projectId: project.id, jobId: jobA.id, decision: "First", status: "approved" });
      jest.setSystemTime(new Date("2026-12-16T10:00:00.000Z"));
      addDecisionLogEntry(db, { projectId: project.id, jobId: jobB.id, decision: "Second", owner: "Sam" });
      expect(listDecisionLog(db, project.id).map((d) => d.decision)).toEqual(["Second", "First"]);
      expect(listDecisionLog(db, project.id, jobA.id)).toEqual([
        expect.objectContaining({ decision: "First", status: "approved" }),
      ]);
    });
  });

  describe("patent search cache", () => {
    const hits = [{ id: "US1", title: "Solar cooker", snippet: "s", score: 1 }];

    it("answers from the cache while fresh and not once it is older than its limit", () => {
      jest.useFakeTimers({ now: new Date("2026-12-16T09:00:00.000Z") });
      const db = startApp();
      savePatentCache(db, "solar kettle", hits);
      expect(getPatentCache(db, "solar kettle")).toEqual(hits);
      jest.setSystemTime(new Date("2026-12-19T09:01:00.000Z")); // 72 h and a minute later
      expect(getPatentCache(db, "solar kettle")).toBeNull();
      expect(getPatentCache(db, "never searched")).toBeNull();
    });

    it("answers from the cache again once stale results have been replaced with fresh ones", () => {
      jest.useFakeTimers({ now: new Date("2026-12-16T09:00:00.000Z") });
      const db = startApp();
      savePatentCache(db, "solar kettle", hits);
      jest.setSystemTime(new Date("2026-12-20T09:00:00.000Z"));
      expect(getPatentCache(db, "solar kettle")).toBeNull();
      const fresh = [{ id: "US2", title: "Newer cooker", snippet: "", score: 3 }];
      savePatentCache(db, "solar kettle", fresh);
      expect(getPatentCache(db, "solar kettle")).toEqual(fresh);
    });

    it("returns no hits, rather than throwing, for cached results it cannot read", () => {
      const db = startApp();
      savePatentCache(db, "q", hits);
      db.prepare("UPDATE patent_cache SET results_json = '{oops' WHERE query = 'q'").run();
      expect(getPatentCache(db, "q")).toEqual([]);
    });
  });

  describe("upgrading from every older schema version", () => {
    /** The schema version that introduced each table. Migrations only ever add tables. */
    const INTRODUCED_IN: Record<string, number> = {
      projects: 1, idea_drafts: 1, analysis_runs: 1, parsed_ideas: 2, analysis_jobs: 3, evidence: 4,
      project_settings: 5, analysis_reports: 6, report_media: 7, patent_cache: 8, simulation_attempts: 9,
      export_bundles: 10, experiments: 11, decision_log: 11, simulation_providers: 12, analysis_usage: 13,
      simlab_runs: 14, simlab_attempts: 14, simlab_rejections: 14,
    };

    /** Rows an older build would have written, in the tables its version had. */
    const seed = (db: Database.Database, version: number) => {
      if (version < 1) return;
      const project = createProject(db, `Made by v${version}`);
      saveDraft(db, project.id, draftInput);
      recordRun(db, project.id, "completed");
      if (version >= 2) saveParsedIdea(db, project.id, { title: "t", summary: "s", constraints: [], assumptions: [], targetUsers: [], environment: [], risks: [] });
      if (version < 3) return;
      const job = createJob(db, project.id, STAGES);
      completeJob(db, job.id, "completed");
      if (version >= 4) saveEvidence(db, project.id, [{ id: "a", title: "Paper" }]);
      if (version >= 5) acceptDisclaimer(db, project.id);
      if (version >= 6) saveReport(db, project.id, job.id, report(`v${version} report`));
      if (version >= 7) saveReportMedia(db, { projectId: project.id, jobId: job.id, kind: "image", label: "l", mime: "image/png", filePath: "/m.png" });
      if (version >= 8) savePatentCache(db, "q", [{ id: "US1", title: "t", snippet: "", score: 0 }]);
      if (version >= 9) saveSimulationAttempts(db, project.id, [{ label: "a", hypothesis: "h", approach: "x", viability: 1, blockers: [], nextSteps: [] }]);
      if (version >= 10) saveExportBundle(db, { projectId: project.id, jobId: job.id, format: "zip", filePath: "/e.zip" });
      if (version >= 11) {
        saveExperiment(db, { id: "e", projectId: project.id, jobId: job.id, title: "t", status: "planned" });
        addDecisionLogEntry(db, { projectId: project.id, jobId: job.id, decision: "d" });
      }
      if (version >= 12) saveSimulationProvider(db, { name: "Sim", baseUrl: "https://sim.example.com" });
    };

    const counts = (db: Database.Database) =>
      Object.fromEntries(
        tablesOf(db).map((table) => [table, (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n])
      );

    it.each(Array.from({ length: CURRENT_SCHEMA_VERSION }, (_, version) => version))(
      "brings a version-%i database to the current version, keeps its data, and re-runs without change",
      (version) => {
        fs.mkdirSync(mockUserDataDir, { recursive: true });
        const old = new Database(path.join(mockUserDataDir, DATABASE_FILE));
        applyMigrationsForTest(old);
        // Building the older schema, not using it: drop in any order.
        old.pragma("foreign_keys = OFF");
        for (const [table, introduced] of Object.entries(INTRODUCED_IN)) {
          if (introduced > version) old.exec(`DROP TABLE ${table}`);
        }
        old.pragma(`user_version = ${version}`);
        seed(old, version);
        const before = counts(old);
        expect(tablesOf(old)).toEqual(ALL_TABLES.filter((table) => INTRODUCED_IN[table] <= version));
        old.close();

        const db = startApp();
        expect(versionOf(db)).toBe(CURRENT_SCHEMA_VERSION);
        expect(tablesOf(db)).toEqual(ALL_TABLES);
        const after = counts(db);
        for (const [table, n] of Object.entries(before)) expect(`${table}: ${after[table]}`).toBe(`${table}: ${n}`);
        if (version >= 1) {
          const [project] = listProjects(db);
          expect(project.name).toBe(`Made by v${version}`);
          expect(getDraft(db, project.id)).toMatchObject(draftInput);
        }
        if (version >= 6) {
          expect(getLatestReport(db, listProjects(db)[0].id)?.payload.summary).toBe(`v${version} report`);
        }

        applyMigrationsForTest(db);
        applyMigrationsForTest(db);
        expect(versionOf(db)).toBe(CURRENT_SCHEMA_VERSION);
        expect(counts(db)).toEqual(after);
        quit(db);
        const reopened = startApp();
        expect(counts(reopened)).toEqual(after);
      }
    );
  });

  describe("secrets at rest", () => {
    const KEY = "sk-live-0123456789abcdefSECRET";

    const fileBytes = () =>
      ["", "-wal", "-shm"]
        .map((suffix) => path.join(mockUserDataDir, `${DATABASE_FILE}${suffix}`))
        .filter((file) => fs.existsSync(file))
        .map((file) => fs.readFileSync(file).toString("latin1"))
        .join("");

    it("stores a simulation provider's key encrypted when the keychain is available, and reads it back", () => {
      mockEncryptionAvailable = true;
      let db = startApp();
      const saved = saveSimulationProvider(db, { name: "Sim", baseUrl: "https://sim.example.com", apiKey: KEY });

      const raw = db.prepare("SELECT api_key FROM simulation_providers WHERE id = ?").get(saved.id) as { api_key: string };
      expect(raw.api_key).not.toContain(KEY);
      expect(raw.api_key.startsWith("safe:v1:")).toBe(true);
      expect(fileBytes()).not.toContain(KEY);
      quit(db);
      expect(fileBytes()).not.toContain(KEY);

      db = startApp();
      expect(getSimulationProvider(db, saved.id)?.apiKey).toBe(KEY);
      expect(listSimulationProviders(db).map((p) => p.apiKey)).toEqual([KEY]);
      deleteSimulationProvider(db, saved.id);
      expect(getSimulationProvider(db, saved.id)).toBeNull();
    });

    it("does not hand back a key it can no longer decrypt as if it were the key", () => {
      mockEncryptionAvailable = true;
      const db = startApp();
      const saved = saveSimulationProvider(db, { name: "Sim", baseUrl: "https://sim.example.com", apiKey: KEY });
      mockEncryptionAvailable = false;
      expect(getSimulationProvider(db, saved.id)?.apiKey).toBeUndefined();
    });

    // QA-068 (open, QA_FINDINGS.md): saveSimulationProvider with an existing id
    // and no apiKey replaces the row with api_key = null. The renderer only
    // creates providers today, so it is not reachable from the UI. Pinned with
    // it.failing: it fails while the finding is open; once fixed, make it an it.
    it.failing("QA-068: keeps a provider's stored key when the provider is edited without one", () => {
      const db = startApp();
      const saved = saveSimulationProvider(db, { name: "Sim", baseUrl: "https://sim.example.com", apiKey: KEY });
      saveSimulationProvider(db, { id: saved.id, name: "Sim, renamed", baseUrl: "https://sim.example.com" });
      expect(getSimulationProvider(db, saved.id)).toMatchObject({ name: "Sim, renamed", apiKey: KEY });
    });

    // QA-069 (open, QA_FINDINGS.md): a configuration secret the keychain cannot
    // decrypt on this start is left out of what loadConfig returns (right: it is
    // not handed back as if it were the key), and the next saveConfig writes the
    // file without it, so the stored key is erased. Pinned with it.failing: it
    // fails while the finding is open; once fixed, make it an it.
    it.failing("QA-069: keeps a configuration secret it cannot decrypt when the settings are saved again", () => {
      mockEncryptionAvailable = true;
      fs.mkdirSync(mockUserDataDir, { recursive: true });
      const file = path.join(mockUserDataDir, "config.json");
      saveConfig({ openaiApiKey: KEY, llmProvider: "openai" } as Parameters<typeof saveConfig>[0]);
      const stored = JSON.parse(fs.readFileSync(file, "utf8")).openaiApiKey;
      expect(stored).not.toContain(KEY);

      // On this start the keychain cannot be reached.
      mockEncryptionAvailable = false;
      const config = loadConfig();
      expect(config.openaiApiKey).toBeUndefined();
      saveConfig({ ...config, openaiModel: "gpt-5.4" } as Parameters<typeof saveConfig>[0]);

      // The keychain is back: the key the person saved is still there.
      mockEncryptionAvailable = true;
      expect(JSON.parse(fs.readFileSync(file, "utf8")).openaiApiKey).toBe(stored);
      expect(loadConfig()).toMatchObject({ openaiApiKey: KEY, openaiModel: "gpt-5.4" });
    });

    it("writes API keys and tokens to the configuration file encrypted, and reads them back", () => {
      mockEncryptionAvailable = true;
      fs.mkdirSync(mockUserDataDir, { recursive: true });
      const secrets = { openaiApiKey: KEY, anthropicApiKey: `${KEY}-anthropic`, trellisHfToken: `${KEY}-hf` };
      saveConfig({ ...secrets, llmProvider: "openai" } as Parameters<typeof saveConfig>[0]);

      const onDisk = fs.readFileSync(path.join(mockUserDataDir, "config.json"), "utf8");
      expect(onDisk).not.toContain(KEY);
      expect(JSON.parse(onDisk)).toMatchObject({ llmProvider: "openai" });
      expect(loadConfig()).toMatchObject(secrets);
    });

    it("encrypts a configuration file left in plain text by an older build the first time it is read", () => {
      mockEncryptionAvailable = true;
      fs.mkdirSync(mockUserDataDir, { recursive: true });
      const file = path.join(mockUserDataDir, "config.json");
      fs.writeFileSync(file, JSON.stringify({ openaiApiKey: KEY }));

      expect(loadConfig()).toMatchObject({ openaiApiKey: KEY });
      expect(fs.readFileSync(file, "utf8")).not.toContain(KEY);
    });
  });

  describe("review gaps: reports updated more than once (QA-006)", () => {
    it("returns the newest report for a job whose report was saved again with more in it", () => {
      jest.useFakeTimers({ now: new Date("2026-12-16T09:00:00.000Z") });
      let db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);
      saveReport(db, project.id, job.id, report("original"));
      jest.setSystemTime(new Date("2026-12-16T09:05:00.000Z"));
      saveReport(db, project.id, job.id, report("updated with build plan"));
      quit(db);

      db = startApp();
      expect(getReportByJob(db, job.id)?.payload.summary).toBe("updated with build plan");
      expect(getLatestReport(db, project.id)?.payload.summary).toBe("updated with build plan");
    });

    it("returns the one saved last when two reports for a job share a millisecond", () => {
      jest.useFakeTimers({ now: new Date("2026-12-16T09:00:00.000Z") });
      const db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);
      saveReport(db, project.id, job.id, report("first"));
      saveReport(db, project.id, job.id, report("second"));
      expect(getReportByJob(db, job.id)?.payload.summary).toBe("second");
      expect(getLatestReport(db, project.id)?.payload.summary).toBe("second");
    });

    it("reads a job's report for the view and every export through getReportByJob, never the table directly", () => {
      const ipc = fs.readFileSync(path.resolve(__dirname, "../ipc.ts"), "utf8");
      // The report view returns what getReportByJob returns.
      expect(ipc).toMatch(/ipcMain\.handle\("report:by-job"[\s\S]{0,160}?return getReportByJob\(db, jobId\);/);
      // The PDF export, and the PDF and pack builders it and the exports use, read the report the same way.
      for (const builder of ["buildExecutivePdfBuffer", "buildPitchPackPdfBuffer", "exportCompliancePackInternal", "exportRfqPackInternal"]) {
        expect(ipc).toMatch(new RegExp(`const ${builder} = async \\([^)]*\\) => \\{[\\s\\S]{0,200}?getReportByJob\\(db, jobId\\)`));
      }
      expect(ipc).toMatch(/const exportReport = getReportByJob\(db, jobId\);/);
      // Nothing outside db.ts queries the reports table, so no path can bypass the ordering.
      expect(ipc).not.toMatch(/analysis_reports/);
    });
  });

  describe("review gaps: a finished job stays finished (QA-007)", () => {
    it("keeps a completed job completed when something later tries to fail it", () => {
      const db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);
      const done = completeJob(db, job.id, "completed");

      const after = completeJob(db, job.id, "failed");
      expect(after.status).toBe("completed");
      expect(getJob(db, job.id)).toMatchObject({ status: "completed", endedAt: done.endedAt });
    });

    it("refuses to move a failed job back to running", () => {
      const db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);
      const failed = completeJob(db, job.id, "failed");

      expect(() => completeJob(db, job.id, "running")).toThrow(/not a final status/);
      expect(getJob(db, job.id)).toMatchObject({ status: "failed", endedAt: failed.endedAt });
    });

    it("rejects a status it does not know, and leaves the job as it was", () => {
      const db = startApp();
      const project = createProject(db, "Kettle");
      const job = createJob(db, project.id, STAGES);

      expect(() => completeJob(db, job.id, "bogus")).toThrow(/not a final status/);
      expect(getJob(db, job.id)).toMatchObject({ status: "running", endedAt: null });
    });
  });

  describe("review gaps: provider keys saved before the keychain was available (QA-008)", () => {
    const KEY = "sk-live-plaintext-era-0123456789";
    const rawBytes = () =>
      ["", "-wal", "-shm"]
        .map((suffix) => path.join(mockUserDataDir, `${DATABASE_FILE}${suffix}`))
        .filter((file) => fs.existsSync(file))
        .map((file) => fs.readFileSync(file).toString("latin1"))
        .join("");

    /** The nine configuration secrets, saved alongside, which must never reach the database either. */
    const CONFIG_SECRETS = {
      anthropicApiKey: "cfg-anthropic-secret-1",
      openaiApiKey: "cfg-openai-secret-2",
      omnirouteApiKey: "cfg-omniroute-secret-3",
      searchApiKey: "cfg-search-secret-4",
      geminiApiKey: "cfg-gemini-secret-5",
      patentApiKey: "cfg-patent-secret-6",
      simulationApiKey: "cfg-simulation-secret-7",
      trellisApiKey: "cfg-trellis-secret-8",
      trellisHfToken: "cfg-hf-token-9",
    };
    /** forge.db and its WAL, read while the app still has the database open. */
    const liveDatabaseBytes = () =>
      ["", "-wal"]
        .map((suffix) => path.join(mockUserDataDir, `${DATABASE_FILE}${suffix}`))
        .filter((file) => fs.existsSync(file))
        .map((file) => fs.readFileSync(file).toString("latin1"))
        .join("");

    it("encrypts a key stored in plain text once the keychain is available, leaving no plain text in the file", () => {
      mockEncryptionAvailable = false;
      let db = startApp();
      const saved = saveSimulationProvider(db, { name: "Sim", baseUrl: "https://sim.example.com", apiKey: KEY });
      quit(db);
      expect(rawBytes()).toContain(KEY); // what an older start without a keychain left behind

      mockEncryptionAvailable = true;
      saveConfig({ ...CONFIG_SECRETS } as Parameters<typeof saveConfig>[0]);
      db = startApp();
      // The app never closes the database, so check while it is still open:
      // neither forge.db nor its WAL may hold the key or any config secret.
      const live = liveDatabaseBytes();
      for (const secret of [KEY, ...Object.values(CONFIG_SECRETS)]) {
        expect(`${secret} in forge.db or WAL: ${live.includes(secret)}`).toBe(`${secret} in forge.db or WAL: false`);
      }
      quit(db);
      expect(rawBytes()).not.toContain(KEY);

      db = startApp();
      const raw = db.prepare("SELECT api_key FROM simulation_providers WHERE id = ?").get(saved.id) as { api_key: string };
      expect(raw.api_key.startsWith("safe:v1:")).toBe(true);
      expect(getSimulationProvider(db, saved.id)?.apiKey).toBe(KEY);
    });
  });

  describe("review gaps: a deleted key leaves no plain text behind (QA-010)", () => {
    const KEY = "sk-live-deleted-before-keychain-42";
    const bytesOf = (suffixes: string[]) =>
      suffixes
        .map((suffix) => path.join(mockUserDataDir, `${DATABASE_FILE}${suffix}`))
        .filter((file) => fs.existsSync(file))
        .map((file) => fs.readFileSync(file).toString("latin1"))
        .join("");

    it("overwrites a provider key deleted while no keychain was available, so forge.db no longer holds it", () => {
      mockEncryptionAvailable = false;
      let db = startApp();
      const saved = saveSimulationProvider(db, { name: "Sim", baseUrl: "https://sim.example.com", apiKey: KEY });
      deleteSimulationProvider(db, saved.id);
      // Still open: the delete must already be out of forge.db and its WAL.
      expect(bytesOf(["", "-wal"])).not.toContain(KEY);
      quit(db);

      db = startApp();
      expect(getSimulationProvider(db, saved.id)).toBeNull();
      expect(bytesOf([""])).not.toContain(KEY);
    });
  });

  describe("review gaps: the latest report follows the latest analysis (QA-011)", () => {
    it("keeps the newest analysis as the latest report when an older one gets a build plan", () => {
      jest.useFakeTimers({ now: new Date("2026-12-16T09:00:00.000Z") });
      let db = startApp();
      const project = createProject(db, "Kettle");
      const job1 = createJob(db, project.id, STAGES);
      saveReport(db, project.id, job1.id, report("analysis 1"));
      jest.setSystemTime(new Date("2026-12-16T10:00:00.000Z"));
      const job2 = createJob(db, project.id, STAGES);
      saveReport(db, project.id, job2.id, report("analysis 2"));
      // Opened from run history, the older analysis gets a build plan: saved again, later.
      jest.setSystemTime(new Date("2026-12-16T11:00:00.000Z"));
      saveReport(db, project.id, job1.id, report("analysis 1 with build plan"));
      quit(db);

      db = startApp();
      expect(getLatestReport(db, project.id)).toMatchObject({ jobId: job2.id, payload: { summary: "analysis 2" } });
      expect(getReportByJob(db, job1.id)?.payload.summary).toBe("analysis 1 with build plan");
      expect(getReportByJob(db, job2.id)?.payload.summary).toBe("analysis 2");
    });
  });

  describe("review gaps: keys an older build deleted in plain text (QA-012)", () => {
    const KEY = "sk-live-deleted-by-older-build-77";
    const bytesOf = (suffixes: string[]) =>
      suffixes
        .map((suffix) => path.join(mockUserDataDir, `${DATABASE_FILE}${suffix}`))
        .filter((file) => fs.existsSync(file))
        .map((file) => fs.readFileSync(file).toString("latin1"))
        .join("");

    it("clears a plain-text key an older build deleted, at the first start after the upgrade", () => {
      // What an older build left: secure_delete off, no keychain, a key saved then deleted.
      quit(startApp());
      const old = new Database(path.join(mockUserDataDir, DATABASE_FILE));
      old.pragma("secure_delete = OFF");
      old.pragma("application_id = 0"); // older builds never set a marker
      old.prepare(
        "INSERT INTO simulation_providers (id, name, base_url, api_key, created_at, updated_at) VALUES ('p1', 'Sim', 'https://sim.example.com', ?, '2026-01-01', '2026-01-01')"
      ).run(KEY);
      old.prepare("DELETE FROM simulation_providers WHERE id = 'p1'").run();
      old.pragma("wal_checkpoint(TRUNCATE)");
      old.close();
      expect(bytesOf([""])).toContain(KEY); // the leftover is really there

      mockEncryptionAvailable = true;
      const db = startApp();
      expect(`open: ${bytesOf(["", "-wal"]).includes(KEY)}`).toBe("open: false");
      quit(db);
      expect(`closed: ${bytesOf(["", "-wal", "-shm"]).includes(KEY)}`).toBe("closed: false");

      // Once only: the file is marked, and the next start does not rebuild it again.
      const exec = jest.spyOn(Database.prototype, "exec");
      try {
        const again = startApp();
        expect(again.pragma("application_id", { simple: true })).toBe(0x46524731);
        expect(exec.mock.calls.filter(([sql]) => /VACUUM/i.test(String(sql)))).toHaveLength(0);
      } finally {
        exec.mockRestore();
      }
    });
  });

  describe("review gaps: a checkpoint that cannot finish is reported (QA-013)", () => {
    it("logs a blocked checkpoint after saving a provider, and the save still succeeds", () => {
      const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
      const db = startApp();
      db.pragma("busy_timeout = 100"); // keep the test fast; the app waits the default 5 s
      const reader = new Database(path.join(mockUserDataDir, DATABASE_FILE));
      try {
        reader.prepare("BEGIN").run();
        reader.prepare("SELECT count(*) FROM projects").get(); // holds a read snapshot

        const saved = saveSimulationProvider(db, { name: "Sim", baseUrl: "https://sim.example.com", apiKey: "sk-x" });
        expect(getSimulationProvider(db, saved.id)?.name).toBe("Sim");
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[db\] checkpoint did not finish/), expect.anything());
      } finally {
        reader.prepare("COMMIT").run();
        reader.close();
        warn.mockRestore();
      }
    });

    it("still starts, logs, and finishes the one-time cleanup at the next start when a read blocks it", () => {
      const KEY = "sk-live-deleted-while-reader-open-55";
      const file = path.join(mockUserDataDir, DATABASE_FILE);
      const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
      quit(startApp());
      const old = new Database(file); // an older build's leftover, as in QA-012
      old.pragma("secure_delete = OFF");
      old.pragma("application_id = 0");
      old.prepare(
        "INSERT INTO simulation_providers (id, name, base_url, api_key, created_at, updated_at) VALUES ('p1', 'Sim', 'https://sim.example.com', ?, '2026-01-01', '2026-01-01')"
      ).run(KEY);
      old.prepare("DELETE FROM simulation_providers WHERE id = 'p1'").run();
      old.pragma("wal_checkpoint(TRUNCATE)");
      old.close();

      const reader = new Database(file);
      let db: Database.Database;
      try {
        reader.prepare("BEGIN").run();
        reader.prepare("SELECT count(*) FROM projects").get(); // an open read blocks the checkpoint
        db = startApp();
        db.pragma("busy_timeout = 100");
        expect(createProject(db, "Kettle").name).toBe("Kettle");
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[db\] checkpoint did not finish/), expect.anything());
        expect(db.pragma("application_id", { simple: true })).toBe(0); // not marked: the cleanup is unfinished
      } finally {
        reader.prepare("COMMIT").run();
        reader.close();
        warn.mockRestore();
      }
      quit(db);

      db = startApp(); // nothing in the way now
      expect(db.pragma("application_id", { simple: true })).toBe(0x46524731);
      expect(fs.readFileSync(file).toString("latin1")).not.toContain(KEY);
    }, 20_000);
  });

  describe("review gaps: a plain-text change left in the WAL by a crash (QA-014)", () => {
    it("checkpoints at every start, so a plain-text key a crash left in the WAL is gone once the app is open", () => {
      const KEY = "sk-live-left-in-wal-by-crash-31";
      const file = path.join(mockUserDataDir, DATABASE_FILE);
      const bytesOf = (suffixes: string[]) =>
        suffixes
          .map((suffix) => `${file}${suffix}`)
          .filter((f) => fs.existsSync(f))
          .map((f) => fs.readFileSync(f).toString("latin1"))
          .join("");
      quit(startApp()); // an already upgraded, marked database

      // No keychain: a key is saved in plain text and deleted, then the app dies
      // before its checkpoint. A second, idle connection staying open keeps
      // SQLite from checkpointing when the writer closes, as a crash would.
      const keeper = new Database(file);
      keeper.prepare("SELECT count(*) FROM projects").get(); // attach to the WAL; no transaction left open
      try {
        const writer = new Database(file);
        writer.pragma("secure_delete = ON");
        writer.prepare(
          "INSERT INTO simulation_providers (id, name, base_url, api_key, created_at, updated_at) VALUES ('p1', 'Sim', 'https://sim.example.com', ?, '2026-01-01', '2026-01-01')"
        ).run(KEY);
        writer.prepare("DELETE FROM simulation_providers WHERE id = 'p1'").run();
        writer.close();
        expect(bytesOf(["-wal"])).toContain(KEY); // the leftover is really in the WAL

        const db = startApp();
        expect(`open: ${bytesOf(["", "-wal"]).includes(KEY)}`).toBe("open: false");
        expect(db.prepare("SELECT count(*) AS n FROM simulation_providers").get()).toEqual({ n: 0 });
      } finally {
        keeper.close();
      }
    });
  });

  describe("review gaps: a one-time rebuild that cannot run (QA-012 guard)", () => {
    it("logs a VACUUM another connection blocks, still starts, and rebuilds at the next start", () => {
      const file = path.join(mockUserDataDir, DATABASE_FILE);
      const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
      quit(startApp());
      const holder = new Database(file);
      let db: Database.Database;
      try {
        holder.pragma("application_id = 0"); // as an older build left it
        holder.prepare("BEGIN IMMEDIATE").run(); // another writer holds the file

        db = startApp(); // must not throw
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[db\] could not rebuild/), expect.anything());
        expect(db.pragma("application_id", { simple: true })).toBe(0); // not marked: retried next start
      } finally {
        if (holder.inTransaction) holder.prepare("COMMIT").run();
        holder.close();
        warn.mockRestore();
      }
      expect(createProject(db, "Kettle").name).toBe("Kettle"); // the app works once the holder is gone
      quit(db);

      db = startApp();
      expect(db.pragma("application_id", { simple: true })).toBe(0x46524731);
      expect(listProjects(db).map((p) => p.name)).toContain("Kettle");
    }, 20_000);
  });

  describe("review gaps: jobs started in the same millisecond (QA-009)", () => {
    it("lists jobs started in the same millisecond newest first, the same way every time", () => {
      jest.useFakeTimers({ now: new Date("2026-12-16T09:00:00.000Z") });
      const db = startApp();
      const project = createProject(db, "Kettle");
      const first = createJob(db, project.id, STAGES);
      const second = createJob(db, project.id, STAGES);
      const third = createJob(db, project.id, STAGES);

      for (let i = 0; i < 3; i += 1) {
        expect(listJobs(db, project.id).map((j) => j.id)).toEqual([third.id, second.id, first.id]);
        expect(getLatestJob(db, project.id)?.id).toBe(third.id);
      }
    });
  });

  describe("review gaps: every configuration secret is encrypted at rest", () => {
    /** The nine secret fields in env.ts, each given a distinct value. */
    const ALL_SECRETS = {
      anthropicApiKey: "sk-ant-secret-1",
      openaiApiKey: "sk-openai-secret-2",
      omnirouteApiKey: "omniroute-secret-3",
      searchApiKey: "search-secret-4",
      geminiApiKey: "gemini-secret-5",
      patentApiKey: "patent-secret-6",
      simulationApiKey: "simulation-secret-7",
      trellisApiKey: "trellis-secret-8",
      trellisHfToken: "hf_trellis-token-9",
    };

    it("writes all nine API keys and tokens to config.json encrypted, and reads every one back", () => {
      mockEncryptionAvailable = true;
      fs.mkdirSync(mockUserDataDir, { recursive: true });
      saveConfig({ ...ALL_SECRETS, llmProvider: "openai" } as Parameters<typeof saveConfig>[0]);

      const onDisk = fs.readFileSync(path.join(mockUserDataDir, "config.json"), "utf8");
      const stored = JSON.parse(onDisk) as Record<string, string>;
      for (const [field, value] of Object.entries(ALL_SECRETS)) {
        expect(`${field}: ${onDisk.includes(value)}`).toBe(`${field}: false`);
        expect(`${field}: ${stored[field]?.startsWith("safe:v1:")}`).toBe(`${field}: true`);
      }
      expect(loadConfig()).toMatchObject(ALL_SECRETS);
    });
  });
});
