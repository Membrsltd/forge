/**
 * The modelling stage's sample model, which runs in demo mode and whenever no
 * LLM is configured.
 *
 * Its inputs are constants and runSimulation is seeded, so every pipeline run
 * used to re-simulate the same 20,000 trials and get the same answer. It is now
 * simulated once per process and each caller is handed its own copy.
 *
 * These tests hold the new path to the old one exactly. `referenceModelling`
 * below is a verbatim copy of the old mock branch, run fresh every time with
 * the real quant-sim, and every comparison goes through `fingerprint`, which is
 * stricter than toEqual: it keeps key order, keys whose value is undefined,
 * NaN and -0, prototypes, and which objects are shared within one result (a
 * requirement's mainDriver is the same object as its drivers[0]). A copy made
 * with a JSON round trip, a shallow spread or no copy at all fails here.
 */
import type { ParsedIdeaInput } from "../db.js";

let mockConfig: Record<string, unknown> = { useMockAgents: true };
jest.mock("../env.js", () => ({
  loadConfig: () => mockConfig,
  saveConfig: jest.fn(),
  protectLocalSecret: (value?: string) => value,
  revealLocalSecret: (value?: string) => value,
}));

/** quant-sim with runSimulation counted, so a re-run is visible. */
jest.mock("../quant-sim.js", () => {
  const actual = jest.requireActual("../quant-sim.js");
  return { ...actual, runSimulation: jest.fn(actual.runSimulation) };
});

type QuantSim = typeof import("../quant-sim.js");
type Agents = typeof import("../analysis-agents.js");

/** A fresh module registry: analysis-agents and its counted quant-sim, nothing cached yet. */
const loadFresh = (): { agents: Agents; counted: jest.Mock } => {
  let agents!: Agents;
  let quantSim!: QuantSim;
  jest.isolateModules(() => {
    quantSim = require("../quant-sim.js");
    agents = require("../analysis-agents.js");
  });
  return { agents, counted: quantSim.runSimulation as unknown as jest.Mock };
};

const actualQuantSim = jest.requireActual("../quant-sim.js") as QuantSim;

/** The old mock branch of `modelling`, verbatim, simulating afresh on every call. */
const referenceModelling = () => {
  const sample = actualQuantSim.runSimulation(
    actualQuantSim.normaliseModel({
      title: "Sample model: unit cost and battery life",
      inputs: [
        { name: "parts_cost", label: "Cost of parts per unit", unit: "£", low: 6, likely: 9, high: 15, basis: "Sample figures" },
        { name: "assembly_cost", label: "Assembly and test per unit", unit: "£", low: 2, likely: 3.5, high: 7, basis: "Sample figures" },
        { name: "capacity_mAh", label: "Usable battery capacity", unit: "mAh", low: 1500, likely: 2200, high: 2600, basis: "Sample figures" },
        { name: "draw_mA", label: "Average current draw", unit: "mA", low: 0.15, likely: 0.3, high: 0.8, basis: "Sample figures" },
      ],
      outputs: [
        { name: "unit_cost", label: "Unit cost", unit: "£", formula: "parts_cost + assembly_cost" },
        { name: "life_days", label: "Battery life", unit: "days", formula: "capacity_mAh / draw_mA / 24" },
      ],
      requirements: [
        { label: "Unit cost stays under £15", output: "unit_cost", op: "<=", target: 15 },
        { label: "Runs for six months on one charge", output: "life_days", op: ">=", target: 180 },
      ],
    })
  );
  return {
    message: `Sample numerical tests run (${sample.trials} trials).`,
    numericalTests: { ...sample, sample: true },
  };
};

/**
 * Everything about a value that a caller could observe, as one string.
 *
 * Objects seen before inside the same value print as a back-reference, so two
 * results only match when they share objects in the same places.
 */
