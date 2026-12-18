// Unit tests for the analysis flow both smoke scripts drive through window.forge.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { runAnalysisFlow } from "./smoke-analysis-flow.mjs";

/** An in-memory stand-in for window.forge, recording every call. */
const fakeForge = ({ jobStatuses = ["running", "completed"], report = "auto", keepDemoMode = true, missing = [] } = {}) => {
  const calls = [];
  const state = { config: {}, project: null, job: null };
  const api = {
    saveConfig: (config) => void (state.config = keepDemoMode ? { ...state.config, ...config } : {}),
    getConfig: () => state.config,
    createProject: (name) => (state.project = { id: "p1", name }),
    saveDraft: () => undefined,
    acceptDisclaimer: () => undefined,
    startAnalysis: ({ projectId }) => (state.job = { id: "j1", projectId, status: "queued", stages: {} }),
    getJob: (id) => (id === state.job?.id ? { ...state.job, status: jobStatuses.length > 1 ? jobStatuses.shift() : jobStatuses[0] } : null),
    getReportByJob: (jobId) =>
      report === "auto" ? { id: "r1", jobId, projectId: "p1", payload: { analysisMode: "demo", summary: "s", scores: {} } } : report,
  };
  return {
    calls,
    call: async (method, ...args) => {
      calls.push([method, ...args]);
      if (missing.includes(method) || !api[method]) throw new Error(`window.forge.${method} is not exposed`);
      return structuredClone(api[method](...args) ?? null);
    },
  };
};
const clock = () => {
  let t = 0;
  return { now: () => t, sleep: async (ms) => void (t += ms) };
};
const run = (forge, extra = {}) => runAnalysisFlow({ forge, timeoutMs: 60_000, intervalMs: 1_000, ...clock(), ...extra });

describe("runAnalysisFlow", () => {
  test("demo mode, project, draft, disclaimer, start, poll, then the report by job, in that order", async () => {
    const forge = fakeForge();
    const result = await run(forge);
    assert.deepEqual(
      forge.calls.map(([method]) => method),
      ["saveConfig", "getConfig", "createProject", "saveDraft", "acceptDisclaimer", "startAnalysis", "getJob", "getJob", "getReportByJob"],
    );
    assert.deepEqual(forge.calls[0], ["saveConfig", { useMockAgents: true }], "demo mode, and nothing else (no keys)");
    assert.deepEqual(forge.calls.at(-1), ["getReportByJob", "j1"]);
    assert.equal(forge.calls[3][1], "p1");
    assert.deepEqual(forge.calls[5], ["startAnalysis", { projectId: "p1" }]);
    assert.deepEqual(result, {
      projectId: "p1",
      jobId: "j1",
      status: "completed",
      timedOut: false,
      report: { id: "r1", jobId: "j1", projectId: "p1", analysisMode: "demo", payloadKeys: 3 },
      problems: [],
    });
  });

  test("a failed job is reported as failed, and the report is still looked up", async () => {
    const result = await run(fakeForge({ jobStatuses: ["running", "failed"], report: null }));
    assert.equal(result.status, "failed");
    assert.equal(result.timedOut, false);
    assert.equal(result.report, null);
    assert.ok(result.problems.some((p) => /no report was saved/.test(p)), JSON.stringify(result.problems));
  });

  test("a job that never finishes times out", async () => {
    const result = await run(fakeForge({ jobStatuses: ["running"] }), { timeoutMs: 5_000 });
    assert.equal(result.timedOut, true);
    assert.equal(result.status, "running");
  });

  test("a report for another job is a problem, not a pass", async () => {
    const result = await run(fakeForge({ report: { id: "r9", jobId: "other", projectId: "p1", payload: { a: 1 } } }));
    assert.equal(result.report, null);
    assert.ok(result.problems.some((p) => /does not match/.test(p)), JSON.stringify(result.problems));
  });

  test("stops early if demo mode does not stick: it never starts an analysis that could go online", async () => {
    const forge = fakeForge({ keepDemoMode: false });
    const result = await run(forge);
    assert.ok(result.problems.some((p) => /demo mode/.test(p)), JSON.stringify(result.problems));
    assert.equal(forge.calls.some(([method]) => method === "startAnalysis"), false);
    assert.equal(result.status, null);
  });

  test("a missing window.forge method is a problem, not a crash", async () => {
    const result = await run(fakeForge({ missing: ["startAnalysis"] }));
    assert.ok(result.problems.some((p) => /window\.forge\.startAnalysis is not exposed/.test(p)), JSON.stringify(result.problems));
    assert.equal(result.jobId, null);
  });

  test("reports progress through step()", async () => {
    const lines = [];
    await run(fakeForge(), { step: (line) => lines.push(line) });
    assert.ok(lines.some((l) => /job finished: completed/.test(l)), lines.join("\n"));
    assert.ok(lines.some((l) => /report read back via report:by-job: r1/.test(l)), lines.join("\n"));
  });
});
