import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * The whole Simulator Lab journey against a real database file: create a lab
 * job, record attempts, shut the app down, start it again, and read
 * everything back.
 *
 * Only Electron's `app.getPath` is replaced, as db-persistence.test.ts does,
 * so the database is opened through createDatabase exactly as the app opens
 * it at startup. The restart is a real one: the connection is closed, the
 * module registry is reset, and the modules are loaded again from scratch
 * before the same file is reopened.
 *
 * Nothing here adds a table or a migration. A Simulator Lab job is stored in
 * the existing `experiments` table, which already has a project, a job and a
 * JSON column, under a `kind` of "simlab-job".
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

import { stuckStop } from "../labs/simlab-stop.js";
import type { SimLabAttempt, SimLabJob } from "../simlab/types.js";
import type { SimLabStoredJob } from "../labs/simlab-store.js";

/** Loads db.ts and simlab-store.ts fresh, as a newly started app would. */
const loadModules = async () => {
  jest.resetModules();
  const db = await import("../db.js");
  const store = await import("../labs/simlab-store.js");
  const honesty = await import("../labs/simlab-honesty.js");
  return { ...db, ...store, ...honesty };
};

const measuredLE = {
  measured: true as const,
  name: "ligand efficiency",
  value: 0.7377,
  unit: "kcal/mol per heavy atom",
  provenance: "cheminfo" as const,
};
const measuredLLE = {
  measured: true as const,
  name: "lipophilic efficiency",
  value: 5.69,
  unit: "log units",
  provenance: "cheminfo" as const,
};
const notDocked = {
  measured: false as const,
  name: "binding affinity",
  provenance: "not measured: AutoDock Vina not installed" as const,
};
const notPotent = {
  measured: false as const,
  name: "ligand efficiency",
  provenance: 'not measured: the compound "fluoro-analogue" is predicted, never made, so no laboratory has measured its potency' as const,
};

const attempt = (overrides: Partial<SimLabAttempt>): SimLabAttempt => ({
  id: "att-1",
  jobId: "simjob-1",
  index: 1,
  round: 1,
  change: "swap the methyl for a fluorine",
  why: "a fluorine should strengthen the hydrogen bond to the pocket",
  tools: ["cheminfo"],
  measurements: [measuredLE, measuredLLE, notDocked],
  decision: "keep",
  reason: "both efficiencies improved and the docking figure was not available",
  cell: { blocker: "weak binding", mechanism: "halogen swap", costBand: "low" },
  startedAt: "2026-12-18T10:00:00.000Z",
  finishedAt: "2026-12-18T10:01:00.000Z",
  ...overrides,
});

/** The three attempts the journey records, in order. */
const attempts = (): SimLabAttempt[] => [
  attempt({}),
  attempt({
    id: "att-2",
    index: 2,
    change: "add a phenyl ring at the 4-position",
    why: "more contact area with the hydrophobic shelf",
    decision: "reject",
    reason:
      "Rejected: heavy atoms rose from 13 to 20 against att-1 in the same matched series, and neither efficiency improved: " +
      "ligand efficiency did not (0.7377 to 0.4795), and lipophilic efficiency did not (5.69 to 4.19). " +
      "Extra heavy atoms has to be paid for in both efficiencies.",
    measurements: [
      { measured: true, name: "ligand efficiency", value: 0.4795, unit: "kcal/mol per heavy atom", provenance: "cheminfo" },
      { measured: true, name: "lipophilic efficiency", value: 4.19, unit: "log units", provenance: "cheminfo" },
      notDocked,
    ],
  }),
  attempt({
    id: "att-3",
    index: 3,
    change: "design a fluorinated analogue that has never been made",
    why: "the measured series has run out of room; a new scaffold may not have",
    decision: "reject",
    reason: "held: nobody has measured this compound, so no gain can be claimed",
    measurements: [notPotent, { ...notPotent, name: "lipophilic efficiency" }, notDocked],
    inventedCompounds: [{ name: "fluoro-analogue", smiles: "FC1=CC=CC=C1", label: "predicted, never made" }],
  }),
];

