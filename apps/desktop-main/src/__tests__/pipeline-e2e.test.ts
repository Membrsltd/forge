/**
 * End-to-end runs of the full 11-stage analysis pipeline in demo mode.
 *
 * Everything outside the pipeline is faked: the config says useMockAgents, so
 * the real analysis agents take their built-in demo paths (no AI, no keys, no
 * Python, no network); the job store lives in memory; recordRun and saveReport
 * are jest mocks. Any attempt to reach the network fails the test.
 *
 * Where a test needs one helper to return a specific outcome (missing payload,
 * explicit status, skipped evidence), it wraps the real demo agents and
 * replaces only that helper so the pipeline's explicit stage-status handling
 * and verdict guard are exercised directly.
 */
import type { DraftRecord, JobLogEntry, JobRecord, ParsedIdeaInput, ReportPayload } from "../db.js";

jest.mock("../env.js", () => ({
  loadConfig: () => ({ useMockAgents: true }),
  saveConfig: jest.fn(),
  protectLocalSecret: (value?: string) => value,
  revealLocalSecret: (value?: string) => value,
}));

import * as agentsModule from "../analysis-agents.js";
import { runAnalysisPipeline, type AnalysisStatusPayload } from "../pipeline.js";

const STAGES = [
  "parse",
  "evidence",
  "technical",
  "novelty",
  "modelling",
  "realworld",
  "scoring",
  "review",
  "prototype",
  "cad",
  "simulation",
];

type Agents = ReturnType<typeof agentsModule.createAnalysisAgents>;

/** A job store with the same shape the real one returns, held in memory. */
const createJobStore = (jobId: string, projectId: string) => {
  const job: JobRecord = {
    id: jobId,
    projectId,
    status: "running",
    startedAt: new Date().toISOString(),
    endedAt: null,
    logs: [],
    stages: {},
  };
  /** Every stage status change, in the order the pipeline made them. */
  const transitions: { stage: string; status: string }[] = [];
  const snapshot = (): JobRecord => ({ ...job, logs: [...job.logs], stages: { ...job.stages } });
  return {
    job,
    transitions,
    appendJobLog: (entry: JobLogEntry) => {
      job.logs.push(entry);
      return snapshot();
    },
    updateJobStage: (stageId: string, status: string) => {
      job.stages[stageId] = status;
      transitions.push({ stage: stageId, status });
      return snapshot();
    },
    completeJob: (status: string) => {
      job.status = status;
      job.endedAt = new Date().toISOString();
      return snapshot();
    },
  };
};

const draft: DraftRecord = {
  id: "draft-1",
  projectId: "project-1",
  updatedAt: new Date().toISOString(),
  title: "Solar-powered bike lock",
  summary: "A bike lock that charges from a small solar panel and alerts the owner's phone if tampered with.",
  description: "A bike lock that charges from a small solar panel.",
  constraints: "Under 500 g\nLow cost",
  assumptions: "Owner carries a phone",
  targetUsers: "Urban commuters",
  environment: "Outdoors, all weather",
};

/**
 * Runs the pipeline once against the in-memory store.
 * `isCancelled` receives the store so a test can cancel at a chosen point.
 */
const runPipeline = async (options?: {
  isCancelled?: (store: ReturnType<typeof createJobStore>) => boolean;
}) => {
  const store = createJobStore("job-1", "project-1");
  let parsedIdea: ParsedIdeaInput | null = null;
  const recordRun = jest.fn();
  const saveReport = jest.fn<void, [ReportPayload]>();
  const saveEvidence = jest.fn();
  const emitted: AnalysisStatusPayload[] = [];

  const run = runAnalysisPipeline.execute({
    jobId: "job-1",
    projectId: "project-1",
    emitStatus: (payload) => emitted.push(payload),
    appendJobLog: store.appendJobLog,
    updateJobStage: store.updateJobStage,
    completeJob: store.completeJob,
    recordRun,
    loadDraft: () => draft,
    loadParsedIdea: () => parsedIdea,
    persistParsedIdea: (input) => {
      parsedIdea = input;
      return input;
    },
    saveEvidence,
    saveReport,
    isCancelled: () => (options?.isCancelled ? options.isCancelled(store) : false),
  });
  // The pipeline reports failure and cancellation through the job, never by throwing.
  await expect(run).resolves.toBeUndefined();

  const stagesStarted = store.transitions
    .filter((entry) => entry.status === "running")
    .map((entry) => entry.stage);
  return { store, recordRun, saveReport, saveEvidence, emitted, stagesStarted, parsedIdea: () => parsedIdea };
};

