/**
 * The analysis path. Two halves:
 *
 *  - runAnalysisPipeline.execute in demo mode (useMockAgents): 10 of the 11
 *    stages complete and `realworld` is skipped, because it needs an AI connection;
 *    with an in-memory job store, exactly as pipeline-e2e.test.ts drives it.
 *  - exploreCandidates (analysis-agents.ts): the realworld stage's heavy part,
 *    explorer + variation + margin + stress mix + redesign on the winner and
 *    on each secondary domain, at the "fast" and "deep" depth presets, with
 *    stub labs and a stub model.
 */
import type { DraftRecord, JobLogEntry, JobRecord, LabResults, ParsedIdeaInput } from "../db.js";

jest.mock("../env.js", () => ({
  loadConfig: () => ({ useMockAgents: true }),
  saveConfig: jest.fn(),
  protectLocalSecret: (value?: string) => value,
  revealLocalSecret: (value?: string) => value,
}));

import { runAnalysisPipeline } from "../pipeline.js";
import { exploreCandidates } from "../analysis-agents.js";
import { createSuite } from "./harness.js";
import { explorerLabs, guardOffline, idea, stubClient, variationLabs } from "./fixtures.js";

guardOffline();
const suite = createSuite("pipeline");
afterAll(() => suite.flush());

const draft: DraftRecord = {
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

const runPipelineOnce = async () => {
  const job: JobRecord = { id: "job-1", projectId: "project-1", status: "running", startedAt: "", endedAt: null, logs: [], stages: {} };
  const snapshot = (): JobRecord => ({ ...job, logs: [...job.logs], stages: { ...job.stages } });
  let parsedIdea: ParsedIdeaInput | null = null;
  let saved = 0;
  await runAnalysisPipeline.execute({
    jobId: "job-1",
    projectId: "project-1",
    emitStatus: () => {},
    appendJobLog: (entry: JobLogEntry) => (job.logs.push(entry), snapshot()),
    updateJobStage: (stageId: string, status: string) => ((job.stages[stageId] = status), snapshot()),
    completeJob: (status: string) => ((job.status = status), snapshot()),
    recordRun: () => {},
    loadDraft: () => draft,
    loadParsedIdea: () => parsedIdea,
    persistParsedIdea: (input) => (parsedIdea = input),
    saveEvidence: () => {},
    saveReport: () => {
      saved += 1;
    },
    isCancelled: () => false,
  } as Parameters<typeof runAnalysisPipeline.execute>[0]);
  return { job, saved };
};

const freshOutcome = (): { message: string; labResults: LabResults } => ({
  message: "Real-world checks ran.",
  labResults: {
    domain: "engineering",
    secondaryDomains: ["business"],
    ran: {},
    compounds: [],
  } as unknown as LabResults,
});

describe("runAnalysisPipeline", () => {
  it("demo mode, realworld skipped", async () => {
    await suite.bench("runAnalysisPipeline/demo-mode-realworld-skipped", runPipelineOnce, {
      meta: { stagesCompleted: 10, stagesSkipped: ["realworld"], agents: "useMockAgents" },
      check: ({ job, saved }) => {
        expect(job.status).toBe("completed");
        expect(job.stages.realworld).toBe("skipped");
        expect(saved).toBe(1);
      },
    });
  });
});

describe("exploreCandidates (analysis-agents)", () => {
  for (const depth of ["fast", "deep"] as const) {
    it(`engineering + business secondary, depth ${depth}`, async () => {
      await suite.bench(
        `exploreCandidates/${depth}`,
        async () => {
          const outcome = freshOutcome();
          await exploreCandidates(outcome, { parsedIdea: idea, client: stubClient(42), depth, labs: explorerLabs(), variationLabs: variationLabs() });
          return outcome;
        },
        {
          runs: depth === "deep" ? 7 : undefined,
          warmup: depth === "deep" ? 1 : undefined,
          meta: depth === "fast" ? { rounds: 2, candidatesPerRound: 6, crossover: 2, secondary: "business x 1" } : { rounds: 4, candidatesPerRound: 25, crossover: 3, secondary: "business x 1" },
          check: (outcome) => {
            const explorer = outcome.labResults.explorer;
            expect(explorer?.candidates.length).toBeGreaterThan(0);
            expect(explorer?.variation).toBeDefined();
          },
        }
      );
    });
  }
});
