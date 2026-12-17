// UX-15: after the workshop makes a build plan (or another addition that
// saves a new report for the same run), the page reloads that run's newest
// report, not its first one, so the plan shows as made.
// UX-19: the result says when the run finished, not when a report was last
// saved, so making a build plan later does not move "Analysed".
import { describe, expect, it } from "@jest/globals";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { latestReportForJob, runFinishedAt } from "../src/lib/reports";
import { ProjectResult } from "../src/features/projects/ProjectResult";
import { render, visibleText } from "./html";
import { report } from "./fixtures/report";

const RUN_ENDED = "2026-12-17T18:22:34.292Z";
const PLAN_SAVED = "2026-12-17T18:25:34.262Z";
const first = { id: "r-first", jobId: "job-1", createdAt: RUN_ENDED, payload: { generatedAt: RUN_ENDED } };
const withPlan = { id: "r-plan", jobId: "job-1", createdAt: PLAN_SAVED, payload: { generatedAt: PLAN_SAVED, buildPlan: [{ step: 1 }] } };
const otherRun = { id: "r-other", jobId: "job-2", createdAt: PLAN_SAVED, payload: { generatedAt: PLAN_SAVED } };

/** Stands in for the main process: getReportByJob returns the run's first report. */
const api = (reports: { id: string; jobId: string; createdAt: string }[]) => ({
  getReportByJob: async (jobId: string) => reports.find((r) => r.jobId === jobId) ?? null,
  getLatestReport: async () => [...reports].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] ?? null,
});

describe("UX-15: the newest report for a run", () => {
  it("is the one with the build plan, not the run's first report", async () => {
    expect((await latestReportForJob(api([first, withPlan]), "p1", "job-1"))?.id).toBe("r-plan");
  });
  it("is the run's own report when a newer run has saved one since", async () => {
    expect((await latestReportForJob(api([first, otherRun]), "p1", "job-1"))?.id).toBe("r-first");
  });
  it("is the run's report when there is only one", async () => {
    expect((await latestReportForJob(api([first]), "p1", "job-1"))?.id).toBe("r-first");
  });
  it("is null when there is no report or no API", async () => {
    expect(await latestReportForJob(api([]), "p1", "job-1")).toBeNull();
    expect(await latestReportForJob(undefined, "p1", "job-1")).toBeNull();
  });

  const SRC = path.join(__dirname, "../src");
  const read = (file: string) => fs.readFileSync(path.join(SRC, file), "utf8");
  it.each([
    "features/projects/ProjectDetails.tsx",
    "features/report/ReportViewer.tsx",
    "features/analysis/AnalysisProgress.tsx",
  ])("%s reloads the newest report after adding to it", (file) => {
    const source = read(file);
    // Every reload after a workshop action goes through the helper.
    expect(source).toMatch(/latestReportForJob\(/);
    const afterGenerate = [...source.matchAll(/await window\.forge\.generate\w+\([\s\S]{0,400}?(getReportByJob|latestReportForJob)/g)];
    expect(afterGenerate.length).toBeGreaterThan(0);
    expect(afterGenerate.map((m) => m[1])).not.toContain("getReportByJob");
    expect(source).not.toMatch(/const (refreshed|updated|latest) = await window\.forge\??\.getReportByJob/);
  });
});

describe("UX-19: the result says when the run finished", () => {
  it("uses the run's finish time", () => {
    expect(runFinishedAt({ endedAt: RUN_ENDED }, withPlan)).toBe(RUN_ENDED);
  });
  it("falls back to the report's own time when the run's finish is unknown", () => {
    expect(runFinishedAt({ endedAt: null }, first)).toBe(RUN_ENDED);
    expect(runFinishedAt(null, { createdAt: RUN_ENDED })).toBe(RUN_ENDED);
  });

  const stamp = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
  const shown = (endedAt?: string | null) => {
    const later = { ...report, createdAt: PLAN_SAVED, payload: { ...report.payload, generatedAt: PLAN_SAVED } };
    const page = render(
      <ProjectResult
        project={{ id: report.projectId, name: "Solar vaccine cooler", createdAt: "", updatedAt: "", draftUpdatedAt: null, lastRunAt: RUN_ENDED }}
        onBack={() => undefined}
        onEditIdea={() => undefined}
        onRunAgain={() => undefined}
        onRunScenarios={() => undefined}
        onOpenReport={() => undefined}
        onOpenWorkshop={() => undefined}
        onOpenSettings={() => undefined}
        initialReport={later as never}
        initialRunEndedAt={endedAt}
      />,
    );
    return visibleText(page).match(/Analysed [^·]*?(?= ·|$| [A-Z][a-z]+ )/)?.[0] ?? visibleText(page).slice(0, 200);
  };

  it("shows the run's finish time, not the later build plan's", () => {
    expect(stamp(RUN_ENDED)).not.toBe(stamp(PLAN_SAVED));
    expect(shown(RUN_ENDED)).toContain(`Analysed ${stamp(RUN_ENDED)}`);
  });
  it("still shows the report's time when the run's finish is unknown", () => {
    expect(shown(undefined)).toContain(`Analysed ${stamp(PLAN_SAVED)}`);
  });
});
