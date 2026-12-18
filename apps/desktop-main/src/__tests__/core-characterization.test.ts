/**
 * Characterisation tests: the exact outputs of the core engine as it behaves
 * today, pinned before any of it is refactored for speed.
 *
 * These do not say the outputs are right. They say what they are, so that a
 * change meant to be behaviour-preserving (caching candidate tokens, reusing a
 * TypeScript program, batching Python calls) can prove it is. A refactor that
 * changes any value here has changed behaviour, and must either be fixed or
 * come with a deliberate update to the expectation and a reason.
 *
 * Covered:
 *  (a) ranking and seed selection: compareCandidates, candidateDistance,
 *      selectDiverseSeeds on a fixed, seeded candidate set;
 *  (b) scoreForDomain for every domain, including those with no rubric;
 *  (c) a full pipeline run, in demo mode and with the realworld stage driven
 *      by the real exploreCandidates over deterministic stub labs;
 *  (d) failure paths of lab-runner (process errors, exit codes, error replies,
 *      malformed output, timeout, abort), the explorer (a lab throws, a
 *      malformed lab result, a malformed model reply, the time budget,
 *      cancellation) and the stress mix (the same three, plus its budget).
 *
 * Offline and deterministic throughout: the labs and the model are the stubs
 * in src/__bench__/fixtures.ts (seeded, no Math.random), Python is a fake
 * child process, fetch throws, and every clock the code under test accepts is
 * injected. The few values that come from the wall clock regardless (the
 * report's timestamps) are replaced by placeholders before comparison, and
 * only those.
 */
import { EventEmitter } from "node:events";
import { relative, resolve } from "node:path";
import type { DraftRecord, JobLogEntry, JobRecord, LabResults, ParsedIdeaInput, ReportPayload } from "../db.js";

jest.mock("../env.js", () => ({
  loadConfig: () => ({ useMockAgents: true }),
  saveConfig: jest.fn(),
  protectLocalSecret: (value?: string) => value,
  revealLocalSecret: (value?: string) => value,
}));

/*
 * Python is a scripted fake: spawn goes to mockSpawn, which each test either
 * scripts or leaves throwing. Every other way of starting a process is blocked
 * outright and recorded, and afterEach fails the test if one was attempted,
 * so a caller that catches the error cannot hide a real process launch.
 */
const mockSpawn = jest.fn();
const mockBlockedProcessCalls: string[] = [];
jest.mock("node:child_process", () => {
  const blocked = (name: string) => () => {
    mockBlockedProcessCalls.push(name);
    throw new Error(`child_process.${name} is not allowed in the characterisation tests.`);
  };
  return {
    ...jest.requireActual("node:child_process"),
    spawn: (...args: unknown[]) => mockSpawn(...args),
    spawnSync: blocked("spawnSync"),
    execFile: blocked("execFile"),
    execFileSync: blocked("execFileSync"),
    exec: blocked("exec"),
    execSync: blocked("execSync"),
    fork: blocked("fork"),
  };
});

import * as agentsModule from "../analysis-agents.js";
import { exploreCandidates } from "../analysis-agents.js";
import { runAnalysisPipeline } from "../pipeline.js";
import {
  candidateDistance,
  compareCandidates,
  runAutonomousExplorer,
  scoreForDomain,
  selectDiverseSeeds,
  type ExplorerCandidate,
  type ExplorerLabs,
} from "../labs/explorer.js";
import { findLabRunner, listTargets, runBeamBending, runPhysicsCheck } from "../labs/lab-runner.js";
import { runStressMix } from "../labs/stress-mix.js";
import type { VariationLabs } from "../labs/variation.js";
import { explorerLabs, idea, stubClient, syntheticCandidates, variationLabs } from "../__bench__/fixtures.js";

const REPO_ROOT = resolve(__dirname, "..", "..", "..", "..");

// ------------------------------------------------------------------ helpers

/**
 * Replace the values that come from the wall clock with placeholders, and
 * nothing else. Every other field is compared exactly.
 */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const scrub = (value: unknown): unknown => {
  if (typeof value === "string") return ISO_DATE.test(value) ? "<iso-date>" : value;
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([key, entry]) => [key, scrub(entry)]));
  }
  return value;
};

/** JSON round trip, so `undefined` fields compare the way they serialise. */
const plain = <T,>(value: T): unknown => JSON.parse(JSON.stringify(value));

/**
 * Compare against the value the code returns today, captured once and written
 * into EXPECTED at the end of this file.
 *
 * Two guards keep EXPECTED honest. Every test that runs must pin at least one
 * value. And when the whole file runs, every entry in EXPECTED must have been
 * asserted, so an expectation cannot go stale without anyone noticing. That
 * second check is skipped when only some tests ran (`jest -t ...`), because
 * the entries belonging to the filtered-out tests are then unasserted by
 * design. Tests are counted through the `it` wrapper below, which every test
 * in this file is registered with.
 */
const asserted = new Set<string>();
const registeredTests: string[] = [];
let testsRun = 0;
let pinsInCurrentTest = 0;
const pin = (name: string, actual: unknown) => {
  asserted.add(name);
  pinsInCurrentTest += 1;
  expect(Object.prototype.hasOwnProperty.call(EXPECTED, name)).toBe(true);
  expect(scrub(plain(actual))).toEqual(EXPECTED[name]);
};
const jestIt = globalThis.it;
const it = (name: string, fn: () => unknown) => {
  registeredTests.push(name);
  jestIt(name, async () => {
    testsRun += 1;
    pinsInCurrentTest = 0;
    await fn();
    expect(pinsInCurrentTest).toBeGreaterThan(0);
  });
};
afterAll(() => {
  if (testsRun < registeredTests.length) return;
  expect(Object.keys(EXPECTED).filter((name) => !asserted.has(name))).toEqual([]);
});

/** A clock that moves by a fixed step every time it is read. */
const steppingClock = (stepMs: number) => {
  let now = 0;
  return () => (now += stepMs);
};

const withLabs = (over: Partial<ExplorerLabs>): ExplorerLabs => ({ ...explorerLabs(), ...over });
const withVariationLabs = (over: Partial<VariationLabs>): VariationLabs => ({ ...variationLabs(), ...over });

let fetchSpy: jest.SpyInstance | undefined;
beforeEach(() => {
  mockSpawn.mockReset();
  mockSpawn.mockImplementation(() => {
    throw new Error("No Python in the characterisation tests unless a test scripts one.");
  });
  if (typeof globalThis.fetch === "function") {
    fetchSpy = jest.spyOn(globalThis, "fetch").mockImplementation(async () => {
      throw new Error("Network access is not allowed in the characterisation tests.");
    });
  }
});
afterEach(() => {
  // Restore in `finally`: if a guard fails, the spies and timers must still be
  // reset, or one stray call would fail every later test in the file as well.
  const blockedCalls = mockBlockedProcessCalls.splice(0);
  const fetchCalls = fetchSpy?.mock.calls.length ?? 0;
  try {
    expect(fetchCalls).toBe(0);
    expect(blockedCalls).toEqual([]);
  } finally {
    jest.restoreAllMocks();
    jest.useRealTimers();
    fetchSpy = undefined;
  }
});

// ================================================================== (a)

describe("(a) ranking and seed selection", () => {
  const pool = syntheticCandidates(40, 7);
  const ranked = [...pool].sort(compareCandidates);

  it("ranks the fixed candidate set in this order", () => {
    pin("a.rankedOrder", ranked.map((candidate) => `${candidate.id}:${candidate.unscored ? "unscored" : candidate.score}:${candidate.tested.completeness}`));
  });

  it("compares hand-built pairs the same way", () => {
    const base = pool[1]!;
    const make = (over: Partial<ExplorerCandidate>): ExplorerCandidate => ({ ...base, ...over, tested: { ...base.tested, ...(over.tested ?? {}) } });
    const scored80 = make({ id: "s80", score: 80, unscored: undefined });
    const scored60 = make({ id: "s60", score: 60, unscored: undefined });
    const unscoredFull = make({ id: "u100", score: 0, unscored: true, tested: { ...base.tested, completeness: 100, measured: ["a", "b", "c"] } });
    const unscoredHalf = make({ id: "u50", score: 0, unscored: true, tested: { ...base.tested, completeness: 50, measured: ["a"] } });
    const tieMoreTested = make({ id: "t-more", score: 70, unscored: undefined, tested: { ...base.tested, completeness: 75, measured: ["a", "b", "c"] } });
    const tieLessTested = make({ id: "t-less", score: 70, unscored: undefined, tested: { ...base.tested, completeness: 75, measured: ["a"] } });
    pin("a.comparePairs", {
      scoredBeatsUnscored: compareCandidates(scored60, unscoredFull),
      unscoredAfterScored: compareCandidates(unscoredFull, scored60),
      higherScoreFirst: compareCandidates(scored80, scored60),
      unscoredByCompleteness: compareCandidates(unscoredFull, unscoredHalf),
      tieBrokenByMeasuredCount: compareCandidates(tieMoreTested, tieLessTested),
      identical: compareCandidates(scored80, scored80),
    });
  });

  it("measures these distances between the first eight candidates", () => {
    const first = pool.slice(0, 8);
    const matrix = first.map((a) => first.map((b) => candidateDistance(a, b)));
    pin("a.distanceMatrix", matrix);
  });

  it("measures these distances on hand-built pairs, one per branch", () => {
    const base = pool[1]!;
    const make = (over: Partial<ExplorerCandidate>): ExplorerCandidate => ({ ...base, ...over });
    const textOnly = (title: string, rationale: string) => make({ title, rationale, smiles: undefined, realNumbers: {} });
    pin("a.distanceBranches", {
      identical: candidateDistance(base, base),
      textOnlySame: candidateDistance(textOnly("steel truss bracket", "welded"), textOnly("steel truss bracket", "welded")),
      textOnlyDisjoint: candidateDistance(textOnly("steel truss bracket", "welded"), textOnly("oak cantilever shelf", "glued")),
      emptyText: candidateDistance(textOnly("", ""), textOnly("", "")),
      smilesShort: candidateDistance(make({ smiles: "CC", realNumbers: {} }), make({ smiles: "CO", realNumbers: {} })),
      smilesLong: candidateDistance(make({ smiles: "c1ccccc1O", realNumbers: {} }), make({ smiles: "c1ccccc1N", realNumbers: {} })),
      categoricalSame: candidateDistance(make({ smiles: undefined, realNumbers: { receptorLabel: "COX-2" } }), make({ smiles: undefined, realNumbers: { receptorLabel: " cox-2 " } })),
      categoricalDifferent: candidateDistance(make({ smiles: undefined, realNumbers: { receptorLabel: "COX-2" } }), make({ smiles: undefined, realNumbers: { receptorLabel: "EGFR" } })),
      materialKey: candidateDistance(make({ smiles: undefined, realNumbers: { material: { key: "S275" } } }), make({ smiles: undefined, realNumbers: { material: { key: "cfrp" } } })),
      numeric: candidateDistance(make({ smiles: undefined, realNumbers: { safetyFactor: 2, deflectionMm: 5 } }), make({ smiles: undefined, realNumbers: { safetyFactor: 3, deflectionMm: 5 } })),
      numericNonFiniteIgnored: candidateDistance(make({ smiles: undefined, realNumbers: { safetyFactor: Number.NaN } }), make({ smiles: undefined, realNumbers: { safetyFactor: 3 } })),
    });
  });

  it("selects these seeds", () => {
    const ids = (seeds: ExplorerCandidate[]) => seeds.map((seed) => seed.id);
    pin("a.seeds", {
      keep1: ids(selectDiverseSeeds(ranked, 1)),
      keep3: ids(selectDiverseSeeds(ranked, 3)),
      keep5: ids(selectDiverseSeeds(ranked, 5)),
      keep8: ids(selectDiverseSeeds(ranked, 8)),
      keep5weight0: ids(selectDiverseSeeds(ranked, 5, 0)),
      keep5weight1: ids(selectDiverseSeeds(ranked, 5, 1)),
      keep5weightNaN: ids(selectDiverseSeeds(ranked, 5, Number.NaN)),
      keep5weightOutOfRange: ids(selectDiverseSeeds(ranked, 5, 7)),
      keepFractional: ids(selectDiverseSeeds(ranked, 3.9)),
      keepMoreThanPool: ids(selectDiverseSeeds(ranked.slice(0, 4), 10)),
      empty: ids(selectDiverseSeeds([], 3)),
      unscoredLeader: ids(selectDiverseSeeds([...ranked].sort((a, b) => Number(Boolean(b.unscored)) - Number(Boolean(a.unscored))), 4)),
    });
  });
});

// ================================================================== (b)

describe("(b) scoreForDomain", () => {
  const cases: Record<string, Record<string, Record<string, unknown>>> = {
    drug: {
      empty: {},
      strong: { bestAffinityKcalPerMol: -9.5, qed: 0.72, lipinskiBreaks: 0, chemblActivities: 25, faersReports: 2045362, trials: 412 },
      middling: { bestAffinityKcalPerMol: -7.1, qed: 0.5, lipinskiBreaks: 1 },
      weak: { bestAffinityKcalPerMol: -5.2, qed: 0.2, lipinskiBreaks: 3 },
      veryWeak: { bestAffinityKcalPerMol: -3, qed: 0.39 },
    },
    biology: {
      empty: {},
      strong: { bestAffinityKcalPerMol: -9, qed: 0.67, chemblActivities: 3 },
    },
    chemistry: {
      empty: {},
      unparsed: { smilesParsed: false, qed: 0.9, materialFound: true },
      good: { smilesParsed: true, qed: 0.8, lipinskiBreaks: 0, materialFound: true, materialName: "PTFE", chemblActivities: 4 },
      poor: { smilesParsed: true, qed: 0.3, lipinskiBreaks: 2, materialFound: false },
    },
    physics: {
      empty: {},
      close: { dimensionsMatch: true, ratioActualOverTarget: 1.03 },
      within2x: { dimensionsMatch: true, ratioActualOverTarget: 1.4 },
      off: { dimensionsMatch: false, ratioActualOverTarget: 3.2 },
    },
    circuit: {
      empty: {},
      onTarget: { vout: 3.3, targetVoltage: 3.3, totalPowerW: 0.2 },
      near: { vout: 3.0, targetVoltage: 3.3 },
      off: { vout: 1.0, targetVoltage: 3.3, totalPowerW: 900 },
      tinyTarget: { vout: 0.02, targetVoltage: 0 },
    },
    business: {
      empty: {},
      healthy: { ltvToCac: 4.2, paybackMonths: 8, somMedian: 4000000 },
      risky: { ltvToCac: 2, paybackMonths: 20 },
      underwater: { ltvToCac: 0.8, paybackMonths: 40 },
    },
    math: {
      empty: {},
      solvedSmallTrial: { solved: true, sampleSizePerArm: 64 },
      moderate: { solved: false, sampleSizePerArm: 300 },
      huge: { sampleSizePerArm: 5000 },
    },
    engineering: {
      empty: {},
      safe: { safetyFactor: 2.45, deflectionMm: 3.1 },
      marginal: { safetyFactor: 1.5, deflectionMm: 25 },
      fails: { safetyFactor: 0.7, deflectionMm: 40 },
    },
    software: { any: { ltvToCac: 4 } },
    general: { any: { safetyFactor: 3 } },
    unknownDomain: { any: { qed: 0.9 } },
    undefinedDomain: { any: { qed: 0.9 } },
  };

  for (const [domain, inputs] of Object.entries(cases)) {
    it(`scores ${domain}`, () => {
      const results: Record<string, { score: number | null; outcomes: string[] }> = {};
      for (const [label, real] of Object.entries(inputs)) {
        const outcomes: string[] = [];
        const asDomain = (domain === "undefinedDomain" ? undefined : domain) as LabResults["domain"];
        const score = scoreForDomain(asDomain, real, outcomes);
        results[label] = { score, outcomes };
      }
      pin(`b.${domain}`, results);
    });
  }
});

// ================================================================== (c)

const draft: DraftRecord = {
  id: "draft-1",
  projectId: "project-1",
  updatedAt: "2026-01-01T00:00:00.000Z",
  title: "Wall-mounted shelf bracket",
  summary: "A lighter shelf bracket that carries a loaded shelf with margin, ships flat, and is installed by a paid fitting service.",
  description: "A steel or aluminium bracket for a loaded bookshelf.",
  constraints: "Under 1 kg\nSafety factor of at least 2",
  assumptions: "Mounted into a masonry wall",
  targetUsers: "Renters",
  environment: "Indoors",
};

const runPipeline = async () => {
  const job: JobRecord = { id: "job-1", projectId: "project-1", status: "running", startedAt: "2026-01-01T00:00:00.000Z", endedAt: null, logs: [], stages: {} };
  const transitions: string[] = [];
  const snapshot = (): JobRecord => ({ ...job, logs: [...job.logs], stages: { ...job.stages } });
  let parsedIdea: ParsedIdeaInput | null = null;
  const reports: ReportPayload[] = [];
  const runs: string[] = [];
  await runAnalysisPipeline.execute({
    jobId: "job-1",
    projectId: "project-1",
    emitStatus: () => {},
    appendJobLog: (entry: JobLogEntry) => (job.logs.push(entry), snapshot()),
    updateJobStage: (stageId: string, status: string) => {
      job.stages[stageId] = status;
      transitions.push(`${stageId}:${status}`);
      return snapshot();
    },
    completeJob: (status: string) => ((job.status = status), snapshot()),
    recordRun: (status: string) => runs.push(status),
    loadDraft: () => draft,
    loadParsedIdea: () => parsedIdea,
    persistParsedIdea: (input: ParsedIdeaInput) => (parsedIdea = input),
    saveEvidence: () => {},
    saveReport: (report: ReportPayload) => reports.push(report),
    isCancelled: () => false,
  } as unknown as Parameters<typeof runAnalysisPipeline.execute>[0]);
  return {
    status: job.status,
    runs,
    transitions,
    logs: job.logs.map((entry) => ({ ...entry })),
    reports,
  };
};

describe("(c) a full pipeline run", () => {
  it("in demo mode produces this report", async () => {
    const result = await runPipeline();
    pin("c.demo", result);
  });

  it("with the realworld stage driven by exploreCandidates over stub labs produces this report", async () => {
    const realFactory = agentsModule.createAnalysisAgents;
    jest.spyOn(agentsModule, "createAnalysisAgents").mockImplementation((...args) => {
      const real = realFactory(...args);
      return {
        ...real,
        realworld: async (parsedIdea: ParsedIdeaInput | null) => {
          const outcome: { message: string; labResults: LabResults } = {
            message: "Real-world checks ran on stub labs.",
            labResults: { domain: "engineering", secondaryDomains: ["business"], ran: {}, compounds: [] } as unknown as LabResults,
          };
          await exploreCandidates(outcome, {
            parsedIdea: parsedIdea!,
            client: stubClient(42),
            depth: "fast",
            labs: explorerLabs(),
            variationLabs: variationLabs(),
            now: () => 0,
          });
          return outcome;
        },
      };
    });
    const result = await runPipeline();
    pin("c.stubLabs", result);
  });
});

// ================================================================== (d) lab-runner

type ChildScript = {
  stdout?: string;
  stderr?: string;
  code?: number | null;
  error?: { code: string; message: string };
  hang?: boolean;
};

/** A stand-in for the Python child process, scripted per test. */
const fakeChild = (script: ChildScript) => {
  const child = new EventEmitter() as EventEmitter & {
    stdout: EventEmitter;
    stderr: EventEmitter;
    stdin: { end: jest.Mock };
    kill: jest.Mock;
  };
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = jest.fn();
  child.stdin = {
    end: jest.fn(() => {
      if (script.hang) return;
      setImmediate(() => {
        if (script.error) {
          child.emit("error", Object.assign(new Error(script.error.message), { code: script.error.code }));
          return;
        }
        if (script.stdout !== undefined) child.stdout.emit("data", Buffer.from(script.stdout));
        if (script.stderr !== undefined) child.stderr.emit("data", Buffer.from(script.stderr));
        child.emit("close", script.code ?? 0);
      });
    }),
  };
  return child;
};

const PYTHON = process.execPath;
const BEAM_ARGS = { length_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 4000 };

/** Run the beam lab against a scripted child; record what was spawned and what came back. */
const beamWith = async (script: ChildScript) => {
  const child = fakeChild(script);
  mockSpawn.mockImplementation(() => child);
  const outcome = await runBeamBending(BEAM_ARGS, { pythonPath: PYTHON }).then(
    (value) => ({ resolved: value }),
    (error: Error) => ({ rejected: error.message.split(PYTHON).join("<python>") })
  );
  return { outcome, child };
};

describe("(d) lab-runner failure paths", () => {
  it("spawns the bundled runner with the chosen Python and the command on stdin", async () => {
    const { outcome, child } = await beamWith({ stdout: '{"safety_factor": 10.42, "safety_verdict": "safe"}\n' });
    const [command, args, options] = mockSpawn.mock.calls[0] as [string, string[], { cwd: string; stdio: string[] }];
    pin("d.labRunner.spawn", {
      outcome,
      command: command === PYTHON ? "<python>" : command,
      args: args.map((arg) => relative(REPO_ROOT, arg)),
      cwd: relative(REPO_ROOT, options.cwd),
      stdio: options.stdio,
      stdin: JSON.parse(String(child.stdin.end.mock.calls[0]?.[0])),
      runner: relative(REPO_ROOT, findLabRunner()!.runner),
      targets: listTargets().map((target) => target.key),
    });
  });

  it("takes the last JSON line when the lab also prints progress", async () => {
    pin("d.labRunner.progressThenJson", (await beamWith({ stdout: 'loading receptor...\n{"partial": true}\nscoring\n{"safety_factor": 3, "safety_verdict": "safe"}\n' })).outcome);
  });

  it("explains a missing Python", async () => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
    Object.defineProperty(process, "platform", { value: "linux" });
    try {
      pin("d.labRunner.enoent", (await beamWith({ error: { code: "ENOENT", message: "spawn python3 ENOENT" } })).outcome);
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
  });

  it("explains a Python it may not run", async () => {
    pin("d.labRunner.eacces", (await beamWith({ error: { code: "EACCES", message: "spawn EACCES" } })).outcome);
  });

  it("passes any other spawn error through", async () => {
    pin("d.labRunner.otherSpawnError", (await beamWith({ error: { code: "EMFILE", message: "too many open files" } })).outcome);
  });

  it("reports a crash with its exit code and stderr", async () => {
    pin("d.labRunner.crash", (await beamWith({ code: 1, stderr: "Traceback (most recent call last):\n  ModuleNotFoundError: No module named 'numpy'\n" })).outcome);
  });

  it("reports a crash with no stderr", async () => {
    pin("d.labRunner.crashSilent", (await beamWith({ code: 137 })).outcome);
  });

  it("turns the lab's own error reply into a thrown error", async () => {
    pin("d.labRunner.labThrows", (await beamWith({ stdout: '{"error": "length_m must be positive"}\n' })).outcome);
  });

  it("rejects output with no JSON line", async () => {
    pin("d.labRunner.noJson", (await beamWith({ stdout: "Segmentation fault\n" })).outcome);
  });

  it("rejects a JSON line that does not parse", async () => {
    pin("d.labRunner.brokenJson", (await beamWith({ stdout: '{"safety_factor": 3,\n' })).outcome);
  });

  it("accepts a non-zero exit when the lab still replied", async () => {
    pin("d.labRunner.nonZeroWithReply", (await beamWith({ code: 1, stdout: '{"safety_factor": 1.1}\n', stderr: "warning" })).outcome);
  });

  it("passes a well-formed but empty physics reply through as undefined fields", async () => {
    mockSpawn.mockImplementation(() => fakeChild({ stdout: "{}\n" }));
    pin("d.labRunner.physicsEmptyReply", await runPhysicsCheck({ formula: "m*a", substitutions: { m: "2*kg", a: "3*m/s**2" } }, { pythonPath: PYTHON }));
  });

  it("kills the process and rejects when the lab runs out of time", async () => {
    jest.useFakeTimers();
    const child = fakeChild({ hang: true });
    mockSpawn.mockImplementation(() => child);
    const pending = runBeamBending(BEAM_ARGS, { pythonPath: PYTHON }).then(
      (value) => ({ resolved: value }),
      (error: Error) => ({ rejected: error.message })
    );
    jest.advanceTimersByTime(59_999);
    const killedEarly = child.kill.mock.calls.length;
    jest.advanceTimersByTime(1);
    pin("d.labRunner.timeout", { outcome: await pending, killedEarly, kills: child.kill.mock.calls });
  });

  /*
   * Pinned as it is, not as it should be: the abort handler kills the child
   * and rejects but does not clear the time-out timer, so the timer stays
   * armed and kills the (already dead) child a second time when it fires. On
   * real timers that left a 60 s handle open and Jest could not exit, which is
   * why this runs on fake timers and records the leftover timer explicitly.
   */
  it("kills the process and rejects when the run is cancelled", async () => {
    jest.useFakeTimers();
    const child = fakeChild({ hang: true });
    mockSpawn.mockImplementation(() => child);
    const controller = new AbortController();
    const pending = runBeamBending(BEAM_ARGS, { pythonPath: PYTHON, signal: controller.signal }).then(
      (value) => ({ resolved: value }),
      (error: Error) => ({ rejected: error.message })
    );
    controller.abort();
    const outcome = await pending;
    const killsAfterAbort = child.kill.mock.calls.length;
    const timersLeftArmed = jest.getTimerCount();
    jest.advanceTimersByTime(60_000);
    pin("d.labRunner.abort", { outcome, killsAfterAbort, timersLeftArmed, killsAfterTimeoutFires: child.kill.mock.calls });
  });
});

// ================================================================== (d) explorer

const explore = (over: Partial<Parameters<typeof runAutonomousExplorer>[0]> = {}) => {
  const logs: string[] = [];
  return runAutonomousExplorer({
    parsedIdea: idea,
    client: stubClient(42),
    domain: "engineering",
    rounds: 2,
    candidatesPerRound: 3,
    keepTopPerRound: 2,
    labs: explorerLabs(),
    now: () => 0,
    logger: (message) => logs.push(message),
    ...over,
  }).then((report) => ({ report, logs }));
};

describe("(d) explorer failure paths", () => {
  it("runs a clean baseline to compare the failures against", async () => {
    pin("d.explorer.baseline", await explore());
  });

  it("records a lab that throws against the candidate and scores without it", async () => {
    pin("d.explorer.labThrows", await explore({
      labs: withLabs({
        runBeamBending: (async () => {
          throw new Error("beam lab crashed: segmentation fault in solver");
        }) as unknown as ExplorerLabs["runBeamBending"],
      }),
    }));
  });

  it("handles every lab being unavailable", async () => {
    const down = async () => {
      throw new Error("not installed");
    };
    pin("d.explorer.allLabsDown", await explore({
      labs: withLabs({
        runMaterialLookup: down as unknown as ExplorerLabs["runMaterialLookup"],
        runBeamBending: down as unknown as ExplorerLabs["runBeamBending"],
        runColumnBuckling: down as unknown as ExplorerLabs["runColumnBuckling"],
        runHeatConduction: down as unknown as ExplorerLabs["runHeatConduction"],
      }),
    }));
  });

  it("takes a malformed lab result as it comes", async () => {
    pin("d.explorer.malformedLabResult", await explore({
      labs: withLabs({
        runBeamBending: (async () => ({ safety_factor: "n/a", max_deflection_mm: null })) as unknown as ExplorerLabs["runBeamBending"],
        runColumnBuckling: (async () => ({})) as unknown as ExplorerLabs["runColumnBuckling"],
        runMaterialLookup: (async () => ({ key: "" })) as unknown as ExplorerLabs["runMaterialLookup"],
      }),
    }));
  });

  it("survives a model reply that is not JSON", async () => {
    pin("d.explorer.malformedModelReply", await explore({ client: { chat: async () => "I'm sorry, I can't help with that." } }));
  });

  it("survives a model reply with the wrong shape", async () => {
    pin("d.explorer.wrongShapeModelReply", await explore({ client: { chat: async () => JSON.stringify({ candidates: "none", ideas: [{ title: "x" }] }) } }));
  });

  it("survives a model that throws", async () => {
    pin("d.explorer.modelThrows", await explore({
      client: {
        chat: async () => {
          throw new Error("429 rate limited");
        },
      },
    }));
  });

  it("stops on its time budget and says so", async () => {
    pin("d.explorer.budget", await explore({ budgetMs: 1_000, now: steppingClock(150) }));
  });

  it("stops at once when cancelled before it starts", async () => {
    const controller = new AbortController();
    controller.abort();
    pin("d.explorer.cancelledBefore", await explore({ signal: controller.signal }));
  });

  it("stops when cancelled while a lab is running", async () => {
    const controller = new AbortController();
    let calls = 0;
    const labs = withLabs({
      runBeamBending: (async (args: Record<string, number>, options?: { signal?: AbortSignal }) => {
        calls += 1;
        if (calls === 2) controller.abort();
        return explorerLabs().runBeamBending(args, options);
      }) as unknown as ExplorerLabs["runBeamBending"],
    });
    pin("d.explorer.cancelledMidRun", await explore({ signal: controller.signal, labs, concurrency: 1 }));
  });

  it("returns early without a model", async () => {
    pin("d.explorer.noClient", await explore({ client: null }));
  });

  it("returns early for a domain with no schema", async () => {
    pin("d.explorer.noSchema", await explore({ domain: "software" }));
  });
});

// ================================================================== (d) stress mix

const STRESS_INPUTS = {
  beam: { length_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 17_000, youngs_modulus_Pa: 200e9, yield_strength_Pa: 250e6 },
  column: { length_m: 3, width_m: 0.06, height_m: 0.06, youngs_modulus_Pa: 200e9, axial_load_kN: 80 },
};
const stressCandidate = { id: "r1c1", title: "Shelf bracket", domain: "engineering" as const };

const stress = (over: Partial<Parameters<typeof runStressMix>[0]> = {}) =>
  runStressMix({ candidate: stressCandidate, inputs: STRESS_INPUTS, labs: variationLabs(), trials: 6, budgetMs: Infinity, now: () => 0, ...over });