const job = (): SimLabJob["status"] extends never ? never : SimLabStoredJob["job"] => ({
  id: "simjob-1",
  projectId: "",
  source: { jobId: "", reportId: "report-1" },
  status: "paused",
  preset: "overnight",
  caps: { wallClockMs: 3_600_000, modelCalls: 200, maxAttempts: 40, roundsWithoutImprovement: 5 },
  targets: [
    { id: "t-le", metric: "ligand efficiency", comparator: ">=", value: 0.3, unit: "kcal/mol per heavy atom", seededFrom: "poor efficiency" },
  ],
  budgetsUsed: { wallClockMs: 180_000, modelCalls: 12, attempts: 3, expensiveEvaluations: 2 },
  metrics: {
    attempts: 3,
    expensiveEvaluationsSavedByScreening: 1,
    archiveCellsFilled: 1,
    bestSoFarHistory: [],
    roundsSinceLastImprovement: 2,
  },
  checkpoint: null,
  stopReason: null,
  createdAt: "2026-12-18T09:59:00.000Z",
  updatedAt: "2026-12-18T10:03:00.000Z",
});

/**
 * The stop a second job carries. Produced by the real stuckStop() from a run
 * that got nowhere, never written by hand, so what is stored is whatever the
 * module actually says and the test cannot pass by construction.
 */
const realStop = () =>
  stuckStop({
    attempts: [
      { attemptId: "s1", kind: "not-measured" },
      { attemptId: "s2", kind: "not-measured" },
      { attemptId: "s3", kind: "not-measured" },
    ],
    notMeasured: ["not measured: AutoDock Vina not installed"],
    labs: { labsMissing: [{ lab: "docking", reason: "vina not installed (No module named 'vina')" }] },
    budgetsUsed: { wallClockMs: 60_000, modelCalls: 10, attempts: 3, expensiveEvaluations: 0 },
    caps: { wallClockMs: 3_600_000, modelCalls: 200, maxAttempts: 40, roundsWithoutImprovement: 5 },
  });