/** Wraps the real demo agents, replacing only the helpers given. */
const overrideAgents = (overrides: (real: Agents) => Partial<Agents>) => {
  const realFactory = agentsModule.createAnalysisAgents;
  return jest.spyOn(agentsModule, "createAnalysisAgents").mockImplementation((...args) => {
    const real = realFactory(...args);
    return { ...real, ...overrides(real) };
  });
};

let fetchSpy: jest.SpyInstance | undefined;

beforeEach(() => {
  if (typeof globalThis.fetch === "function") {
    fetchSpy = jest.spyOn(globalThis, "fetch").mockImplementation(async () => {
      throw new Error("Network access is not allowed in the pipeline e2e test.");
    });
  }
});

afterEach(() => {
  // Nothing tried to leave the machine, in any test.
  if (fetchSpy) expect(fetchSpy).not.toHaveBeenCalled();
  jest.restoreAllMocks();
  fetchSpy = undefined;
});

describe("pipeline e2e happy path", () => {
  it("runs all 11 stages with useMockAgents and saves one complete demo report", async () => {
    const { store, recordRun, saveReport, saveEvidence, emitted, parsedIdea } = await runPipeline();

    const failures = store.job.logs.filter((entry) => entry.status === "failed");
    expect(failures).toEqual([]);

    // The pipeline advertises exactly these stages, in this order.
    expect(runAnalysisPipeline.stages).toEqual(STAGES);

    // Each stage goes running -> completed/skipped, one after another, with
    // no stage starting before the previous one has finished.
    expect(store.transitions).toHaveLength(STAGES.length * 2);
    STAGES.forEach((stage, index) => {
      const start = store.transitions[index * 2];
      const end = store.transitions[index * 2 + 1];
      expect(start).toEqual({ stage, status: "running" });
      expect(end.stage).toBe(stage);
      expect(["completed", "skipped"]).toContain(end.status);
    });

    // Real-world labs need an AI connection, so demo mode skips them; every
    // other stage has a demo path and completes.
    const finalStatus = Object.fromEntries(STAGES.map((stage) => [stage, store.job.stages[stage]]));
    expect(finalStatus).toEqual({
      parse: "completed",
      evidence: "completed",
      technical: "completed",
      novelty: "completed",
      modelling: "completed",
      realworld: "skipped",
      scoring: "completed",
      review: "completed",
      prototype: "completed",
      cad: "completed",
      simulation: "completed",
    });

    // The job itself finished, and the run was counted as completed.
    expect(store.job.status).toBe("completed");
    expect(store.job.endedAt).not.toBeNull();
    expect(recordRun).toHaveBeenCalledTimes(1);
    expect(recordRun).toHaveBeenCalledWith("completed");
    expect(emitted[emitted.length - 1].jobStatus).toBe("completed");

    // Parse and evidence results went through the injected persistence.
    expect(parsedIdea()).not.toBeNull();
    expect(saveEvidence).toHaveBeenCalledTimes(1);

    // Exactly one report, carrying a verdict, a numeric scorecard and the
    // computed scores, labelled as a demo analysis.
    expect(saveReport).toHaveBeenCalledTimes(1);
    const report = saveReport.mock.calls[0][0];
    expect(report.analysisMode).toBe("demo");
    expect(report.decision).toBeDefined();
    expect(["Go", "Hold", "No-go"]).toContain(report.decision?.verdict);
    expect(Number.isFinite(report.decision?.confidence)).toBe(true);

    const scorecardFields = [
      "overall",
      "technicalPlausibility",
      "noveltyRisk",
      "complexity",
      "costRealism",
      "assumptionImpact",
    ] as const;
    for (const field of scorecardFields) {
      const value = report.scorecard[field];
      expect(typeof value).toBe("number");
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(100);
    }

    expect(report.computedScore).toEqual(
      expect.objectContaining({
        buildability: expect.anything(),
        originality: expect.anything(),
        confidence: expect.anything(),
      })
    );
  });
});