describe("(d) stress-mix failure paths", () => {
  it("runs a clean baseline to compare the failures against", async () => {
    pin("d.stressMix.baseline", await stress());
  });

  it("reports a lab that throws on every call", async () => {
    pin("d.stressMix.labThrows", await stress({
      labs: withVariationLabs({
        runBeamBending: (async () => {
          throw new Error("beam lab crashed");
        }) as unknown as VariationLabs["runBeamBending"],
      }),
    }));
  });

  it("reports a lab that throws part way through the sampling", async () => {
    let calls = 0;
    pin("d.stressMix.labThrowsMidway", await stress({
      labs: withVariationLabs({
        runBeamBending: (async (args: Record<string, number>, options?: { signal?: AbortSignal }) => {
          calls += 1;
          if (calls > 12) throw new Error("beam lab crashed on call 13");
          return variationLabs().runBeamBending(args, options);
        }) as unknown as VariationLabs["runBeamBending"],
      }),
    }));
  });

  it("reports a lab that answers with its own error", async () => {
    pin("d.stressMix.labErrorReply", await stress({
      labs: withVariationLabs({
        runColumnBuckling: (async () => ({ error: "length_m must be positive" })) as unknown as VariationLabs["runColumnBuckling"],
      }),
    }));
  });

  it("takes a malformed lab result as it comes", async () => {
    pin("d.stressMix.malformedLabResult", await stress({
      labs: withVariationLabs({
        runBeamBending: (async () => ({ safety_factor: "n/a" })) as unknown as VariationLabs["runBeamBending"],
        runColumnBuckling: (async () => ({})) as unknown as VariationLabs["runColumnBuckling"],
      }),
    }));
  });

  it("stops on its time budget and says so", async () => {
    pin("d.stressMix.budget", await stress({ budgetMs: 1_000, now: steppingClock(40) }));
  });

  it("stops when cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    pin("d.stressMix.cancelled", await stress({ signal: controller.signal }));
  });
});

// ================================================================== expected values
//
// Captured from the code as it was at the commit that added this file, on
// Node 22. Regenerate only for a deliberate change in behaviour, and say why
// in the commit. Two lab-runner messages quote V8's own JSON.parse error text
// (d.labRunner.noJson, d.labRunner.brokenJson), which can differ between Node
// major versions.