describe("the Simulator Lab journey survives a restart", () => {
  let dbFile = "";
  let before: SimLabStoredJob | null = null;
  let after: SimLabStoredJob | null = null;
  let experimentsAfter: unknown[] = [];
  let scoreMeasurements: typeof import("../labs/simlab-honesty.js").scoreMeasurements;
  let stoppedBefore: SimLabStoredJob | null = null;
  let stoppedAfter: SimLabStoredJob | null = null;

  beforeAll(async () => {
    mockUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "forge-simlab-journey-"));

    // --- First run of the app -------------------------------------------
    const first = await loadModules();
    const db1 = first.createDatabase();
    dbFile = path.join(mockUserDataDir, "forge.db");
    const project = first.createProject(db1, "Aspirin analogues");
    const analysisJob = first.createJob(db1, project.id, ["parse", "research", "simulate"]);

    const stored: SimLabStoredJob = {
      job: { ...job(), projectId: project.id, source: { jobId: analysisJob.id, reportId: "report-1" } },
      attempts: attempts(),
    };
    first.saveSimLabJob(db1, stored);
    before = first.getSimLabJob(db1, project.id, stored.job.id);

    // Also save a real experiment, to prove the two kinds do not mix.
    first.saveExperiment(db1, {
      id: "exp-1",
      projectId: project.id,
      jobId: analysisJob.id,
      title: "bench synthesis",
      status: "planned",
      hypothesis: "the fluorination works at room temperature",
      approach: "one-pot",
      successCriteria: "yield over 40%",
      costEstimate: 200,
    });

    // A second job, which stopped. Its stop reason is whatever stuckStop
    // actually returned, stored as-is.
    const stop = realStop()!;
    const stoppedJob: SimLabStoredJob = {
      job: {
        ...job(),
        id: "simjob-2",
        projectId: project.id,
        source: { jobId: analysisJob.id, reportId: "report-1" },
        status: "stopped",
        stopReason: stop.stopReason,
      },
      attempts: [
        attempt({
          id: "att-s1",
          jobId: "simjob-2",
          decision: "reject",
          reason: stop.reason,
          measurements: [notDocked],
        }),
      ],
    };
    first.saveSimLabJob(db1, stoppedJob);
    stoppedBefore = first.getSimLabJob(db1, project.id, "simjob-2");

    db1.close();

    // --- The app starts again -------------------------------------------
    const second = await loadModules();
    expect(fs.existsSync(dbFile)).toBe(true);
    const db2 = second.createDatabase();
    after = second.getSimLabJob(db2, project.id, "simjob-1");
    stoppedAfter = second.getSimLabJob(db2, project.id, "simjob-2");
    experimentsAfter = second.listExperiments(db2, project.id);
    scoreMeasurements = second.scoreMeasurements;
    db2.close();
  });

  afterAll(() => {
    if (mockUserDataDir) fs.rmSync(mockUserDataDir, { recursive: true, force: true });
  });

  it("stored the job on the first run", () => {
    expect(before).not.toBeNull();
    expect(before!.job.id).toBe("simjob-1");
    expect(before!.attempts).toHaveLength(3);
  });

  it("brings the job and its status back unchanged", () => {
    expect(after).not.toBeNull();
    expect(after!.job.status).toBe("paused");
    expect(after!.job.preset).toBe("overnight");
    expect(after!.job).toEqual(before!.job);
  });

  it("brings every attempt back unchanged, in order", () => {
    expect(after!.attempts.map((a) => a.id)).toEqual(["att-1", "att-2", "att-3"]);
    expect(after!.attempts).toEqual(before!.attempts);
  });

  it("keeps each measured figure with its value, unit and provenance", () => {
    const first = after!.attempts[0];
    expect(first.measurements[0]).toEqual(measuredLE);
    expect(first.measurements[1]).toEqual(measuredLLE);
    for (const m of first.measurements) {
      if (m.measured) expect(m.provenance).toBe("cheminfo");
    }
  });

  it("keeps the not-measured reasons word for word, with no value", () => {
    const docking = after!.attempts[0].measurements.find((m) => m.name === "binding affinity")!;
    expect(docking).toEqual({
      measured: false,
      name: "binding affinity",
      provenance: "not measured: AutoDock Vina not installed",
    });
    expect("value" in docking).toBe(false);

    const invented = after!.attempts[2].measurements.find((m) => m.name === "ligand efficiency")!;
    expect(invented.measured).toBe(false);
    expect(invented.measured === false && invented.provenance).toBe(notPotent.provenance);
  });

  it("keeps the invented compound labelled 'predicted, never made'", () => {
    expect(after!.attempts[2].inventedCompounds).toEqual([
      { name: "fluoro-analogue", smiles: "FC1=CC=CC=C1", label: "predicted, never made" },
    ]);
  });

  it("keeps the rejected inflation attempt's reason in full", () => {
    const rejected = after!.attempts[1];
    expect(rejected.decision).toBe("reject");
    expect(rejected.reason).toContain("heavy atoms rose from 13 to 20");
    expect(rejected.reason).toContain("matched series");
    expect(rejected.reason).toContain("0.7377 to 0.4795");
    expect(rejected.reason).toBe(attempts()[1].reason);
  });

  it("still refuses to score the unmeasured entries after the restart", () => {
    const restored = after!.attempts[0].measurements;
    const target = after!.job.targets[0];
    expect(() => scoreMeasurements(restored, [target])).toThrow(/never scored as zero/);
    const measuredOnly = restored.filter((m) => m.measured);
    expect(scoreMeasurements(measuredOnly, [target])).toEqual([
      { targetId: "t-le", distance: 0, unit: "kcal/mol per heavy atom", met: true },
    ]);
  });

  it("brings a stopped job's stop reason back identical, field for field", () => {
    const stop = realStop()!;
    expect(stoppedBefore).not.toBeNull();
    expect(stoppedAfter).not.toBeNull();
    expect(stoppedAfter!.job.status).toBe("stopped");
    // Identical to what was stored, and to what the module itself produces.
    expect(stoppedAfter!.job.stopReason).toEqual(stoppedBefore!.job.stopReason);
    expect(stoppedAfter!.job.stopReason).toEqual(stop.stopReason);
    expect(stoppedAfter!.job.stopReason).toEqual({ kind: "no-measurable-progress", rounds: 3 });
  });

  it("keeps the stop's plain-words reason, with what would have to change", () => {
    const reason = stoppedAfter!.attempts[0].reason;
    expect(reason).toBe(realStop()!.reason);
    expect(reason).toContain("would have to");
    expect(reason).toContain("AutoDock Vina not installed");
  });

  it("keeps the stopped job's own unmeasured entry unmeasured", () => {
    const m = stoppedAfter!.attempts[0].measurements[0];
    expect(m).toEqual({
      measured: false,
      name: "binding affinity",
      provenance: "not measured: AutoDock Vina not installed",
    });
    expect("value" in m).toBe(false);
  });

  it("does not show up as an experiment: the two kinds share a table but never mix", () => {
    expect(experimentsAfter).toHaveLength(1);
    expect((experimentsAfter[0] as { id: string }).id).toBe("exp-1");
    expect((experimentsAfter[0] as { title: string }).title).toBe("bench synthesis");
  });

  it("needed no migration: the schema version is untouched", async () => {
    const { CURRENT_SCHEMA_VERSION } = await import("../db.js");
    expect(CURRENT_SCHEMA_VERSION).toBe(13);
  });
});