describe("pipeline e2e explicit stage status and failure handling", () => {
  it("fails the stage and publishes no verdict when a helper returns no output, regardless of message phrasing", async () => {
    overrideAgents(() => ({
      technical: async () => ({ message: "Upstream provider returned HTTP 503" }),
    }));

    const { store, recordRun, saveReport, stagesStarted, emitted } = await runPipeline();

    expect(store.job.stages.parse).toBe("completed");
    expect(store.job.stages.evidence).toBe("completed");
    expect(store.job.stages.technical).toBe("failed");
    expect(store.transitions.slice(-2)).toEqual([
      { stage: "technical", status: "running" },
      { stage: "technical", status: "failed" },
    ]);
    const stageFailLog = store.job.logs.find((entry) => entry.stage === "technical" && entry.status === "failed");
    expect(stageFailLog?.message).toContain("Upstream provider returned HTTP 503");

    // Nothing after technical ever started.
    expect(stagesStarted).toEqual(["parse", "evidence", "technical"]);
    for (const stage of STAGES.slice(STAGES.indexOf("technical") + 1)) {
      expect(store.job.stages[stage]).toBeUndefined();
    }

    // The job failed, was counted as failed, and no fallback report/verdict was published.
    expect(store.job.status).toBe("failed");
    expect(recordRun).toHaveBeenCalledTimes(1);
    expect(recordRun).toHaveBeenCalledWith("failed");
    expect(saveReport).not.toHaveBeenCalled();
    expect(emitted[emitted.length - 1].jobStatus).toBe("failed");
    const pipelineLog = store.job.logs.filter((entry) => entry.stage === "pipeline");
    expect(pipelineLog[pipelineLog.length - 1]).toEqual(
      expect.objectContaining({ status: "failed", message: expect.stringContaining("Upstream provider returned HTTP 503") })
    );
  });

  it("fails parse when no parsedIdea is returned and publishes no score or verdict", async () => {
    overrideAgents(() => ({
      parse: async () => ({ message: "Parser returned invalid JSON" }) as never,
    }));

    const { store, recordRun, saveReport, stagesStarted, emitted, parsedIdea } = await runPipeline();

    expect(store.job.stages.parse).toBe("failed");
    expect(stagesStarted).toEqual(["parse"]);
    for (const stage of STAGES.slice(STAGES.indexOf("parse") + 1)) {
      expect(store.job.stages[stage]).toBeUndefined();
    }
    expect(parsedIdea()).toBeNull();
    expect(store.job.status).toBe("failed");
    expect(store.job.endedAt).not.toBeNull();
    expect(recordRun).toHaveBeenCalledTimes(1);
    expect(recordRun).toHaveBeenCalledWith("failed");
    expect(saveReport).not.toHaveBeenCalled();
    expect(emitted[emitted.length - 1].jobStatus).toBe("failed");
  });

  it("fails parse when parse throws and publishes no score or verdict", async () => {
    overrideAgents(() => ({
      parse: async () => {
        throw new Error("LLM parser timed out");
      },
    }));

    const { store, recordRun, saveReport, stagesStarted, emitted } = await runPipeline();

    expect(store.job.stages.parse).toBe("failed");
    expect(stagesStarted).toEqual(["parse"]);
    for (const stage of STAGES.slice(STAGES.indexOf("parse") + 1)) {
      expect(store.job.stages[stage]).toBeUndefined();
    }
    expect(store.job.status).toBe("failed");
    expect(store.job.endedAt).not.toBeNull();
    expect(recordRun).toHaveBeenCalledTimes(1);
    expect(recordRun).toHaveBeenCalledWith("failed");
    expect(saveReport).not.toHaveBeenCalled();
    expect(emitted[emitted.length - 1].jobStatus).toBe("failed");
  });

  it("fails evidence when fetch fails with empty hits and publishes no score or verdict", async () => {
    overrideAgents(() => ({
      evidence: async () => ({ hits: [], message: "Evidence fetch failed. 502 Bad Gateway" }),
    }));

    const { store, recordRun, saveReport, stagesStarted, emitted } = await runPipeline();

    expect(store.job.stages.parse).toBe("completed");
    expect(store.job.stages.evidence).toBe("failed");
    expect(stagesStarted).toEqual(["parse", "evidence"]);
    for (const stage of STAGES.slice(STAGES.indexOf("evidence") + 1)) {
      expect(store.job.stages[stage]).toBeUndefined();
    }
    expect(store.job.status).toBe("failed");
    expect(store.job.endedAt).not.toBeNull();
    expect(recordRun).toHaveBeenCalledTimes(1);
    expect(recordRun).toHaveBeenCalledWith("failed");
    expect(saveReport).not.toHaveBeenCalled();
    expect(emitted[emitted.length - 1].jobStatus).toBe("failed");
  });

  it("fails evidence when evidence throws and publishes no score or verdict", async () => {
    overrideAgents(() => ({
      evidence: async () => {
        throw new Error("Patent search service unavailable");
      },
    }));

    const { store, recordRun, saveReport, stagesStarted, emitted } = await runPipeline();

    expect(store.job.stages.evidence).toBe("failed");
    expect(stagesStarted).toEqual(["parse", "evidence"]);
    for (const stage of STAGES.slice(STAGES.indexOf("evidence") + 1)) {
      expect(store.job.stages[stage]).toBeUndefined();
    }
    expect(store.job.status).toBe("failed");
    expect(store.job.endedAt).not.toBeNull();
    expect(recordRun).toHaveBeenCalledTimes(1);
    expect(recordRun).toHaveBeenCalledWith("failed");
    expect(saveReport).not.toHaveBeenCalled();
    expect(emitted[emitted.length - 1].jobStatus).toBe("failed");
  });

  it("fails scoring when scorecard generation fails and publishes no fallback verdict", async () => {
    overrideAgents(() => ({
      scoring: async () => ({ message: "Scorecard generation failed: 429 rate limited" }),
    }));

    const { store, recordRun, saveReport, stagesStarted, emitted } = await runPipeline();

    expect(store.job.stages.scoring).toBe("failed");
    expect(stagesStarted).toEqual(["parse", "evidence", "technical", "novelty", "modelling", "realworld", "scoring"]);
    for (const stage of STAGES.slice(STAGES.indexOf("scoring") + 1)) {
      expect(store.job.stages[stage]).toBeUndefined();
    }
    expect(store.job.status).toBe("failed");
    expect(store.job.endedAt).not.toBeNull();
    expect(recordRun).toHaveBeenCalledTimes(1);
    expect(recordRun).toHaveBeenCalledWith("failed");
    expect(saveReport).not.toHaveBeenCalled();
    expect(emitted[emitted.length - 1].jobStatus).toBe("failed");
  });

  it("fails scoring when scoring returns skipped status and publishes no score or verdict", async () => {
    overrideAgents(() => ({
      scoring: async () => ({ status: "skipped", message: "Scorecard skipped" }) as never,
    }));

    const { store, recordRun, saveReport, stagesStarted, emitted } = await runPipeline();

    expect(store.job.stages.scoring).toBe("failed");
    expect(stagesStarted).toEqual(["parse", "evidence", "technical", "novelty", "modelling", "realworld", "scoring"]);
    for (const stage of STAGES.slice(STAGES.indexOf("scoring") + 1)) {
      expect(store.job.stages[stage]).toBeUndefined();
    }
    expect(store.job.status).toBe("failed");
    expect(store.job.endedAt).not.toBeNull();
    expect(recordRun).toHaveBeenCalledTimes(1);
    expect(recordRun).toHaveBeenCalledWith("failed");
    expect(saveReport).not.toHaveBeenCalled();
    expect(emitted[emitted.length - 1].jobStatus).toBe("failed");
  });

  it("fails prototype when prototype plan generation fails and publishes no verdict", async () => {
    overrideAgents(() => ({
      prototype: async () => ({ message: "Prototype plan generation failed: timeout" }),
    }));

    const { store, recordRun, saveReport, stagesStarted, emitted } = await runPipeline();

    expect(store.job.stages.prototype).toBe("failed");
    expect(stagesStarted).toEqual([
      "parse",
      "evidence",
      "technical",
      "novelty",
      "modelling",
      "realworld",
      "scoring",
      "review",
      "prototype",
    ]);
    expect(store.job.stages.cad).toBeUndefined();
    expect(store.job.stages.simulation).toBeUndefined();
    expect(store.job.status).toBe("failed");
    expect(recordRun).toHaveBeenCalledTimes(1);
    expect(recordRun).toHaveBeenCalledWith("failed");
    expect(saveReport).not.toHaveBeenCalled();
    expect(emitted[emitted.length - 1].jobStatus).toBe("failed");
  });

  it("honors an explicit status: 'failed' even if a payload object is also present", async () => {
    overrideAgents((real) => ({
      technical: async (parsed, hits) => {
        const ok = await real.technical(parsed, hits);
        return {
          ...ok,
          status: "failed",
          message: "Explicit stage failure",
        } as never;
      },
    }));

    const { store, recordRun, saveReport, stagesStarted, emitted } = await runPipeline();

    expect(store.job.stages.technical).toBe("failed");
    expect(stagesStarted).toEqual(["parse", "evidence", "technical"]);
    expect(store.job.status).toBe("failed");
    expect(recordRun).toHaveBeenCalledWith("failed");
    expect(saveReport).not.toHaveBeenCalled();
    expect(emitted[emitted.length - 1].jobStatus).toBe("failed");
  });

  it("does not misclassify a completed stage whose message mentions 'analysis failed'", async () => {
    overrideAgents((real) => ({
      technical: async (parsed, hits) => {
        const ok = await real.technical(parsed, hits);
        return {
          ...ok,
          message: "Completed check; note that earlier analysis failed before redesign.",
        };
      },
    }));

    const { store, recordRun, saveReport, stagesStarted } = await runPipeline();

    expect(store.job.stages.technical).toBe("completed");
    expect(stagesStarted).toEqual(STAGES);
    expect(store.job.status).toBe("completed");
    expect(recordRun).toHaveBeenCalledWith("completed");
    expect(saveReport).toHaveBeenCalledTimes(1);
    expect(["Go", "Hold", "No-go"]).toContain(saveReport.mock.calls[0][0].decision?.verdict);
  });

  it("skips evidence when explicitly marked skipped, and the run continues", async () => {
    overrideAgents(() => ({
      evidence: async () =>
        ({
          hits: [],
          status: "skipped",
          message: "Evidence search is not configured, so no evidence was collected.",
        }) as never,
    }));

    const { store, recordRun, saveReport, stagesStarted } = await runPipeline();

    expect(store.job.stages.evidence).toBe("skipped");
    const evidenceLog = store.job.logs.find((entry) => entry.stage === "evidence" && entry.status === "skipped");
    expect(evidenceLog?.message).toBe("Evidence search is not configured, so no evidence was collected.");

    // Every stage still ran, and the run completed with a report.
    expect(stagesStarted).toEqual(STAGES);
    expect(store.job.logs.filter((entry) => entry.status === "failed")).toEqual([]);
    expect(store.job.status).toBe("completed");
    expect(recordRun).toHaveBeenCalledTimes(1);
    expect(recordRun).toHaveBeenCalledWith("completed");
    expect(saveReport).toHaveBeenCalledTimes(1);
    expect(saveReport.mock.calls[0][0].evidence?.count).toBe(0);
  });
});

