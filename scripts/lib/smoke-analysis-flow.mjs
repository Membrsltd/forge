/**
 * The analysis flow the smoke tests drive through the app's own IPC API,
 * window.forge: demo mode on, a project with a draft, the disclaimer, an
 * analysis started and polled until it finishes, and the saved report read
 * back by job (report:by-job). Used by `scripts/smoke-launch.mjs --analysis`.
 *
 * `forge.call(method, ...args)` calls window.forge[method](...args) in the
 * app window and returns its (JSON-able) result; tests pass a fake.
 */
import { pollJob, reportProblem } from "./smoke-analysis-core.mjs";

export const DEMO_DRAFT = {
  title: "Solar-powered bike lock",
  summary: "A bike lock that charges from a small solar panel and alerts the owner's phone if it is tampered with.",
  description:
    "A hardened steel U-lock with an embedded accelerometer, a Bluetooth Low Energy radio and a small solar cell that keeps the battery topped up.",
  constraints: "Retail price under £80; must survive rain and freezing temperatures.",
  assumptions: "Riders keep their phone within Bluetooth range when parking at home.",
  targetUsers: "Urban commuters who park outside.",
  environment: "Outdoors, all weather.",
};

const summarizeReport = (report) =>
  report && {
    id: report.id,
    jobId: report.jobId,
    projectId: report.projectId,
    analysisMode: report.payload?.analysisMode,
    payloadKeys: Object.keys(report.payload ?? {}).length,
  };

export const runAnalysisFlow = async ({ forge, timeoutMs, intervalMs = 1_000, step = () => {}, now, sleep }) => {
  const result = { projectId: null, jobId: null, status: null, timedOut: false, report: null, problems: [] };
  try {
    // The app's built-in demo mode: sample data, no API keys, no network.
    await forge.call("saveConfig", { useMockAgents: true });
    const config = await forge.call("getConfig");
    if (!config?.useMockAgents) throw new Error("demo mode (useMockAgents) did not stick after saveConfig; not starting an analysis");
    step("demo mode on (useMockAgents: true): no API keys, no network");

    const project = await forge.call("createProject", "Smoke analysis");
    if (!project?.id) throw new Error(`createProject returned ${JSON.stringify(project)}`);
    result.projectId = project.id;
    step(`project created: ${project.id}`);

    await forge.call("saveDraft", project.id, DEMO_DRAFT);
    await forge.call("acceptDisclaimer", project.id);
    step("draft saved, disclaimer accepted");

    const job = await forge.call("startAnalysis", { projectId: project.id });
    if (!job?.id) throw new Error(`startAnalysis returned ${JSON.stringify(job)}`);
    result.jobId = job.id;
    step(`analysis started: job ${job.id}`);

    const started = now ? now() : Date.now();
    let lastStages = "";
    const polled = await pollJob({
      getJob: () => forge.call("getJob", job.id),
      timeoutMs,
      intervalMs,
      ...(now ? { now } : {}),
      ...(sleep ? { sleep } : {}),
      onUpdate: (current) => {
        const stages = Object.entries(current.stages ?? {}).map(([id, status]) => `${id}=${status}`).join(" ");
        if (stages !== lastStages) {
          step(`  ${current.status}: ${stages}`);
          lastStages = stages;
        }
      },
    });
    const seconds = (((now ? now() : Date.now()) - started) / 1000).toFixed(1);
    result.status = polled.job?.status ?? null;
    result.timedOut = polled.timedOut;
    if (polled.timedOut) {
      step(`job did not finish within ${timeoutMs / 1000}s (last status ${result.status ?? "unknown"}); ${seconds}s`);
    } else {
      step(`job finished: ${result.status} in ${seconds}s`);
      if (result.status !== "completed") {
        const lastLogs = (polled.job.logs ?? []).slice(-5).map((entry) => `${entry.level ?? ""} ${entry.message ?? JSON.stringify(entry)}`);
        step(`last log entries:\n    ${lastLogs.join("\n    ")}`);
      }
    }

    const report = summarizeReport(await forge.call("getReportByJob", job.id));
    const problem = reportProblem(report, { jobId: job.id, projectId: project.id });
    if (problem) {
      result.problems.push(problem);
    } else {
      result.report = report;
      step(`report read back via report:by-job: ${report.id} (analysisMode ${report.analysisMode}, ${report.payloadKeys} payload fields)`);
    }
  } catch (error) {
    result.problems.push(error instanceof Error ? error.message : String(error));
  }
  return result;
};
