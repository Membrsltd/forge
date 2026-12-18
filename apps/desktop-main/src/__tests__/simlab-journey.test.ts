import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * The whole Simulator Lab journey across a real app restart, on member A's
 * tables (simlab_runs and simlab_attempts, schema version 14, adopted here
 * from A's 557613b).
 *
 * A's own simlab-db.test.ts already covers the tables themselves: the
 * migration and its columns, the cascades and the indexes, the 13-to-14
 * upgrade, creating a run, listing runs, status, checkpoints, completing,
 * attempt ordering and isolation, refusals for runs that do not exist, and a
 * close-and-reopen that reads a run, its checkpoint and its attempts back.
 * None of that is repeated here.
 *
 * What this test adds is what the honesty work needs and A's test does not
 * assert: that across a restart every measured figure keeps its value, its
 * unit and the lab behind it; that a "not measured: ..." reason comes back
 * word for word with no value and no unit; that nothing unmeasured turns into
 * a number; that an invented compound keeps its "predicted, never made" label
 * and the rejected inflation attempt keeps its reason; that the stop reason
 * the real stuckStop produced is unchanged; that the capability report is
 * unchanged, Vina's Windows line included; that a restored unmeasured entry
 * is still refused by the scorer; and that a run left running is not reported
 * as running when the app comes back.
 *
 * On the capability report: A's simlab_runs has no column for it, and
 * SimLabCheckpoint has no free-text field, so there is nowhere to store one
 * without inventing a column. That is the right shape -- which labs work is a
 * fact about the machine now, not about a run recorded last night -- so the
 * test asserts what a restarted app actually relies on: rebuilding the report
 * from the same probe after the restart gives the identical report, the
 * Windows reason included, and the Vina wording the run did persist, inside
 * its attempts, is unchanged.
 *
 * The restart is real: the connection is closed, the module registry is
 * reset, and the modules are loaded again before the same file is reopened.
 * Only electron's app.getPath is mocked, so createDatabase opens a real file
 * in a temp directory, as db-persistence.test.ts does. The database, its
 * schema, A's accessors, the capability report, the stop module and the
 * scorer are all real.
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

import type { LabCapabilities } from "../labs/lab-runner.js";
import { DOCKING_NO_WINDOWS_BUILD, simLabLabsFromProbe } from "../labs/simlab-caps.js";
import { stuckStop } from "../labs/simlab-stop.js";
import type { SimLabAttempt, SimLabCheckpoint, SimLabMeasurement, SimLabMetrics, SimLabTarget } from "../simlab/types.js";
import type { SimLabRunRecord } from "../db.js";

/** Loads db.ts and the lab modules fresh, as a newly started app would. */
const loadModules = async () => {
  jest.resetModules();
  const db = await import("../db.js");
  const honesty = await import("../labs/simlab-honesty.js");
  return { ...db, ...honesty };
};

// --- The figures an attempt records ---------------------------------------

const measuredLE: SimLabMeasurement = {
  measured: true,
  name: "ligand efficiency",
  value: 0.7377,
  unit: "kcal/mol per heavy atom",
  provenance: "cheminfo",
};
const measuredLLE: SimLabMeasurement = {
  measured: true,
  name: "lipophilic efficiency",
  value: 5.69,
  unit: "log units",
  provenance: "cheminfo",
};
/** The item 8 wording: one sentence for every docking-dependent figure. */
const notDocked: SimLabMeasurement = {
  measured: false,
  name: "binding affinity",
  provenance: "not measured: AutoDock Vina not installed",
};
const notPotent: SimLabMeasurement = {
  measured: false,
  name: "ligand efficiency",
  provenance:
    'not measured: the compound "fluoro-analogue" is predicted, never made, so no laboratory has measured its potency',
};

const attempt = (runId: string, overrides: Partial<SimLabAttempt> = {}): SimLabAttempt => ({
  id: "att-1",
  jobId: runId,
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

/** The rejected inflation attempt's reason, in full. */
const INFLATION_REASON =
  "Rejected: heavy atoms rose from 13 to 20 against att-1 in the same matched series, and neither " +
  "efficiency improved: ligand efficiency did not (0.7377 to 0.4795), and lipophilic efficiency did " +
  "not (5.69 to 4.19). Extra heavy atoms has to be paid for in both efficiencies.";

const attempts = (runId: string): SimLabAttempt[] => [
  attempt(runId),
  attempt(runId, {
    id: "att-2",
    index: 2,
    round: 2,
    change: "add a phenyl ring at the 4-position",
    decision: "reject",
    reason: INFLATION_REASON,
    measurements: [
      { measured: true, name: "ligand efficiency", value: 0.4795, unit: "kcal/mol per heavy atom", provenance: "cheminfo" },
      { measured: true, name: "lipophilic efficiency", value: 4.19, unit: "log units", provenance: "cheminfo" },
      notDocked,
    ],
  }),
  attempt(runId, {
    id: "att-3",
    index: 3,
    round: 3,
    change: "design a fluorinated analogue that has never been made",
    decision: "reject",
    reason: "held: nobody has measured this compound, so no gain can be claimed",
    measurements: [notPotent, { ...notPotent, name: "lipophilic efficiency" }, notDocked],
    inventedCompounds: [{ name: "fluoro-analogue", smiles: "FC1=CC=CC=C1", label: "predicted, never made" }],
  }),
];

// --- The machine the run saw ----------------------------------------------

/** A Windows probe: no Vina build, every other package present. */
const windowsProbe: LabCapabilities = {
  python: "C:\\Python312\\python.exe",
  pythonVersion: "3.12.3",
  rdkit: "2026.09.3",
  numpy: "2.5.5",
  sympy: "1.14.0",
  scipy: "1.18.1",
  canCheminfo: true,
  canDock: false,
  canCircuit: true,
  canPhysics: true,
  canMath: true,
  canStats: true,
  canBusiness: true,
  canEngineering: true,
  canAlphaFold: false,
  canNgspice: false,
  canBoltz2: false,
  canRfdiffusion: false,
  canDynamics: true,
  canMaterials: true,
};

const target: SimLabTarget = {
  id: "t-le",
  metric: "ligand efficiency",
  comparator: ">=",
  value: 0.3,
  unit: "kcal/mol per heavy atom",
  seededFrom: "poor efficiency",
};

const checkpoint: SimLabCheckpoint = {
  savedAt: "2026-12-18T10:02:00.000Z",
  round: 3,
  lastAttemptIndex: 3,
  archive: [
    {
      blocker: "weak binding",
      mechanism: "halogen swap",
      costBand: "low",
      eliteAttemptId: "att-1",
      distances: [{ targetId: "t-le", distance: 0, unit: "kcal/mol per heavy atom", met: true }],
      visits: 3,
      filledAt: "2026-12-18T10:01:00.000Z",
      updatedAt: "2026-12-18T10:02:00.000Z",
    },
  ],
  bestSoFar: {
    attemptId: "att-1",
    distances: [{ targetId: "t-le", distance: 0, unit: "kcal/mol per heavy atom", met: true }],
  },
  budgetsUsed: { wallClockMs: 180_000, modelCalls: 12, attempts: 3, expensiveEvaluations: 2 },
  pendingAttemptIds: [],
};

const metrics: SimLabMetrics = {
  attempts: 3,
  expensiveEvaluationsSavedByScreening: 1,
  archiveCellsFilled: 1,
  bestSoFarHistory: [{ elapsedMs: 180_000, attempts: 3, distances: checkpoint.bestSoFar.distances }],
  roundsSinceLastImprovement: 3,
};

/** The stop a stuck run carries, produced by the real stuckStop. */
const realStop = () =>
  stuckStop({
    attempts: [
      { attemptId: "att-1", kind: "not-measured" },
      { attemptId: "att-2", kind: "inflated" },
      { attemptId: "att-3", kind: "not-measured" },
    ],
    notMeasured: ["not measured: AutoDock Vina not installed"],
    labs: { labsMissing: [{ lab: "docking", reason: DOCKING_NO_WINDOWS_BUILD }] },
    budgetsUsed: checkpoint.budgetsUsed,
    caps: { wallClockMs: 3_600_000, modelCalls: 200, maxAttempts: 40, roundsWithoutImprovement: 5 },
  })!;

describe("the Simulator Lab journey survives a restart, on A's tables", () => {
  let runId = "";
  let interruptedId = "";
  let before: SimLabRunRecord | null = null;
  let after: SimLabRunRecord | null = null;
  let attemptsAfter: SimLabAttempt[] = [];
  let interruptedAfter: SimLabRunRecord | null = null;
  let markedResumable = -1;
  let labsBefore = "";
  let labsAfter = "";
  let scoreMeasurements: typeof import("../labs/simlab-honesty.js").scoreMeasurements;

  beforeAll(async () => {
    mockUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "forge-simlab-journey-"));

    // --- First run of the app -------------------------------------------
    const first = await loadModules();
    const db1 = first.createDatabase();
    const project = first.createProject(db1, "Aspirin analogues");
    const job = first.createJob(db1, project.id, ["parse", "research", "simulate"]);
    first.completeJob(db1, job.id, "completed");
    // A minimal report payload, the way A's simlab-db.test.ts builds one: the
    // run only names its report by id, so nothing here reads the rest of it.
    const saved = first.saveReport(db1, project.id, job.id, {
      reportVersion: 1,
      generatedAt: "2026-12-18T09:59:00.000Z",
      summary: "Binding is weak and the efficiency is poor.",
    } as unknown as import("../db.js").ReportPayload);

    const run = first.createSimLabRun(db1, {
      projectId: project.id,
      source: { jobId: job.id, reportId: saved.id },
      preset: "overnight",
      caps: { wallClockMs: 3_600_000, modelCalls: 200, maxAttempts: 40, roundsWithoutImprovement: 5 },
      targets: [target],
    });
    runId = run.id;

    first.updateSimLabStatus(db1, runId, "running");
    for (const a of attempts(runId)) first.appendSimLabAttempt(db1, a);
    first.saveSimLabCheckpoint(db1, runId, checkpoint, metrics);

    // The capability report this run saw, from the real reporter.
    labsBefore = JSON.stringify(simLabLabsFromProbe(windowsProbe, "win32"));

    before = first.completeSimLabRun(db1, runId, { stopReason: realStop().stopReason });

    // A second run, still "running" when the app dies.
    const interrupted = first.createSimLabRun(db1, {
      projectId: project.id,
      source: { jobId: job.id, reportId: saved.id },
      preset: "overnight",
      caps: { wallClockMs: 3_600_000, modelCalls: 200, maxAttempts: 40, roundsWithoutImprovement: 5 },
      targets: [],
    });
    interruptedId = interrupted.id;
    first.updateSimLabStatus(db1, interruptedId, "running");

    db1.close();

    // --- The app starts again -------------------------------------------
    const second = await loadModules();
    expect(fs.existsSync(path.join(mockUserDataDir, "forge.db"))).toBe(true);
    const db2 = second.createDatabase();
    // What a real startup does before showing anything.
    markedResumable = second.markInterruptedSimLabRunsResumable(db2);
    after = second.getSimLabRun(db2, runId);
    attemptsAfter = second.listSimLabAttempts(db2, runId);
    interruptedAfter = second.getSimLabRun(db2, interruptedId);
    scoreMeasurements = second.scoreMeasurements;
    // Rebuilt after the restart, by the freshly loaded module.
    const caps = await import("../labs/simlab-caps.js");
    labsAfter = JSON.stringify(caps.simLabLabsFromProbe(windowsProbe, "win32"));
    db2.close();
  });

  afterAll(() => {
    if (mockUserDataDir) fs.rmSync(mockUserDataDir, { recursive: true, force: true });
  });

  it("keeps each measured figure with its value, unit and the lab behind it", () => {
    const one = attemptsAfter.find((a) => a.id === "att-1")!;
    expect(one.measurements[0]).toEqual(measuredLE);
    expect(one.measurements[1]).toEqual(measuredLLE);
    for (const m of one.measurements) {
      if (m.measured) {
        expect(typeof m.value).toBe("number");
        expect(m.unit).not.toBe("");
        expect(m.provenance).toBe("cheminfo");
      }
    }
  });

  it("keeps every not-measured reason word for word, with no value and no unit", () => {
    const docking = attemptsAfter.flatMap((a) => a.measurements).filter((m) => m.name === "binding affinity");
    expect(docking).toHaveLength(3);
    for (const m of docking) {
      expect(m).toEqual(notDocked);
      expect("value" in m).toBe(false);
      expect("unit" in m).toBe(false);
    }
    const invented = attemptsAfter
      .find((a) => a.id === "att-3")!
      .measurements.find((m) => m.name === "ligand efficiency")!;
    expect(invented.measured === false && invented.provenance).toBe(notPotent.provenance);
  });

  it("turns nothing unmeasured into a number", () => {
    const unmeasured = attemptsAfter.flatMap((a) => a.measurements).filter((m) => !m.measured);
    expect(unmeasured.length).toBeGreaterThan(0);
    for (const m of unmeasured) {
      expect(m.measured).toBe(false);
      expect(m.value).toBeUndefined();
      expect(String(m.provenance)).toMatch(/^not measured: /);
    }
  });

  it("keeps the invented compound labelled 'predicted, never made'", () => {
    expect(attemptsAfter.find((a) => a.id === "att-3")!.inventedCompounds).toEqual([
      { name: "fluoro-analogue", smiles: "FC1=CC=CC=C1", label: "predicted, never made" },
    ]);
  });

  it("keeps the rejected inflation attempt's reason in full", () => {
    const rejected = attemptsAfter.find((a) => a.id === "att-2")!;
    expect(rejected.decision).toBe("reject");
    expect(rejected.reason).toBe(INFLATION_REASON);
    expect(rejected.reason).toContain("matched series");
  });

  it("keeps the stop reason the stop module itself produced", () => {
    expect(after).not.toBeNull();
    expect(after!.stopReason).toEqual(before!.stopReason);
    expect(after!.stopReason).toEqual(realStop().stopReason);
    expect(after!.stopReason).toEqual({ kind: "no-measurable-progress", rounds: 3 });
  });

  it("gives the same capability report after the restart, Vina's Windows line included", () => {
    expect(labsAfter).toBe(labsBefore);
    const labs = JSON.parse(labsAfter) as ReturnType<typeof simLabLabsFromProbe>;
    expect(labs.labsMissing.find((m) => m.lab === "docking")?.reason).toBe(DOCKING_NO_WINDOWS_BUILD);
    expect(labs.labsMissing.find((m) => m.lab === "docking")?.reason).toMatch(/AutoDock Vina has no Windows build/);
    expect(labs.labsAvailable).toContain("cheminfo");
    expect(labs.labsAvailable).not.toContain("docking");
  });

  it("does not report a run that was left running as still running", () => {
    expect(markedResumable).toBe(1);
    expect(interruptedAfter!.status).not.toBe("running");
    expect(interruptedAfter!.status).toBe("resumable");
    // The finished run is untouched by that sweep, and keeps its checkpoint.
    expect(after!.status).toBe("completed");
    expect(after!.checkpoint).toEqual(checkpoint);
  });

  it("still refuses to score the restored unmeasured entries", () => {
    const restored = attemptsAfter.find((a) => a.id === "att-1")!.measurements;
    expect(() => scoreMeasurements(restored, [target])).toThrow(/never scored as zero/);
    expect(scoreMeasurements(restored.filter((m) => m.measured), [target])).toEqual([
      { targetId: "t-le", distance: 0, unit: "kcal/mol per heavy atom", met: true },
    ]);
  });

  it("is on A's schema: version 14", async () => {
    const { CURRENT_SCHEMA_VERSION } = await import("../db.js");
    expect(CURRENT_SCHEMA_VERSION).toBe(14);
  });
});