const EXPECTED: Record<string, unknown> = {
  // ---- (a) ranking and seed selection
  "a.rankedOrder": [
    "r3c14:98:50",
    "r1c7:96:75",
    "r2c3:95:50",
    "r0c36:93:25",
    "r2c28:92:100",
    "r2c13:91:25",
    "r1c22:88:100",
    "r4c30:86:100",
    "r4c25:86:50",
    "r1c12:83:100",
    "r3c34:83:50",
    "r2c33:81:75",
    "r0c26:80:100",
    "r0c6:80:75",
    "r0c31:80:50",
    "r3c29:78:75",
    "r0c16:78:50",
    "r4c5:74:100",
    "r0c11:72:50",
    "r3c4:66:75",
    "r0c21:63:100",
    "r1c32:62:100",
    "r1c17:57:75",
    "r1c2:55:25",
    "r3c24:54:100",
    "r1c37:51:75",
    "r4c20:48:50",
    "r3c39:40:100",
    "r4c10:29:100",
    "r4c40:28:75",
    "r3c9:25:100",
    "r2c8:17:25",
    "r3c19:12:75",
    "r2c23:9:50",
    "r2c38:7:75",
    "r4c15:4:75",
    "r1c27:1:75",
    "r2c18:unscored:100",
    "r0c1:unscored:75",
    "r4c35:unscored:75",
  ],
  "a.comparePairs": {
    scoredBeatsUnscored: -1,
    unscoredAfterScored: 1,
    higherScoreFirst: -20,
    unscoredByCompleteness: -50,
    tieBrokenByMeasuredCount: -2,
    identical: 0,
  },
  "a.distanceMatrix": [
    [
      0,
      0.7809145652613757,
      0.23553787731082787,
      0.7525946482210074,
      0.8523328544906861,
      0.8171553191051831,
      0.7377712670186722,
      0.7717250145807073,
    ],
    [
      0.7809145652613757,
      0,
      0.7990003464302994,
      0.7339836068523937,
      0.8019328401159111,
      0.7562315981043127,
      0.2109460638084118,
      0.753600657019395,
    ],
    [
      0.23553787731082787,
      0.7990003464302994,
      0,
      0.8359435336928224,
      0.7723402653101565,
      0.7867202443494397,
      0.8057946843444218,
      0.7687841792338559,
    ],
    [
      0.7525946482210074,
      0.7339836068523937,
      0.8359435336928224,
      0,
      0.8305687327039251,
      0.7706442345582095,
      0.7313036581751351,
      0.7519467247069617,
    ],
    [
      0.8523328544906861,
      0.8019328401159111,
      0.7723402653101565,
      0.8305687327039251,
      0,
      0.8093331120621947,
      0.8545377728293784,
      0.3057819332887576,
    ],
    [
      0.8171553191051831,
      0.7562315981043127,
      0.7867202443494397,
      0.7706442345582095,
      0.8093331120621947,
      0,
      0.7753656603963844,
      0.7592883593078905,
    ],
    [
      0.7377712670186722,
      0.2109460638084118,
      0.8057946843444218,
      0.7313036581751351,
      0.8545377728293784,
      0.7753656603963844,
      0,
      0.7934588143360567,
    ],
    [
      0.7717250145807073,
      0.753600657019395,
      0.7687841792338559,
      0.7519467247069617,
      0.3057819332887576,
      0.7592883593078905,
      0.7934588143360567,
      0,
    ],
  ],
  "a.distanceBranches": {
    identical: 0,
    textOnlySame: 0,
    textOnlyDisjoint: 1,
    emptyText: 0,
    smilesShort: 0.5,
    smilesLong: 0.16666666666666669,
    categoricalSame: 0,
    categoricalDifferent: 0.5,
    materialKey: 0.5,
    numeric: 0.04999999999,
    numericNonFiniteIgnored: 0,
  },
  "a.seeds": {
    keep1: ["r3c14"],
    keep3: ["r3c14", "r0c36", "r1c7"],
    keep5: ["r3c14", "r0c36", "r1c7", "r2c28", "r2c13"],
    keep8: ["r3c14", "r0c36", "r1c7", "r2c28", "r2c13", "r3c34", "r0c26", "r2c3"],
    keep5weight0: ["r3c14", "r1c7", "r2c3", "r0c36", "r2c28"],
    keep5weight1: ["r3c14", "r0c36", "r2c28", "r1c7", "r2c13"],
    keep5weightNaN: ["r3c14", "r0c36", "r1c7", "r2c28", "r2c13"],
    keep5weightOutOfRange: ["r3c14", "r0c36", "r2c28", "r1c7", "r2c13"],
    keepFractional: ["r3c14", "r0c36", "r1c7"],
    keepMoreThanPool: ["r3c14", "r1c7", "r2c3", "r0c36"],
    empty: [],
    unscoredLeader: ["r2c18", "r4c5", "r4c10", "r3c9"],
  },

  // ---- (b) scoreForDomain
  "b.drug": {
    empty: { score: 40, outcomes: [] },
    strong: {
      score: 100,
      outcomes: [
        "Vina best affinity -9.5 kcal/mol",
        "QED 0.72",
        "25 measured bioactivities in ChEMBL",
        "2,045,362 FAERS reports (post-market real-world data)",
        "412 trials on ClinicalTrials.gov",
      ],
    },
    middling: { score: 68, outcomes: ["Vina best affinity -7.1 kcal/mol", "QED 0.5"] },
    weak: { score: 40, outcomes: ["Vina best affinity -5.2 kcal/mol", "QED 0.2"] },
    veryWeak: { score: 40, outcomes: ["Vina best affinity -3 kcal/mol", "QED 0.39"] },
  },
  "b.biology": {
    empty: { score: 40, outcomes: [] },
    strong: { score: 95, outcomes: ["Vina best affinity -9 kcal/mol", "QED 0.67", "3 measured bioactivities in ChEMBL"] },
  },
  "b.chemistry": {
    empty: { score: 40, outcomes: [] },
    unparsed: { score: 15, outcomes: ["structure could not be parsed as a molecule"] },
    good: {
      score: 90,
      outcomes: [
        "structure parses as a valid molecule",
        "QED 0.8",
        "material PTFE found with real properties",
        "4 measured bioactivities in ChEMBL",
      ],
    },
    poor: {
      score: 35,
      outcomes: [
        "structure parses as a valid molecule",
        "QED 0.3",
        "2 Lipinski violations",
        "named material is not in the reference table",
      ],
    },
  },
  "b.physics": {
    empty: { score: 20, outcomes: [] },
    close: { score: 90, outcomes: ["formula matches target within 10%"] },
    within2x: { score: 75, outcomes: ["formula within 2× of target (ratio 1.4)"] },
    off: { score: 5, outcomes: ["formula off by 3.2× — real-world won't match target"] },
  },
  "b.circuit": {
    empty: { score: 50, outcomes: [] },
    onTarget: { score: 80, outcomes: ["Vout within 5% of 3.3V (3.3V)"] },
    near: { score: 60, outcomes: ["Vout within 20% of target"] },
    off: { score: 10, outcomes: ["Vout off target (1V vs 3.3V)", "unrealistic total power 900W — likely bad netlist"] },
    tinyTarget: { score: 60, outcomes: ["Vout within 20% of target"] },
  },
  "b.business": {
    empty: { score: 40, outcomes: [] },
    healthy: { score: 85, outcomes: ["LTV/CAC 4.2 (healthy)", "payback 8 months", "SOM median 4,000,000"] },
    risky: { score: 55, outcomes: ["LTV/CAC 2 (risky)", "payback 20 months"] },
    underwater: { score: 10, outcomes: ["LTV/CAC 0.8 (underwater)", "payback 40 months"] },
  },
  "b.math": {
    empty: { score: 50, outcomes: [] },
    solvedSmallTrial: { score: 100, outcomes: ["equation solved analytically", "feasible trial: n=64 per arm"] },
    moderate: { score: 55, outcomes: ["moderate trial: n=300 per arm"] },
    huge: { score: 40, outcomes: ["very large trial needed: n=5000 per arm"] },
  },
  "b.engineering": {
    empty: { score: 40, outcomes: [] },
    safe: { score: 80, outcomes: ["safety factor 2.45 (safe)"] },
    marginal: { score: 50, outcomes: ["safety factor 1.5 (marginal)"] },
    fails: { score: 15, outcomes: ["safety factor 0.7 (fails)"] },
  },
  "b.software": { any: { score: null, outcomes: [] } },
  "b.general": { any: { score: null, outcomes: [] } },
  "b.unknownDomain": { any: { score: null, outcomes: [] } },
  "b.undefinedDomain": { any: { score: null, outcomes: [] } },

  // ---- (c) full pipeline runs (timestamps replaced by <iso-date>)
  "c.demo": {
    status: "completed",
    runs: ["completed"],
    transitions: [
      "parse:running",
      "parse:completed",
      "evidence:running",
      "evidence:completed",
      "technical:running",
      "technical:completed",
      "novelty:running",
      "novelty:completed",
      "modelling:running",
      "modelling:completed",
      "realworld:running",
      "realworld:skipped",
      "scoring:running",
      "scoring:completed",
      "review:running",
      "review:completed",
      "prototype:running",
      "prototype:completed",
      "cad:running",
      "cad:completed",
      "simulation:running",
      "simulation:completed",
    ],
    logs: [
      { timestamp: "<iso-date>", stage: "pipeline", status: "running", message: "Analysis started" },
      { timestamp: "<iso-date>", stage: "parse", status: "running", message: "Started Parsing" },
      {
        timestamp: "<iso-date>",
        stage: "parse",
        status: "completed",
        message: "Parsed idea generated with offline mock mode.",
      },
      { timestamp: "<iso-date>", stage: "evidence", status: "running", message: "Started Evidence retrieval" },
      {
        timestamp: "<iso-date>",
        stage: "evidence",
        status: "completed",
        message: "Mock evidence generated (3 hits).",
      },
      { timestamp: "<iso-date>", stage: "technical", status: "running", message: "Started Technical reasoning" },
      {
        timestamp: "<iso-date>",
        stage: "technical",
        status: "completed",
        message: "Technical feasibility analysis complete (mock mode).",
      },
      { timestamp: "<iso-date>", stage: "novelty", status: "running", message: "Started Novelty check" },
      {
        timestamp: "<iso-date>",
        stage: "novelty",
        status: "completed",
        message: "Novelty and FTO assessment complete (mock mode).",
      },
      { timestamp: "<iso-date>", stage: "modelling", status: "running", message: "Started Numerical tests" },
      {
        timestamp: "<iso-date>",
        stage: "modelling",
        status: "completed",
        message: "Sample numerical tests run (20000 trials).",
      },
      { timestamp: "<iso-date>", stage: "realworld", status: "running", message: "Started Real-world simulations" },
      {
        timestamp: "<iso-date>",
        stage: "realworld",
        status: "skipped",
        message: "Real-world simulations are not run in demo or offline mode (they need an AI connection).",
      },
      { timestamp: "<iso-date>", stage: "scoring", status: "running", message: "Started Scoring" },
      {
        timestamp: "<iso-date>",
        stage: "scoring",
        status: "completed",
        message: "AI scorecard generated (mock mode).",
      },
      { timestamp: "<iso-date>", stage: "review", status: "running", message: "Started Critical review" },
      {
        timestamp: "<iso-date>",
        stage: "review",
        status: "completed",
        message: "Sample critical review shown (demo mode).",
      },
      { timestamp: "<iso-date>", stage: "prototype", status: "running", message: "Started Prototype plan" },
      {
        timestamp: "<iso-date>",
        stage: "prototype",
        status: "completed",
        message: "Prototype plan generated (mock mode).",
      },
      { timestamp: "<iso-date>", stage: "cad", status: "running", message: "Started 3D generation" },
      { timestamp: "<iso-date>", stage: "cad", status: "completed", message: "Primitive CAD plan generated." },
      { timestamp: "<iso-date>", stage: "simulation", status: "running", message: "Started Simulation" },
      {
        timestamp: "<iso-date>",
        stage: "simulation",
        status: "completed",
        message: "Simulation generated with Mock (offline).",
      },
      { timestamp: "<iso-date>", stage: "pipeline", status: "completed", message: "Analysis complete" },
    ],
    reports: [
      {
        reportVersion: 1,
        computedScore: {
          buildability: {
            value: 52,
            components: [
              {
                label: "requirement satisfaction",
                points: 20.3,
                outOf: 45,
                basis: "45.2% of 20000 trials met every requirement at once",
              },
              {
                label: "per-requirement margin",
                points: 13.4,
                outOf: 20,
                basis: "requirements pass individually at a mean of 67% (66%, 69%)",
              },
            ],
          },
          originality: {
            value: 90,
            components: [
              {
                label: "no prior art found",
                points: 100,
                outOf: 100,
                basis: "2 retrieved sources examined for overlap; this is the starting point before they are counted",
              },
              { label: "high-overlap prior art", points: 0, outOf: 0, basis: "none found", policy: true },
              {
                label: "adjacent prior art",
                points: -10,
                outOf: 0,
                basis: "1 source covering overlapping territory",
                policy: true,
              },
            ],
          },
          confidence: {
            value: 26,
            components: [
              {
                label: "labs that returned a result",
                points: 0,
                outOf: 40,
                basis: "no lab returned a result, so nothing here is backed by one",
                policy: true,
              },
              { label: "physics checked", points: 0, outOf: 20, basis: "no formula was checked", policy: true },
              { label: "numerical simulation", points: 20, outOf: 20, basis: "20,000 trials run", policy: true },
              { label: "independent sources", points: 6, outOf: 20, basis: "3 retrieved", policy: true },
            ],
          },
        },
        generatedAt: "<iso-date>",
        summary: "Sample verdict from demo mode: buildable with known parts, with integration and real-world durability as the open questions. The scenario check raised the buildability score by 3 points.",
        decision: {
          verdict: "Hold",
          confidence: 63,
          rationale: "Score 73/100. Scenario check 52/100. 3 sources reviewed.",
          nextSteps: [
            "Define the minimum viable prototype (MVP) scope for Wall-mounted shelf bracket.",
            "Source initial materials and components from local suppliers or distributors.",
            "Build a benchtop proof-of-concept addressing the primary functional requirement.",
          ],
        },
        scorecard: {
          overall: 73,
          technicalPlausibility: 73,
          noveltyRisk: 70,
          complexity: 72,
          costRealism: 74,
          assumptionImpact: 82,
          rationale: {
            overall: "Sample verdict from demo mode: buildable with known parts, with integration and real-world durability as the open questions. The scenario check raised the buildability score by 3 points.",
            technicalPlausibility: "Sample score: estimated from the 2 limit(s) in the brief and an early technology readiness level. Scenario check adjustment: +3 points.",
            noveltyRisk: "Sample score: low overlap with the sample sources.",
            complexity: "Sample score: 2 stated limit(s) suggest a moderately complex build.",
            costRealism: "Sample score: 1 open assumption(s) affect the cost estimate.",
            assumptionImpact: "Sample score: 1 assumption(s) could change the outcome if they prove wrong.",
          },
        },
        analysisMode: "demo",
        technical: {
          feasibilityScore: 70,
          trlLevel: 3,
          keySubproblems: [
            "Validate core mechanism under operating conditions",
            "Confirm material compatibility with environment constraints",
            "Verify manufacturing tolerances are achievable at scale",
          ],
          engineeringRisks: [
            "Integration complexity between subsystems",
            "Thermal or mechanical stress under extreme conditions",
            "Supply chain availability for specialised components",
          ],
          rationale: "Sample assessment from demo mode: the concept uses established components, so the main work is integration and proving the core mechanism under real conditions. Connect an AI for an assessment of your actual idea.",
        },
        novelty: {
          noveltyScore: 70,
          ftoStatus: "clear",
          differentiators: [
            "Applies an established mechanism to a new use case",
            "Unique combination of functional elements not found in prior art",
            "Distinctive user interaction model compared to existing solutions",
          ],
          conflictsFound: [
            {
              title: "Sample source A: earlier concept similar to “Wall-mounted shelf bracket”",
              overlapLevel: "medium",
              note: "Sample comparison shown in demo mode.",
            },
            {
              title: "Sample source B: product with overlapping features",
              overlapLevel: "low",
              note: "Sample comparison shown in demo mode.",
            },
          ],
          rationale: "Sample assessment from demo mode: similar products exist, but none of the sample sources combine the same features. Connect an AI and a patent search for a real comparison.",
        },
        assumptions: ["Mounted into a masonry wall"],
        risks: [
          "Integration complexity between subsystems",
          "Thermal or mechanical stress under extreme conditions",
          "Supply chain availability for specialised components",
        ],
        evidence: {
          count: 3,
          highlights: [
            {
              id: "mock-wall-mounted-shelf-bracket-1",
              title: "Sample source A: earlier concept similar to “Wall-mounted shelf bracket”",
              snippet: "Sample entry shown in demo mode. A real analysis lists what your connected patent search returns.",
              score: 62,
            },
            {
              id: "mock-wall-mounted-shelf-bracket-2",
              title: "Sample source B: product with overlapping features",
              snippet: "Sample entry shown in demo mode. Real sources link to the original document.",
              score: 55,
            },
            {
              id: "mock-wall-mounted-shelf-bracket-3",
              title: "Sample source C: adjacent technology",
              snippet: "Sample entry shown in demo mode.",
              score: 48,
            },
          ],
        },
        prototypePlan: [
          "Define the minimum viable prototype (MVP) scope for Wall-mounted shelf bracket.",
          "Source initial materials and components from local suppliers or distributors.",
          "Build a benchtop proof-of-concept addressing the primary functional requirement.",
          "Run a structured test against success criteria: measure key performance metrics.",
          "Document failure modes encountered and iterate on design.",
          "Estimate bill-of-materials cost and identify supply chain risks.",
          "Prepare a short demo video and summary for stakeholder review.",
        ],
        cad: {
          summary: "Generated a primitive box model placeholder. Export blueprint and STL to continue CAD work.",
          outputs: ["Blueprint (SVG)", "Prototype STL (box)"],
          primitive: "box",
          dimensions: { width: 100, height: 60, depth: 40, unit: "mm" },
          engine: "primitive",
          engineLabel: "Primitive",
        },
        simulation: {
          summary: "Mock simulation summary (offline mode).",
          findings: [
            "Prototype feasibility assumed viable at small scale.",
            "Key risks: component sourcing and tolerance calibration.",
          ],
          confidence: 52,
          testMatrix: [{ label: "Baseline mechanism check", viability: 52, status: "hold", notes: "Mock baseline assessment." }],
          timeline: [{ label: "Mock simulation", durationMs: 1200, status: "completed" }],
          scenarioHeatmap: { rows: ["Mechanism"], cols: ["Viability", "Risk"], values: [[52, 38]] },
          failureModes: [{ title: "Component sourcing uncertainty", severity: "medium" }],
          realityGap: { score: 48, label: "Moderate gap", drivers: ["Mock data only", "Assumptions not validated"] },
          validationPlan: [
            "Document key assumptions and define measurable pass/fail metrics.",
            "Run sensitivity analysis across the highest-impact variables.",
            "Stage validation from component tests to integrated prototype.",
          ],
          parameterSweep: ["Material availability vs. cost", "Performance vs. safety margin", "Thermal limits vs. duty cycle"],
          materials: [
            {
              item: "Primary structural material",
              quantity: "TBD kg (prototype range)",
              criticality: "high",
              notes: "Estimate ranges; validate with vendors and lab tests.",
            },
            {
              item: "Control electronics",
              quantity: "1–2 sets",
              criticality: "high",
              notes: "Estimate ranges; validate with vendors and lab tests.",
            },
          ],
          actionPlan: [
            "Define success criteria and pass/fail thresholds.",
            "Confirm material availability and lead times.",
            "Build a low-fidelity prototype for core mechanism validation.",
            "Run a parameter sweep for key constraints.",
            "Execute validation tests and document results.",
            "Iterate before scaling up.",
          ],
          attempts: [
            {
              label: "Mock attempt A",
              hypothesis: "Baseline prototype uses standard components.",
              approach: "Assemble low-fidelity prototype and validate core mechanism.",
              viability: 58,
              blockers: ["Requires lab bench validation."],
              nextSteps: ["Build prototype", "Test critical constraints"],
            },
            {
              label: "Mock attempt B",
              hypothesis: "Alternative materials reduce cost and complexity.",
              approach: "Swap materials and re-run tolerance checks.",
              viability: 49,
              blockers: ["Material availability unknown."],
              nextSteps: ["Source materials", "Recalculate tolerances"],
            },
          ],
          success: true,
          recommendedPath: "Assemble low-fidelity prototype and validate core mechanism.",
          engine: "mock",
          engineLabel: "Mock (offline)",
        },
        numericalTests: {
          title: "Sample model: unit cost and battery life",
          trials: 20000,
          allPassRate: 45.2,
          requirements: [
            {
              label: "Unit cost stays under £15",
              output: "unit_cost",
              op: "<=",
              target: 15,
              targetStated: false,
              drivers: [
                { label: "Cost of parts per unit", influence: 0.87 },
                { label: "Assembly and test per unit", influence: 0.48 },
              ],
              unit: "£",
              passRate: 65.8,
              p5: 10.84,
              median: 14.03,
              p95: 17.81,
              mainDriver: { label: "Cost of parts per unit", influence: 0.87 },
            },
            {
              label: "Runs for six months on one charge",
              output: "life_days",
              op: ">=",
              target: 180,
              targetStated: false,
              drivers: [
                { label: "Average current draw", influence: 0.88 },
                { label: "Usable battery capacity", influence: 0.29 },
              ],
              unit: "days",
              passRate: 68.6,
              p5: 125.3,
              median: 218.1,
              p95: 405.2,
              mainDriver: { label: "Average current draw", influence: 0.88 },
            },
          ],
          inputs: [
            {
              name: "parts_cost",
              label: "Cost of parts per unit",
              unit: "£",
              low: 6,
              likely: 9,
              high: 15,
              basis: "Sample figures",
            },
            {
              name: "assembly_cost",
              label: "Assembly and test per unit",
              unit: "£",
              low: 2,
              likely: 3.5,
              high: 7,
              basis: "Sample figures",
            },
            {
              name: "capacity_mAh",
              label: "Usable battery capacity",
              unit: "mAh",
              low: 1500,
              likely: 2200,
              high: 2600,
              basis: "Sample figures",
            },
            {
              name: "draw_mA",
              label: "Average current draw",
              unit: "mA",
              low: 0.15,
              likely: 0.3,
              high: 0.8,
              basis: "Sample figures",
            },
          ],
          outputs: [
            { name: "unit_cost", label: "Unit cost", unit: "£", formula: "parts_cost + assembly_cost" },
            { name: "life_days", label: "Battery life", unit: "days", formula: "capacity_mAh / draw_mA / 24" },
          ],
          sample: true,
        },
        criticalReview: {
          reviewers: ["Sample reviewer"],
          objections: [
            {
              claim: "The battery-life target depends on an average current that has not been measured on real hardware.",
              severity: "serious",
              ruling: "Stands. The numerical test shows the target is missed in a large share of trials. Sample text shown in demo mode.",
              stands: true,
            },
            {
              claim: "Similar monitors are already on sale, so the idea competes on price alone.",
              severity: "minor",
              ruling: "Partly stands. Sample text shown in demo mode.",
              stands: true,
            },
          ],
          adjustments: {},
          conclusion: "Sample conclusion. A real analysis has an independent reviewer attack the result and an adjudicator decide what survives.",
          decisiveTests: ["Measure average current on a breadboard prototype for 48 hours."],
        },
      },
    ],
  },
  "c.stubLabs": {
    "status": "completed",
    "runs": [
      "completed"
    ],
    "transitions": [
      "parse:running",
      "parse:completed",
      "evidence:running",
      "evidence:completed",
      "technical:running",
      "technical:completed",
      "novelty:running",
      "novelty:completed",
      "modelling:running",
      "modelling:completed",
      "realworld:running",
      "realworld:completed",
      "scoring:running",
      "scoring:completed",
      "review:running",
      "review:completed",
      "prototype:running",
      "prototype:completed",
      "cad:running",
      "cad:completed",
      "simulation:running",
      "simulation:completed"
    ],
    "logs": [
      {
        "timestamp": "<iso-date>",
        "stage": "pipeline",
        "status": "running",
        "message": "Analysis started"
      },
      {
        "timestamp": "<iso-date>",
        "stage": "parse",
        "status": "running",
        "message": "Started Parsing"
      },
      {
        "timestamp": "<iso-date>",
        "stage": "parse",
        "status": "completed",
        "message": "Parsed idea generated with offline mock mode."
      },
      {
        "timestamp": "<iso-date>",
        "stage": "evidence",
        "status": "running",
        "message": "Started Evidence retrieval"
      },
      {
        "timestamp": "<iso-date>",
        "stage": "evidence",
        "status": "completed",
        "message": "Mock evidence generated (3 hits)."
      },
      {
        "timestamp": "<iso-date>",
        "stage": "technical",
        "status": "running",
        "message": "Started Technical reasoning"
      },
      {
        "timestamp": "<iso-date>",
        "stage": "technical",
        "status": "completed",
        "message": "Technical feasibility analysis complete (mock mode)."
      },
      {
        "timestamp": "<iso-date>",
        "stage": "novelty",
        "status": "running",
        "message": "Started Novelty check"
      },
      {
        "timestamp": "<iso-date>",
        "stage": "novelty",
        "status": "completed",
        "message": "Novelty and FTO assessment complete (mock mode)."
      },
      {
        "timestamp": "<iso-date>",
        "stage": "modelling",
        "status": "running",
        "message": "Started Numerical tests"
      },
      {
        "timestamp": "<iso-date>",
        "stage": "modelling",
        "status": "completed",
        "message": "Sample numerical tests run (20000 trials)."
      },
      {
        "timestamp": "<iso-date>",
        "stage": "realworld",
        "status": "running",
        "message": "Started Real-world simulations"
      },
      {
        "timestamp": "<iso-date>",
        "stage": "realworld",
        "status": "completed",
        "message": "Real-world checks ran on stub labs. Autonomous exploration tried 14 approaches across 2 round. Best: \"folded oak bracket #2\" at 80/100 with real tools. It also explored business, where the best of 6 scored 85/100. Those scores come from each domain's own rubric and are not comparable with the figure above. How much room \"folded oak bracket #2\" has before it breaks:\n  load on the beam: still \"safe\" at 4x, the end of the range searched \u2014 no flip found, which is not the same as no limit.\n  axial load on the column: no margin to measure \u2014 The column lab returns a critical load and is told no axial load to compare it with, so there is no verdict to flip.\n  temperature difference across the wall: no margin to measure \u2014 The heat lab reports a heat flow and is told no limit to judge it against, so there is no verdict to flip. Everything going wrong at once for \"folded oak bracket #2\":\n  beam bending (load on the beam at 4x):\n    worst case: no worse than as proposed (\"safe\"). Every axis at its worst together and the lab still calls it \"safe\", which is what it called the design as proposed.\n    24 of 24 judged combinations came out no worse than as proposed (\"safe\") (100%, 95% interval 0.862019 to 1): share of sampled combinations within these ranges.\n  heat path: nothing to combine \u2014 The heat lab reports a heat flow and is told no limit to judge it against, so there is no verdict to flip. Making it sturdier: not needed, no measured worst-case corner broke. Varied conditions for \"folded oak bracket #2\" \u2014 the same tools run again at 7 other operating points:\n  25% over the stated load (beam bending) \u2014 degrades.\n     safety factor (beam bending): 10.85508408073953 \u2192 8.684067264591626 (-20%).\n     maximum bending stress (beam bending): 4.606136592595939 \u2192 5.757670740744923 (+25%) \u2014 no pass/fail line here.\n     maximum deflection (beam bending): 0.21920395300265036 \u2192 0.27400494125331293 (+25%) \u2014 no pass/fail line here.\n  50% over the stated load (beam bending) \u2014 degrades.\n     safety factor (beam bending): 10.85508408073953 \u2192 7.236722720493021 (-33.3%).\n     maximum bending stress (beam bending): 4.606136592595939 \u2192 6.909204888893908 (+50%) \u2014 no pass/fail line here.\n     maximum deflection (beam bending): 0.21920395300265036 \u2192 0.3288059295039755 (+50%) \u2014 no pass/fail line here.\n  5% under on section height (beam bending) \u2014 degrades.\n     safety factor (beam bending): 10.85508408073953 \u2192 9.796713382867427 (-9.7%).\n     maximum bending stress (beam bending): 4.606136592595939 \u2192 5.103752457170015 (+10.8%) \u2014 no pass/fail line here.\n     maximum deflection (beam bending): 0.21920395300265036 \u2192 0.2556687015630854 (+16.6%) \u2014 no pass/fail line here.\n  5% under on section width (beam bending) \u2014 holds.\n     safety factor (beam bending): 10.85508408073953 \u2192 10.312329876702554 (-5%).\n     maximum bending stress (beam bending): 4.606136592595939 \u2192 4.848564834311514 (+5.3%) \u2014 no pass/fail line here.\n     maximum deflection (beam bending): 0.21920395300265036 \u2192 0.2307410031606846 (+5.3%) \u2014 no pass/fail line here.\n  5% under on section height (column buckling) \u2014 holds.\n     Euler critical buckling load (column buckling): 633.8175676065531 \u2192 602.1266892262255 (-5%) \u2014 no pass/fail line here.\n  50% larger temperature difference across the wall (heat path) \u2014 degrades.\n     conductive heat flow (heat path): 2.706702787066003 \u2192 4.060054180599004 (+50%) \u2014 no pass/fail line here.\n  half the temperature difference across the wall (heat path) \u2014 degrades.\n     conductive heat flow (heat path): 2.706702787066003 \u2192 1.3533513935330015 (-50%) \u2014 no pass/fail line here.\n  Survived every condition tried: safety factor (beam bending); maximum bending stress (beam bending); maximum deflection (beam bending); Euler critical buckling load (column buckling); conductive heat flow (heat path).\n  \"Degrades\" means a figure moved by 10% or more without crossing a line any lab draws. That 10% is this tool's own threshold, not a standard from the lab. [business] Redesign for \"fitting service plan #15\" \u2014 one design variable changed at a time, each version put back through the same real tools under the same conditions:\n  20% lower acquisition cost [business] \u2014 KEPT. unitEconomics.cac 58.32985577639192 \u2192 46.663885; breaking conditions 4 \u2192 2.\nThe change kept is the only one applied: unitEconomics.cac (business) moved to 46.663885. It is a computational prediction from the same tools, not a tested build, and the figures it did not fix are still open.\nEach change is bounded (dimensions within 15%, material to the next-stronger entry in the curated table, price within 10%) so that a kept change is one somebody could actually make; a redesign allowed to move a variable without limit would always \"survive\" and would mean nothing. [business] How much room \"fitting service plan #15\" has before it breaks:\n  cost of acquiring a customer: holds to 72.6563% over, then the lab calls it \"risky\" (at 80.568137).\n  monthly churn: holds to 72.6563% over, then the lab calls it \"risky\" (at 0.171425).\n  Several things going wrong at once:\n    cost of acquiring a customer and monthly churn together \u2014 FAILS. Each is inside its own measured room at this point, and together they are not: the lab calls this \"risky\". [business] Everything going wrong at once for \"fitting service plan #15\":\n  unit economics (cost of acquiring a customer at 1.726563x, monthly churn at 1.726563x):\n    worst case: FAILS. Every axis at its worst together and the lab calls it \"risky\", against \"healthy\" as proposed.\n    10 of 24 judged combinations came out no worse than as proposed (\"healthy\") (42%, 95% interval 0.244673 to 0.611657): share of sampled combinations within these ranges. [business] Making it sturdier: no change was shown to help unit economics. A worst-case corner that still breaks is not a pass. [business] Varied conditions for \"fitting service plan #15\" \u2014 the same tools run again at 6 other operating points:\n  acquisition cost 50% higher \u2014 BREAKS.\n     lifetime value over acquisition cost: 4.143321455957116 \u2192 2.762214303971411 (-33.3%) \u2014 past the line the lab draws.\n     lifetime value: 241.6793429612088 \u2192 241.6793429612088 (0%) \u2014 no pass/fail line here.\n     payback period: 2.4308558445982764 \u2192 3.6462837668974144 (+50%) \u2014 no pass/fail line here.\n  acquisition cost doubled \u2014 BREAKS.\n     lifetime value over acquisition cost: 4.143321455957116 \u2192 2.071660727978558 (-50%) \u2014 past the line the lab draws.\n     lifetime value: 241.6793429612088 \u2192 241.6793429612088 (0%) \u2014 no pass/fail line here.\n     payback period: 2.4308558445982764 \u2192 4.861711689196553 (+100%) \u2014 no pass/fail line here.\n  churn 50% worse \u2014 BREAKS.\n     lifetime value over acquisition cost: 4.143321455957116 \u2192 2.762214303971411 (-33.3%) \u2014 past the line the lab draws.\n     lifetime value: 241.6793429612088 \u2192 161.1195619741392 (-33.3%) \u2014 no pass/fail line here.\n     payback period: 2.4308558445982764 \u2192 2.4308558445982764 (0%) \u2014 no pass/fail line here.\n  churn doubled \u2014 BREAKS.\n     lifetime value over acquisition cost: 4.143321455957116 \u2192 2.071660727978558 (-50%) \u2014 past the line the lab draws.\n     lifetime value: 241.6793429612088 \u2192 120.8396714806044 (-50%) \u2014 no pass/fail line here.\n     payback period: 2.4308558445982764 \u2192 2.4308558445982764 (0%) \u2014 no pass/fail line here.\n  10% price cut \u2014 degrades.\n     lifetime value over acquisition cost: 4.143321455957116 \u2192 3.728989310361404 (-10%).\n     lifetime value: 241.6793429612088 \u2192 217.51140866508788 (-10%) \u2014 no pass/fail line here.\n     payback period: 2.4308558445982764 \u2192 2.700950938442529 (+11.1%) \u2014 no pass/fail line here.\n  gross margin 5 points lower \u2014 holds.\n     lifetime value over acquisition cost: 4.143321455957116 \u2192 3.8849920486298215 (-6.2%).\n     lifetime value: 241.6793429612088 \u2192 226.6110258890069 (-6.2%) \u2014 no pass/fail line here.\n     payback period: 2.4308558445982764 \u2192 2.5924936399329246 (+6.6%) \u2014 no pass/fail line here.\n  Did not survive: lifetime value over acquisition cost (under acquisition cost 50% higher, acquisition cost doubled, churn 50% worse, churn doubled).\n  Survived every condition tried: lifetime value; payback period.\n  Not modelled by anything here, so untested rather than fine: temperature (a subscription has no operating temperature, and no tool here models weather, seasonality or anything else that temperature could stand in for.) mechanical load (nothing mechanical is being loaded. The nearest real question -- what happens when retention gets worse -- is measured below as churn.)\n  \"Degrades\" means a figure moved by 10% or more without crossing a line any lab draws. That 10% is this tool's own threshold, not a standard from the lab."
      },
      {
        "timestamp": "<iso-date>",
        "stage": "scoring",
        "status": "running",
        "message": "Started Scoring"
      },
      {
        "timestamp": "<iso-date>",
        "stage": "scoring",
        "status": "completed",
        "message": "AI scorecard generated (mock mode)."
      },
      {
        "timestamp": "<iso-date>",
        "stage": "review",
        "status": "running",
        "message": "Started Critical review"
      },
      {
        "timestamp": "<iso-date>",
        "stage": "review",
        "status": "completed",
        "message": "Sample critical review shown (demo mode)."
      },
      {
        "timestamp": "<iso-date>",
        "stage": "prototype",
        "status": "running",
        "message": "Started Prototype plan"
      },
      {
        "timestamp": "<iso-date>",
        "stage": "prototype",
        "status": "completed",
        "message": "Prototype plan generated (mock mode)."
      },
      {
        "timestamp": "<iso-date>",
        "stage": "cad",
        "status": "running",
        "message": "Started 3D generation"
      },
      {
        "timestamp": "<iso-date>",
        "stage": "cad",
        "status": "completed",
        "message": "Primitive CAD plan generated."
      },
      {
        "timestamp": "<iso-date>",
        "stage": "simulation",
        "status": "running",
        "message": "Started Simulation"
      },
      {
        "timestamp": "<iso-date>",
        "stage": "simulation",
        "status": "completed",
        "message": "Simulation generated with Mock (offline)."
      },
      {
        "timestamp": "<iso-date>",
        "stage": "pipeline",
        "status": "completed",
        "message": "Analysis complete"
      }
    ],
    "reports": [
      {
        "reportVersion": 1,
        "computedScore": {
          "buildability": {
            "value": 52,
            "components": [
              {
                "label": "requirement satisfaction",
                "points": 20.3,
                "outOf": 45,
                "basis": "45.2% of 20000 trials met every requirement at once"
              },
              {
                "label": "per-requirement margin",
                "points": 13.4,
                "outOf": 20,
                "basis": "requirements pass individually at a mean of 67% (66%, 69%)"
              }
            ]
          },
          "originality": {
            "value": 90,
            "components": [
              {
                "label": "no prior art found",
                "points": 100,
                "outOf": 100,
                "basis": "2 retrieved sources examined for overlap; this is the starting point before they are counted"
              },
              {
                "label": "high-overlap prior art",
                "points": 0,
                "outOf": 0,
                "basis": "none found",
                "policy": true
              },
              {
                "label": "adjacent prior art",
                "points": -10,
                "outOf": 0,
                "basis": "1 source covering overlapping territory",
                "policy": true
              }
            ]
          },
          "confidence": {
            "value": 39,
            "components": [
              {
                "label": "labs that returned a result",
                "points": 13.3,
                "outOf": 40,
                "basis": "1 independent lab produced a result",
                "policy": true
              },
              {
                "label": "physics checked",
                "points": 0,
                "outOf": 20,
                "basis": "no formula was checked",
                "policy": true
              },
              {
                "label": "numerical simulation",
                "points": 20,
                "outOf": 20,
                "basis": "20,000 trials run",
                "policy": true
              },
              {
                "label": "independent sources",
                "points": 6,
                "outOf": 20,
                "basis": "3 retrieved",
                "policy": true
              }
            ]
          }
        },
        "generatedAt": "<iso-date>",
        "summary": "Sample verdict from demo mode: buildable with known parts, with integration and real-world durability as the open questions. The scenario check raised the buildability score by 3 points.",
        "decision": {
          "verdict": "Hold",
          "confidence": 63,
          "rationale": "Score 73/100. Scenario check 52/100. 3 sources reviewed.",
          "nextSteps": [
            "Define the minimum viable prototype (MVP) scope for Wall-mounted shelf bracket.",
            "Source initial materials and components from local suppliers or distributors.",
            "Build a benchtop proof-of-concept addressing the primary functional requirement."
          ]
        },
        "scorecard": {
          "overall": 73,
          "technicalPlausibility": 73,
          "noveltyRisk": 70,
          "complexity": 72,
          "costRealism": 74,
          "assumptionImpact": 82,
          "rationale": {
            "overall": "Sample verdict from demo mode: buildable with known parts, with integration and real-world durability as the open questions. The scenario check raised the buildability score by 3 points.",
            "technicalPlausibility": "Sample score: estimated from the 2 limit(s) in the brief and an early technology readiness level. Scenario check adjustment: +3 points.",
            "noveltyRisk": "Sample score: low overlap with the sample sources.",
            "complexity": "Sample score: 2 stated limit(s) suggest a moderately complex build.",
            "costRealism": "Sample score: 1 open assumption(s) affect the cost estimate.",
            "assumptionImpact": "Sample score: 1 assumption(s) could change the outcome if they prove wrong."
          }
        },
        "analysisMode": "demo",
        "technical": {
          "feasibilityScore": 70,
          "trlLevel": 3,
          "keySubproblems": [
            "Validate core mechanism under operating conditions",
            "Confirm material compatibility with environment constraints",
            "Verify manufacturing tolerances are achievable at scale"
          ],
          "engineeringRisks": [
            "Integration complexity between subsystems",
            "Thermal or mechanical stress under extreme conditions",
            "Supply chain availability for specialised components"
          ],
          "rationale": "Sample assessment from demo mode: the concept uses established components, so the main work is integration and proving the core mechanism under real conditions. Connect an AI for an assessment of your actual idea."
        },
        "novelty": {
          "noveltyScore": 70,
          "ftoStatus": "clear",
          "differentiators": [
            "Applies an established mechanism to a new use case",
            "Unique combination of functional elements not found in prior art",
            "Distinctive user interaction model compared to existing solutions"
          ],
          "conflictsFound": [
            {
              "title": "Sample source A: earlier concept similar to \u201cWall-mounted shelf bracket\u201d",
              "overlapLevel": "medium",
              "note": "Sample comparison shown in demo mode."
            },
            {
              "title": "Sample source B: product with overlapping features",
              "overlapLevel": "low",
              "note": "Sample comparison shown in demo mode."
            }
          ],
          "rationale": "Sample assessment from demo mode: similar products exist, but none of the sample sources combine the same features. Connect an AI and a patent search for a real comparison."
        },
        "assumptions": [
          "Mounted into a masonry wall"
        ],
        "risks": [
          "Integration complexity between subsystems",
          "Thermal or mechanical stress under extreme conditions",
          "Supply chain availability for specialised components"
        ],
        "evidence": {
          "count": 3,
          "highlights": [
            {
              "id": "mock-wall-mounted-shelf-bracket-1",
              "title": "Sample source A: earlier concept similar to \u201cWall-mounted shelf bracket\u201d",
              "snippet": "Sample entry shown in demo mode. A real analysis lists what your connected patent search returns.",
              "score": 62
            },
            {
              "id": "mock-wall-mounted-shelf-bracket-2",
              "title": "Sample source B: product with overlapping features",
              "snippet": "Sample entry shown in demo mode. Real sources link to the original document.",
              "score": 55
            },
            {
              "id": "mock-wall-mounted-shelf-bracket-3",
              "title": "Sample source C: adjacent technology",
              "snippet": "Sample entry shown in demo mode.",
              "score": 48
            }
          ]
        },
        "prototypePlan": [
          "Define the minimum viable prototype (MVP) scope for Wall-mounted shelf bracket.",
          "Source initial materials and components from local suppliers or distributors.",
          "Build a benchtop proof-of-concept addressing the primary functional requirement.",
          "Run a structured test against success criteria: measure key performance metrics.",
          "Document failure modes encountered and iterate on design.",
          "Estimate bill-of-materials cost and identify supply chain risks.",
          "Prepare a short demo video and summary for stakeholder review."
        ],
        "cad": {
          "summary": "Generated a primitive box model placeholder. Export blueprint and STL to continue CAD work.",
          "outputs": [
            "Blueprint (SVG)",
            "Prototype STL (box)"
          ],
          "primitive": "box",
          "dimensions": {
            "width": 100,
            "height": 60,
            "depth": 40,
            "unit": "mm"
          },
          "engine": "primitive",
          "engineLabel": "Primitive"
        },
        "simulation": {
          "summary": "Mock simulation summary (offline mode).",
          "findings": [
            "Prototype feasibility assumed viable at small scale.",
            "Key risks: component sourcing and tolerance calibration."
          ],
          "confidence": 52,
          "testMatrix": [
            {
              "label": "Baseline mechanism check",
              "viability": 52,
              "status": "hold",
              "notes": "Mock baseline assessment."
            }
          ],
          "timeline": [
            {
              "label": "Mock simulation",
              "durationMs": 1200,
              "status": "completed"
            }
          ],
          "scenarioHeatmap": {
            "rows": [
              "Mechanism"
            ],
            "cols": [
              "Viability",
              "Risk"
            ],
            "values": [
              [
                52,
                38
              ]
            ]
          },
          "failureModes": [
            {
              "title": "Component sourcing uncertainty",
              "severity": "medium"
            }
          ],
          "realityGap": {
            "score": 48,
            "label": "Moderate gap",
            "drivers": [
              "Mock data only",
              "Assumptions not validated"
            ]
          },
          "validationPlan": [
            "Document key assumptions and define measurable pass/fail metrics.",
            "Run sensitivity analysis across the highest-impact variables.",
            "Stage validation from component tests to integrated prototype."
          ],
          "parameterSweep": [
            "Material availability vs. cost",
            "Performance vs. safety margin",
            "Thermal limits vs. duty cycle"
          ],
          "materials": [
            {
              "item": "Primary structural material",
              "quantity": "TBD kg (prototype range)",
              "criticality": "high",
              "notes": "Estimate ranges; validate with vendors and lab tests."
            },
            {
              "item": "Control electronics",
              "quantity": "1\u20132 sets",
              "criticality": "high",
              "notes": "Estimate ranges; validate with vendors and lab tests."
            }
          ],
          "actionPlan": [
            "Define success criteria and pass/fail thresholds.",
            "Confirm material availability and lead times.",
            "Build a low-fidelity prototype for core mechanism validation.",
            "Run a parameter sweep for key constraints.",
            "Execute validation tests and document results.",
            "Iterate before scaling up."
          ],
          "attempts": [
            {
              "label": "Mock attempt A",
              "hypothesis": "Baseline prototype uses standard components.",
              "approach": "Assemble low-fidelity prototype and validate core mechanism.",
              "viability": 58,
              "blockers": [
                "Requires lab bench validation."
              ],
              "nextSteps": [
                "Build prototype",
                "Test critical constraints"
              ]
            },
            {
              "label": "Mock attempt B",
              "hypothesis": "Alternative materials reduce cost and complexity.",
              "approach": "Swap materials and re-run tolerance checks.",
              "viability": 49,
              "blockers": [
                "Material availability unknown."
              ],
              "nextSteps": [
                "Source materials",
                "Recalculate tolerances"
              ]
            }
          ],
          "success": true,
          "recommendedPath": "Assemble low-fidelity prototype and validate core mechanism.",
          "engine": "mock",
          "engineLabel": "Mock (offline)"
        },
        "numericalTests": {
          "title": "Sample model: unit cost and battery life",
          "trials": 20000,
          "allPassRate": 45.2,
          "requirements": [
            {
              "label": "Unit cost stays under \u00a315",
              "output": "unit_cost",
              "op": "<=",
              "target": 15,
              "targetStated": false,
              "drivers": [
                {
                  "label": "Cost of parts per unit",
                  "influence": 0.87
                },
                {
                  "label": "Assembly and test per unit",
                  "influence": 0.48
                }
              ],
              "unit": "\u00a3",
              "passRate": 65.8,
              "p5": 10.84,
              "median": 14.03,
              "p95": 17.81,
              "mainDriver": {
                "label": "Cost of parts per unit",
                "influence": 0.87
              }
            },
            {
              "label": "Runs for six months on one charge",
              "output": "life_days",
              "op": ">=",
              "target": 180,
              "targetStated": false,
              "drivers": [
                {
                  "label": "Average current draw",
                  "influence": 0.88
                },
                {
                  "label": "Usable battery capacity",
                  "influence": 0.29
                }
              ],
              "unit": "days",
              "passRate": 68.6,
              "p5": 125.3,
              "median": 218.1,
              "p95": 405.2,
              "mainDriver": {
                "label": "Average current draw",
                "influence": 0.88
              }
            }
          ],
          "inputs": [
            {
              "name": "parts_cost",
              "label": "Cost of parts per unit",
              "unit": "\u00a3",
              "low": 6,
              "likely": 9,
              "high": 15,
              "basis": "Sample figures"
            },
            {
              "name": "assembly_cost",
              "label": "Assembly and test per unit",
              "unit": "\u00a3",
              "low": 2,
              "likely": 3.5,
              "high": 7,
              "basis": "Sample figures"
            },
            {
              "name": "capacity_mAh",
              "label": "Usable battery capacity",
              "unit": "mAh",
              "low": 1500,
              "likely": 2200,
              "high": 2600,
              "basis": "Sample figures"
            },
            {
              "name": "draw_mA",
              "label": "Average current draw",
              "unit": "mA",
              "low": 0.15,
              "likely": 0.3,
              "high": 0.8,
              "basis": "Sample figures"
            }
          ],
          "outputs": [
            {
              "name": "unit_cost",
              "label": "Unit cost",
              "unit": "\u00a3",
              "formula": "parts_cost + assembly_cost"
            },
            {
              "name": "life_days",
              "label": "Battery life",
              "unit": "days",
              "formula": "capacity_mAh / draw_mA / 24"
            }
          ],
          "sample": true
        },
        "labResults": {
          "domain": "engineering",
          "secondaryDomains": [
            "business"
          ],
          "ran": {
            "explorer": true
          },
          "compounds": [],
          "explorer": {
            "rounds": 2,
            "attempted": 14,
            "message": "Autonomous exploration tried 14 approaches across 2 round. Best: \"folded oak bracket #2\" at 80/100 with real tools. It also explored business, where the best of 6 scored 85/100. Those scores come from each domain's own rubric and are not comparable with the figure above.",
            "topCandidateId": "r0c2",
            "candidates": [
              {
                "id": "r0c2",
                "round": 1,
                "inputs": {
                  "title": "folded oak bracket #2",
                  "rationale": "A folded section in oak to carry the shelf load with less mass.",
                  "material": "oak",
                  "beam": {
                    "length_m": 0.5550569083075971,
                    "width_m": 0.050043769264593724,
                    "height_m": 0.11239344215020537,
                    "load_N_per_m": 12601.797070121393,
                    "youngs_modulus_Pa": 12000000000,
                    "yield_strength_Pa": 50000000
                  },
                  "column": {
                    "length_m": 0.5096073799068108,
                    "width_m": 0.05766255389899015,
                    "height_m": 0.08698699407279492,
                    "end_conditions": "pin-pin",
                    "youngs_modulus_Pa": 12000000000
                  },
                  "heat": {
                    "area_m2": 0.03509254048578441,
                    "thickness_m": 0.012661831829696895,
                    "delta_T_K": 6.103828446939588
                  },
                  "conduction": {
                    "area_m2": 0.03509254048578441,
                    "thickness_m": 0.012661831829696895,
                    "delta_T_K": 6.103828446939588,
                    "thermal_conductivity_W_per_mK": 0.16
                  }
                },
                "origin": "proposed",
                "title": "folded oak bracket #2",
                "rationale": "A folded section in oak to carry the shelf load with less mass.",
                "domain": "engineering",
                "score": 80,
                "outcomes": [
                  "safety factor 10.85508408073953 (safe)"
                ],
                "realNumbers": {
                  "material": {
                    "key": "oak",
                    "name": "oak",
                    "provenance": "bench fixture"
                  },
                  "materialDensity": 750,
                  "deflectionMm": 0.21920395300265036,
                  "stressMPa": 4.606136592595939,
                  "safetyFactor": 10.85508408073953,
                  "eulerCriticalLoadKN": 633.8175676065531,
                  "heatFlowW": 2.706702787066003
                },
                "novel": false,
                "tested": {
                  "measured": [
                    "material properties resolved from the reference table",
                    "structure sized (bending stress, deflection or buckling load)",
                    "conductive heat flow computed"
                  ],
                  "missing": [],
                  "notApplicable": [],
                  "completeness": 100,
                  "depth": "thorough"
                }
              },
              {
                "id": "r0c3",
                "round": 1,
                "inputs": {
                  "title": "gusset 6061-T6 aluminium bracket #3",
                  "rationale": "A gusset section in 6061-T6 aluminium to carry the shelf load with less mass.",
                  "material": "6061-T6 aluminium",
                  "beam": {
                    "length_m": 0.5342402128968389,
                    "width_m": 0.0670128375897184,
                    "height_m": 0.09364027275703847,
                    "load_N_per_m": 1515.3485771734267,
                    "youngs_modulus_Pa": 69000000000,
                    "yield_strength_Pa": 276000000
                  },
                  "column": {
                    "length_m": 0.9325130861252546,
                    "width_m": 0.08741505002602935,
                    "height_m": 0.05901919338852167,
                    "end_conditions": "pin-pin",
                    "youngs_modulus_Pa": 69000000000
                  },
                  "heat": {
                    "area_m2": 0.4064212620467879,
                    "thickness_m": 0.007750311422161759,
                    "delta_T_K": 20.746350501431152
                  },
                  "conduction": {
                    "area_m2": 0.4064212620467879,
                    "thickness_m": 0.007750311422161759,
                    "delta_T_K": 20.746350501431152,
                    "thermal_conductivity_W_per_mK": 167
                  }
                },
                "origin": "proposed",
                "title": "gusset 6061-T6 aluminium bracket #3",
                "rationale": "A gusset section in 6061-T6 aluminium to carry the shelf load with less mass.",
                "domain": "engineering",
                "score": 80,
                "outcomes": [
                  "safety factor 499.9717566236366 (safe)"
                ],
                "realNumbers": {
                  "material": {
                    "key": "6061-t6-aluminium",
                    "name": "6061-T6 aluminium",
                    "provenance": "bench fixture"
                  },
                  "materialDensity": 2700,
                  "deflectionMm": 0.005080234526132099,
                  "stressMPa": 0.5520311824489004,
                  "safetyFactor": 499.9717566236366,
                  "eulerCriticalLoadKN": 1172.7994121120346,
                  "heatFlowW": 181683.48361257286
                },
                "novel": false,
                "tested": {
                  "measured": [
                    "material properties resolved from the reference table",
                    "structure sized (bending stress, deflection or buckling load)",
                    "conductive heat flow computed"
                  ],
                  "missing": [],
                  "notApplicable": [],
                  "completeness": 100,
                  "depth": "thorough"
                }
              },
              {
                "id": "r0c4",
                "round": 1,
                "inputs": {
                  "title": "gusset S275 steel bracket #4",
                  "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
                  "material": "S275 steel",
                  "beam": {
                    "length_m": 1.2018796027172356,
                    "width_m": 0.05580377076752484,
                    "height_m": 0.05942096083424985,
                    "load_N_per_m": 13268.193687545136,
                    "youngs_modulus_Pa": 210000000000,
                    "yield_strength_Pa": 275000000
                  },
                  "column": {
                    "length_m": 1.0237762216711417,
                    "width_m": 0.0442903707548976,
                    "height_m": 0.07908970981836319,
                    "end_conditions": "pin-pin",
                    "youngs_modulus_Pa": 210000000000
                  },
                  "heat": {
                    "area_m2": 0.4307683504442684,
                    "thickness_m": 0.011143933207262308,
                    "delta_T_K": 12.146653429372236
                  },
                  "conduction": {
                    "area_m2": 0.4307683504442684,
                    "thickness_m": 0.011143933207262308,
                    "delta_T_K": 12.146653429372236,
                    "thermal_conductivity_W_per_mK": 45
                  }
                },
                "origin": "proposed",
                "title": "gusset S275 steel bracket #4",
                "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
                "domain": "engineering",
                "score": 80,
                "outcomes": [
                  "safety factor 3.769472544183887 (safe)"
                ],
                "realNumbers": {
                  "material": {
                    "key": "s275-steel",
                    "name": "S275 steel",
                    "provenance": "bench fixture"
                  },
                  "materialDensity": 7850,
                  "deflectionMm": 1.7594374703913513,
                  "stressMPa": 72.95450405238039,
                  "safetyFactor": 3.769472544183887,
                  "eulerCriticalLoadKN": 1132.336865304764,
                  "heatFlowW": 21128.780958598756
                },
                "novel": false,
                "tested": {
                  "measured": [
                    "material properties resolved from the reference table",
                    "structure sized (bending stress, deflection or buckling load)",
                    "conductive heat flow computed"
                  ],
                  "missing": [],
                  "notApplicable": [],
                  "completeness": 100,
                  "depth": "thorough"
                }
              },
              {
                "id": "r0c5",
                "round": 1,
                "inputs": {
                  "title": "folded 6061-T6 aluminium bracket #5",
                  "rationale": "A folded section in 6061-T6 aluminium to carry the shelf load with less mass.",
                  "material": "6061-T6 aluminium",
                  "beam": {
                    "length_m": 0.3344503335654736,
                    "width_m": 0.059591587609611446,
                    "height_m": 0.11169227186590433,
                    "load_N_per_m": 14168.674215208739,
                    "youngs_modulus_Pa": 69000000000,
                    "yield_strength_Pa": 276000000
                  },
                  "column": {
                    "length_m": 2.819599750917405,
                    "width_m": 0.027037442047148943,
                    "height_m": 0.09549881974235178,
                    "end_conditions": "pin-pin",
                    "youngs_modulus_Pa": 69000000000
                  },
                  "heat": {
                    "area_m2": 0.22125737356487662,
                    "thickness_m": 0.01896130191488192,
                    "delta_T_K": 9.805444270605221
                  },
                  "conduction": {
                    "area_m2": 0.22125737356487662,
                    "thickness_m": 0.01896130191488192,
                    "delta_T_K": 9.805444270605221,
                    "thermal_conductivity_W_per_mK": 167
                  }
                },
                "origin": "proposed",
                "title": "folded 6061-T6 aluminium bracket #5",
                "rationale": "A folded section in 6061-T6 aluminium to carry the shelf load with less mass.",
                "domain": "engineering",
                "score": 80,
                "outcomes": [
                  "safety factor 172.61818369392796 (safe)"
                ],
                "realNumbers": {
                  "material": {
                    "key": "6061-t6-aluminium",
                    "name": "6061-T6 aluminium",
                    "provenance": "bench fixture"
                  },
                  "materialDensity": 2700,
                  "deflectionMm": 0.004834731424324711,
                  "stressMPa": 1.5989045539337847,
                  "safetyFactor": 172.61818369392796,
                  "eulerCriticalLoadKN": 13.473718572807133,
                  "heatFlowW": 19107.917003812607
                },
                "novel": false,
                "tested": {
                  "measured": [
                    "material properties resolved from the reference table",
                    "structure sized (bending stress, deflection or buckling load)",
                    "conductive heat flow computed"
                  ],
                  "missing": [],
                  "notApplicable": [],
                  "completeness": 100,
                  "depth": "thorough"
                }
              },
              {
                "id": "r0c6",
                "round": 1,
                "inputs": {
                  "title": "gusset S275 steel bracket #6",
                  "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
                  "material": "S275 steel",
                  "beam": {
                    "length_m": 0.8488022346515209,
                    "width_m": 0.04890335105825215,
                    "height_m": 0.10343064229935407,
                    "load_N_per_m": 18091.60149190575,
                    "youngs_modulus_Pa": 210000000000,
                    "yield_strength_Pa": 275000000
                  },
                  "column": {
                    "length_m": 0.6939560141181573,
                    "width_m": 0.07756784120574593,
                    "height_m": 0.09478941855952144,
                    "end_conditions": "pin-pin",
                    "youngs_modulus_Pa": 210000000000
                  },
                  "heat": {
                    "area_m2": 0.14634322113124654,
                    "thickness_m": 0.014718537104316058,
                    "delta_T_K": 11.286795167252421
                  },
                  "conduction": {
                    "area_m2": 0.14634322113124654,
                    "thickness_m": 0.014718537104316058,
                    "delta_T_K": 11.286795167252421,
                    "thermal_conductivity_W_per_mK": 45
                  }
                },
                "origin": "proposed",
                "title": "gusset S275 steel bracket #6",
                "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
                "domain": "engineering",
                "score": 80,
                "outcomes": [
                  "safety factor 14.716971610124984 (safe)"
                ],
                "realNumbers": {
                  "material": {
                    "key": "s275-steel",
                    "name": "S275 steel",
                    "provenance": "bench fixture"
                  },
                  "materialDensity": 7850,
                  "deflectionMm": 0.12912713537546439,
                  "stressMPa": 18.685909525761772,
                  "safetyFactor": 14.716971610124984,
                  "eulerCriticalLoadKN": 15866.417570459922,
                  "heatFlowW": 5049.997001692354
                },
                "novel": false,
                "tested": {
                  "measured": [
                    "material properties resolved from the reference table",
                    "structure sized (bending stress, deflection or buckling load)",
                    "conductive heat flow computed"
                  ],
                  "missing": [],
                  "notApplicable": [],
                  "completeness": 100,
                  "depth": "thorough"
                }
              },
              {
                "id": "r1c1",
                "round": 2,
                "inputs": {
                  "title": "tapered CFRP bracket #7",
                  "rationale": "A tapered section in CFRP to carry the shelf load with less mass.",
                  "material": "CFRP",
                  "beam": {
                    "length_m": 0.41706663216464224,
                    "width_m": 0.07973831810057164,
                    "height_m": 0.0975360257551074,
                    "load_N_per_m": 18406.2831311021,
                    "youngs_modulus_Pa": 70000000000,
                    "yield_strength_Pa": 600000000
                  },
                  "column": {
                    "length_m": 1.584975924459286,
                    "width_m": 0.0662762419320643,
                    "height_m": 0.046956966575235126,
                    "end_conditions": "pin-pin",
                    "youngs_modulus_Pa": 70000000000
                  },
                  "heat": {
                    "area_m2": 0.3021571608143859,
                    "thickness_m": 0.007813240312039853,
                    "delta_T_K": 30.529489680193365
                  },
                  "conduction": {
                    "area_m2": 0.3021571608143859,
                    "thickness_m": 0.007813240312039853,
                    "delta_T_K": 30.529489680193365,
                    "thermal_conductivity_W_per_mK": 5
                  }
                },
                "origin": "refined",
                "title": "tapered CFRP bracket #7",
                "rationale": "A tapered section in CFRP to carry the shelf load with less mass.",
                "domain": "engineering",
                "score": 80,
                "outcomes": [
                  "safety factor 189.5440608981473 (safe)"
                ],
                "realNumbers": {
                  "material": {
                    "key": "cfrp",
                    "name": "CFRP",
                    "provenance": "bench fixture"
                  },
                  "materialDensity": 1600,
                  "deflectionMm": 0.01680148337319069,
                  "stressMPa": 3.165490900410822,
                  "safetyFactor": 189.5440608981473,
                  "eulerCriticalLoadKN": 157.26394850623382,
                  "heatFlowW": 5903.251118914431
                },
                "novel": false,
                "tested": {
                  "measured": [
                    "material properties resolved from the reference table",
                    "structure sized (bending stress, deflection or buckling load)",
                    "conductive heat flow computed"
                  ],
                  "missing": [],
                  "notApplicable": [],
                  "completeness": 100,
                  "depth": "thorough"
                }
              },
              {
                "id": "r1c2",
                "round": 2,
                "inputs": {
                  "title": "ribbed Ti-6Al-4V bracket #8",
                  "rationale": "A ribbed section in Ti-6Al-4V to carry the shelf load with less mass.",
                  "material": "Ti-6Al-4V",
                  "beam": {
                    "length_m": 1.7176263828296214,
                    "width_m": 0.06170391232706607,
                    "height_m": 0.14928137853741646,
                    "load_N_per_m": 17913.764477474615,
                    "youngs_modulus_Pa": 114000000000,
                    "yield_strength_Pa": 880000000
                  },
                  "column": {
                    "length_m": 1.57972867495846,
                    "width_m": 0.0636170506104827,
                    "height_m": 0.04367436122149229,
                    "end_conditions": "pin-pin",
                    "youngs_modulus_Pa": 114000000000
                  },
                  "heat": {
                    "area_m2": 0.05942994540557266,
                    "thickness_m": 0.014540987222455443,
                    "delta_T_K": 15.965696125058457
                  },
                  "conduction": {
                    "area_m2": 0.05942994540557266,
                    "thickness_m": 0.014540987222455443,
                    "delta_T_K": 15.965696125058457,
                    "thermal_conductivity_W_per_mK": 6.7
                  }
                },
                "origin": "refined",
                "title": "ribbed Ti-6Al-4V bracket #8",
                "rationale": "A ribbed section in Ti-6Al-4V to carry the shelf load with less mass.",
                "domain": "engineering",
                "score": 80,
                "outcomes": [
                  "safety factor 30.528194453444957 (safe)"
                ],
                "realNumbers": {
                  "material": {
                    "key": "ti-6al-4v",
                    "name": "Ti-6Al-4V",
                    "provenance": "bench fixture"
                  },
                  "materialDensity": 4430,
                  "deflectionMm": 1.0410874991694397,
                  "stressMPa": 28.82581219606639,
                  "safetyFactor": 30.528194453444957,
                  "eulerCriticalLoadKN": 199.11847782477892,
                  "heatFlowW": 437.1939065443693
                },
                "novel": false,
                "tested": {
                  "measured": [
                    "material properties resolved from the reference table",
                    "structure sized (bending stress, deflection or buckling load)",
                    "conductive heat flow computed"
                  ],
                  "missing": [],
                  "notApplicable": [],
                  "completeness": 100,
                  "depth": "thorough"
                }
              },
              {
                "id": "r1c3",
                "round": 2,
                "inputs": {
                  "title": "box-section oak bracket #9",
                  "rationale": "A box-section section in oak to carry the shelf load with less mass.",
                  "material": "oak",
                  "beam": {
                    "length_m": 0.3685544246342033,
                    "width_m": 0.04852350791916251,
                    "height_m": 0.12863409689627586,
                    "load_N_per_m": 3469.6063564624637,
                    "youngs_modulus_Pa": 12000000000,
                    "yield_strength_Pa": 50000000
                  },
                  "column": {
                    "length_m": 2.9318660411518067,
                    "width_m": 0.034271587654948234,
                    "height_m": 0.07675437223166227,
                    "end_conditions": "pin-pin",
                    "youngs_modulus_Pa": 12000000000
                  },
                  "heat": {
                    "area_m2": 0.3528487025690265,
                    "thickness_m": 0.00601727834250778,
                    "delta_T_K": 19.450167288305238
                  },
                  "conduction": {
                    "area_m2": 0.3528487025690265,
                    "thickness_m": 0.00601727834250778,
                    "delta_T_K": 19.450167288305238,
                    "thermal_conductivity_W_per_mK": 0.16
                  }
                },
                "origin": "refined",
                "title": "box-section oak bracket #9",
                "rationale": "A box-section section in oak to carry the shelf load with less mass.",
                "domain": "engineering",
                "score": 80,
                "outcomes": [
                  "safety factor 113.57681108265268 (safe)"
                ],
                "realNumbers": {
                  "material": {
                    "key": "oak",
                    "name": "oak",
                    "provenance": "bench fixture"
                  },
                  "materialDensity": 750,
                  "deflectionMm": 0.00807058483900478,
                  "stressMPa": 0.44023070839358,
                  "safetyFactor": 113.57681108265268,
                  "eulerCriticalLoadKN": 3.547458263255432,
                  "heatFlowW": 182.48692253963554
                },
                "novel": false,
                "tested": {
                  "measured": [
                    "material properties resolved from the reference table",
                    "structure sized (bending stress, deflection or buckling load)",
                    "conductive heat flow computed"
                  ],
                  "missing": [],
                  "notApplicable": [],
                  "completeness": 100,
                  "depth": "thorough"
                }
              },
              {
                "id": "r1c4",
                "round": 2,
                "inputs": {
                  "title": "flanged 6061-T6 aluminium bracket #10",
                  "rationale": "A flanged section in 6061-T6 aluminium to carry the shelf load with less mass.",
                  "material": "6061-T6 aluminium",
                  "beam": {
                    "length_m": 0.8046760792378336,
                    "width_m": 0.03241724737919867,
                    "height_m": 0.10546840670518577,
                    "load_N_per_m": 17850.69845849648,
                    "youngs_modulus_Pa": 69000000000,
                    "yield_strength_Pa": 276000000
                  },
                  "column": {
                    "length_m": 1.3159449097001925,
                    "width_m": 0.08339418463408947,
                    "height_m": 0.05143566297367215,
                    "end_conditions": "pin-pin",
                    "youngs_modulus_Pa": 69000000000
                  },
                  "heat": {
                    "area_m2": 0.07438247314887121,
                    "thickness_m": 0.0175466394093819,
                    "delta_T_K": 17.939863617066294
                  },
                  "conduction": {
                    "area_m2": 0.07438247314887121,
                    "thickness_m": 0.0175466394093819,
                    "delta_T_K": 17.939863617066294,
                    "thermal_conductivity_W_per_mK": 167
                  }
                },
                "origin": "refined",
                "title": "flanged 6061-T6 aluminium bracket #10",
                "rationale": "A flanged section in 6061-T6 aluminium to carry the shelf load with less mass.",
                "domain": "engineering",
                "score": 80,
                "outcomes": [
                  "safety factor 11.480778238222614 (safe)"
                ],
                "realNumbers": {
                  "material": {
                    "key": "6061-t6-aluminium",
                    "name": "6061-T6 aluminium",
                    "provenance": "bench fixture"
                  },
                  "materialDensity": 2700,
                  "deflectionMm": 0.4456226149763159,
                  "stressMPa": 24.040182143848178,
                  "safetyFactor": 11.480778238222614,
                  "eulerCriticalLoadKN": 371.89553643641693,
                  "heatFlowW": 12700.25003499637
                },
                "novel": false,
                "tested": {
                  "measured": [
                    "material properties resolved from the reference table",
                    "structure sized (bending stress, deflection or buckling load)",
                    "conductive heat flow computed"
                  ],
                  "missing": [],
                  "notApplicable": [],
                  "completeness": 100,
                  "depth": "thorough"
                }
              },
              {
                "id": "r1c5",
                "round": 2,
                "inputs": {
                  "title": "hollow S275 steel bracket #11",
                  "rationale": "A hollow section in S275 steel to carry the shelf load with less mass.",
                  "material": "S275 steel",
                  "beam": {
                    "length_m": 1.3434748738072813,
                    "width_m": 0.0725554013485089,
                    "height_m": 0.13897973751649262,
                    "load_N_per_m": 4970.78684065491,
                    "youngs_modulus_Pa": 210000000000,
                    "yield_strength_Pa": 275000000
                  },
                  "column": {
                    "length_m": 2.009831373114139,
                    "width_m": 0.0591393956169486,
                    "height_m": 0.03472187558189035,
                    "end_conditions": "pin-pin",
                    "youngs_modulus_Pa": 210000000000
                  },
                  "heat": {
                    "area_m2": 0.0332622915552929,
                    "thickness_m": 0.014699932204559446,
                    "delta_T_K": 29.792948708636686
                  },
                  "conduction": {
                    "area_m2": 0.0332622915552929,
                    "thickness_m": 0.014699932204559446,
                    "delta_T_K": 29.792948708636686,
                    "thermal_conductivity_W_per_mK": 45
                  }
                },
                "origin": "refined",
                "title": "hollow S275 steel bracket #11",
                "rationale": "A hollow section in S275 steel to carry the shelf load with less mass.",
                "domain": "engineering",
                "score": 80,
                "outcomes": [
                  "safety factor 57.27431668701786 (safe)"
                ],
                "realNumbers": {
                  "material": {
                    "key": "s275-steel",
                    "name": "S275 steel",
                    "provenance": "bench fixture"
                  },
                  "materialDensity": 7850,
                  "deflectionMm": 0.06186141576484605,
                  "stressMPa": 4.801454053180056,
                  "safetyFactor": 57.27431668701786,
                  "eulerCriticalLoadKN": 105.85343683738691,
                  "heatFlowW": 3033.631581437059
                },
                "novel": false,
                "tested": {
                  "measured": [
                    "material properties resolved from the reference table",
                    "structure sized (bending stress, deflection or buckling load)",
                    "conductive heat flow computed"
                  ],
                  "missing": [],
                  "notApplicable": [],
                  "completeness": 100,
                  "depth": "thorough"
                }
              },
              {
                "id": "r1c6",
                "round": 2,
                "inputs": {
                  "title": "folded Ti-6Al-4V bracket #12",
                  "rationale": "A folded section in Ti-6Al-4V to carry the shelf load with less mass.",
                  "material": "Ti-6Al-4V",
                  "beam": {
                    "length_m": 0.805879776692018,
                    "width_m": 0.02174640781711787,
                    "height_m": 0.05650745093822479,
                    "load_N_per_m": 19876.88442855142,
                    "youngs_modulus_Pa": 114000000000,
                    "yield_strength_Pa": 880000000
                  },
                  "column": {
                    "length_m": 1.9308791630901396,
                    "width_m": 0.09908514149487019,
                    "height_m": 0.03310929298400879,
                    "end_conditions": "pin-pin",
                    "youngs_modulus_Pa": 114000000000
                  },
                  "heat": {
                    "area_m2": 0.0937086919392459,
                    "thickness_m": 0.01209735470218584,
                    "delta_T_K": 15.237629765179008
                  },
                  "conduction": {
                    "area_m2": 0.0937086919392459,
                    "thickness_m": 0.01209735470218584,
                    "delta_T_K": 15.237629765179008,
                    "thermal_conductivity_W_per_mK": 6.7
                  }
                },
                "origin": "refined",
                "title": "folded Ti-6Al-4V bracket #12",
                "rationale": "A folded section in Ti-6Al-4V to carry the shelf load with less mass.",
                "domain": "engineering",
                "score": 80,
                "outcomes": [
                  "safety factor 6.311484831940297 (safe)"
                ],
                "realNumbers": {
                  "material": {
                    "key": "ti-6al-4v",
                    "name": "Ti-6Al-4V",
                    "provenance": "bench fixture"
                  },
                  "materialDensity": 4430,
                  "deflectionMm": 2.928463657821901,
                  "stressMPa": 139.428363282538,
                  "safetyFactor": 6.311484831940297,
                  "eulerCriticalLoadKN": 90.44226154237587,
                  "heatFlowW": 790.8273506316758
                },
                "novel": false,
                "tested": {
                  "measured": [
                    "material properties resolved from the reference table",
                    "structure sized (bending stress, deflection or buckling load)",
                    "conductive heat flow computed"
                  ],
                  "missing": [],
                  "notApplicable": [],
                  "completeness": 100,
                  "depth": "thorough"
                }
              },
              {
                "id": "x1",
                "round": 2,
                "inputs": {
                  "title": "ribbed Ti-6Al-4V bracket #13",
                  "rationale": "A ribbed section in Ti-6Al-4V to carry the shelf load with less mass.",
                  "material": "Ti-6Al-4V",
                  "beam": {
                    "length_m": 0.9530399923678488,
                    "width_m": 0.06116820741910488,
                    "height_m": 0.07782163015566766,
                    "load_N_per_m": 7386.295197764412,
                    "youngs_modulus_Pa": 114000000000,
                    "yield_strength_Pa": 880000000
                  },
                  "column": {
                    "length_m": 2.739103499450721,
                    "width_m": 0.04618533993139863,
                    "height_m": 0.059621003866195676,
                    "end_conditions": "pin-pin",
                    "youngs_modulus_Pa": 114000000000
                  },
                  "heat": {
                    "area_m2": 0.30932621750282124,
                    "thickness_m": 0.011834517346229406,
                    "delta_T_K": 25.625428039347753
                  },
                  "from_a": "the section",
                  "from_b": "the material",
                  "conduction": {
                    "area_m2": 0.30932621750282124,
                    "thickness_m": 0.011834517346229406,
                    "delta_T_K": 25.625428039347753,
                    "thermal_conductivity_W_per_mK": 6.7
                  }
                },
                "origin": "crossover",
                "parentIds": [
                  "r0c2",
                  "r0c3"
                ],
                "inherited": [
                  "the section",
                  "the material"
                ],
                "title": "ribbed Ti-6Al-4V bracket #13",
                "rationale": "A ribbed section in Ti-6Al-4V to carry the shelf load with less mass.",
                "domain": "engineering",
                "score": 80,
                "outcomes": [
                  "safety factor 64.78864524250129 (safe)"
                ],
                "realNumbers": {
                  "material": {
                    "key": "ti-6al-4v",
                    "name": "Ti-6Al-4V",
                    "provenance": "bench fixture"
                  },
                  "materialDensity": 4430,
                  "deflectionMm": 0.2897074152502624,
                  "stressMPa": 13.582626966595697,
                  "safetyFactor": 64.78864524250129,
                  "eulerCriticalLoadKN": 73.4037390545043,
                  "heatFlowW": 4487.579046884022
                },
                "novel": true,
                "tested": {
                  "measured": [
                    "material properties resolved from the reference table",
                    "structure sized (bending stress, deflection or buckling load)",
                    "conductive heat flow computed"
                  ],
                  "missing": [],
                  "notApplicable": [],
                  "completeness": 100,
                  "depth": "thorough"
                }
              },
              {
                "id": "x2",
                "round": 2,
                "inputs": {
                  "title": "folded 6061-T6 aluminium bracket #14",
                  "rationale": "A folded section in 6061-T6 aluminium to carry the shelf load with less mass.",
                  "material": "6061-T6 aluminium",
                  "beam": {
                    "length_m": 0.7378044162876904,
                    "width_m": 0.039233939028345044,
                    "height_m": 0.11031548294238745,
                    "load_N_per_m": 5196.934304200113,
                    "youngs_modulus_Pa": 69000000000,
                    "yield_strength_Pa": 276000000
                  },
                  "column": {
                    "length_m": 0.9232614842476323,
                    "width_m": 0.07559889569878578,
                    "height_m": 0.045137954875826836,
                    "end_conditions": "pin-pin",
                    "youngs_modulus_Pa": 69000000000
                  },
                  "heat": {
                    "area_m2": 0.071206960901618,
                    "thickness_m": 0.007648306569084526,
                    "delta_T_K": 6.484528871951625
                  },
                  "from_a": "the section",
                  "from_b": "the material",
                  "conduction": {
                    "area_m2": 0.071206960901618,
                    "thickness_m": 0.007648306569084526,
                    "delta_T_K": 6.484528871951625,
                    "thermal_conductivity_W_per_mK": 167
                  }
                },
                "origin": "crossover",
                "parentIds": [
                  "r0c2",
                  "r0c3"
                ],
                "inherited": [
                  "the section",
                  "the material"
                ],
                "title": "folded 6061-T6 aluminium bracket #14",
                "rationale": "A folded section in 6061-T6 aluminium to carry the shelf load with less mass.",
                "domain": "engineering",
                "score": 80,
                "outcomes": [
                  "safety factor 62.10877234044157 (safe)"
                ],
                "realNumbers": {
                  "material": {
                    "key": "6061-t6-aluminium",
                    "name": "6061-T6 aluminium",
                    "provenance": "bench fixture"
                  },
                  "materialDensity": 2700,
                  "deflectionMm": 0.06620820890991322,
                  "stressMPa": 4.443816704138669,
                  "safetyFactor": 62.10877234044157,
                  "eulerCriticalLoadKN": 462.8702186867943,
                  "heatFlowW": 10082.12464766025
                },
                "novel": true,
                "tested": {
                  "measured": [
                    "material properties resolved from the reference table",
                    "structure sized (bending stress, deflection or buckling load)",
                    "conductive heat flow computed"
                  ],
                  "missing": [],
                  "notApplicable": [],
                  "completeness": 100,
                  "depth": "thorough"
                }
              },
              {
                "id": "r0c1",
                "round": 1,
                "inputs": {
                  "title": "ribbed ABS plastic bracket #1",
                  "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
                  "material": "ABS plastic",
                  "beam": {
                    "length_m": 1.7344384282827376,
                    "width_m": 0.06018404248636215,
                    "height_m": 0.05097766784951091,
                    "load_N_per_m": 11005.258301505819,
                    "youngs_modulus_Pa": 2300000000,
                    "yield_strength_Pa": 44000000
                  },
                  "column": {
                    "length_m": 1.1830699858255684,
                    "width_m": 0.06997957231476903,
                    "height_m": 0.08923797186464072,
                    "end_conditions": "pin-pin",
                    "youngs_modulus_Pa": 2300000000
                  },
                  "heat": {
                    "area_m2": 0.24143535699928179,
                    "thickness_m": 0.006498627216089518,
                    "delta_T_K": 35.87205917225219
                  },
                  "conduction": {
                    "area_m2": 0.24143535699928179,
                    "thickness_m": 0.006498627216089518,
                    "delta_T_K": 35.87205917225219,
                    "thermal_conductivity_W_per_mK": 0.17
                  }
                },
                "origin": "proposed",
                "title": "ribbed ABS plastic bracket #1",
                "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
                "domain": "engineering",
                "score": 15,
                "outcomes": [
                  "safety factor 0.2771498707597725 (fails)"
                ],
                "realNumbers": {
                  "material": {
                    "key": "abs-plastic",
                    "name": "ABS plastic",
                    "provenance": "bench fixture"
                  },
                  "materialDensity": 1050,
                  "deflectionMm": 848.6072422290936,
                  "stressMPa": 158.75886890864996,
                  "safetyFactor": 0.2771498707597725,
                  "eulerCriticalLoadKN": 41.33224598879409,
                  "heatFlowW": 226.56064599129493
                },
                "novel": false,
                "tested": {
                  "measured": [
                    "material properties resolved from the reference table",
                    "structure sized (bending stress, deflection or buckling load)",
                    "conductive heat flow computed"
                  ],
                  "missing": [],
                  "notApplicable": [],
                  "completeness": 100,
                  "depth": "thorough"
                }
              }
            ],
            "secondary": [
              {
                "domain": "business",
                "attempted": 6,
                "topCandidateId": "business-r0c1",
                "candidates": [
                  {
                    "id": "business-r0c1",
                    "round": 1,
                    "inputs": {
                      "title": "fitting service plan #15",
                      "rationale": "A bundled model for installation.",
                      "competitors_search_term": "home installation service",
                      "market": {
                        "population": {
                          "low": 100000,
                          "likely": 324612.64175362885,
                          "high": 2000000
                        },
                        "addressable_share": {
                          "low": 0.01,
                          "likely": 0.05852272786200047,
                          "high": 0.2
                        },
                        "spend_per_user_per_year": {
                          "low": 20,
                          "likely": 70.39440618827939,
                          "high": 300
                        },
                        "currency": "GBP"
                      },
                      "unit_economics": {
                        "arpu_per_month": 29.92174462066032,
                        "gross_margin_pct": 80.1945372542832,
                        "churn_per_month": 0.09928694915724917,
                        "cac": 58.32985577639192
                      }
                    },
                    "origin": "proposed",
                    "title": "fitting service plan #15",
                    "rationale": "A bundled model for installation.",
                    "domain": "business",
                    "score": 85,
                    "outcomes": [
                      "LTV/CAC 4.143321455957116 (healthy)",
                      "payback 2.4308558445982764 months",
                      "SOM median 4,000,000"
                    ],
                    "realNumbers": {
                      "somMedian": 4000000,
                      "tamMedian": 310000000,
                      "currency": "GBP",
                      "ltvToCac": 4.143321455957116,
                      "paybackMonths": 2.4308558445982764,
                      "verdict": "healthy"
                    },
                    "failures": [
                      "sec_edgar: SEC EDGAR (offline) is not installed"
                    ],
                    "novel": false,
                    "tested": {
                      "measured": [
                        "market size modelled over thousands of trials",
                        "unit economics computed (LTV, CAC, payback)"
                      ],
                      "missing": [
                        "competitors looked for in public filings (SEC EDGAR)"
                      ],
                      "notApplicable": [],
                      "completeness": 67,
                      "depth": "partial"
                    }
                  },
                  {
                    "id": "business-r0c2",
                    "round": 1,
                    "inputs": {
                      "title": "fitting service plan #16",
                      "rationale": "A subscription model for installation.",
                      "competitors_search_term": "home installation service",
                      "market": {
                        "population": {
                          "low": 100000,
                          "likely": 720578.2113596797,
                          "high": 2000000
                        },
                        "addressable_share": {
                          "low": 0.01,
                          "likely": 0.06205401763319969,
                          "high": 0.2
                        },
                        "spend_per_user_per_year": {
                          "low": 20,
                          "likely": 107.230029348284,
                          "high": 300
                        },
                        "currency": "GBP"
                      },
                      "unit_economics": {
                        "arpu_per_month": 36.30771052907221,
                        "gross_margin_pct": 54.75565372034907,
                        "churn_per_month": 0.0261255535017699,
                        "cac": 78.06185947498307
                      }
                    },
                    "origin": "proposed",
                    "title": "fitting service plan #16",
                    "rationale": "A subscription model for installation.",
                    "domain": "business",
                    "score": 85,
                    "outcomes": [
                      "LTV/CAC 9.748177762054667 (healthy)",
                      "payback 3.9265493449309212 months",
                      "SOM median 4,000,000"
                    ],
                    "realNumbers": {
                      "somMedian": 4000000,
                      "tamMedian": 310000000,
                      "currency": "GBP",
                      "ltvToCac": 9.748177762054667,
                      "paybackMonths": 3.9265493449309212,
                      "verdict": "healthy"
                    },
                    "failures": [
                      "sec_edgar: SEC EDGAR (offline) is not installed"
                    ],
                    "novel": false,
                    "tested": {
                      "measured": [
                        "market size modelled over thousands of trials",
                        "unit economics computed (LTV, CAC, payback)"
                      ],
                      "missing": [
                        "competitors looked for in public filings (SEC EDGAR)"
                      ],
                      "notApplicable": [],
                      "completeness": 67,
                      "depth": "partial"
                    }
                  },
                  {
                    "id": "business-r0c6",
                    "round": 1,
                    "inputs": {
                      "title": "fitting service plan #20",
                      "rationale": "A bundled model for installation.",
                      "competitors_search_term": "home installation service",
                      "market": {
                        "population": {
                          "low": 100000,
                          "likely": 409549.7189089656,
                          "high": 2000000
                        },
                        "addressable_share": {
                          "low": 0.01,
                          "likely": 0.09500253995880485,
                          "high": 0.2
                        },
                        "spend_per_user_per_year": {
                          "low": 20,
                          "likely": 90.07527485489845,
                          "high": 300
                        },
                        "currency": "GBP"
                      },
                      "unit_economics": {
                        "arpu_per_month": 16.52659730054438,
                        "gross_margin_pct": 76.45684190792963,
                        "churn_per_month": 0.026675407786387953,
                        "cac": 50.23250226629898
                      }
                    },
                    "origin": "proposed",
                    "title": "fitting service plan #20",
                    "rationale": "A bundled model for installation.",
                    "domain": "business",
                    "score": 85,
                    "outcomes": [
                      "LTV/CAC 9.429831238910143 (healthy)",
                      "payback 3.9754382531970776 months",
                      "SOM median 4,000,000"
                    ],
                    "realNumbers": {
                      "somMedian": 4000000,
                      "tamMedian": 310000000,
                      "currency": "GBP",
                      "ltvToCac": 9.429831238910143,
                      "paybackMonths": 3.9754382531970776,
                      "verdict": "healthy"
                    },
                    "failures": [
                      "sec_edgar: SEC EDGAR (offline) is not installed"
                    ],
                    "novel": false,
                    "tested": {
                      "measured": [
                        "market size modelled over thousands of trials",
                        "unit economics computed (LTV, CAC, payback)"
                      ],
                      "missing": [
                        "competitors looked for in public filings (SEC EDGAR)"
                      ],
                      "notApplicable": [],
                      "completeness": 67,
                      "depth": "partial"
                    }
                  },
                  {
                    "id": "business-r0c3",
                    "round": 1,
                    "inputs": {
                      "title": "fitting service plan #17",
                      "rationale": "A referral model for installation.",
                      "competitors_search_term": "home installation service",
                      "market": {
                        "population": {
                          "low": 100000,
                          "likely": 325045.79392261803,
                          "high": 2000000
                        },
                        "addressable_share": {
                          "low": 0.01,
                          "likely": 0.051171488892287016,
                          "high": 0.2
                        },
                        "spend_per_user_per_year": {
                          "low": 20,
                          "likely": 83.65297017619014,
                          "high": 300
                        },
                        "currency": "GBP"
                      },
                      "unit_economics": {
                        "arpu_per_month": 39.45718644885346,
                        "gross_margin_pct": 57.059964187210426,
                        "churn_per_month": 0.1045430394518189,
                        "cac": 102.75120991514996
                      }
                    },
                    "origin": "proposed",
                    "title": "fitting service plan #17",
                    "rationale": "A referral model for installation.",
                    "domain": "business",
                    "score": 65,
                    "outcomes": [
                      "LTV/CAC 2.095924053567768 (risky)",
                      "payback 4.563828706109392 months",
                      "SOM median 4,000,000"
                    ],
                    "realNumbers": {
                      "somMedian": 4000000,
                      "tamMedian": 310000000,
                      "currency": "GBP",
                      "ltvToCac": 2.095924053567768,
                      "paybackMonths": 4.563828706109392,
                      "verdict": "risky"
                    },
                    "failures": [
                      "sec_edgar: SEC EDGAR (offline) is not installed"
                    ],
                    "novel": false,
                    "tested": {
                      "measured": [
                        "market size modelled over thousands of trials",
                        "unit economics computed (LTV, CAC, payback)"
                      ],
                      "missing": [
                        "competitors looked for in public filings (SEC EDGAR)"
                      ],
                      "notApplicable": [],
                      "completeness": 67,
                      "depth": "partial"
                    }
                  },
                  {
                    "id": "business-r0c5",
                    "round": 1,
                    "inputs": {
                      "title": "fitting service plan #19",
                      "rationale": "A referral model for installation.",
                      "competitors_search_term": "home installation service",
                      "market": {
                        "population": {
                          "low": 100000,
                          "likely": 578968.2711008936,
                          "high": 2000000
                        },
                        "addressable_share": {
                          "low": 0.01,
                          "likely": 0.08695808446034789,
                          "high": 0.2
                        },
                        "spend_per_user_per_year": {
                          "low": 20,
                          "likely": 108.23709869757295,
                          "high": 300
                        },
                        "currency": "GBP"
                      },
                      "unit_economics": {
                        "arpu_per_month": 25.978622410912067,
                        "gross_margin_pct": 49.30952553055249,
                        "churn_per_month": 0.05915973966708407,
                        "cac": 106.62181842839345
                      }
                    },
                    "origin": "proposed",
                    "title": "fitting service plan #19",
                    "rationale": "A referral model for installation.",
                    "domain": "business",
                    "score": 65,
                    "outcomes": [
                      "LTV/CAC 2.030834824353394 (risky)",
                      "payback 8.323368907122356 months",
                      "SOM median 4,000,000"
                    ],
                    "realNumbers": {
                      "somMedian": 4000000,
                      "tamMedian": 310000000,
                      "currency": "GBP",
                      "ltvToCac": 2.030834824353394,
                      "paybackMonths": 8.323368907122356,
                      "verdict": "risky"
                    },
                    "failures": [
                      "sec_edgar: SEC EDGAR (offline) is not installed"
                    ],
                    "novel": false,
                    "tested": {
                      "measured": [
                        "market size modelled over thousands of trials",
                        "unit economics computed (LTV, CAC, payback)"
                      ],
                      "missing": [
                        "competitors looked for in public filings (SEC EDGAR)"
                      ],
                      "notApplicable": [],
                      "completeness": 67,
                      "depth": "partial"
                    }
                  },
                  {
                    "id": "business-r0c4",
                    "round": 1,
                    "inputs": {
                      "title": "fitting service plan #18",
                      "rationale": "A bundled model for installation.",
                      "competitors_search_term": "home installation service",
                      "market": {
                        "population": {
                          "low": 100000,
                          "likely": 232126.77692063153,
                          "high": 2000000
                        },
                        "addressable_share": {
                          "low": 0.01,
                          "likely": 0.02554722473025322,
                          "high": 0.2
                        },
                        "spend_per_user_per_year": {
                          "low": 20,
                          "likely": 53.544108122587204,
                          "high": 300
                        },
                        "currency": "GBP"
                      },
                      "unit_economics": {
                        "arpu_per_month": 22.728991089388728,
                        "gross_margin_pct": 67.21612782101147,
                        "churn_per_month": 0.09368792852386831,
                        "cac": 119.06022734707221
                      }
                    },
                    "origin": "proposed",
                    "title": "fitting service plan #18",
                    "rationale": "A bundled model for installation.",
                    "domain": "business",
                    "score": 35,
                    "outcomes": [
                      "LTV/CAC 1.3696301393865624 (underwater)",
                      "payback 7.7931504231630395 months",
                      "SOM median 4,000,000"
                    ],
                    "realNumbers": {
                      "somMedian": 4000000,
                      "tamMedian": 310000000,
                      "currency": "GBP",
                      "ltvToCac": 1.3696301393865624,
                      "paybackMonths": 7.7931504231630395,
                      "verdict": "underwater"
                    },
                    "failures": [
                      "sec_edgar: SEC EDGAR (offline) is not installed"
                    ],
                    "novel": false,
                    "tested": {
                      "measured": [
                        "market size modelled over thousands of trials",
                        "unit economics computed (LTV, CAC, payback)"
                      ],
                      "missing": [
                        "competitors looked for in public filings (SEC EDGAR)"
                      ],
                      "notApplicable": [],
                      "completeness": 67,
                      "depth": "partial"
                    }
                  }
                ]
              }
            ],
            "variation": {
              "candidateId": "r0c2",
              "candidateTitle": "folded oak bracket #2",
              "domain": "engineering",
              "baseline": {
                "beam.safetyFactor": 10.85508408073953,
                "beam.stressMPa": 4.606136592595939,
                "beam.deflectionMm": 0.21920395300265036,
                "beam.safetyVerdict": "safe",
                "column.eulerCriticalLoadKN": 633.8175676065531,
                "conduction.heatFlowW": 2.706702787066003
              },
              "outcomes": [
                {
                  "condition": {
                    "key": "beam:load-125",
                    "label": "25% over the stated load (beam bending)",
                    "kind": "load",
                    "basis": "a routine design margin: the load a structure actually sees is rarely the load it was sized for."
                  },
                  "measured": {
                    "safetyFactor": 8.684067264591626,
                    "stressMPa": 5.757670740744923,
                    "deflectionMm": 0.27400494125331293,
                    "safetyVerdict": "safe"
                  },
                  "deltas": [
                    {
                      "key": "safetyFactor",
                      "label": "safety factor (beam bending)",
                      "baseline": 10.85508408073953,
                      "varied": 8.684067264591626,
                      "changePct": -20,
                      "broke": false,
                      "standard": "the lab calls a safety factor under 2 \"marginal\" and under 1.3 \"fails\""
                    },
                    {
                      "key": "stressMPa",
                      "label": "maximum bending stress (beam bending)",
                      "baseline": 4.606136592595939,
                      "varied": 5.757670740744923,
                      "changePct": 25,
                      "broke": null,
                      "standard": "no pass/fail line of its own; it is the safety factor that carries the verdict"
                    },
                    {
                      "key": "deflectionMm",
                      "label": "maximum deflection (beam bending)",
                      "baseline": 0.21920395300265036,
                      "varied": 0.27400494125331293,
                      "changePct": 25,
                      "broke": null,
                      "standard": "no pass/fail line: a deflection limit depends on what the beam carries, which the lab is not told"
                    }
                  ],
                  "ruling": "degraded",
                  "verdict": "degrades",
                  "subsystem": "beam"
                },
                {
                  "condition": {
                    "key": "beam:load-150",
                    "label": "50% over the stated load (beam bending)",
                    "kind": "load",
                    "basis": "an overload case, to find where the lab's own safety verdict turns over."
                  },
                  "measured": {
                    "safetyFactor": 7.236722720493021,
                    "stressMPa": 6.909204888893908,
                    "deflectionMm": 0.3288059295039755,
                    "safetyVerdict": "safe"
                  },
                  "deltas": [
                    {
                      "key": "safetyFactor",
                      "label": "safety factor (beam bending)",
                      "baseline": 10.85508408073953,
                      "varied": 7.236722720493021,
                      "changePct": -33.3,
                      "broke": false,
                      "standard": "the lab calls a safety factor under 2 \"marginal\" and under 1.3 \"fails\""
                    },
                    {
                      "key": "stressMPa",
                      "label": "maximum bending stress (beam bending)",
                      "baseline": 4.606136592595939,
                      "varied": 6.909204888893908,
                      "changePct": 50,
                      "broke": null,
                      "standard": "no pass/fail line of its own; it is the safety factor that carries the verdict"
                    },
                    {
                      "key": "deflectionMm",
                      "label": "maximum deflection (beam bending)",
                      "baseline": 0.21920395300265036,
                      "varied": 0.3288059295039755,
                      "changePct": 50,
                      "broke": null,
                      "standard": "no pass/fail line: a deflection limit depends on what the beam carries, which the lab is not told"
                    }
                  ],
                  "ruling": "degraded",
                  "verdict": "degrades",
                  "subsystem": "beam"
                },
                {
                  "condition": {
                    "key": "beam:tolerance-thin",
                    "label": "5% under on section height (beam bending)",
                    "kind": "tolerance",
                    "basis": "ordinary manufacturing tolerance. Height enters the second moment of area cubed, so it is the dimension that matters most."
                  },
                  "measured": {
                    "safetyFactor": 9.796713382867427,
                    "stressMPa": 5.103752457170015,
                    "deflectionMm": 0.2556687015630854,
                    "safetyVerdict": "safe"
                  },
                  "deltas": [
                    {
                      "key": "safetyFactor",
                      "label": "safety factor (beam bending)",
                      "baseline": 10.85508408073953,
                      "varied": 9.796713382867427,
                      "changePct": -9.7,
                      "broke": false,
                      "standard": "the lab calls a safety factor under 2 \"marginal\" and under 1.3 \"fails\""
                    },
                    {
                      "key": "stressMPa",
                      "label": "maximum bending stress (beam bending)",
                      "baseline": 4.606136592595939,
                      "varied": 5.103752457170015,
                      "changePct": 10.8,
                      "broke": null,
                      "standard": "no pass/fail line of its own; it is the safety factor that carries the verdict"
                    },
                    {
                      "key": "deflectionMm",
                      "label": "maximum deflection (beam bending)",
                      "baseline": 0.21920395300265036,
                      "varied": 0.2556687015630854,
                      "changePct": 16.6,
                      "broke": null,
                      "standard": "no pass/fail line: a deflection limit depends on what the beam carries, which the lab is not told"
                    }
                  ],
                  "ruling": "degraded",
                  "verdict": "degrades",
                  "subsystem": "beam"
                },
                {
                  "condition": {
                    "key": "beam:tolerance-narrow",
                    "label": "5% under on section width (beam bending)",
                    "kind": "tolerance",
                    "basis": "the same tolerance on the dimension that enters linearly, for comparison."
                  },
                  "measured": {
                    "safetyFactor": 10.312329876702554,
                    "stressMPa": 4.848564834311514,
                    "deflectionMm": 0.2307410031606846,
                    "safetyVerdict": "safe"
                  },
                  "deltas": [
                    {
                      "key": "safetyFactor",
                      "label": "safety factor (beam bending)",
                      "baseline": 10.85508408073953,
                      "varied": 10.312329876702554,
                      "changePct": -5,
                      "broke": false,
                      "standard": "the lab calls a safety factor under 2 \"marginal\" and under 1.3 \"fails\""
                    },
                    {
                      "key": "stressMPa",
                      "label": "maximum bending stress (beam bending)",
                      "baseline": 4.606136592595939,
                      "varied": 4.848564834311514,
                      "changePct": 5.3,
                      "broke": null,
                      "standard": "no pass/fail line of its own; it is the safety factor that carries the verdict"
                    },
                    {
                      "key": "deflectionMm",
                      "label": "maximum deflection (beam bending)",
                      "baseline": 0.21920395300265036,
                      "varied": 0.2307410031606846,
                      "changePct": 5.3,
                      "broke": null,
                      "standard": "no pass/fail line: a deflection limit depends on what the beam carries, which the lab is not told"
                    }
                  ],
                  "ruling": "held",
                  "verdict": "holds",
                  "subsystem": "beam"
                },
                {
                  "condition": {
                    "key": "column:tolerance-thin",
                    "label": "5% under on section height (column buckling)",
                    "kind": "tolerance",
                    "basis": "ordinary manufacturing tolerance on the dimension that sets the minimum second moment of area."
                  },
                  "measured": {
                    "eulerCriticalLoadKN": 602.1266892262255
                  },
                  "deltas": [
                    {
                      "key": "eulerCriticalLoadKN",
                      "label": "Euler critical buckling load (column buckling)",
                      "baseline": 633.8175676065531,
                      "varied": 602.1266892262255,
                      "changePct": -5,
                      "broke": null,
                      "standard": "no pass/fail line: the lab is not told the actual axial load to compare it with"
                    }
                  ],
                  "ruling": "held",
                  "verdict": "holds",
                  "subsystem": "column"
                },
                {
                  "condition": {
                    "key": "conduction:temperature-hot",
                    "label": "50% larger temperature difference across the wall (heat path)",
                    "kind": "temperature",
                    "basis": "Fourier's law takes the temperature difference directly, so this is a real input to the tool rather than a derating guess."
                  },
                  "measured": {
                    "heatFlowW": 4.060054180599004
                  },
                  "deltas": [
                    {
                      "key": "heatFlowW",
                      "label": "conductive heat flow (heat path)",
                      "baseline": 2.706702787066003,
                      "varied": 4.060054180599004,
                      "changePct": 50,
                      "broke": null,
                      "standard": "no pass/fail line: Fourier's law returns a rate, not a limit"
                    }
                  ],
                  "ruling": "degraded",
                  "verdict": "degrades",
                  "subsystem": "conduction"
                },
                {
                  "condition": {
                    "key": "conduction:temperature-cold",
                    "label": "half the temperature difference across the wall (heat path)",
                    "kind": "temperature",
                    "basis": "Fourier's law takes the temperature difference directly, so this is a real input to the tool rather than a derating guess."
                  },
                  "measured": {
                    "heatFlowW": 1.3533513935330015
                  },
                  "deltas": [
                    {
                      "key": "heatFlowW",
                      "label": "conductive heat flow (heat path)",
                      "baseline": 2.706702787066003,
                      "varied": 1.3533513935330015,
                      "changePct": -50,
                      "broke": null,
                      "standard": "no pass/fail line: Fourier's law returns a rate, not a limit"
                    }
                  ],
                  "ruling": "degraded",
                  "verdict": "degrades",
                  "subsystem": "conduction"
                }
              ],
              "notModelled": [],
              "survived": [
                "safety factor (beam bending)",
                "maximum bending stress (beam bending)",
                "maximum deflection (beam bending)",
                "Euler critical buckling load (column buckling)",
                "conductive heat flow (heat path)"
              ],
              "broke": [],
              "subsystems": [
                {
                  "key": "beam",
                  "label": "beam bending",
                  "measured": 4
                },
                {
                  "key": "column",
                  "label": "column buckling",
                  "measured": 1
                },
                {
                  "key": "conduction",
                  "label": "heat path",
                  "measured": 2
                }
              ]
            },
            "margin": {
              "candidateId": "r0c2",
              "candidateTitle": "folded oak bracket #2",
              "domain": "engineering",
              "attempted": true,
              "margins": [
                {
                  "axis": "beam-load",
                  "label": "load on the beam",
                  "subsystem": "beam",
                  "variable": "beam.load_N_per_m",
                  "direction": "up",
                  "basis": "the distributed load is what the beam is sized for, and the one number most likely to be underestimated.",
                  "nominalVerdict": "safe",
                  "labCalls": 12,
                  "nominalValue": 12601.797070121393,
                  "searchedTo": 4
                },
                {
                  "axis": "column-load",
                  "label": "axial load on the column",
                  "subsystem": "column",
                  "variable": "column.axial_load_kN",
                  "direction": "up",
                  "basis": "the stated axial load is what the Euler critical load has to beat.",
                  "nominalVerdict": "unknown",
                  "labCalls": 0,
                  "noLine": "The column lab returns a critical load and is told no axial load to compare it with, so there is no verdict to flip."
                },
                {
                  "axis": "heat-delta",
                  "label": "temperature difference across the wall",
                  "subsystem": "conduction",
                  "variable": "conduction.delta_T_K",
                  "direction": "up",
                  "basis": "Fourier's law takes the temperature difference directly, so this is a real input rather than a proxy.",
                  "nominalVerdict": "unknown",
                  "labCalls": 0,
                  "noLine": "The heat lab reports a heat flow and is told no limit to judge it against, so there is no verdict to flip."
                }
              ],
              "combined": [],
              "stoppedBecause": "complete"
            },
            "stressMix": {
              "candidateId": "r0c2",
              "candidateTitle": "folded oak bracket #2",
              "attempted": true,
              "subsystems": [
                {
                  "subsystem": "beam",
                  "label": "beam bending",
                  "nominalVerdict": "safe",
                  "axes": [
                    {
                      "axis": "beam-load",
                      "label": "load on the beam",
                      "variable": "beam.load_N_per_m",
                      "direction": "up",
                      "minFactor": 1,
                      "maxFactor": 4,
                      "worstFactor": 4,
                      "basis": "the distributed load is what the beam is sized for, and the one number most likely to be underestimated."
                    }
                  ],
                  "labCalls": 25,
                  "corner": {
                    "factors": {
                      "beam-load": 4
                    },
                    "verdict": "safe",
                    "held": true,
                    "note": "Every axis at its worst together and the lab still calls it \"safe\", which is what it called the design as proposed."
                  },
                  "sample": {
                    "seed": 937275666,
                    "trials": 24,
                    "held": 24,
                    "broke": 0,
                    "share": 1,
                    "wilsonLow": 0.862019,
                    "wilsonHigh": 1,
                    "label": "share of sampled combinations within these ranges"
                  }
                },
                {
                  "subsystem": "conduction",
                  "label": "heat path",
                  "nominalVerdict": "unknown",
                  "axes": [],
                  "labCalls": 0,
                  "noLine": "The heat lab reports a heat flow and is told no limit to judge it against, so there is no verdict to flip."
                }
              ],
              "stoppedBecause": "complete"
            },
            "hardening": {
              "candidateId": "r0c2",
              "candidateTitle": "folded oak bracket #2",
              "attempted": false,
              "subsystems": [],
              "stoppedBecause": "nothing-to-harden"
            },
            "secondarySurvival": [
              {
                "domain": "business",
                "candidateId": "business-r0c1",
                "candidateTitle": "fitting service plan #15",
                "variation": {
                  "candidateId": "business-r0c1",
                  "candidateTitle": "fitting service plan #15",
                  "domain": "business",
                  "baseline": {
                    "ltv": 241.6793429612088,
                    "ltvToCac": 4.143321455957116,
                    "paybackMonths": 2.4308558445982764,
                    "verdict": "healthy"
                  },
                  "outcomes": [
                    {
                      "condition": {
                        "key": "cac-150",
                        "label": "acquisition cost 50% higher",
                        "kind": "supply",
                        "basis": "paid acquisition prices move with auction competition, and a 50% rise within a year is unremarkable."
                      },
                      "measured": {
                        "ltvToCac": 2.762214303971411,
                        "ltv": 241.6793429612088,
                        "paybackMonths": 3.6462837668974144,
                        "verdict": "risky"
                      },
                      "deltas": [
                        {
                          "key": "ltvToCac",
                          "label": "lifetime value over acquisition cost",
                          "baseline": 4.143321455957116,
                          "varied": 2.762214303971411,
                          "changePct": -33.3,
                          "broke": true,
                          "standard": "the lab calls it healthy at 3x or better with payback inside 18 months, risky at 1.5x, underwater below that"
                        },
                        {
                          "key": "ltv",
                          "label": "lifetime value",
                          "baseline": 241.6793429612088,
                          "varied": 241.6793429612088,
                          "changePct": 0,
                          "broke": null,
                          "standard": "no pass/fail line of its own; it is the ratio to acquisition cost that carries the verdict"
                        },
                        {
                          "key": "paybackMonths",
                          "label": "payback period",
                          "baseline": 2.4308558445982764,
                          "varied": 3.6462837668974144,
                          "changePct": 50,
                          "broke": null,
                          "standard": "the lab requires payback inside 18 months for a healthy verdict"
                        }
                      ],
                      "ruling": "broke",
                      "verdict": "breaks"
                    },
                    {
                      "condition": {
                        "key": "cac-200",
                        "label": "acquisition cost doubled",
                        "kind": "supply",
                        "basis": "the case that finds where the lab's own verdict turns over."
                      },
                      "measured": {
                        "ltvToCac": 2.071660727978558,
                        "ltv": 241.6793429612088,
                        "paybackMonths": 4.861711689196553,
                        "verdict": "risky"
                      },
                      "deltas": [
                        {
                          "key": "ltvToCac",
                          "label": "lifetime value over acquisition cost",
                          "baseline": 4.143321455957116,
                          "varied": 2.071660727978558,
                          "changePct": -50,
                          "broke": true,
                          "standard": "the lab calls it healthy at 3x or better with payback inside 18 months, risky at 1.5x, underwater below that"
                        },
                        {
                          "key": "ltv",
                          "label": "lifetime value",
                          "baseline": 241.6793429612088,
                          "varied": 241.6793429612088,
                          "changePct": 0,
                          "broke": null,
                          "standard": "no pass/fail line of its own; it is the ratio to acquisition cost that carries the verdict"
                        },
                        {
                          "key": "paybackMonths",
                          "label": "payback period",
                          "baseline": 2.4308558445982764,
                          "varied": 4.861711689196553,
                          "changePct": 100,
                          "broke": null,
                          "standard": "the lab requires payback inside 18 months for a healthy verdict"
                        }
                      ],
                      "ruling": "broke",
                      "verdict": "breaks"
                    },
                    {
                      "condition": {
                        "key": "churn-150",
                        "label": "churn 50% worse",
                        "kind": "load",
                        "basis": "the real load on a subscription. Expected lifetime is 1/churn, so this shortens it by a third."
                      },
                      "measured": {
                        "ltvToCac": 2.762214303971411,
                        "ltv": 161.1195619741392,
                        "paybackMonths": 2.4308558445982764,
                        "verdict": "risky"
                      },
                      "deltas": [
                        {
                          "key": "ltvToCac",
                          "label": "lifetime value over acquisition cost",
                          "baseline": 4.143321455957116,
                          "varied": 2.762214303971411,
                          "changePct": -33.3,
                          "broke": true,
                          "standard": "the lab calls it healthy at 3x or better with payback inside 18 months, risky at 1.5x, underwater below that"
                        },
                        {
                          "key": "ltv",
                          "label": "lifetime value",
                          "baseline": 241.6793429612088,
                          "varied": 161.1195619741392,
                          "changePct": -33.3,
                          "broke": null,
                          "standard": "no pass/fail line of its own; it is the ratio to acquisition cost that carries the verdict"
                        },
                        {
                          "key": "paybackMonths",
                          "label": "payback period",
                          "baseline": 2.4308558445982764,
                          "varied": 2.4308558445982764,
                          "changePct": 0,
                          "broke": null,
                          "standard": "the lab requires payback inside 18 months for a healthy verdict"
                        }
                      ],
                      "ruling": "broke",
                      "verdict": "breaks"
                    },
                    {
                      "condition": {
                        "key": "churn-200",
                        "label": "churn doubled",
                        "kind": "load",
                        "basis": "the same load, pushed until something gives."
                      },
                      "measured": {
                        "ltvToCac": 2.071660727978558,
                        "ltv": 120.8396714806044,
                        "paybackMonths": 2.4308558445982764,
                        "verdict": "risky"
                      },
                      "deltas": [
                        {
                          "key": "ltvToCac",
                          "label": "lifetime value over acquisition cost",
                          "baseline": 4.143321455957116,
                          "varied": 2.071660727978558,
                          "changePct": -50,
                          "broke": true,
                          "standard": "the lab calls it healthy at 3x or better with payback inside 18 months, risky at 1.5x, underwater below that"
                        },
                        {
                          "key": "ltv",
                          "label": "lifetime value",
                          "baseline": 241.6793429612088,
                          "varied": 120.8396714806044,
                          "changePct": -50,
                          "broke": null,
                          "standard": "no pass/fail line of its own; it is the ratio to acquisition cost that carries the verdict"
                        },
                        {
                          "key": "paybackMonths",
                          "label": "payback period",
                          "baseline": 2.4308558445982764,
                          "varied": 2.4308558445982764,
                          "changePct": 0,
                          "broke": null,
                          "standard": "the lab requires payback inside 18 months for a healthy verdict"
                        }
                      ],
                      "ruling": "broke",
                      "verdict": "breaks"
                    },
                    {
                      "condition": {
                        "key": "price-down",
                        "label": "10% price cut",
                        "kind": "tolerance",
                        "basis": "the ordinary spread between list price and what customers actually pay after discounts and promotions."
                      },
                      "measured": {
                        "ltvToCac": 3.728989310361404,
                        "ltv": 217.51140866508788,
                        "paybackMonths": 2.700950938442529,
                        "verdict": "healthy"
                      },
                      "deltas": [
                        {
                          "key": "ltvToCac",
                          "label": "lifetime value over acquisition cost",
                          "baseline": 4.143321455957116,
                          "varied": 3.728989310361404,
                          "changePct": -10,
                          "broke": false,
                          "standard": "the lab calls it healthy at 3x or better with payback inside 18 months, risky at 1.5x, underwater below that"
                        },
                        {
                          "key": "ltv",
                          "label": "lifetime value",
                          "baseline": 241.6793429612088,
                          "varied": 217.51140866508788,
                          "changePct": -10,
                          "broke": null,
                          "standard": "no pass/fail line of its own; it is the ratio to acquisition cost that carries the verdict"
                        },
                        {
                          "key": "paybackMonths",
                          "label": "payback period",
                          "baseline": 2.4308558445982764,
                          "varied": 2.700950938442529,
                          "changePct": 11.1,
                          "broke": null,
                          "standard": "the lab requires payback inside 18 months for a healthy verdict"
                        }
                      ],
                      "ruling": "degraded",
                      "verdict": "degrades"
                    },
                    {
                      "condition": {
                        "key": "margin-down",
                        "label": "gross margin 5 points lower",
                        "kind": "material",
                        "basis": "the cost-of-goods equivalent of a supply substitution: a worse rate from the manufacturer or fulfilment partner."
                      },
                      "measured": {
                        "ltvToCac": 3.8849920486298215,
                        "ltv": 226.6110258890069,
                        "paybackMonths": 2.5924936399329246,
                        "verdict": "healthy"
                      },
                      "deltas": [
                        {
                          "key": "ltvToCac",
                          "label": "lifetime value over acquisition cost",
                          "baseline": 4.143321455957116,
                          "varied": 3.8849920486298215,
                          "changePct": -6.2,
                          "broke": false,
                          "standard": "the lab calls it healthy at 3x or better with payback inside 18 months, risky at 1.5x, underwater below that"
                        },
                        {
                          "key": "ltv",
                          "label": "lifetime value",
                          "baseline": 241.6793429612088,
                          "varied": 226.6110258890069,
                          "changePct": -6.2,
                          "broke": null,
                          "standard": "no pass/fail line of its own; it is the ratio to acquisition cost that carries the verdict"
                        },
                        {
                          "key": "paybackMonths",
                          "label": "payback period",
                          "baseline": 2.4308558445982764,
                          "varied": 2.5924936399329246,
                          "changePct": 6.6,
                          "broke": null,
                          "standard": "the lab requires payback inside 18 months for a healthy verdict"
                        }
                      ],
                      "ruling": "held",
                      "verdict": "holds"
                    }
                  ],
                  "notModelled": [
                    {
                      "key": "temperature",
                      "label": "temperature",
                      "why": "a subscription has no operating temperature, and no tool here models weather, seasonality or anything else that temperature could stand in for."
                    },
                    {
                      "key": "load",
                      "label": "mechanical load",
                      "why": "nothing mechanical is being loaded. The nearest real question -- what happens when retention gets worse -- is measured below as churn."
                    }
                  ],
                  "survived": [
                    "lifetime value",
                    "payback period"
                  ],
                  "broke": [
                    {
                      "label": "lifetime value over acquisition cost",
                      "underConditions": [
                        "acquisition cost 50% higher",
                        "acquisition cost doubled",
                        "churn 50% worse",
                        "churn doubled"
                      ]
                    }
                  ],
                  "subsystems": [
                    {
                      "key": "unitEconomics",
                      "label": "unit economics",
                      "measured": 6
                    }
                  ]
                },
                "redesign": {
                  "candidateId": "business-r0c1",
                  "candidateTitle": "fitting service plan #15",
                  "attempted": true,
                  "attempts": [
                    {
                      "lever": "lower-acquisition-cost",
                      "label": "20% lower acquisition cost",
                      "subsystem": "business",
                      "variable": "unitEconomics.cac",
                      "from": 58.32985577639192,
                      "to": 46.663885,
                      "breaksBefore": 4,
                      "breaksAfter": 2,
                      "fixed": [],
                      "regressed": [],
                      "verdict": "kept"
                    }
                  ],
                  "kept": {
                    "lever": "lower-acquisition-cost",
                    "label": "20% lower acquisition cost",
                    "variable": "unitEconomics.cac",
                    "from": 58.32985577639192,
                    "to": 46.663885,
                    "breaksBefore": 4,
                    "breaksAfter": 2,
                    "fixed": [],
                    "regressed": []
                  }
                },
                "margin": {
                  "candidateId": "business-r0c1",
                  "candidateTitle": "fitting service plan #15",
                  "domain": "business",
                  "attempted": true,
                  "margins": [
                    {
                      "axis": "cac",
                      "label": "cost of acquiring a customer",
                      "subsystem": "unitEconomics",
                      "variable": "unitEconomics.cac",
                      "direction": "up",
                      "basis": "acquisition cost is the figure that moves most between a plan and a real channel.",
                      "nominalVerdict": "healthy",
                      "labCalls": 8,
                      "nominalValue": 46.663885,
                      "flipFactor": 1.726563,
                      "flipValue": 80.568137,
                      "flipVerdict": "risky",
                      "headroomPct": 72.6563
                    },
                    {
                      "axis": "churn",
                      "label": "monthly churn",
                      "subsystem": "unitEconomics",
                      "variable": "unitEconomics.churnPerMonth",
                      "direction": "up",
                      "basis": "churn sets lifetime value, and early estimates of it are usually optimistic.",
                      "nominalVerdict": "healthy",
                      "labCalls": 8,
                      "nominalValue": 0.09928694915724917,
                      "flipFactor": 1.726563,
                      "flipValue": 0.171425,
                      "flipVerdict": "risky",
                      "headroomPct": 72.6563
                    }
                  ],
                  "combined": [
                    {
                      "axes": [
                        "cac",
                        "churn"
                      ],
                      "label": "cost of acquiring a customer and monthly churn together",
                      "fractionOfEachMargin": 0.5,
                      "factors": [
                        1.363282,
                        1.363282
                      ],
                      "verdict": "risky",
                      "failedTogether": true,
                      "note": "Each is inside its own measured room at this point, and together they are not: the lab calls this \"risky\"."
                    }
                  ],
                  "stoppedBecause": "complete"
                },
                "stressMix": {
                  "candidateId": "business-r0c1",
                  "candidateTitle": "fitting service plan #15",
                  "attempted": true,
                  "subsystems": [
                    {
                      "subsystem": "unitEconomics",
                      "label": "unit economics",
                      "nominalVerdict": "healthy",
                      "axes": [
                        {
                          "axis": "cac",
                          "label": "cost of acquiring a customer",
                          "variable": "unitEconomics.cac",
                          "direction": "up",
                          "minFactor": 1,
                          "maxFactor": 4,
                          "worstFactor": 1.726563,
                          "basis": "acquisition cost is the figure that moves most between a plan and a real channel."
                        },
                        {
                          "axis": "churn",
                          "label": "monthly churn",
                          "variable": "unitEconomics.churnPerMonth",
                          "direction": "up",
                          "minFactor": 1,
                          "maxFactor": 4,
                          "worstFactor": 1.726563,
                          "basis": "churn sets lifetime value, and early estimates of it are usually optimistic."
                        }
                      ],
                      "labCalls": 25,
                      "corner": {
                        "factors": {
                          "cac": 1.726563,
                          "churn": 1.726563
                        },
                        "verdict": "risky",
                        "held": false,
                        "note": "Every axis at its worst together and the lab calls it \"risky\", against \"healthy\" as proposed."
                      },
                      "sample": {
                        "seed": 2726340040,
                        "trials": 24,
                        "held": 10,
                        "broke": 14,
                        "share": 0.416667,
                        "wilsonLow": 0.244673,
                        "wilsonHigh": 0.611657,
                        "label": "share of sampled combinations within these ranges"
                      }
                    }
                  ],
                  "stoppedBecause": "complete"
                },
                "hardening": {
                  "candidateId": "business-r0c1",
                  "candidateTitle": "fitting service plan #15",
                  "attempted": true,
                  "subsystems": [
                    {
                      "subsystem": "unitEconomics",
                      "label": "unit economics",
                      "trigger": "the worst-case corner broke (risky)",
                      "beforeCorner": {
                        "factors": {
                          "cac": 1.726563,
                          "churn": 1.726563
                        },
                        "verdict": "risky",
                        "held": false,
                        "note": "Every axis at its worst together and the lab calls it \"risky\", against \"healthy\" as proposed."
                      },
                      "beforeSample": {
                        "seed": 2726340040,
                        "trials": 24,
                        "held": 10,
                        "broke": 14,
                        "share": 0.416667,
                        "wilsonLow": 0.244673,
                        "wilsonHigh": 0.611657,
                        "label": "share of sampled combinations within these ranges"
                      },
                      "attempts": [
                        {
                          "lever": "lower-acquisition-cost",
                          "label": "20% lower acquisition cost",
                          "variable": "unitEconomics.cac",
                          "from": 46.663885,
                          "to": 37.331108,
                          "corner": {
                            "factors": {
                              "cac": 1.726563,
                              "churn": 1.726563
                            },
                            "verdict": "risky",
                            "held": false,
                            "note": "Every axis at its worst together and the lab calls it \"risky\", against \"healthy\" as proposed."
                          },
                          "sample": {
                            "seed": 2726340040,
                            "trials": 24,
                            "held": 18,
                            "broke": 6,
                            "share": 0.75,
                            "wilsonLow": 0.551002,
                            "wilsonHigh": 0.880008,
                            "label": "share of sampled combinations within these ranges"
                          },
                          "verdict": "rejected",
                          "reason": "The corner still breaks (risky) and the two 95% intervals overlap, so this change is not shown to help.",
                          "intervalsOverlap": true,
                          "labCalls": 25
                        },
                        {
                          "lever": "lower-churn",
                          "label": "20% lower monthly churn",
                          "variable": "unitEconomics.churnPerMonth",
                          "from": 0.09928694915724917,
                          "to": 0.07943,
                          "corner": {
                            "factors": {
                              "cac": 1.726563,
                              "churn": 1.726563
                            },
                            "verdict": "risky",
                            "held": false,
                            "note": "Every axis at its worst together and the lab calls it \"risky\", against \"healthy\" as proposed."
                          },
                          "sample": {
                            "seed": 2726340040,
                            "trials": 24,
                            "held": 18,
                            "broke": 6,
                            "share": 0.75,
                            "wilsonLow": 0.551002,
                            "wilsonHigh": 0.880008,
                            "label": "share of sampled combinations within these ranges"
                          },
                          "verdict": "rejected",
                          "reason": "The corner still breaks (risky) and the two 95% intervals overlap, so this change is not shown to help.",
                          "intervalsOverlap": true,
                          "labCalls": 25
                        },
                        {
                          "lever": "higher-price",
                          "label": "10% higher price",
                          "variable": "unitEconomics.arpuPerMonth",
                          "from": 29.92174462066032,
                          "to": 32.913919,
                          "corner": {
                            "factors": {
                              "cac": 1.726563,
                              "churn": 1.726563
                            },
                            "verdict": "risky",
                            "held": false,
                            "note": "Every axis at its worst together and the lab calls it \"risky\", against \"healthy\" as proposed."
                          },
                          "sample": {
                            "seed": 2726340040,
                            "trials": 24,
                            "held": 13,
                            "broke": 11,
                            "share": 0.541667,
                            "wilsonLow": 0.350746,
                            "wilsonHigh": 0.721089,
                            "label": "share of sampled combinations within these ranges"
                          },
                          "verdict": "rejected",
                          "reason": "The corner still breaks (risky) and the two 95% intervals overlap, so this change is not shown to help.",
                          "intervalsOverlap": true,
                          "labCalls": 25
                        }
                      ],
                      "labCalls": 75
                    }
                  ],
                  "stoppedBecause": "complete"
                }
              }
            ],
            "buildRoute": {
              "candidateId": "r0c2",
              "candidateTitle": "folded oak bracket #2",
              "prediction": false,
              "steps": [],
              "measured": [
                {
                  "key": "deflectionMm",
                  "label": "maximum deflection",
                  "value": "0.219204 mm"
                },
                {
                  "key": "eulerCriticalLoadKN",
                  "label": "Euler critical buckling load",
                  "value": "633.818 kN"
                },
                {
                  "key": "heatFlowW",
                  "label": "conductive heat flow",
                  "value": "2.7067 W"
                },
                {
                  "key": "materialDensity",
                  "label": "material density",
                  "value": "750 kg/m\u00b3"
                },
                {
                  "key": "safetyFactor",
                  "label": "safety factor",
                  "value": "10.8551"
                },
                {
                  "key": "stressMPa",
                  "label": "maximum bending stress",
                  "value": "4.60614 MPa"
                }
              ],
              "unmeasured": [],
              "constraints": {
                "money": {
                  "status": "unstated"
                },
                "time": {
                  "status": "unstated"
                },
                "equipment": {
                  "status": "unstated"
                },
                "skills": {
                  "status": "unstated"
                },
                "jurisdiction": {
                  "status": "unstated"
                },
                "other": [
                  "Under 1 kg",
                  "Safety factor of at least 2"
                ],
                "stated": [],
                "unstated": [
                  "money",
                  "time",
                  "equipment",
                  "skills",
                  "jurisdiction"
                ]
              },
              "verdict": "blocked",
              "blockingConstraint": "The build route came back with no steps.",
              "constraintViolations": [],
              "constraintGaps": [],
              "cheapestStepOrder": [],
              "totalEstimatedCostUsd": null,
              "totalEstimatedTimeDays": null,
              "error": "The build route came back with no steps."
            }
          }
        },
        "criticalReview": {
          "reviewers": [
            "Sample reviewer"
          ],
          "objections": [
            {
              "claim": "The battery-life target depends on an average current that has not been measured on real hardware.",
              "severity": "serious",
              "ruling": "Stands. The numerical test shows the target is missed in a large share of trials. Sample text shown in demo mode.",
              "stands": true
            },
            {
              "claim": "Similar monitors are already on sale, so the idea competes on price alone.",
              "severity": "minor",
              "ruling": "Partly stands. Sample text shown in demo mode.",
              "stands": true
            }
          ],
          "adjustments": {},
          "conclusion": "Sample conclusion. A real analysis has an independent reviewer attack the result and an adjudicator decide what survives.",
          "decisiveTests": [
            "Measure average current on a breadboard prototype for 48 hours."
          ]
        }
      }
    ]
  },
  "d.labRunner.spawn": {
    outcome: { resolved: { safety_factor: 10.42, safety_verdict: "safe" } },
    command: "<python>",
    args: ["tools/lab-runner/runner.py"],
    cwd: "tools/lab-runner",
    stdio: ["pipe", "pipe", "pipe"],
    stdin: { command: "beam_bending", args: { length_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 4000 } },
    runner: "tools/lab-runner/runner.py",
    targets: ["ache", "cox2", "egfr", "maob", "sars_cov2_mpro"],
  },
  "d.labRunner.progressThenJson": { resolved: { safety_factor: 3, safety_verdict: "safe" } },
  "d.labRunner.enoent": {
    rejected: "The science tools need Python and Forge could not find it at \"<python>\". Install it with your package manager, for example: sudo apt install python3 If Python is already installed somewhere unusual, set its full path in Settings.",
  },
  "d.labRunner.eacces": { rejected: "Forge found Python at \"<python>\" but is not allowed to run it. Check the file's permissions." },
  "d.labRunner.otherSpawnError": { rejected: "too many open files" },
  "d.labRunner.crash": {
    rejected: "The lab exited with code 1: Traceback (most recent call last):\n  ModuleNotFoundError: No module named 'numpy'",
  },
  "d.labRunner.crashSilent": { rejected: "The lab exited with code 137: no output" },
  "d.labRunner.labThrows": { rejected: "length_m must be positive" },
  "d.labRunner.noJson": { rejected: "The lab returned something that is not JSON: SyntaxError: \"undefined\" is not valid JSON" },
  "d.labRunner.brokenJson": {
    rejected: "The lab returned something that is not JSON: SyntaxError: Expected double-quoted property name in JSON at position 20 (line 1 column 21)",
  },
  "d.labRunner.nonZeroWithReply": { resolved: { safety_factor: 1.1 } },
  "d.labRunner.physicsEmptyReply": { formula: "m*a" },
  "d.labRunner.timeout": { outcome: { rejected: "The lab ran out of time after 60s." }, killedEarly: 0, kills: [["SIGKILL"]] },
  "d.labRunner.abort": {
    outcome: { rejected: "The lab was stopped." },
    killsAfterAbort: 1,
    timersLeftArmed: 1,
    killsAfterTimeoutFires: [["SIGKILL"], ["SIGKILL"]],
  },
  "d.explorer.baseline": {
    "report": {
      "message": "Autonomous exploration tried 6 approaches across 2 round. Best: \"folded oak bracket #2\" at 80/100 with real tools.",
      "rounds": 2,
      "attempted": 6,
      "candidates": [
        {
          "id": "r0c2",
          "round": 1,
          "origin": "proposed",
          "title": "folded oak bracket #2",
          "rationale": "A folded section in oak to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 80,
          "outcomes": [
            "safety factor 10.85508408073953 (safe)"
          ],
          "realNumbers": {
            "material": {
              "key": "oak",
              "name": "oak",
              "provenance": "bench fixture"
            },
            "materialDensity": 750,
            "deflectionMm": 0.21920395300265036,
            "stressMPa": 4.606136592595939,
            "safetyFactor": 10.85508408073953,
            "eulerCriticalLoadKN": 633.8175676065531,
            "heatFlowW": 2.706702787066003
          },
          "tested": {
            "measured": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)",
              "conductive heat flow computed"
            ],
            "missing": [],
            "notApplicable": [],
            "completeness": 100,
            "depth": "thorough"
          },
          "inputs": {
            "title": "folded oak bracket #2",
            "rationale": "A folded section in oak to carry the shelf load with less mass.",
            "material": "oak",
            "beam": {
              "length_m": 0.5550569083075971,
              "width_m": 0.050043769264593724,
              "height_m": 0.11239344215020537,
              "load_N_per_m": 12601.797070121393,
              "youngs_modulus_Pa": 12000000000,
              "yield_strength_Pa": 50000000
            },
            "column": {
              "length_m": 0.5096073799068108,
              "width_m": 0.05766255389899015,
              "height_m": 0.08698699407279492,
              "end_conditions": "pin-pin",
              "youngs_modulus_Pa": 12000000000
            },
            "heat": {
              "area_m2": 0.03509254048578441,
              "thickness_m": 0.012661831829696895,
              "delta_T_K": 6.103828446939588
            },
            "conduction": {
              "area_m2": 0.03509254048578441,
              "thickness_m": 0.012661831829696895,
              "delta_T_K": 6.103828446939588,
              "thermal_conductivity_W_per_mK": 0.16
            }
          }
        },
        {
          "id": "r0c3",
          "round": 1,
          "origin": "proposed",
          "title": "gusset 6061-T6 aluminium bracket #3",
          "rationale": "A gusset section in 6061-T6 aluminium to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 80,
          "outcomes": [
            "safety factor 499.9717566236366 (safe)"
          ],
          "realNumbers": {
            "material": {
              "key": "6061-t6-aluminium",
              "name": "6061-T6 aluminium",
              "provenance": "bench fixture"
            },
            "materialDensity": 2700,
            "deflectionMm": 0.005080234526132099,
            "stressMPa": 0.5520311824489004,
            "safetyFactor": 499.9717566236366,
            "eulerCriticalLoadKN": 1172.7994121120346,
            "heatFlowW": 181683.48361257286
          },
          "tested": {
            "measured": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)",
              "conductive heat flow computed"
            ],
            "missing": [],
            "notApplicable": [],
            "completeness": 100,
            "depth": "thorough"
          },
          "inputs": {
            "title": "gusset 6061-T6 aluminium bracket #3",
            "rationale": "A gusset section in 6061-T6 aluminium to carry the shelf load with less mass.",
            "material": "6061-T6 aluminium",
            "beam": {
              "length_m": 0.5342402128968389,
              "width_m": 0.0670128375897184,
              "height_m": 0.09364027275703847,
              "load_N_per_m": 1515.3485771734267,
              "youngs_modulus_Pa": 69000000000,
              "yield_strength_Pa": 276000000
            },
            "column": {
              "length_m": 0.9325130861252546,
              "width_m": 0.08741505002602935,
              "height_m": 0.05901919338852167,
              "end_conditions": "pin-pin",
              "youngs_modulus_Pa": 69000000000
            },
            "heat": {
              "area_m2": 0.4064212620467879,
              "thickness_m": 0.007750311422161759,
              "delta_T_K": 20.746350501431152
            },
            "conduction": {
              "area_m2": 0.4064212620467879,
              "thickness_m": 0.007750311422161759,
              "delta_T_K": 20.746350501431152,
              "thermal_conductivity_W_per_mK": 167
            }
          }
        },
        {
          "id": "r1c1",
          "round": 2,
          "origin": "refined",
          "title": "gusset S275 steel bracket #4",
          "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 80,
          "outcomes": [
            "safety factor 3.769472544183887 (safe)"
          ],
          "realNumbers": {
            "material": {
              "key": "s275-steel",
              "name": "S275 steel",
              "provenance": "bench fixture"
            },
            "materialDensity": 7850,
            "deflectionMm": 1.7594374703913513,
            "stressMPa": 72.95450405238039,
            "safetyFactor": 3.769472544183887,
            "eulerCriticalLoadKN": 1132.336865304764,
            "heatFlowW": 21128.780958598756
          },
          "tested": {
            "measured": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)",
              "conductive heat flow computed"
            ],
            "missing": [],
            "notApplicable": [],
            "completeness": 100,
            "depth": "thorough"
          },
          "inputs": {
            "title": "gusset S275 steel bracket #4",
            "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
            "material": "S275 steel",
            "beam": {
              "length_m": 1.2018796027172356,
              "width_m": 0.05580377076752484,
              "height_m": 0.05942096083424985,
              "load_N_per_m": 13268.193687545136,
              "youngs_modulus_Pa": 210000000000,
              "yield_strength_Pa": 275000000
            },
            "column": {
              "length_m": 1.0237762216711417,
              "width_m": 0.0442903707548976,
              "height_m": 0.07908970981836319,
              "end_conditions": "pin-pin",
              "youngs_modulus_Pa": 210000000000
            },
            "heat": {
              "area_m2": 0.4307683504442684,
              "thickness_m": 0.011143933207262308,
              "delta_T_K": 12.146653429372236
            },
            "conduction": {
              "area_m2": 0.4307683504442684,
              "thickness_m": 0.011143933207262308,
              "delta_T_K": 12.146653429372236,
              "thermal_conductivity_W_per_mK": 45
            }
          }
        },
        {
          "id": "r1c2",
          "round": 2,
          "origin": "refined",
          "title": "folded 6061-T6 aluminium bracket #5",
          "rationale": "A folded section in 6061-T6 aluminium to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 80,
          "outcomes": [
            "safety factor 172.61818369392796 (safe)"
          ],
          "realNumbers": {
            "material": {
              "key": "6061-t6-aluminium",
              "name": "6061-T6 aluminium",
              "provenance": "bench fixture"
            },
            "materialDensity": 2700,
            "deflectionMm": 0.004834731424324711,
            "stressMPa": 1.5989045539337847,
            "safetyFactor": 172.61818369392796,
            "eulerCriticalLoadKN": 13.473718572807133,
            "heatFlowW": 19107.917003812607
          },
          "tested": {
            "measured": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)",
              "conductive heat flow computed"
            ],
            "missing": [],
            "notApplicable": [],
            "completeness": 100,
            "depth": "thorough"
          },
          "inputs": {
            "title": "folded 6061-T6 aluminium bracket #5",
            "rationale": "A folded section in 6061-T6 aluminium to carry the shelf load with less mass.",
            "material": "6061-T6 aluminium",
            "beam": {
              "length_m": 0.3344503335654736,
              "width_m": 0.059591587609611446,
              "height_m": 0.11169227186590433,
              "load_N_per_m": 14168.674215208739,
              "youngs_modulus_Pa": 69000000000,
              "yield_strength_Pa": 276000000
            },
            "column": {
              "length_m": 2.819599750917405,
              "width_m": 0.027037442047148943,
              "height_m": 0.09549881974235178,
              "end_conditions": "pin-pin",
              "youngs_modulus_Pa": 69000000000
            },
            "heat": {
              "area_m2": 0.22125737356487662,
              "thickness_m": 0.01896130191488192,
              "delta_T_K": 9.805444270605221
            },
            "conduction": {
              "area_m2": 0.22125737356487662,
              "thickness_m": 0.01896130191488192,
              "delta_T_K": 9.805444270605221,
              "thermal_conductivity_W_per_mK": 167
            }
          }
        },
        {
          "id": "r1c3",
          "round": 2,
          "origin": "refined",
          "title": "gusset S275 steel bracket #6",
          "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 80,
          "outcomes": [
            "safety factor 14.716971610124984 (safe)"
          ],
          "realNumbers": {
            "material": {
              "key": "s275-steel",
              "name": "S275 steel",
              "provenance": "bench fixture"
            },
            "materialDensity": 7850,
            "deflectionMm": 0.12912713537546439,
            "stressMPa": 18.685909525761772,
            "safetyFactor": 14.716971610124984,
            "eulerCriticalLoadKN": 15866.417570459922,
            "heatFlowW": 5049.997001692354
          },
          "tested": {
            "measured": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)",
              "conductive heat flow computed"
            ],
            "missing": [],
            "notApplicable": [],
            "completeness": 100,
            "depth": "thorough"
          },
          "inputs": {
            "title": "gusset S275 steel bracket #6",
            "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
            "material": "S275 steel",
            "beam": {
              "length_m": 0.8488022346515209,
              "width_m": 0.04890335105825215,
              "height_m": 0.10343064229935407,
              "load_N_per_m": 18091.60149190575,
              "youngs_modulus_Pa": 210000000000,
              "yield_strength_Pa": 275000000
            },
            "column": {
              "length_m": 0.6939560141181573,
              "width_m": 0.07756784120574593,
              "height_m": 0.09478941855952144,
              "end_conditions": "pin-pin",
              "youngs_modulus_Pa": 210000000000
            },
            "heat": {
              "area_m2": 0.14634322113124654,
              "thickness_m": 0.014718537104316058,
              "delta_T_K": 11.286795167252421
            },
            "conduction": {
              "area_m2": 0.14634322113124654,
              "thickness_m": 0.014718537104316058,
              "delta_T_K": 11.286795167252421,
              "thermal_conductivity_W_per_mK": 45
            }
          }
        },
        {
          "id": "r0c1",
          "round": 1,
          "origin": "proposed",
          "title": "ribbed ABS plastic bracket #1",
          "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 15,
          "outcomes": [
            "safety factor 0.2771498707597725 (fails)"
          ],
          "realNumbers": {
            "material": {
              "key": "abs-plastic",
              "name": "ABS plastic",
              "provenance": "bench fixture"
            },
            "materialDensity": 1050,
            "deflectionMm": 848.6072422290936,
            "stressMPa": 158.75886890864996,
            "safetyFactor": 0.2771498707597725,
            "eulerCriticalLoadKN": 41.33224598879409,
            "heatFlowW": 226.56064599129493
          },
          "tested": {
            "measured": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)",
              "conductive heat flow computed"
            ],
            "missing": [],
            "notApplicable": [],
            "completeness": 100,
            "depth": "thorough"
          },
          "inputs": {
            "title": "ribbed ABS plastic bracket #1",
            "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
            "material": "ABS plastic",
            "beam": {
              "length_m": 1.7344384282827376,
              "width_m": 0.06018404248636215,
              "height_m": 0.05097766784951091,
              "load_N_per_m": 11005.258301505819,
              "youngs_modulus_Pa": 2300000000,
              "yield_strength_Pa": 44000000
            },
            "column": {
              "length_m": 1.1830699858255684,
              "width_m": 0.06997957231476903,
              "height_m": 0.08923797186464072,
              "end_conditions": "pin-pin",
              "youngs_modulus_Pa": 2300000000
            },
            "heat": {
              "area_m2": 0.24143535699928179,
              "thickness_m": 0.006498627216089518,
              "delta_T_K": 35.87205917225219
            },
            "conduction": {
              "area_m2": 0.24143535699928179,
              "thickness_m": 0.006498627216089518,
              "delta_T_K": 35.87205917225219,
              "thermal_conductivity_W_per_mK": 0.17
            }
          }
        }
      ],
      "topCandidate": {
        "id": "r0c2",
        "round": 1,
        "origin": "proposed",
        "title": "folded oak bracket #2",
        "rationale": "A folded section in oak to carry the shelf load with less mass.",
        "novel": false,
        "domain": "engineering",
        "score": 80,
        "outcomes": [
          "safety factor 10.85508408073953 (safe)"
        ],
        "realNumbers": {
          "material": {
            "key": "oak",
            "name": "oak",
            "provenance": "bench fixture"
          },
          "materialDensity": 750,
          "deflectionMm": 0.21920395300265036,
          "stressMPa": 4.606136592595939,
          "safetyFactor": 10.85508408073953,
          "eulerCriticalLoadKN": 633.8175676065531,
          "heatFlowW": 2.706702787066003
        },
        "tested": {
          "measured": [
            "material properties resolved from the reference table",
            "structure sized (bending stress, deflection or buckling load)",
            "conductive heat flow computed"
          ],
          "missing": [],
          "notApplicable": [],
          "completeness": 100,
          "depth": "thorough"
        },
        "inputs": {
          "title": "folded oak bracket #2",
          "rationale": "A folded section in oak to carry the shelf load with less mass.",
          "material": "oak",
          "beam": {
            "length_m": 0.5550569083075971,
            "width_m": 0.050043769264593724,
            "height_m": 0.11239344215020537,
            "load_N_per_m": 12601.797070121393,
            "youngs_modulus_Pa": 12000000000,
            "yield_strength_Pa": 50000000
          },
          "column": {
            "length_m": 0.5096073799068108,
            "width_m": 0.05766255389899015,
            "height_m": 0.08698699407279492,
            "end_conditions": "pin-pin",
            "youngs_modulus_Pa": 12000000000
          },
          "heat": {
            "area_m2": 0.03509254048578441,
            "thickness_m": 0.012661831829696895,
            "delta_T_K": 6.103828446939588
          },
          "conduction": {
            "area_m2": 0.03509254048578441,
            "thickness_m": 0.012661831829696895,
            "delta_T_K": 6.103828446939588,
            "thermal_conductivity_W_per_mK": 0.16
          }
        }
      }
    },
    "logs": [
      "Round 1: asking AI for 3 diverse candidates.",
      "Round 1 candidate 1/3: \"ribbed ABS plastic bracket #1\" \u2192 15/100 (safety factor 0.2771498707597725 (fails))",
      "Round 1 candidate 2/3: \"folded oak bracket #2\" \u2192 80/100 (safety factor 10.85508408073953 (safe))",
      "Round 1 candidate 3/3: \"gusset 6061-T6 aluminium bracket #3\" \u2192 80/100 (safety factor 499.9717566236366 (safe))",
      "Round 2: asking AI for 3 diverse candidates.",
      "Round 2 candidate 1/3: \"gusset S275 steel bracket #4\" \u2192 80/100 (safety factor 3.769472544183887 (safe))",
      "Round 2 candidate 2/3: \"folded 6061-T6 aluminium bracket #5\" \u2192 80/100 (safety factor 172.61818369392796 (safe))",
      "Round 2 candidate 3/3: \"gusset S275 steel bracket #6\" \u2192 80/100 (safety factor 14.716971610124984 (safe))"
    ]
  },
  "d.explorer.labThrows": {
    "report": {
      "message": "Autonomous exploration tried 6 approaches across 2 round. Best: \"ribbed ABS plastic bracket #1\" at 40/100 with real tools.",
      "rounds": 2,
      "attempted": 6,
      "candidates": [
        {
          "id": "r0c1",
          "round": 1,
          "origin": "proposed",
          "title": "ribbed ABS plastic bracket #1",
          "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {
            "material": {
              "key": "abs-plastic",
              "name": "ABS plastic",
              "provenance": "bench fixture"
            },
            "materialDensity": 1050,
            "eulerCriticalLoadKN": 41.33224598879409,
            "heatFlowW": 226.56064599129493
          },
          "failures": [
            "beam: beam lab crashed: segmentation fault in solver"
          ],
          "tested": {
            "measured": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)",
              "conductive heat flow computed"
            ],
            "missing": [],
            "notApplicable": [],
            "completeness": 100,
            "depth": "thorough"
          },
          "inputs": {
            "title": "ribbed ABS plastic bracket #1",
            "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
            "material": "ABS plastic",
            "beam": {
              "length_m": 1.7344384282827376,
              "width_m": 0.06018404248636215,
              "height_m": 0.05097766784951091,
              "load_N_per_m": 11005.258301505819,
              "youngs_modulus_Pa": 2300000000,
              "yield_strength_Pa": 44000000
            },
            "column": {
              "length_m": 1.1830699858255684,
              "width_m": 0.06997957231476903,
              "height_m": 0.08923797186464072,
              "end_conditions": "pin-pin",
              "youngs_modulus_Pa": 2300000000
            },
            "heat": {
              "area_m2": 0.24143535699928179,
              "thickness_m": 0.006498627216089518,
              "delta_T_K": 35.87205917225219
            },
            "conduction": {
              "area_m2": 0.24143535699928179,
              "thickness_m": 0.006498627216089518,
              "delta_T_K": 35.87205917225219,
              "thermal_conductivity_W_per_mK": 0.17
            }
          }
        },
        {
          "id": "r0c2",
          "round": 1,
          "origin": "proposed",
          "title": "folded oak bracket #2",
          "rationale": "A folded section in oak to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {
            "material": {
              "key": "oak",
              "name": "oak",
              "provenance": "bench fixture"
            },
            "materialDensity": 750,
            "eulerCriticalLoadKN": 633.8175676065531,
            "heatFlowW": 2.706702787066003
          },
          "failures": [
            "beam: beam lab crashed: segmentation fault in solver"
          ],
          "tested": {
            "measured": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)",
              "conductive heat flow computed"
            ],
            "missing": [],
            "notApplicable": [],
            "completeness": 100,
            "depth": "thorough"
          },
          "inputs": {
            "title": "folded oak bracket #2",
            "rationale": "A folded section in oak to carry the shelf load with less mass.",
            "material": "oak",
            "beam": {
              "length_m": 0.5550569083075971,
              "width_m": 0.050043769264593724,
              "height_m": 0.11239344215020537,
              "load_N_per_m": 12601.797070121393,
              "youngs_modulus_Pa": 12000000000,
              "yield_strength_Pa": 50000000
            },
            "column": {
              "length_m": 0.5096073799068108,
              "width_m": 0.05766255389899015,
              "height_m": 0.08698699407279492,
              "end_conditions": "pin-pin",
              "youngs_modulus_Pa": 12000000000
            },
            "heat": {
              "area_m2": 0.03509254048578441,
              "thickness_m": 0.012661831829696895,
              "delta_T_K": 6.103828446939588
            },
            "conduction": {
              "area_m2": 0.03509254048578441,
              "thickness_m": 0.012661831829696895,
              "delta_T_K": 6.103828446939588,
              "thermal_conductivity_W_per_mK": 0.16
            }
          }
        },
        {
          "id": "r0c3",
          "round": 1,
          "origin": "proposed",
          "title": "gusset 6061-T6 aluminium bracket #3",
          "rationale": "A gusset section in 6061-T6 aluminium to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {
            "material": {
              "key": "6061-t6-aluminium",
              "name": "6061-T6 aluminium",
              "provenance": "bench fixture"
            },
            "materialDensity": 2700,
            "eulerCriticalLoadKN": 1172.7994121120346,
            "heatFlowW": 181683.48361257286
          },
          "failures": [
            "beam: beam lab crashed: segmentation fault in solver"
          ],
          "tested": {
            "measured": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)",
              "conductive heat flow computed"
            ],
            "missing": [],
            "notApplicable": [],
            "completeness": 100,
            "depth": "thorough"
          },
          "inputs": {
            "title": "gusset 6061-T6 aluminium bracket #3",
            "rationale": "A gusset section in 6061-T6 aluminium to carry the shelf load with less mass.",
            "material": "6061-T6 aluminium",
            "beam": {
              "length_m": 0.5342402128968389,
              "width_m": 0.0670128375897184,
              "height_m": 0.09364027275703847,
              "load_N_per_m": 1515.3485771734267,
              "youngs_modulus_Pa": 69000000000,
              "yield_strength_Pa": 276000000
            },
            "column": {
              "length_m": 0.9325130861252546,
              "width_m": 0.08741505002602935,
              "height_m": 0.05901919338852167,
              "end_conditions": "pin-pin",
              "youngs_modulus_Pa": 69000000000
            },
            "heat": {
              "area_m2": 0.4064212620467879,
              "thickness_m": 0.007750311422161759,
              "delta_T_K": 20.746350501431152
            },
            "conduction": {
              "area_m2": 0.4064212620467879,
              "thickness_m": 0.007750311422161759,
              "delta_T_K": 20.746350501431152,
              "thermal_conductivity_W_per_mK": 167
            }
          }
        },
        {
          "id": "r1c1",
          "round": 2,
          "origin": "refined",
          "title": "gusset S275 steel bracket #4",
          "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {
            "material": {
              "key": "s275-steel",
              "name": "S275 steel",
              "provenance": "bench fixture"
            },
            "materialDensity": 7850,
            "eulerCriticalLoadKN": 1132.336865304764,
            "heatFlowW": 21128.780958598756
          },
          "failures": [
            "beam: beam lab crashed: segmentation fault in solver"
          ],
          "tested": {
            "measured": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)",
              "conductive heat flow computed"
            ],
            "missing": [],
            "notApplicable": [],
            "completeness": 100,
            "depth": "thorough"
          },
          "inputs": {
            "title": "gusset S275 steel bracket #4",
            "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
            "material": "S275 steel",
            "beam": {
              "length_m": 1.2018796027172356,
              "width_m": 0.05580377076752484,
              "height_m": 0.05942096083424985,
              "load_N_per_m": 13268.193687545136,
              "youngs_modulus_Pa": 210000000000,
              "yield_strength_Pa": 275000000
            },
            "column": {
              "length_m": 1.0237762216711417,
              "width_m": 0.0442903707548976,
              "height_m": 0.07908970981836319,
              "end_conditions": "pin-pin",
              "youngs_modulus_Pa": 210000000000
            },
            "heat": {
              "area_m2": 0.4307683504442684,
              "thickness_m": 0.011143933207262308,
              "delta_T_K": 12.146653429372236
            },
            "conduction": {
              "area_m2": 0.4307683504442684,
              "thickness_m": 0.011143933207262308,
              "delta_T_K": 12.146653429372236,
              "thermal_conductivity_W_per_mK": 45
            }
          }
        },
        {
          "id": "r1c2",
          "round": 2,
          "origin": "refined",
          "title": "folded 6061-T6 aluminium bracket #5",
          "rationale": "A folded section in 6061-T6 aluminium to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {
            "material": {
              "key": "6061-t6-aluminium",
              "name": "6061-T6 aluminium",
              "provenance": "bench fixture"
            },
            "materialDensity": 2700,
            "eulerCriticalLoadKN": 13.473718572807133,
            "heatFlowW": 19107.917003812607
          },
          "failures": [
            "beam: beam lab crashed: segmentation fault in solver"
          ],
          "tested": {
            "measured": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)",
              "conductive heat flow computed"
            ],
            "missing": [],
            "notApplicable": [],
            "completeness": 100,
            "depth": "thorough"
          },
          "inputs": {
            "title": "folded 6061-T6 aluminium bracket #5",
            "rationale": "A folded section in 6061-T6 aluminium to carry the shelf load with less mass.",
            "material": "6061-T6 aluminium",
            "beam": {
              "length_m": 0.3344503335654736,
              "width_m": 0.059591587609611446,
              "height_m": 0.11169227186590433,
              "load_N_per_m": 14168.674215208739,
              "youngs_modulus_Pa": 69000000000,
              "yield_strength_Pa": 276000000
            },
            "column": {
              "length_m": 2.819599750917405,
              "width_m": 0.027037442047148943,
              "height_m": 0.09549881974235178,
              "end_conditions": "pin-pin",
              "youngs_modulus_Pa": 69000000000
            },
            "heat": {
              "area_m2": 0.22125737356487662,
              "thickness_m": 0.01896130191488192,
              "delta_T_K": 9.805444270605221
            },
            "conduction": {
              "area_m2": 0.22125737356487662,
              "thickness_m": 0.01896130191488192,
              "delta_T_K": 9.805444270605221,
              "thermal_conductivity_W_per_mK": 167
            }
          }
        },
        {
          "id": "r1c3",
          "round": 2,
          "origin": "refined",
          "title": "gusset S275 steel bracket #6",
          "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {
            "material": {
              "key": "s275-steel",
              "name": "S275 steel",
              "provenance": "bench fixture"
            },
            "materialDensity": 7850,
            "eulerCriticalLoadKN": 15866.417570459922,
            "heatFlowW": 5049.997001692354
          },
          "failures": [
            "beam: beam lab crashed: segmentation fault in solver"
          ],
          "tested": {
            "measured": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)",
              "conductive heat flow computed"
            ],
            "missing": [],
            "notApplicable": [],
            "completeness": 100,
            "depth": "thorough"
          },
          "inputs": {
            "title": "gusset S275 steel bracket #6",
            "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
            "material": "S275 steel",
            "beam": {
              "length_m": 0.8488022346515209,
              "width_m": 0.04890335105825215,
              "height_m": 0.10343064229935407,
              "load_N_per_m": 18091.60149190575,
              "youngs_modulus_Pa": 210000000000,
              "yield_strength_Pa": 275000000
            },
            "column": {
              "length_m": 0.6939560141181573,
              "width_m": 0.07756784120574593,
              "height_m": 0.09478941855952144,
              "end_conditions": "pin-pin",
              "youngs_modulus_Pa": 210000000000
            },
            "heat": {
              "area_m2": 0.14634322113124654,
              "thickness_m": 0.014718537104316058,
              "delta_T_K": 11.286795167252421
            },
            "conduction": {
              "area_m2": 0.14634322113124654,
              "thickness_m": 0.014718537104316058,
              "delta_T_K": 11.286795167252421,
              "thermal_conductivity_W_per_mK": 45
            }
          }
        }
      ],
      "topCandidate": {
        "id": "r0c1",
        "round": 1,
        "origin": "proposed",
        "title": "ribbed ABS plastic bracket #1",
        "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
        "novel": false,
        "domain": "engineering",
        "score": 40,
        "outcomes": [],
        "realNumbers": {
          "material": {
            "key": "abs-plastic",
            "name": "ABS plastic",
            "provenance": "bench fixture"
          },
          "materialDensity": 1050,
          "eulerCriticalLoadKN": 41.33224598879409,
          "heatFlowW": 226.56064599129493
        },
        "failures": [
          "beam: beam lab crashed: segmentation fault in solver"
        ],
        "tested": {
          "measured": [
            "material properties resolved from the reference table",
            "structure sized (bending stress, deflection or buckling load)",
            "conductive heat flow computed"
          ],
          "missing": [],
          "notApplicable": [],
          "completeness": 100,
          "depth": "thorough"
        },
        "inputs": {
          "title": "ribbed ABS plastic bracket #1",
          "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
          "material": "ABS plastic",
          "beam": {
            "length_m": 1.7344384282827376,
            "width_m": 0.06018404248636215,
            "height_m": 0.05097766784951091,
            "load_N_per_m": 11005.258301505819,
            "youngs_modulus_Pa": 2300000000,
            "yield_strength_Pa": 44000000
          },
          "column": {
            "length_m": 1.1830699858255684,
            "width_m": 0.06997957231476903,
            "height_m": 0.08923797186464072,
            "end_conditions": "pin-pin",
            "youngs_modulus_Pa": 2300000000
          },
          "heat": {
            "area_m2": 0.24143535699928179,
            "thickness_m": 0.006498627216089518,
            "delta_T_K": 35.87205917225219
          },
          "conduction": {
            "area_m2": 0.24143535699928179,
            "thickness_m": 0.006498627216089518,
            "delta_T_K": 35.87205917225219,
            "thermal_conductivity_W_per_mK": 0.17
          }
        }
      }
    },
    "logs": [
      "Round 1: asking AI for 3 diverse candidates.",
      "Round 1 candidate 1/3: \"ribbed ABS plastic bracket #1\" \u2192 40/100 ",
      "Round 1 candidate 2/3: \"folded oak bracket #2\" \u2192 40/100 ",
      "Round 1 candidate 3/3: \"gusset 6061-T6 aluminium bracket #3\" \u2192 40/100 ",
      "Round 2: asking AI for 3 diverse candidates.",
      "Round 2 candidate 1/3: \"gusset S275 steel bracket #4\" \u2192 40/100 ",
      "Round 2 candidate 2/3: \"folded 6061-T6 aluminium bracket #5\" \u2192 40/100 ",
      "Round 2 candidate 3/3: \"gusset S275 steel bracket #6\" \u2192 40/100 "
    ]
  },
  "d.explorer.allLabsDown": {
    "report": {
      "message": "Autonomous exploration tried 6 approaches across 2 round. Best: \"ribbed ABS plastic bracket #1\" at 40/100 with real tools.",
      "rounds": 2,
      "attempted": 6,
      "candidates": [
        {
          "id": "r0c1",
          "round": 1,
          "origin": "proposed",
          "title": "ribbed ABS plastic bracket #1",
          "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {},
          "failures": [
            "material: not installed",
            "beam: Material \"ABS plastic\" could not be resolved (not installed), so the beam was not evaluated.",
            "column: Material \"ABS plastic\" could not be resolved (not installed), so the column was not evaluated.",
            "heat: Material \"ABS plastic\" could not be resolved (not installed), so the heat path was not evaluated."
          ],
          "tested": {
            "measured": [],
            "missing": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)"
            ],
            "notApplicable": [
              "conductive heat flow \u2014 this candidate describes no thermal path"
            ],
            "completeness": 0,
            "depth": "thin"
          },
          "inputs": {
            "title": "ribbed ABS plastic bracket #1",
            "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
            "material": "ABS plastic",
            "beam": {
              "length_m": 1.7344384282827376,
              "width_m": 0.06018404248636215,
              "height_m": 0.05097766784951091,
              "load_N_per_m": 11005.258301505819,
              "materialUnresolved": "Material \"ABS plastic\" could not be resolved (not installed), so the beam was not evaluated."
            },
            "column": {
              "length_m": 1.1830699858255684,
              "width_m": 0.06997957231476903,
              "height_m": 0.08923797186464072,
              "end_conditions": "pin-pin",
              "materialUnresolved": "Material \"ABS plastic\" could not be resolved (not installed), so the column was not evaluated."
            },
            "heat": {
              "area_m2": 0.24143535699928179,
              "thickness_m": 0.006498627216089518,
              "delta_T_K": 35.87205917225219
            },
            "conduction": {
              "area_m2": 0.24143535699928179,
              "thickness_m": 0.006498627216089518,
              "delta_T_K": 35.87205917225219,
              "materialUnresolved": "Material \"ABS plastic\" could not be resolved (not installed), so the heat path was not evaluated."
            }
          }
        },
        {
          "id": "r0c2",
          "round": 1,
          "origin": "proposed",
          "title": "folded oak bracket #2",
          "rationale": "A folded section in oak to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {},
          "failures": [
            "material: not installed",
            "beam: Material \"oak\" could not be resolved (not installed), so the beam was not evaluated.",
            "column: Material \"oak\" could not be resolved (not installed), so the column was not evaluated.",
            "heat: Material \"oak\" could not be resolved (not installed), so the heat path was not evaluated."
          ],
          "tested": {
            "measured": [],
            "missing": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)"
            ],
            "notApplicable": [
              "conductive heat flow \u2014 this candidate describes no thermal path"
            ],
            "completeness": 0,
            "depth": "thin"
          },
          "inputs": {
            "title": "folded oak bracket #2",
            "rationale": "A folded section in oak to carry the shelf load with less mass.",
            "material": "oak",
            "beam": {
              "length_m": 0.5550569083075971,
              "width_m": 0.050043769264593724,
              "height_m": 0.11239344215020537,
              "load_N_per_m": 12601.797070121393,
              "materialUnresolved": "Material \"oak\" could not be resolved (not installed), so the beam was not evaluated."
            },
            "column": {
              "length_m": 0.5096073799068108,
              "width_m": 0.05766255389899015,
              "height_m": 0.08698699407279492,
              "end_conditions": "pin-pin",
              "materialUnresolved": "Material \"oak\" could not be resolved (not installed), so the column was not evaluated."
            },
            "heat": {
              "area_m2": 0.03509254048578441,
              "thickness_m": 0.012661831829696895,
              "delta_T_K": 6.103828446939588
            },
            "conduction": {
              "area_m2": 0.03509254048578441,
              "thickness_m": 0.012661831829696895,
              "delta_T_K": 6.103828446939588,
              "materialUnresolved": "Material \"oak\" could not be resolved (not installed), so the heat path was not evaluated."
            }
          }
        },
        {
          "id": "r0c3",
          "round": 1,
          "origin": "proposed",
          "title": "gusset 6061-T6 aluminium bracket #3",
          "rationale": "A gusset section in 6061-T6 aluminium to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {},
          "failures": [
            "material: not installed",
            "beam: Material \"6061-T6 aluminium\" could not be resolved (not installed), so the beam was not evaluated.",
            "column: Material \"6061-T6 aluminium\" could not be resolved (not installed), so the column was not evaluated.",
            "heat: Material \"6061-T6 aluminium\" could not be resolved (not installed), so the heat path was not evaluated."
          ],
          "tested": {
            "measured": [],
            "missing": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)"
            ],
            "notApplicable": [
              "conductive heat flow \u2014 this candidate describes no thermal path"
            ],
            "completeness": 0,
            "depth": "thin"
          },
          "inputs": {
            "title": "gusset 6061-T6 aluminium bracket #3",
            "rationale": "A gusset section in 6061-T6 aluminium to carry the shelf load with less mass.",
            "material": "6061-T6 aluminium",
            "beam": {
              "length_m": 0.5342402128968389,
              "width_m": 0.0670128375897184,
              "height_m": 0.09364027275703847,
              "load_N_per_m": 1515.3485771734267,
              "materialUnresolved": "Material \"6061-T6 aluminium\" could not be resolved (not installed), so the beam was not evaluated."
            },
            "column": {
              "length_m": 0.9325130861252546,
              "width_m": 0.08741505002602935,
              "height_m": 0.05901919338852167,
              "end_conditions": "pin-pin",
              "materialUnresolved": "Material \"6061-T6 aluminium\" could not be resolved (not installed), so the column was not evaluated."
            },
            "heat": {
              "area_m2": 0.4064212620467879,
              "thickness_m": 0.007750311422161759,
              "delta_T_K": 20.746350501431152
            },
            "conduction": {
              "area_m2": 0.4064212620467879,
              "thickness_m": 0.007750311422161759,
              "delta_T_K": 20.746350501431152,
              "materialUnresolved": "Material \"6061-T6 aluminium\" could not be resolved (not installed), so the heat path was not evaluated."
            }
          }
        },
        {
          "id": "r1c1",
          "round": 2,
          "origin": "refined",
          "title": "gusset S275 steel bracket #4",
          "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {},
          "failures": [
            "material: not installed",
            "beam: Material \"S275 steel\" could not be resolved (not installed), so the beam was not evaluated.",
            "column: Material \"S275 steel\" could not be resolved (not installed), so the column was not evaluated.",
            "heat: Material \"S275 steel\" could not be resolved (not installed), so the heat path was not evaluated."
          ],
          "tested": {
            "measured": [],
            "missing": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)"
            ],
            "notApplicable": [
              "conductive heat flow \u2014 this candidate describes no thermal path"
            ],
            "completeness": 0,
            "depth": "thin"
          },
          "inputs": {
            "title": "gusset S275 steel bracket #4",
            "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
            "material": "S275 steel",
            "beam": {
              "length_m": 1.2018796027172356,
              "width_m": 0.05580377076752484,
              "height_m": 0.05942096083424985,
              "load_N_per_m": 13268.193687545136,
              "materialUnresolved": "Material \"S275 steel\" could not be resolved (not installed), so the beam was not evaluated."
            },
            "column": {
              "length_m": 1.0237762216711417,
              "width_m": 0.0442903707548976,
              "height_m": 0.07908970981836319,
              "end_conditions": "pin-pin",
              "materialUnresolved": "Material \"S275 steel\" could not be resolved (not installed), so the column was not evaluated."
            },
            "heat": {
              "area_m2": 0.4307683504442684,
              "thickness_m": 0.011143933207262308,
              "delta_T_K": 12.146653429372236
            },
            "conduction": {
              "area_m2": 0.4307683504442684,
              "thickness_m": 0.011143933207262308,
              "delta_T_K": 12.146653429372236,
              "materialUnresolved": "Material \"S275 steel\" could not be resolved (not installed), so the heat path was not evaluated."
            }
          }
        },
        {
          "id": "r1c2",
          "round": 2,
          "origin": "refined",
          "title": "folded 6061-T6 aluminium bracket #5",
          "rationale": "A folded section in 6061-T6 aluminium to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {},
          "failures": [
            "material: not installed",
            "beam: Material \"6061-T6 aluminium\" could not be resolved (not installed), so the beam was not evaluated.",
            "column: Material \"6061-T6 aluminium\" could not be resolved (not installed), so the column was not evaluated.",
            "heat: Material \"6061-T6 aluminium\" could not be resolved (not installed), so the heat path was not evaluated."
          ],
          "tested": {
            "measured": [],
            "missing": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)"
            ],
            "notApplicable": [
              "conductive heat flow \u2014 this candidate describes no thermal path"
            ],
            "completeness": 0,
            "depth": "thin"
          },
          "inputs": {
            "title": "folded 6061-T6 aluminium bracket #5",
            "rationale": "A folded section in 6061-T6 aluminium to carry the shelf load with less mass.",
            "material": "6061-T6 aluminium",
            "beam": {
              "length_m": 0.3344503335654736,
              "width_m": 0.059591587609611446,
              "height_m": 0.11169227186590433,
              "load_N_per_m": 14168.674215208739,
              "materialUnresolved": "Material \"6061-T6 aluminium\" could not be resolved (not installed), so the beam was not evaluated."
            },
            "column": {
              "length_m": 2.819599750917405,
              "width_m": 0.027037442047148943,
              "height_m": 0.09549881974235178,
              "end_conditions": "pin-pin",
              "materialUnresolved": "Material \"6061-T6 aluminium\" could not be resolved (not installed), so the column was not evaluated."
            },
            "heat": {
              "area_m2": 0.22125737356487662,
              "thickness_m": 0.01896130191488192,
              "delta_T_K": 9.805444270605221
            },
            "conduction": {
              "area_m2": 0.22125737356487662,
              "thickness_m": 0.01896130191488192,
              "delta_T_K": 9.805444270605221,
              "materialUnresolved": "Material \"6061-T6 aluminium\" could not be resolved (not installed), so the heat path was not evaluated."
            }
          }
        },
        {
          "id": "r1c3",
          "round": 2,
          "origin": "refined",
          "title": "gusset S275 steel bracket #6",
          "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {},
          "failures": [
            "material: not installed",
            "beam: Material \"S275 steel\" could not be resolved (not installed), so the beam was not evaluated.",
            "column: Material \"S275 steel\" could not be resolved (not installed), so the column was not evaluated.",
            "heat: Material \"S275 steel\" could not be resolved (not installed), so the heat path was not evaluated."
          ],
          "tested": {
            "measured": [],
            "missing": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)"
            ],
            "notApplicable": [
              "conductive heat flow \u2014 this candidate describes no thermal path"
            ],
            "completeness": 0,
            "depth": "thin"
          },
          "inputs": {
            "title": "gusset S275 steel bracket #6",
            "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
            "material": "S275 steel",
            "beam": {
              "length_m": 0.8488022346515209,
              "width_m": 0.04890335105825215,
              "height_m": 0.10343064229935407,
              "load_N_per_m": 18091.60149190575,
              "materialUnresolved": "Material \"S275 steel\" could not be resolved (not installed), so the beam was not evaluated."
            },
            "column": {
              "length_m": 0.6939560141181573,
              "width_m": 0.07756784120574593,
              "height_m": 0.09478941855952144,
              "end_conditions": "pin-pin",
              "materialUnresolved": "Material \"S275 steel\" could not be resolved (not installed), so the column was not evaluated."
            },
            "heat": {
              "area_m2": 0.14634322113124654,
              "thickness_m": 0.014718537104316058,
              "delta_T_K": 11.286795167252421
            },
            "conduction": {
              "area_m2": 0.14634322113124654,
              "thickness_m": 0.014718537104316058,
              "delta_T_K": 11.286795167252421,
              "materialUnresolved": "Material \"S275 steel\" could not be resolved (not installed), so the heat path was not evaluated."
            }
          }
        }
      ],
      "topCandidate": {
        "id": "r0c1",
        "round": 1,
        "origin": "proposed",
        "title": "ribbed ABS plastic bracket #1",
        "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
        "novel": false,
        "domain": "engineering",
        "score": 40,
        "outcomes": [],
        "realNumbers": {},
        "failures": [
          "material: not installed",
          "beam: Material \"ABS plastic\" could not be resolved (not installed), so the beam was not evaluated.",
          "column: Material \"ABS plastic\" could not be resolved (not installed), so the column was not evaluated.",
          "heat: Material \"ABS plastic\" could not be resolved (not installed), so the heat path was not evaluated."
        ],
        "tested": {
          "measured": [],
          "missing": [
            "material properties resolved from the reference table",
            "structure sized (bending stress, deflection or buckling load)"
          ],
          "notApplicable": [
            "conductive heat flow \u2014 this candidate describes no thermal path"
          ],
          "completeness": 0,
          "depth": "thin"
        },
        "inputs": {
          "title": "ribbed ABS plastic bracket #1",
          "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
          "material": "ABS plastic",
          "beam": {
            "length_m": 1.7344384282827376,
            "width_m": 0.06018404248636215,
            "height_m": 0.05097766784951091,
            "load_N_per_m": 11005.258301505819,
            "materialUnresolved": "Material \"ABS plastic\" could not be resolved (not installed), so the beam was not evaluated."
          },
          "column": {
            "length_m": 1.1830699858255684,
            "width_m": 0.06997957231476903,
            "height_m": 0.08923797186464072,
            "end_conditions": "pin-pin",
            "materialUnresolved": "Material \"ABS plastic\" could not be resolved (not installed), so the column was not evaluated."
          },
          "heat": {
            "area_m2": 0.24143535699928179,
            "thickness_m": 0.006498627216089518,
            "delta_T_K": 35.87205917225219
          },
          "conduction": {
            "area_m2": 0.24143535699928179,
            "thickness_m": 0.006498627216089518,
            "delta_T_K": 35.87205917225219,
            "materialUnresolved": "Material \"ABS plastic\" could not be resolved (not installed), so the heat path was not evaluated."
          }
        }
      }
    },
    "logs": [
      "Round 1: asking AI for 3 diverse candidates.",
      "Round 1 candidate 1/3: \"ribbed ABS plastic bracket #1\" \u2192 40/100 ",
      "Round 1 candidate 2/3: \"folded oak bracket #2\" \u2192 40/100 ",
      "Round 1 candidate 3/3: \"gusset 6061-T6 aluminium bracket #3\" \u2192 40/100 ",
      "Round 2: asking AI for 3 diverse candidates.",
      "Round 2 candidate 1/3: \"gusset S275 steel bracket #4\" \u2192 40/100 ",
      "Round 2 candidate 2/3: \"folded 6061-T6 aluminium bracket #5\" \u2192 40/100 ",
      "Round 2 candidate 3/3: \"gusset S275 steel bracket #6\" \u2192 40/100 "
    ]
  },
  "d.explorer.malformedLabResult": {
    "report": {
      "message": "Autonomous exploration tried 6 approaches across 2 round. Best: \"ribbed ABS plastic bracket #1\" at 40/100 with real tools.",
      "rounds": 2,
      "attempted": 6,
      "candidates": [
        {
          "id": "r0c1",
          "round": 1,
          "origin": "proposed",
          "title": "ribbed ABS plastic bracket #1",
          "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {},
          "failures": [
            "material: no match for \"ABS plastic\"",
            "beam: Material \"ABS plastic\" could not be resolved (no match for \"ABS plastic\"), so the beam was not evaluated.",
            "column: Material \"ABS plastic\" could not be resolved (no match for \"ABS plastic\"), so the column was not evaluated.",
            "heat: Material \"ABS plastic\" could not be resolved (no match for \"ABS plastic\"), so the heat path was not evaluated."
          ],
          "tested": {
            "measured": [],
            "missing": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)"
            ],
            "notApplicable": [
              "conductive heat flow \u2014 this candidate describes no thermal path"
            ],
            "completeness": 0,
            "depth": "thin"
          },
          "inputs": {
            "title": "ribbed ABS plastic bracket #1",
            "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
            "material": "ABS plastic",
            "beam": {
              "length_m": 1.7344384282827376,
              "width_m": 0.06018404248636215,
              "height_m": 0.05097766784951091,
              "load_N_per_m": 11005.258301505819,
              "materialUnresolved": "Material \"ABS plastic\" could not be resolved (no match for \"ABS plastic\"), so the beam was not evaluated."
            },
            "column": {
              "length_m": 1.1830699858255684,
              "width_m": 0.06997957231476903,
              "height_m": 0.08923797186464072,
              "end_conditions": "pin-pin",
              "materialUnresolved": "Material \"ABS plastic\" could not be resolved (no match for \"ABS plastic\"), so the column was not evaluated."
            },
            "heat": {
              "area_m2": 0.24143535699928179,
              "thickness_m": 0.006498627216089518,
              "delta_T_K": 35.87205917225219
            },
            "conduction": {
              "area_m2": 0.24143535699928179,
              "thickness_m": 0.006498627216089518,
              "delta_T_K": 35.87205917225219,
              "materialUnresolved": "Material \"ABS plastic\" could not be resolved (no match for \"ABS plastic\"), so the heat path was not evaluated."
            }
          }
        },
        {
          "id": "r0c2",
          "round": 1,
          "origin": "proposed",
          "title": "folded oak bracket #2",
          "rationale": "A folded section in oak to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {},
          "failures": [
            "material: no match for \"oak\"",
            "beam: Material \"oak\" could not be resolved (no match for \"oak\"), so the beam was not evaluated.",
            "column: Material \"oak\" could not be resolved (no match for \"oak\"), so the column was not evaluated.",
            "heat: Material \"oak\" could not be resolved (no match for \"oak\"), so the heat path was not evaluated."
          ],
          "tested": {
            "measured": [],
            "missing": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)"
            ],
            "notApplicable": [
              "conductive heat flow \u2014 this candidate describes no thermal path"
            ],
            "completeness": 0,
            "depth": "thin"
          },
          "inputs": {
            "title": "folded oak bracket #2",
            "rationale": "A folded section in oak to carry the shelf load with less mass.",
            "material": "oak",
            "beam": {
              "length_m": 0.5550569083075971,
              "width_m": 0.050043769264593724,
              "height_m": 0.11239344215020537,
              "load_N_per_m": 12601.797070121393,
              "materialUnresolved": "Material \"oak\" could not be resolved (no match for \"oak\"), so the beam was not evaluated."
            },
            "column": {
              "length_m": 0.5096073799068108,
              "width_m": 0.05766255389899015,
              "height_m": 0.08698699407279492,
              "end_conditions": "pin-pin",
              "materialUnresolved": "Material \"oak\" could not be resolved (no match for \"oak\"), so the column was not evaluated."
            },
            "heat": {
              "area_m2": 0.03509254048578441,
              "thickness_m": 0.012661831829696895,
              "delta_T_K": 6.103828446939588
            },
            "conduction": {
              "area_m2": 0.03509254048578441,
              "thickness_m": 0.012661831829696895,
              "delta_T_K": 6.103828446939588,
              "materialUnresolved": "Material \"oak\" could not be resolved (no match for \"oak\"), so the heat path was not evaluated."
            }
          }
        },
        {
          "id": "r0c3",
          "round": 1,
          "origin": "proposed",
          "title": "gusset 6061-T6 aluminium bracket #3",
          "rationale": "A gusset section in 6061-T6 aluminium to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {},
          "failures": [
            "material: no match for \"6061-T6 aluminium\"",
            "beam: Material \"6061-T6 aluminium\" could not be resolved (no match for \"6061-T6 aluminium\"), so the beam was not evaluated.",
            "column: Material \"6061-T6 aluminium\" could not be resolved (no match for \"6061-T6 aluminium\"), so the column was not evaluated.",
            "heat: Material \"6061-T6 aluminium\" could not be resolved (no match for \"6061-T6 aluminium\"), so the heat path was not evaluated."
          ],
          "tested": {
            "measured": [],
            "missing": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)"
            ],
            "notApplicable": [
              "conductive heat flow \u2014 this candidate describes no thermal path"
            ],
            "completeness": 0,
            "depth": "thin"
          },
          "inputs": {
            "title": "gusset 6061-T6 aluminium bracket #3",
            "rationale": "A gusset section in 6061-T6 aluminium to carry the shelf load with less mass.",
            "material": "6061-T6 aluminium",
            "beam": {
              "length_m": 0.5342402128968389,
              "width_m": 0.0670128375897184,
              "height_m": 0.09364027275703847,
              "load_N_per_m": 1515.3485771734267,
              "materialUnresolved": "Material \"6061-T6 aluminium\" could not be resolved (no match for \"6061-T6 aluminium\"), so the beam was not evaluated."
            },
            "column": {
              "length_m": 0.9325130861252546,
              "width_m": 0.08741505002602935,
              "height_m": 0.05901919338852167,
              "end_conditions": "pin-pin",
              "materialUnresolved": "Material \"6061-T6 aluminium\" could not be resolved (no match for \"6061-T6 aluminium\"), so the column was not evaluated."
            },
            "heat": {
              "area_m2": 0.4064212620467879,
              "thickness_m": 0.007750311422161759,
              "delta_T_K": 20.746350501431152
            },
            "conduction": {
              "area_m2": 0.4064212620467879,
              "thickness_m": 0.007750311422161759,
              "delta_T_K": 20.746350501431152,
              "materialUnresolved": "Material \"6061-T6 aluminium\" could not be resolved (no match for \"6061-T6 aluminium\"), so the heat path was not evaluated."
            }
          }
        },
        {
          "id": "r1c1",
          "round": 2,
          "origin": "refined",
          "title": "gusset S275 steel bracket #4",
          "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {},
          "failures": [
            "material: no match for \"S275 steel\"",
            "beam: Material \"S275 steel\" could not be resolved (no match for \"S275 steel\"), so the beam was not evaluated.",
            "column: Material \"S275 steel\" could not be resolved (no match for \"S275 steel\"), so the column was not evaluated.",
            "heat: Material \"S275 steel\" could not be resolved (no match for \"S275 steel\"), so the heat path was not evaluated."
          ],
          "tested": {
            "measured": [],
            "missing": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)"
            ],
            "notApplicable": [
              "conductive heat flow \u2014 this candidate describes no thermal path"
            ],
            "completeness": 0,
            "depth": "thin"
          },
          "inputs": {
            "title": "gusset S275 steel bracket #4",
            "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
            "material": "S275 steel",
            "beam": {
              "length_m": 1.2018796027172356,
              "width_m": 0.05580377076752484,
              "height_m": 0.05942096083424985,
              "load_N_per_m": 13268.193687545136,
              "materialUnresolved": "Material \"S275 steel\" could not be resolved (no match for \"S275 steel\"), so the beam was not evaluated."
            },
            "column": {
              "length_m": 1.0237762216711417,
              "width_m": 0.0442903707548976,
              "height_m": 0.07908970981836319,
              "end_conditions": "pin-pin",
              "materialUnresolved": "Material \"S275 steel\" could not be resolved (no match for \"S275 steel\"), so the column was not evaluated."
            },
            "heat": {
              "area_m2": 0.4307683504442684,
              "thickness_m": 0.011143933207262308,
              "delta_T_K": 12.146653429372236
            },
            "conduction": {
              "area_m2": 0.4307683504442684,
              "thickness_m": 0.011143933207262308,
              "delta_T_K": 12.146653429372236,
              "materialUnresolved": "Material \"S275 steel\" could not be resolved (no match for \"S275 steel\"), so the heat path was not evaluated."
            }
          }
        },
        {
          "id": "r1c2",
          "round": 2,
          "origin": "refined",
          "title": "folded 6061-T6 aluminium bracket #5",
          "rationale": "A folded section in 6061-T6 aluminium to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {},
          "failures": [
            "material: no match for \"6061-T6 aluminium\"",
            "beam: Material \"6061-T6 aluminium\" could not be resolved (no match for \"6061-T6 aluminium\"), so the beam was not evaluated.",
            "column: Material \"6061-T6 aluminium\" could not be resolved (no match for \"6061-T6 aluminium\"), so the column was not evaluated.",
            "heat: Material \"6061-T6 aluminium\" could not be resolved (no match for \"6061-T6 aluminium\"), so the heat path was not evaluated."
          ],
          "tested": {
            "measured": [],
            "missing": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)"
            ],
            "notApplicable": [
              "conductive heat flow \u2014 this candidate describes no thermal path"
            ],
            "completeness": 0,
            "depth": "thin"
          },
          "inputs": {
            "title": "folded 6061-T6 aluminium bracket #5",
            "rationale": "A folded section in 6061-T6 aluminium to carry the shelf load with less mass.",
            "material": "6061-T6 aluminium",
            "beam": {
              "length_m": 0.3344503335654736,
              "width_m": 0.059591587609611446,
              "height_m": 0.11169227186590433,
              "load_N_per_m": 14168.674215208739,
              "materialUnresolved": "Material \"6061-T6 aluminium\" could not be resolved (no match for \"6061-T6 aluminium\"), so the beam was not evaluated."
            },
            "column": {
              "length_m": 2.819599750917405,
              "width_m": 0.027037442047148943,
              "height_m": 0.09549881974235178,
              "end_conditions": "pin-pin",
              "materialUnresolved": "Material \"6061-T6 aluminium\" could not be resolved (no match for \"6061-T6 aluminium\"), so the column was not evaluated."
            },
            "heat": {
              "area_m2": 0.22125737356487662,
              "thickness_m": 0.01896130191488192,
              "delta_T_K": 9.805444270605221
            },
            "conduction": {
              "area_m2": 0.22125737356487662,
              "thickness_m": 0.01896130191488192,
              "delta_T_K": 9.805444270605221,
              "materialUnresolved": "Material \"6061-T6 aluminium\" could not be resolved (no match for \"6061-T6 aluminium\"), so the heat path was not evaluated."
            }
          }
        },
        {
          "id": "r1c3",
          "round": 2,
          "origin": "refined",
          "title": "gusset S275 steel bracket #6",
          "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {},
          "failures": [
            "material: no match for \"S275 steel\"",
            "beam: Material \"S275 steel\" could not be resolved (no match for \"S275 steel\"), so the beam was not evaluated.",
            "column: Material \"S275 steel\" could not be resolved (no match for \"S275 steel\"), so the column was not evaluated.",
            "heat: Material \"S275 steel\" could not be resolved (no match for \"S275 steel\"), so the heat path was not evaluated."
          ],
          "tested": {
            "measured": [],
            "missing": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)"
            ],
            "notApplicable": [
              "conductive heat flow \u2014 this candidate describes no thermal path"
            ],
            "completeness": 0,
            "depth": "thin"
          },
          "inputs": {
            "title": "gusset S275 steel bracket #6",
            "rationale": "A gusset section in S275 steel to carry the shelf load with less mass.",
            "material": "S275 steel",
            "beam": {
              "length_m": 0.8488022346515209,
              "width_m": 0.04890335105825215,
              "height_m": 0.10343064229935407,
              "load_N_per_m": 18091.60149190575,
              "materialUnresolved": "Material \"S275 steel\" could not be resolved (no match for \"S275 steel\"), so the beam was not evaluated."
            },
            "column": {
              "length_m": 0.6939560141181573,
              "width_m": 0.07756784120574593,
              "height_m": 0.09478941855952144,
              "end_conditions": "pin-pin",
              "materialUnresolved": "Material \"S275 steel\" could not be resolved (no match for \"S275 steel\"), so the column was not evaluated."
            },
            "heat": {
              "area_m2": 0.14634322113124654,
              "thickness_m": 0.014718537104316058,
              "delta_T_K": 11.286795167252421
            },
            "conduction": {
              "area_m2": 0.14634322113124654,
              "thickness_m": 0.014718537104316058,
              "delta_T_K": 11.286795167252421,
              "materialUnresolved": "Material \"S275 steel\" could not be resolved (no match for \"S275 steel\"), so the heat path was not evaluated."
            }
          }
        }
      ],
      "topCandidate": {
        "id": "r0c1",
        "round": 1,
        "origin": "proposed",
        "title": "ribbed ABS plastic bracket #1",
        "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
        "novel": false,
        "domain": "engineering",
        "score": 40,
        "outcomes": [],
        "realNumbers": {},
        "failures": [
          "material: no match for \"ABS plastic\"",
          "beam: Material \"ABS plastic\" could not be resolved (no match for \"ABS plastic\"), so the beam was not evaluated.",
          "column: Material \"ABS plastic\" could not be resolved (no match for \"ABS plastic\"), so the column was not evaluated.",
          "heat: Material \"ABS plastic\" could not be resolved (no match for \"ABS plastic\"), so the heat path was not evaluated."
        ],
        "tested": {
          "measured": [],
          "missing": [
            "material properties resolved from the reference table",
            "structure sized (bending stress, deflection or buckling load)"
          ],
          "notApplicable": [
            "conductive heat flow \u2014 this candidate describes no thermal path"
          ],
          "completeness": 0,
          "depth": "thin"
        },
        "inputs": {
          "title": "ribbed ABS plastic bracket #1",
          "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
          "material": "ABS plastic",
          "beam": {
            "length_m": 1.7344384282827376,
            "width_m": 0.06018404248636215,
            "height_m": 0.05097766784951091,
            "load_N_per_m": 11005.258301505819,
            "materialUnresolved": "Material \"ABS plastic\" could not be resolved (no match for \"ABS plastic\"), so the beam was not evaluated."
          },
          "column": {
            "length_m": 1.1830699858255684,
            "width_m": 0.06997957231476903,
            "height_m": 0.08923797186464072,
            "end_conditions": "pin-pin",
            "materialUnresolved": "Material \"ABS plastic\" could not be resolved (no match for \"ABS plastic\"), so the column was not evaluated."
          },
          "heat": {
            "area_m2": 0.24143535699928179,
            "thickness_m": 0.006498627216089518,
            "delta_T_K": 35.87205917225219
          },
          "conduction": {
            "area_m2": 0.24143535699928179,
            "thickness_m": 0.006498627216089518,
            "delta_T_K": 35.87205917225219,
            "materialUnresolved": "Material \"ABS plastic\" could not be resolved (no match for \"ABS plastic\"), so the heat path was not evaluated."
          }
        }
      }
    },
    "logs": [
      "Round 1: asking AI for 3 diverse candidates.",
      "Round 1 candidate 1/3: \"ribbed ABS plastic bracket #1\" \u2192 40/100 ",
      "Round 1 candidate 2/3: \"folded oak bracket #2\" \u2192 40/100 ",
      "Round 1 candidate 3/3: \"gusset 6061-T6 aluminium bracket #3\" \u2192 40/100 ",
      "Round 2: asking AI for 3 diverse candidates.",
      "Round 2 candidate 1/3: \"gusset S275 steel bracket #4\" \u2192 40/100 ",
      "Round 2 candidate 2/3: \"folded 6061-T6 aluminium bracket #5\" \u2192 40/100 ",
      "Round 2 candidate 3/3: \"gusset S275 steel bracket #6\" \u2192 40/100 "
    ]
  },
  "d.explorer.malformedModelReply": {
    report: { message: "Autonomous exploration did not produce any candidates.", rounds: 0, attempted: 0, candidates: [] },
    logs: ["Round 1: asking AI for 3 diverse candidates.", "Round 1 proposal failed: No JSON in reply"],
  },
  "d.explorer.wrongShapeModelReply": {
    report: { message: "Autonomous exploration did not produce any candidates.", rounds: 0, attempted: 0, candidates: [] },
    logs: ["Round 1: asking AI for 3 diverse candidates.", "Round 1 produced no proposals."],
  },
  "d.explorer.modelThrows": {
    report: { message: "Autonomous exploration did not produce any candidates.", rounds: 0, attempted: 0, candidates: [] },
    logs: ["Round 1: asking AI for 3 diverse candidates.", "Round 1 proposal failed: 429 rate limited"],
  },
  "d.explorer.budget": {
    "report": {
      "message": "Autonomous exploration tried 3 approaches across 1 round. Best: \"folded oak bracket #2\" at 80/100 with real tools. Cut short after 1.2s at the 1.0s wall-clock budget; returning ranked partial results (1/2 rounds, 3 unmeasured).",
      "rounds": 1,
      "attempted": 3,
      "candidates": [
        {
          "id": "r0c2",
          "round": 1,
          "origin": "proposed",
          "title": "folded oak bracket #2",
          "rationale": "A folded section in oak to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 80,
          "outcomes": [
            "safety factor 10.85508408073953 (safe)"
          ],
          "realNumbers": {
            "material": {
              "key": "oak",
              "name": "oak",
              "provenance": "bench fixture"
            },
            "materialDensity": 750,
            "deflectionMm": 0.21920395300265036,
            "stressMPa": 4.606136592595939,
            "safetyFactor": 10.85508408073953,
            "eulerCriticalLoadKN": 633.8175676065531,
            "heatFlowW": 2.706702787066003
          },
          "tested": {
            "measured": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)",
              "conductive heat flow computed"
            ],
            "missing": [],
            "notApplicable": [],
            "completeness": 100,
            "depth": "thorough"
          },
          "inputs": {
            "title": "folded oak bracket #2",
            "rationale": "A folded section in oak to carry the shelf load with less mass.",
            "material": "oak",
            "beam": {
              "length_m": 0.5550569083075971,
              "width_m": 0.050043769264593724,
              "height_m": 0.11239344215020537,
              "load_N_per_m": 12601.797070121393,
              "youngs_modulus_Pa": 12000000000,
              "yield_strength_Pa": 50000000
            },
            "column": {
              "length_m": 0.5096073799068108,
              "width_m": 0.05766255389899015,
              "height_m": 0.08698699407279492,
              "end_conditions": "pin-pin",
              "youngs_modulus_Pa": 12000000000
            },
            "heat": {
              "area_m2": 0.03509254048578441,
              "thickness_m": 0.012661831829696895,
              "delta_T_K": 6.103828446939588
            },
            "conduction": {
              "area_m2": 0.03509254048578441,
              "thickness_m": 0.012661831829696895,
              "delta_T_K": 6.103828446939588,
              "thermal_conductivity_W_per_mK": 0.16
            }
          }
        },
        {
          "id": "r0c3",
          "round": 1,
          "origin": "proposed",
          "title": "gusset 6061-T6 aluminium bracket #3",
          "rationale": "A gusset section in 6061-T6 aluminium to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 80,
          "outcomes": [
            "safety factor 499.9717566236366 (safe)"
          ],
          "realNumbers": {
            "material": {
              "key": "6061-t6-aluminium",
              "name": "6061-T6 aluminium",
              "provenance": "bench fixture"
            },
            "materialDensity": 2700,
            "deflectionMm": 0.005080234526132099,
            "stressMPa": 0.5520311824489004,
            "safetyFactor": 499.9717566236366,
            "eulerCriticalLoadKN": 1172.7994121120346,
            "heatFlowW": 181683.48361257286
          },
          "tested": {
            "measured": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)",
              "conductive heat flow computed"
            ],
            "missing": [],
            "notApplicable": [],
            "completeness": 100,
            "depth": "thorough"
          },
          "inputs": {
            "title": "gusset 6061-T6 aluminium bracket #3",
            "rationale": "A gusset section in 6061-T6 aluminium to carry the shelf load with less mass.",
            "material": "6061-T6 aluminium",
            "beam": {
              "length_m": 0.5342402128968389,
              "width_m": 0.0670128375897184,
              "height_m": 0.09364027275703847,
              "load_N_per_m": 1515.3485771734267,
              "youngs_modulus_Pa": 69000000000,
              "yield_strength_Pa": 276000000
            },
            "column": {
              "length_m": 0.9325130861252546,
              "width_m": 0.08741505002602935,
              "height_m": 0.05901919338852167,
              "end_conditions": "pin-pin",
              "youngs_modulus_Pa": 69000000000
            },
            "heat": {
              "area_m2": 0.4064212620467879,
              "thickness_m": 0.007750311422161759,
              "delta_T_K": 20.746350501431152
            },
            "conduction": {
              "area_m2": 0.4064212620467879,
              "thickness_m": 0.007750311422161759,
              "delta_T_K": 20.746350501431152,
              "thermal_conductivity_W_per_mK": 167
            }
          }
        },
        {
          "id": "r0c1",
          "round": 1,
          "origin": "proposed",
          "title": "ribbed ABS plastic bracket #1",
          "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 15,
          "outcomes": [
            "safety factor 0.2771498707597725 (fails)"
          ],
          "realNumbers": {
            "material": {
              "key": "abs-plastic",
              "name": "ABS plastic",
              "provenance": "bench fixture"
            },
            "materialDensity": 1050,
            "deflectionMm": 848.6072422290936,
            "stressMPa": 158.75886890864996,
            "safetyFactor": 0.2771498707597725,
            "eulerCriticalLoadKN": 41.33224598879409,
            "heatFlowW": 226.56064599129493
          },
          "tested": {
            "measured": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)",
              "conductive heat flow computed"
            ],
            "missing": [],
            "notApplicable": [],
            "completeness": 100,
            "depth": "thorough"
          },
          "inputs": {
            "title": "ribbed ABS plastic bracket #1",
            "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
            "material": "ABS plastic",
            "beam": {
              "length_m": 1.7344384282827376,
              "width_m": 0.06018404248636215,
              "height_m": 0.05097766784951091,
              "load_N_per_m": 11005.258301505819,
              "youngs_modulus_Pa": 2300000000,
              "yield_strength_Pa": 44000000
            },
            "column": {
              "length_m": 1.1830699858255684,
              "width_m": 0.06997957231476903,
              "height_m": 0.08923797186464072,
              "end_conditions": "pin-pin",
              "youngs_modulus_Pa": 2300000000
            },
            "heat": {
              "area_m2": 0.24143535699928179,
              "thickness_m": 0.006498627216089518,
              "delta_T_K": 35.87205917225219
            },
            "conduction": {
              "area_m2": 0.24143535699928179,
              "thickness_m": 0.006498627216089518,
              "delta_T_K": 35.87205917225219,
              "thermal_conductivity_W_per_mK": 0.17
            }
          }
        }
      ],
      "topCandidate": {
        "id": "r0c2",
        "round": 1,
        "origin": "proposed",
        "title": "folded oak bracket #2",
        "rationale": "A folded section in oak to carry the shelf load with less mass.",
        "novel": false,
        "domain": "engineering",
        "score": 80,
        "outcomes": [
          "safety factor 10.85508408073953 (safe)"
        ],
        "realNumbers": {
          "material": {
            "key": "oak",
            "name": "oak",
            "provenance": "bench fixture"
          },
          "materialDensity": 750,
          "deflectionMm": 0.21920395300265036,
          "stressMPa": 4.606136592595939,
          "safetyFactor": 10.85508408073953,
          "eulerCriticalLoadKN": 633.8175676065531,
          "heatFlowW": 2.706702787066003
        },
        "tested": {
          "measured": [
            "material properties resolved from the reference table",
            "structure sized (bending stress, deflection or buckling load)",
            "conductive heat flow computed"
          ],
          "missing": [],
          "notApplicable": [],
          "completeness": 100,
          "depth": "thorough"
        },
        "inputs": {
          "title": "folded oak bracket #2",
          "rationale": "A folded section in oak to carry the shelf load with less mass.",
          "material": "oak",
          "beam": {
            "length_m": 0.5550569083075971,
            "width_m": 0.050043769264593724,
            "height_m": 0.11239344215020537,
            "load_N_per_m": 12601.797070121393,
            "youngs_modulus_Pa": 12000000000,
            "yield_strength_Pa": 50000000
          },
          "column": {
            "length_m": 0.5096073799068108,
            "width_m": 0.05766255389899015,
            "height_m": 0.08698699407279492,
            "end_conditions": "pin-pin",
            "youngs_modulus_Pa": 12000000000
          },
          "heat": {
            "area_m2": 0.03509254048578441,
            "thickness_m": 0.012661831829696895,
            "delta_T_K": 6.103828446939588
          },
          "conduction": {
            "area_m2": 0.03509254048578441,
            "thickness_m": 0.012661831829696895,
            "delta_T_K": 6.103828446939588,
            "thermal_conductivity_W_per_mK": 0.16
          }
        }
      },
      "truncated": {
        "reason": "budget",
        "elapsedMs": 1200,
        "budgetMs": 1000,
        "completedRounds": 1,
        "plannedRounds": 2,
        "skippedCandidates": 3
      }
    },
    "logs": [
      "Round 1: asking AI for 3 diverse candidates.",
      "Round 1 candidate 1/3: \"ribbed ABS plastic bracket #1\" \u2192 15/100 (safety factor 0.2771498707597725 (fails))",
      "Round 1 candidate 2/3: \"folded oak bracket #2\" \u2192 80/100 (safety factor 10.85508408073953 (safe))",
      "Round 1 candidate 3/3: \"gusset 6061-T6 aluminium bracket #3\" \u2192 80/100 (safety factor 499.9717566236366 (safe))",
      "Round 2: asking AI for 3 diverse candidates.",
      "Round 2: wall-clock budget (1.0s) exhausted before measuring 3 proposals."
    ]
  },
  "d.explorer.cancelledBefore": {
    report: {
      message: "Autonomous exploration did not produce any candidates. Cut short after 0ms because the run was cancelled.",
      rounds: 0,
      attempted: 0,
      candidates: [],
      truncated: {
        reason: "cancelled",
        elapsedMs: 0,
        budgetMs: 1200000,
        completedRounds: 0,
        plannedRounds: 2,
        skippedCandidates: 0,
      },
    },
    logs: [],
  },
  "d.explorer.cancelledMidRun": {
    "report": {
      "message": "Autonomous exploration tried 2 approaches across 1 round. Best: \"folded oak bracket #2\" at 40/100 with real tools. Cut short after 0ms because the run was cancelled; returning partial results.",
      "rounds": 1,
      "attempted": 2,
      "candidates": [
        {
          "id": "r0c2",
          "round": 1,
          "origin": "proposed",
          "title": "folded oak bracket #2",
          "rationale": "A folded section in oak to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 40,
          "outcomes": [],
          "realNumbers": {
            "material": {
              "key": "oak",
              "name": "oak",
              "provenance": "bench fixture"
            },
            "materialDensity": 750
          },
          "tested": {
            "measured": [
              "material properties resolved from the reference table"
            ],
            "missing": [
              "structure sized (bending stress, deflection or buckling load)"
            ],
            "notApplicable": [
              "conductive heat flow \u2014 this candidate describes no thermal path"
            ],
            "completeness": 50,
            "depth": "partial"
          },
          "inputs": {
            "title": "folded oak bracket #2",
            "rationale": "A folded section in oak to carry the shelf load with less mass.",
            "material": "oak",
            "beam": {
              "length_m": 0.5550569083075971,
              "width_m": 0.050043769264593724,
              "height_m": 0.11239344215020537,
              "load_N_per_m": 12601.797070121393
            },
            "column": {
              "length_m": 0.5096073799068108,
              "width_m": 0.05766255389899015,
              "height_m": 0.08698699407279492,
              "end_conditions": "pin-pin"
            },
            "heat": {
              "area_m2": 0.03509254048578441,
              "thickness_m": 0.012661831829696895,
              "delta_T_K": 6.103828446939588
            }
          }
        },
        {
          "id": "r0c1",
          "round": 1,
          "origin": "proposed",
          "title": "ribbed ABS plastic bracket #1",
          "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
          "novel": false,
          "domain": "engineering",
          "score": 15,
          "outcomes": [
            "safety factor 0.2771498707597725 (fails)"
          ],
          "realNumbers": {
            "material": {
              "key": "abs-plastic",
              "name": "ABS plastic",
              "provenance": "bench fixture"
            },
            "materialDensity": 1050,
            "deflectionMm": 848.6072422290936,
            "stressMPa": 158.75886890864996,
            "safetyFactor": 0.2771498707597725,
            "eulerCriticalLoadKN": 41.33224598879409,
            "heatFlowW": 226.56064599129493
          },
          "tested": {
            "measured": [
              "material properties resolved from the reference table",
              "structure sized (bending stress, deflection or buckling load)",
              "conductive heat flow computed"
            ],
            "missing": [],
            "notApplicable": [],
            "completeness": 100,
            "depth": "thorough"
          },
          "inputs": {
            "title": "ribbed ABS plastic bracket #1",
            "rationale": "A ribbed section in ABS plastic to carry the shelf load with less mass.",
            "material": "ABS plastic",
            "beam": {
              "length_m": 1.7344384282827376,
              "width_m": 0.06018404248636215,
              "height_m": 0.05097766784951091,
              "load_N_per_m": 11005.258301505819,
              "youngs_modulus_Pa": 2300000000,
              "yield_strength_Pa": 44000000
            },
            "column": {
              "length_m": 1.1830699858255684,
              "width_m": 0.06997957231476903,
              "height_m": 0.08923797186464072,
              "end_conditions": "pin-pin",
              "youngs_modulus_Pa": 2300000000
            },
            "heat": {
              "area_m2": 0.24143535699928179,
              "thickness_m": 0.006498627216089518,
              "delta_T_K": 35.87205917225219
            },
            "conduction": {
              "area_m2": 0.24143535699928179,
              "thickness_m": 0.006498627216089518,
              "delta_T_K": 35.87205917225219,
              "thermal_conductivity_W_per_mK": 0.17
            }
          }
        }
      ],
      "topCandidate": {
        "id": "r0c2",
        "round": 1,
        "origin": "proposed",
        "title": "folded oak bracket #2",
        "rationale": "A folded section in oak to carry the shelf load with less mass.",
        "novel": false,
        "domain": "engineering",
        "score": 40,
        "outcomes": [],
        "realNumbers": {
          "material": {
            "key": "oak",
            "name": "oak",
            "provenance": "bench fixture"
          },
          "materialDensity": 750
        },
        "tested": {
          "measured": [
            "material properties resolved from the reference table"
          ],
          "missing": [
            "structure sized (bending stress, deflection or buckling load)"
          ],
          "notApplicable": [
            "conductive heat flow \u2014 this candidate describes no thermal path"
          ],
          "completeness": 50,
          "depth": "partial"
        },
        "inputs": {
          "title": "folded oak bracket #2",
          "rationale": "A folded section in oak to carry the shelf load with less mass.",
          "material": "oak",
          "beam": {
            "length_m": 0.5550569083075971,
            "width_m": 0.050043769264593724,
            "height_m": 0.11239344215020537,
            "load_N_per_m": 12601.797070121393
          },
          "column": {
            "length_m": 0.5096073799068108,
            "width_m": 0.05766255389899015,
            "height_m": 0.08698699407279492,
            "end_conditions": "pin-pin"
          },
          "heat": {
            "area_m2": 0.03509254048578441,
            "thickness_m": 0.012661831829696895,
            "delta_T_K": 6.103828446939588
          }
        }
      },
      "truncated": {
        "reason": "cancelled",
        "elapsedMs": 0,
        "budgetMs": 1200000,
        "completedRounds": 1,
        "plannedRounds": 2,
        "skippedCandidates": 1
      }
    },
    "logs": [
      "Round 1: asking AI for 3 diverse candidates.",
      "Round 1 candidate 1/3: \"ribbed ABS plastic bracket #1\" \u2192 15/100 (safety factor 0.2771498707597725 (fails))",
      "Round 1 candidate 2/3: \"folded oak bracket #2\" \u2192 40/100 "
    ]
  },
  "d.explorer.noClient": {
    report: { message: "Autonomous exploration needs an AI connection.", rounds: 0, attempted: 0, candidates: [] },
    logs: [],
  },
  "d.explorer.noSchema": {
    report: {
      message: "Autonomous exploration does not yet have a domain schema for 'software'.",
      rounds: 0,
      attempted: 0,
      candidates: [],
    },
    logs: [],
  },
  "d.stressMix.baseline": {
    candidateId: "r1c1",
    candidateTitle: "Shelf bracket",
    attempted: true,
    subsystems: [
      {
        subsystem: "beam",
        label: "beam bending",
        nominalVerdict: "safe",
        axes: [
          {
            axis: "beam-load",
            label: "load on the beam",
            variable: "beam.load_N_per_m",
            direction: "up",
            minFactor: 1,
            maxFactor: 4,
            worstFactor: 1.226563,
            basis: "the distributed load is what the beam is sized for, and the one number most likely to be underestimated.",
          },
        ],
        labCalls: 7,
        corner: {
          factors: { "beam-load": 1.226563 },
          verdict: "marginal",
          held: false,
          note: "Every axis at its worst together and the lab calls it \"marginal\", against \"safe\" as proposed.",
        },
        sample: {
          seed: 3657815940,
          trials: 6,
          held: 6,
          broke: 0,
          share: 1,
          wilsonLow: 0.609657,
          wilsonHigh: 1,
          label: "share of sampled combinations within these ranges",
        },
      },
      {
        subsystem: "column",
        label: "column buckling",
        nominalVerdict: "stands",
        axes: [
          {
            axis: "column-load",
            label: "axial load on the column",
            variable: "column.axial_load_kN",
            direction: "up",
            minFactor: 1,
            maxFactor: 4,
            worstFactor: 2.960938,
            basis: "the stated axial load is what the Euler critical load has to beat.",
          },
        ],
        labCalls: 7,
        corner: {
          factors: { "column-load": 2.960938 },
          verdict: "buckles",
          held: false,
          note: "Every axis at its worst together and the lab calls it \"buckles\", against \"stands\" as proposed.",
        },
        sample: {
          seed: 3657815940,
          trials: 6,
          held: 6,
          broke: 0,
          share: 1,
          wilsonLow: 0.609657,
          wilsonHigh: 1,
          label: "share of sampled combinations within these ranges",
        },
      },
    ],
    stoppedBecause: "complete",
  },
  "d.stressMix.labThrows": {
    candidateId: "r1c1",
    candidateTitle: "Shelf bracket",
    attempted: false,
    subsystems: [],
    stoppedBecause: "no-axes",
    noAxes: { domain: "engineering", why: "Measuring the margins failed: beam lab crashed." },
    error: "Measuring the margins failed: beam lab crashed.",
  },
  "d.stressMix.labThrowsMidway": {
    candidateId: "r1c1",
    candidateTitle: "Shelf bracket",
    attempted: true,
    subsystems: [
      {
        subsystem: "beam",
        label: "beam bending",
        nominalVerdict: "safe",
        axes: [
          {
            axis: "beam-load",
            label: "load on the beam",
            variable: "beam.load_N_per_m",
            direction: "up",
            minFactor: 1,
            maxFactor: 4,
            worstFactor: 1.226563,
            basis: "the distributed load is what the beam is sized for, and the one number most likely to be underestimated.",
          },
        ],
        labCalls: 7,
        corner: {
          factors: { "beam-load": 1.226563 },
          verdict: "marginal",
          held: false,
          note: "Every axis at its worst together and the lab calls it \"marginal\", against \"safe\" as proposed.",
        },
        sample: {
          seed: 3657815940,
          trials: 6,
          held: 3,
          broke: 0,
          notRun: 3,
          share: 1,
          wilsonLow: 0.438494,
          wilsonHigh: 1,
          label: "share of sampled combinations within these ranges",
        },
      },
      {
        subsystem: "column",
        label: "column buckling",
        nominalVerdict: "stands",
        axes: [
          {
            axis: "column-load",
            label: "axial load on the column",
            variable: "column.axial_load_kN",
            direction: "up",
            minFactor: 1,
            maxFactor: 4,
            worstFactor: 2.960938,
            basis: "the stated axial load is what the Euler critical load has to beat.",
          },
        ],
        labCalls: 7,
        corner: {
          factors: { "column-load": 2.960938 },
          verdict: "buckles",
          held: false,
          note: "Every axis at its worst together and the lab calls it \"buckles\", against \"stands\" as proposed.",
        },
        sample: {
          seed: 3657815940,
          trials: 6,
          held: 6,
          broke: 0,
          share: 1,
          wilsonLow: 0.609657,
          wilsonHigh: 1,
          label: "share of sampled combinations within these ranges",
        },
      },
    ],
    stoppedBecause: "complete",
  },
  "d.stressMix.labErrorReply": {
    candidateId: "r1c1",
    candidateTitle: "Shelf bracket",
    attempted: false,
    subsystems: [],
    stoppedBecause: "no-axes",
    noAxes: { domain: "engineering", why: "Measuring the margins failed: length_m must be positive." },
    error: "Measuring the margins failed: length_m must be positive.",
  },
  "d.stressMix.malformedLabResult": {
    candidateId: "r1c1",
    candidateTitle: "Shelf bracket",
    attempted: true,
    subsystems: [
      {
        subsystem: "beam",
        label: "beam bending",
        nominalVerdict: "unknown",
        axes: [
          {
            axis: "beam-load",
            label: "load on the beam",
            variable: "beam.load_N_per_m",
            direction: "up",
            minFactor: 1,
            maxFactor: 4,
            worstFactor: 4,
            basis: "the distributed load is what the beam is sized for, and the one number most likely to be underestimated.",
          },
        ],
        labCalls: 7,
        corner: {
          factors: { "beam-load": 4 },
          verdict: "unknown",
          held: true,
          note: "Every axis at its worst together and the lab still calls it \"unknown\", which is what it called the design as proposed.",
        },
        sample: {
          seed: 3657815940,
          trials: 6,
          held: 6,
          broke: 0,
          share: 1,
          wilsonLow: 0.609657,
          wilsonHigh: 1,
          label: "share of sampled combinations within these ranges",
        },
      },
      {
        subsystem: "column",
        label: "column buckling",
        nominalVerdict: "buckles",
        axes: [
          {
            axis: "column-load",
            label: "axial load on the column",
            variable: "column.axial_load_kN",
            direction: "up",
            minFactor: 1,
            maxFactor: 4,
            worstFactor: 4,
            basis: "the stated axial load is what the Euler critical load has to beat.",
          },
        ],
        labCalls: 7,
        corner: {
          factors: { "column-load": 4 },
          verdict: "buckles",
          held: true,
          note: "Every axis at its worst together and the lab still calls it \"buckles\", which is what it called the design as proposed.",
        },
        sample: {
          seed: 3657815940,
          trials: 6,
          held: 6,
          broke: 0,
          share: 1,
          wilsonLow: 0.609657,
          wilsonHigh: 1,
          label: "share of sampled combinations within these ranges",
        },
      },
    ],
    stoppedBecause: "complete",
  },
  "d.stressMix.budget": {
    candidateId: "r1c1",
    candidateTitle: "Shelf bracket",
    attempted: false,
    subsystems: [],
    stoppedBecause: "budget",
    notReached: ["beam", "column"],
  },
  "d.stressMix.cancelled": {
    candidateId: "r1c1",
    candidateTitle: "Shelf bracket",
    attempted: false,
    subsystems: [],
    stoppedBecause: "cancelled",
    notReached: ["beam", "column"],
  },
};
