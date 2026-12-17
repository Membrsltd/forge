// 1. A running scenario run, reopened from Settings' back link or the
//    sidebar, comes back as a scenario run: App remembers each running job's
//    mode with its id.
// 2. The sidebar says "Check in progress" only while the run is going, then
//    "Check finished" or "Check stopped".
// 3. The result's data file holds the saved idea brief, and no field that
//    passes the verdict's reasoning off as the idea.
import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import React from "react";
import { buildReportData, exportReportData, reportDataFileName } from "../src/features/report/reportData";
import { runModeFromStages } from "../src/features/shell/runs";
import { Sidebar } from "../src/features/shell/Sidebar";
import { startApp } from "./appHarness";
import { findAll, render, visibleText } from "./html";
import { report as fullReport } from "./fixtures/report";

const P1 = { id: "p1", name: "Self-watering planter", createdAt: "", updatedAt: "", draftUpdatedAt: "x", lastRunAt: "2026-12-10T14:30:00.000Z" };
const P2 = { id: "p2", name: "Bike indicator gloves", createdAt: "", updatedAt: "", draftUpdatedAt: "x", lastRunAt: null };
const ANALYSIS_STAGES = ["parse", "evidence", "technical", "novelty", "modelling", "realworld", "scoring", "review", "prototype", "cad", "simulation"];
const analysisStages = (status: string) => Object.fromEntries(ANALYSIS_STAGES.map((id, i) => [id, i === 0 ? status : "pending"]));

// ------------------------------------------------------------ 1. run mode

describe("which kind of run a job is", () => {
  it("reads a scenario run from its single scenario step", () => {
    expect(runModeFromStages({ simulation: "running" })).toBe("simulation");
  });
  it("reads an analysis from its steps", () => {
    expect(runModeFromStages(analysisStages("running"))).toBe("analysis");
    expect(runModeFromStages({})).toBe("analysis");
    expect(runModeFromStages(undefined)).toBe("analysis");
  });
});

describe("a scenario run comes back as a scenario run", () => {
  const startScenarioRun = async () => {
    const app = await startApp({ projects: [P1, P2] });
    await app.act(() => app.sidebar().props.onOpenProject(P1));
    await app.act(() => app.page().props.onRunScenarios());
    expect(app.page().props.mode).toBe("simulation");
    await app.status({ jobId: "job-s", projectId: "p1", jobStatus: "running", stages: { simulation: "running" } });
    return app;
  };

  it("from Settings' back link", async () => {
    const app = await startScenarioRun();
    await app.act(() => app.sidebar().props.onOpenSettings("ai"));
    expect(app.page().props.backLabel).toBe("Back to the check");
    await app.act(() => app.page().props.onBack());
    expect(app.page().props.attachJobId).toBe("job-s");
    expect(app.page().props.mode).toBe("simulation");
  });

  it("from the sidebar", async () => {
    const app = await startScenarioRun();
    await app.act(() => app.sidebar().props.onOpenSettings("ai"));
    await app.act(() => app.sidebar().props.onOpenProject(P1));
    expect(app.page().props.attachJobId).toBe("job-s");
    expect(app.page().props.mode).toBe("simulation");
  });

  it("when asked for another run while it is going", async () => {
    const app = await startScenarioRun();
    await app.act(() => app.page().props.onBack());
    await app.act(() => app.page().props.onRunAgain());
    expect(app.page().props.attachJobId).toBe("job-s");
    expect(app.page().props.mode).toBe("simulation");
  });

  it("when the app finds it still running on start", async () => {
    const app = await startApp({
      projects: [P1, P2],
      latestJobs: { p1: { id: "job-s", projectId: "p1", status: "running", stages: { simulation: "running" } } },
    });
    await app.act(() => app.sidebar().props.onOpenProject(P1));
    expect(app.page().props.attachJobId).toBe("job-s");
    expect(app.page().props.mode).toBe("simulation");
  });

  it("and an analysis still comes back as an analysis", async () => {
    const app = await startApp({ projects: [P1, P2] });
    await app.act(() => app.sidebar().props.onOpenProject(P1));
    await app.act(() => app.page().props.onRunAgain());
    await app.status({ jobId: "job-a", projectId: "p1", jobStatus: "running", stages: analysisStages("running") });
    await app.act(() => app.sidebar().props.onOpenSettings("ai"));
    await app.act(() => app.page().props.onBack());
    expect(app.page().props.attachJobId).toBe("job-a");
    expect(app.page().props.mode).toBe("analysis");
  });
});

