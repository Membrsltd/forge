/**
 * Failure path in the report images (pipeline.ts, the simulation stage).
 *
 * Each concept render ran inside a bare `catch {}` ("Ignore image failures so
 * simulation can still complete"). Carrying on is right: a missing picture is
 * no reason to fail an analysis. Saying nothing is not: the job log, which is
 * what the user and the export read, showed a clean run with no images and no
 * hint of why. Each failure now leaves one "warning" entry in the job log; the
 * stage and the job still complete exactly as before.
 *
 * Same in-memory harness as pipeline-e2e: demo agents, no network.
 */
import type { DraftRecord, JobLogEntry, JobRecord, ParsedIdeaInput } from "../db.js";

jest.mock("../env.js", () => ({
  loadConfig: () => ({ useMockAgents: true }),
  saveConfig: jest.fn(),
  protectLocalSecret: (value?: string) => value,
  revealLocalSecret: (value?: string) => value,
}));

import { runAnalysisPipeline } from "../pipeline.js";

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

const runWithImages = async (
  generateReportImage: (prompt?: string, label?: string) => Promise<void>,
  options: { abort?: AbortController } = {}
) => {
  const job: JobRecord = {
    id: "job-1",
    projectId: "project-1",
    status: "running",
    startedAt: new Date().toISOString(),
    endedAt: null,
    logs: [],
    stages: {},
  };
  const snapshot = (): JobRecord => ({ ...job, logs: [...job.logs], stages: { ...job.stages } });
  let parsedIdea: ParsedIdeaInput | null = null;
  await runAnalysisPipeline.execute({
    jobId: "job-1",
    projectId: "project-1",
    emitStatus: () => undefined,
    appendJobLog: (entry: JobLogEntry) => {
      job.logs.push(entry);
      return snapshot();
    },
    updateJobStage: (stageId: string, status: string) => {
      job.stages[stageId] = status;
      return snapshot();
    },
    completeJob: (status: string) => {
      job.status = status;
      job.endedAt = new Date().toISOString();
      return snapshot();
    },
    recordRun: jest.fn(),
    loadDraft: () => draft,
    loadParsedIdea: () => parsedIdea,
    persistParsedIdea: (input) => {
      parsedIdea = input;
      return input;
    },
    saveEvidence: jest.fn(),
    saveReport: jest.fn(),
    generateReportImage,
    abortSignal: options.abort?.signal,
    isCancelled: () => options.abort?.signal.aborted ?? false,
  });
  return job;
};

let fetchSpy: jest.SpyInstance | undefined;
beforeEach(() => {
  if (typeof globalThis.fetch === "function") {
    fetchSpy = jest.spyOn(globalThis, "fetch").mockImplementation(async () => {
      throw new Error("Network access is not allowed in this test.");
    });
  }
});
afterEach(() => {
  if (fetchSpy) expect(fetchSpy).not.toHaveBeenCalled();
  jest.restoreAllMocks();
  fetchSpy = undefined;
});

describe("report images that fail", () => {
  it("logs one warning per failed image, with its label and reason, and still completes", async () => {
    const labels: string[] = [];
    const job = await runWithImages(async (_prompt, label) => {
      labels.push(String(label));
      throw new Error("image provider returned 500");
    });
    expect(labels.length).toBeGreaterThan(0);
    expect(job.status).toBe("completed");
    expect(job.stages.simulation).toBe("completed");
    const warnings = job.logs.filter((entry) => entry.status === "warning");
    expect(warnings.map((entry) => entry.stage)).toEqual(labels.map(() => "simulation"));
    expect(warnings.map((entry) => entry.message)).toEqual(
      labels.map((label) => `Report image "${label}" was not generated: image provider returned 500`)
    );
  });

  it("logs only the images that failed", async () => {
    const labels: string[] = [];
    const job = await runWithImages(async (_prompt, label) => {
      labels.push(String(label));
      if (labels.length === 2) throw new Error("content filter");
    });
    const warnings = job.logs.filter((entry) => entry.status === "warning");
    expect(warnings.map((entry) => entry.message)).toEqual([`Report image "${labels[1]}" was not generated: content filter`]);
    expect(job.status).toBe("completed");
  });

  it("logs nothing extra when every image is generated", async () => {
    const generated = jest.fn(async () => undefined);
    const job = await runWithImages(generated);
    expect(generated).toHaveBeenCalled();
    expect(job.logs.filter((entry) => entry.status === "warning")).toEqual([]);
    expect(job.status).toBe("completed");
  });

  it("does not log a cancelled render as a failed image", async () => {
    const abort = new AbortController();
    const job = await runWithImages(
      async () => {
        abort.abort();
        throw Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
      },
      { abort }
    );
    expect(job.logs.filter((entry) => entry.status === "warning")).toEqual([]);
    expect(job.status).toBe("cancelled");
  });
});