const fingerprint = (root: unknown): string => {
  const seen = new Map<object, number>();
  const walk = (value: unknown): string => {
    if (value === undefined) return "undefined";
    if (value === null) return "null";
    if (typeof value === "number") return Object.is(value, -0) ? "num:-0" : `num:${String(value)}`;
    if (typeof value === "string") return `str:${JSON.stringify(value)}`;
    if (typeof value === "boolean") return `bool:${value}`;
    if (typeof value !== "object") return `${typeof value}:?`;
    const object = value as Record<string, unknown>;
    if (seen.has(object)) return `ref#${seen.get(object)}`;
    seen.set(object, seen.size);
    const proto = Object.getPrototypeOf(object);
    const kind = Array.isArray(object) ? "array" : proto === Object.prototype ? "object" : `proto:${proto?.constructor?.name}`;
    const keys = Reflect.ownKeys(object).map(String);
    return `${kind}#${seen.get(object)}{${keys.map((key) => `${key}=${walk(object[key])}`).join(",")}}`;
  };
  return walk(root);
};

const idea: ParsedIdeaInput = {
  title: "Battery sensor tag",
  summary: "A small tag that reports temperature for six months on one charge.",
  constraints: ["Unit cost under £15"],
  assumptions: [],
} as unknown as ParsedIdeaInput;

const reference = referenceModelling();
const referencePrint = fingerprint(reference);

afterEach(() => {
  mockConfig = { useMockAgents: true };
});