// ------------------------------------------------------------ 2. sidebar label

const marked = (props: Record<string, unknown>) => {
  const page = render(React.createElement(Sidebar, props as React.ComponentProps<typeof Sidebar>));
  return findAll(page, (x) => x.attrs["aria-current"] === "page").map((x) =>
    findAll(x, (y) => (y.attrs.class ?? "").includes("sidebar__project-where")).map(visibleText).join(""),
  );
};

describe("the sidebar names the check's state", () => {
  const runCheck = async () => {
    const app = await startApp({ projects: [P1, P2] });
    await app.act(() => app.sidebar().props.onOpenProject(P1));
    await app.act(() => app.page().props.onRunAgain());
    return app;
  };

  it("says 'Check in progress' while the run is going", async () => {
    const app = await runCheck();
    expect(marked(app.sidebar().props)).toEqual(["Check in progress"]);
    await app.status({ jobId: "job-a", projectId: "p1", jobStatus: "running", stages: analysisStages("running") });
    expect(marked(app.sidebar().props)).toEqual(["Check in progress"]);
  });

  it("says 'Check finished' once it has finished", async () => {
    const app = await runCheck();
    await app.status({ jobId: "job-a", projectId: "p1", jobStatus: "running", stages: analysisStages("running") });
    await app.status({ jobId: "job-a", projectId: "p1", jobStatus: "completed", stages: analysisStages("completed") });
    expect(app.page().props.attachJobId).toBeUndefined();
    expect(marked(app.sidebar().props)).toEqual(["Check finished"]);
  });

  it.each(["failed", "cancelled"])("says 'Check stopped' once it has %s", async (jobStatus) => {
    const app = await runCheck();
    await app.status({ jobId: "job-a", projectId: "p1", jobStatus: "running", stages: analysisStages("running") });
    await app.status({ jobId: "job-a", projectId: "p1", jobStatus, stages: analysisStages(jobStatus) });
    expect(marked(app.sidebar().props)).toEqual(["Check stopped"]);
  });

  it("says 'Check in progress' again when a new run starts", async () => {
    const app = await runCheck();
    await app.status({ jobId: "job-a", projectId: "p1", jobStatus: "running", stages: analysisStages("running") });
    await app.status({ jobId: "job-a", projectId: "p1", jobStatus: "failed", stages: analysisStages("failed") });
    await app.status({ jobId: "job-b", projectId: "p1", jobStatus: "running", stages: analysisStages("running") });
    expect(marked(app.sidebar().props)).toEqual(["Check in progress"]);
  });
});

// ------------------------------------------------------------ 3. the brief in the data file

const DRAFT = {
  id: "d1",
  projectId: fullReport.projectId,
  title: "Solar vaccine cooler",
  summary: "",
  description: "A solar-assisted vaccine cooler that holds 2–8 °C for clinics without reliable power.",
  constraints: "Hold 2–8 °C for 72 hours at 43 °C\nUnder 8 kg when full\n",
  assumptions: "Clinics open the box at most six times a day",
  targetUsers: "Rural clinic nurses\nDistrict pharmacists",
  environment: "43 °C ambient, dusty roads",
  updatedAt: "2026-12-10T14:20:00.000Z",
};
const BRIEF = {
  description: DRAFT.description,
  targetUsers: ["Rural clinic nurses", "District pharmacists"],
  whereUsed: ["43 °C ambient, dusty roads"],
  limits: ["Hold 2–8 °C for 72 hours at 43 °C", "Under 8 kg when full"],
  openQuestions: ["Clinics open the box at most six times a day"],
};
// What the pipeline stores: the report's summary is the verdict's reasoning.
const pipelineReport = {
  ...fullReport,
  payload: { ...fullReport.payload, summary: (fullReport.payload as { decision: { rationale: string } }).decision.rationale },
};