describe("pipeline e2e cancellation", () => {
  it("stops mid-run when cancelled, records the cancellation and saves no report", async () => {
    // Cancel while the technical stage is running, as a user pressing Stop would.
    const { store, recordRun, saveReport, stagesStarted, emitted } = await runPipeline({
      isCancelled: (current) => current.job.stages.technical === "running",
    });

    expect(store.job.stages.parse).toBe("completed");
    expect(store.job.stages.evidence).toBe("completed");
    expect(store.job.stages.technical).toBe("cancelled");
    expect(stagesStarted).toEqual(["parse", "evidence", "technical"]);
    for (const stage of STAGES.slice(STAGES.indexOf("technical") + 1)) {
      expect(store.job.stages[stage]).toBeUndefined();
    }

    // Cancelled is not failed: no stage or pipeline log says failed.
    expect(store.job.logs.filter((entry) => entry.status === "failed")).toEqual([]);
    expect(store.job.status).toBe("cancelled");
    expect(recordRun).toHaveBeenCalledTimes(1);
    expect(recordRun).toHaveBeenCalledWith("cancelled");
    expect(saveReport).not.toHaveBeenCalled();
    expect(emitted[emitted.length - 1].jobStatus).toBe("cancelled");
  });
});

describe("a throw after the job has completed", () => {
  // QA-074 (open, QA_FINDINGS.md): if recording the completed run (or
  // announcing it) throws after completeJob("completed"), the pipeline's catch
  // records a second, failed run and logs "Analysis failed" on a job that
  // completed. completeJob keeps the status completed (QA-007); the trail is
  // still wrong. Pinned with it.failing: it fails while the finding is open;
  // once fixed, make it an it.
  it.failing("QA-074: leaves no failed run and no failure in the log of a job that completed", async () => {
    const store = createJobStore("job-1", "project-1");
    // As the database does since QA-007: a finished job keeps its status.
    const completeJob = (status: string) => (["completed", "failed", "cancelled"].includes(store.job.status) ? store.job : store.completeJob(status));
    const runs: string[] = [];
    const recordRun = (status: string) => {
      runs.push(status);
      if (status === "completed") throw new Error("disk full while recording the run");
    };
    let parsedIdea: ParsedIdeaInput | null = null;
    await runAnalysisPipeline.execute({
      jobId: "job-1",
      projectId: "project-1",
      emitStatus: () => undefined,
      appendJobLog: store.appendJobLog,
      updateJobStage: store.updateJobStage,
      completeJob: completeJob as never,
      recordRun,
      loadDraft: () => draft,
      loadParsedIdea: () => parsedIdea,
      persistParsedIdea: (input) => {
        parsedIdea = input;
        return input;
      },
      saveEvidence: jest.fn(),
      saveReport: jest.fn(),
      isCancelled: () => false,
    });
    expect(store.job.status).toBe("completed");
    expect(runs).toEqual(["completed"]);
    expect(store.job.logs.filter((entry) => entry.status === "failed")).toEqual([]);
  });
});