describe("modelling sample model: simulated once, identical every time", () => {
  it("the reference really is the old shape: shared driver objects and keys holding undefined", () => {
    // Guards the guard: if the sample stopped having these, a JSON or shallow
    // copy would no longer be caught and this file would be weaker than it says.
    const requirements = reference.numericalTests.requirements;
    expect(requirements.length).toBe(2);
    expect(requirements.some((entry) => entry.mainDriver !== undefined && entry.mainDriver === entry.drivers![0])).toBe(true);
    expect(requirements.every((entry) => "source" in entry && entry.source === undefined)).toBe(true);
    expect(referencePrint).toContain("ref#");
    expect(referencePrint).toContain("source=undefined");
  });

  it("runs the 20,000-trial simulation once per process, not once per pipeline run", async () => {
    const { agents, counted } = loadFresh();
    expect(counted).toHaveBeenCalledTimes(0);
    const first = agents.createAnalysisAgents();
    const second = agents.createAnalysisAgents();
    await first.modelling(idea, [], null);
    await first.modelling(idea, [], null);
    await second.modelling(idea, [], null);
    await second.modelling(idea, [], null);
    expect(counted).toHaveBeenCalledTimes(1);
  });

  it("matches a fresh simulation exactly on the first call and on every call after it", async () => {
    const { agents } = loadFresh();
    const modelling = agents.createAnalysisAgents().modelling;
    for (let run = 0; run < 5; run += 1) {
      const result = await modelling(idea, [], null);
      expect(fingerprint(result)).toBe(referencePrint);
      expect(result).toEqual(reference);
    }
  });

  it("takes the same path, with the same result, when no LLM is configured rather than demo mode", async () => {
    mockConfig = {};
    const { agents, counted } = loadFresh();
    const llm = jest.requireActual("../integrations/llm.js") as typeof import("../integrations/llm.js");
    expect(llm.resolveLlm(mockConfig as never)).toBeNull();
    const modelling = agents.createAnalysisAgents().modelling;
    expect(fingerprint(await modelling(idea, [], null))).toBe(referencePrint);
    expect(fingerprint(await modelling(idea, [], null))).toBe(referencePrint);
    expect(counted).toHaveBeenCalledTimes(1);
  });

  it("hands every caller its own copy: changing one result, at any depth, never reaches the next", async () => {
    const { agents } = loadFresh();
    const modelling = agents.createAnalysisAgents().modelling;
    const vandalise = (result: Awaited<ReturnType<typeof modelling>>) => {
      const tests = result.numericalTests!;
      tests.title = "changed";
      tests.allPassRate = -1;
      tests.requirements[0].passRate = -1;
      tests.requirements[0].drivers![0].influence = -1;
      tests.requirements[1].drivers!.push({ label: "extra", influence: 1 });
      tests.requirements.push({ ...tests.requirements[0] });
      tests.inputs[0].low = -1;
      tests.inputs.pop();
      tests.outputs[0].formula = "0";
      (tests as Record<string, unknown>).sample = false;
    };
    const first = await modelling(idea, [], null);
    vandalise(first);
    const second = await modelling(idea, [], null);
    expect(fingerprint(second)).toBe(referencePrint);
    vandalise(second);
    // Through a second set of agents, which shares the same process-wide copy.
    const third = await agents.createAnalysisAgents().modelling(idea, [], null);
    expect(fingerprint(third)).toBe(referencePrint);
    // And two live results are never the same objects.
    const a = await modelling(idea, [], null);
    const b = await modelling(idea, [], null);
    expect(a.numericalTests).not.toBe(b.numericalTests);
    expect(a.numericalTests!.requirements[0].drivers).not.toBe(b.numericalTests!.requirements[0].drivers);
    expect(a.numericalTests!.inputs[0]).not.toBe(b.numericalTests!.inputs[0]);
  });

  it("through the whole demo pipeline: a first run and a cached second run save the same report", async () => {
    let pipeline!: typeof import("../pipeline.js");
    let quantSim!: QuantSim;
    jest.isolateModules(() => {
      quantSim = require("../quant-sim.js");
      pipeline = require("../pipeline.js");
    });
    const counted = quantSim.runSimulation as unknown as jest.Mock;
    const draft = {
      id: "draft-1",
      projectId: "project-1",
      updatedAt: "2026-01-01T00:00:00.000Z",
      title: "Solar-powered bike lock",
      summary: "A bike lock that charges from a small solar panel and alerts the owner's phone if tampered with.",
      description: "A bike lock that charges from a small solar panel.",
      constraints: "Under 500 g\nLow cost",
      assumptions: "Owner carries a phone",
      targetUsers: "Urban commuters",
      environment: "Outdoors, all weather",
    };
    const runOnce = async () => {
      const stages: Record<string, string> = {};
      const reports: unknown[] = [];
      let parsedIdea: ParsedIdeaInput | null = null;
      const job = () => ({ id: "job-1", projectId: "project-1", status: "running", startedAt: "", endedAt: null, logs: [], stages });
      await pipeline.runAnalysisPipeline.execute({
        jobId: "job-1",
        projectId: "project-1",
        emitStatus: () => {},
        appendJobLog: () => job(),
        updateJobStage: (stageId: string, status: string) => ((stages[stageId] = status), job()),
        completeJob: () => job(),
        recordRun: () => {},
        loadDraft: () => draft,
        loadParsedIdea: () => parsedIdea,
        persistParsedIdea: (input: ParsedIdeaInput) => (parsedIdea = input),
        saveEvidence: () => {},
        saveReport: (report: unknown) => reports.push(report),
        isCancelled: () => false,
      } as unknown as Parameters<typeof pipeline.runAnalysisPipeline.execute>[0]);
      expect(stages.modelling).toBe("completed");
      expect(reports).toHaveLength(1);
      // Timestamps are the only thing allowed to differ between two runs.
      return fingerprint(reports[0]).replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, "<iso-date>");
    };
    const first = await runOnce();
    const second = await runOnce();
    expect(second).toBe(first);
    expect(counted).toHaveBeenCalledTimes(1);
    // And the report carries the sample's figures, not something else that happens to match itself.
    expect(first).toContain('str:"Sample model: unit cost and battery life"');
    expect(first).toContain("allPassRate=num:45.2");
  });

  it("still reports a missing brief before touching the sample", async () => {
    const { agents, counted } = loadFresh();
    const result = await agents.createAnalysisAgents().modelling(null, [], null);
    expect(result).toEqual({ message: "Numerical tests were not run: the idea brief is missing.", skipped: true });
    expect(counted).toHaveBeenCalledTimes(0);
  });
});