describe("the data file holds the saved idea brief (UX-22)", () => {
  it("puts the brief in idea, in the brief's own words", () => {
    const data = buildReportData(pipelineReport as never, "Solar vaccine cooler", DRAFT);
    expect(data.idea).toEqual({ name: "Solar vaccine cooler", ...BRIEF });
  });

  it("has no idea.summary, so the verdict's reasoning is not passed off as the idea", () => {
    const data = buildReportData(pipelineReport as never, "Solar vaccine cooler", DRAFT);
    expect(Object.keys(data.idea)).not.toContain("summary");
    expect(JSON.stringify(data.idea)).not.toContain(data.verdict.rationale!.slice(0, 40));
    expect(data.verdict.rationale).toBe(pipelineReport.payload.summary);
  });

  it("keeps the brief's fields, empty, when there is no saved brief", () => {
    const data = buildReportData(pipelineReport as never, "Solar vaccine cooler", null);
    expect(data.idea).toEqual({ name: "Solar vaccine cooler", description: "", targetUsers: [], whereUsed: [], limits: [], openQuestions: [] });
  });

  describe("saving", () => {
    const saved: { name: string; body: string }[] = [];
    const g = globalThis as Record<string, unknown>;
    const before = { window: g.window, document: g.document, createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
    let draft: typeof DRAFT | null = DRAFT;
    let parsed: Record<string, unknown> | null = null;
    beforeEach(() => {
      saved.length = 0;
      let blob: Blob | null = null;
      URL.createObjectURL = ((b: Blob) => {
        blob = b;
        return "blob:test";
      }) as typeof URL.createObjectURL;
      URL.revokeObjectURL = () => undefined;
      g.document = {
        createElement: () => {
          const link = { href: "", download: "", click: () => void blob!.text().then((body) => saved.push({ name: link.download, body })) };
          return link;
        },
      };
      g.window = {
        forge: {
          getDraft: async (id: string) => (id === fullReport.projectId ? draft : null),
          getParsedIdea: async (id: string) => (id === fullReport.projectId ? parsed : null),
        },
      };
    });
    afterEach(() => {
      Object.assign(g, { window: before.window, document: before.document });
      URL.createObjectURL = before.createObjectURL;
      URL.revokeObjectURL = before.revokeObjectURL;
      draft = DRAFT;
      parsed = null;
    });
    const save = async () => {
      const message = await exportReportData(pipelineReport as never, "Solar vaccine cooler");
      await new Promise((r) => setTimeout(r, 0));
      return { message, file: saved[0]!, data: JSON.parse(saved[0]!.body) };
    };

    it("loads the saved brief and writes it to the file", async () => {
      const { message, file, data } = await save();
      expect(file.name).toBe(reportDataFileName("Solar vaccine cooler", fullReport.payload.generatedAt));
      expect(data.idea).toEqual({ name: "Solar vaccine cooler", ...BRIEF });
      expect(message).toMatch(/^Choose where to save solar-vaccine-cooler-/);
    });

    it("falls back to the idea as Forge understood it when there is no saved draft", async () => {
      draft = null;
      parsed = {
        projectId: fullReport.projectId,
        title: "Solar vaccine cooler",
        summary: "A cooler for clinics.",
        constraints: ["Under 8 kg"],
        assumptions: ["Six openings a day"],
        targetUsers: ["Nurses"],
        environment: ["Hot roads"],
        risks: [],
        updatedAt: "2026-12-10T14:20:00.000Z",
      };
      const { data } = await save();
      expect(data.idea).toEqual({
        name: "Solar vaccine cooler",
        description: "A cooler for clinics.",
        targetUsers: ["Nurses"],
        whereUsed: ["Hot roads"],
        limits: ["Under 8 kg"],
        openQuestions: ["Six openings a day"],
      });
    });
  });
});
