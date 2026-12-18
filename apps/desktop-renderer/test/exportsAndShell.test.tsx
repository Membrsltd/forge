// Exports and the app shell:
// 1. each per-run export button says in plain words what its file contains;
// 2. the run's export group has one clear primary action;
// 3. after an export, the message says where the file went (UX-23);
// 4. the result page and the report export the result itself as data (UX-22);
// 5. every page has a way back that names where it goes;
// 6. every page header follows one pattern: back link, then the title, with
//    the page's actions beside the title.
import { afterEach, beforeEach, describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import { savedMessage } from "../src/features/common/download";
import { IdeaBrief } from "../src/features/idea-wizard/IdeaBrief";
import { AnalysisProgress } from "../src/features/analysis/AnalysisProgress";
import {
  ProjectDetails,
  type WorkshopJob,
  type WorkshopParsedIdea,
  type WorkshopProject,
  type WorkshopReport,
} from "../src/features/projects/ProjectDetails";
import { ProjectResult } from "../src/features/projects/ProjectResult";
import { RunHistoryPanel, type RunHistoryPanelProps } from "../src/features/projects/workshop/RunHistoryPanel";
import { ReportViewer } from "../src/features/report/ReportViewer";
import { buildReportData, exportReportData, reportDataFileName } from "../src/features/report/reportData";
import { Settings } from "../src/features/settings/Settings";
import { GuidedSetup } from "../src/features/setup/GuidedSetup";
import { backLabel, projectBackTarget } from "../src/features/shell/backPaths";
import type { ConnectionState } from "../src/lib/connection";
import { findAll, hasClass, kids, render, text, type El } from "./html";
import { report as fullReport } from "./fixtures/report";
import { project as resultProject, report as resultReport } from "./fixtures/result";

const SRC = join(__dirname, "..", "src");
const read = (file: string) => readFileSync(join(SRC, file), "utf8");
const noop = () => undefined;
const asyncNoop = async () => undefined;
const buttons = (root: El) => findAll(root, (x) => x.tag === "button");

// ------------------------------------------------------------ 1–2. run exports

const selectedJob = {
  id: "job-2",
  projectId: "p1",
  status: "completed",
  startedAt: "2026-12-10T14:25:00.000Z",
  endedAt: "2026-12-10T14:30:00.000Z",
  logs: [{ timestamp: "2026-12-10T14:25:01.000Z", stage: "parse", status: "completed", message: "Analysis started" }],
  stages: { parse: "completed" },
};
const runHistory = () => {
  const props = {
    formatDate: (v: string | null) => v ?? "",
    formatStatus: (s: string) => s,
    handleViewLogs: asyncNoop,
    jobs: [{ id: "job-2", projectId: "p1", status: "completed", startedAt: selectedJob.startedAt, endedAt: selectedJob.endedAt }],
    jobsError: null,
    jobsLoading: false,
    onViewReport: noop,
    project: { id: "p1", name: "Self-watering planter" },
    selectedJob,
    selectedJobExplorer: null,
    setJobs: noop,
    setJobsError: noop,
    setJobsLoading: noop,
    setSelectedJob: noop,
    setSelectedJobExplorer: noop,
  } as unknown as RunHistoryPanelProps;
  return render(<RunHistoryPanel {...props} />);
};
const runGroup = () => findAll(runHistory(), (x) => x.attrs["aria-label"] === "Export this run")[0]!;
const label = (b: El) => text(findAll(b, (x) => hasClass(x, "export-choice__label"))[0] ?? b);
const what = (b: El) => text(findAll(b, (x) => hasClass(x, "export-choice__what"))[0] ?? { tag: "", attrs: {}, children: [] });

describe("run exports: plain words on each button", () => {
  it("names each file plainly", () => {
    expect(buttons(runGroup()).map(label)).toEqual(["Run log (PDF)", "Run log (Markdown)", "Run data (JSON)"]);
  });

  it.each([0, 1, 2])("button %i says what the file contains", (index) => {
    const description = what(buttons(runGroup())[index]!);
    expect(description).toMatch(/steps and messages/i);
    expect(description).not.toMatch(/\b(JSON|Markdown|PDF|logs?|payload|schema)\b/);
  });

  it("says these are not the report, and where the report's exports are", () => {
    const [hint] = findAll(runGroup(), (x) => hasClass(x, "details__run-export-hint"));
    expect(hint).toBeDefined();
    expect(text(hint!)).toMatch(/not the report/);
    expect(text(hint!)).toMatch(/full report/);
  });
});

describe("run exports: one primary action", () => {
  it("makes the PDF the one primary button in the group", () => {
    const primaries = buttons(runGroup()).filter((b) => hasClass(b, "primary"));
    expect(primaries.map(label)).toEqual(["Run log (PDF)"]);
  });
});

// ------------------------------------------------------------ 3. where it went

describe("exports say where the file went (UX-23)", () => {
  it("names the browser's Downloads folder in the browser version", () => {
    expect(savedMessage("run-job-2.pdf", true)).toBe("Saved run-job-2.pdf to your browser's Downloads folder.");
  });

  it("points to the save window in the desktop app", () => {
    expect(savedMessage("run-job-2.pdf", false)).toBe("Choose where to save run-job-2.pdf in the window that opens.");
  });

  it("is what the run exports show after saving", () => {
    expect(read("features/projects/JobExportPdf.tsx")).toMatch(/notify\(savedMessage\(filename, isWebMode\(\)\)\)/);
    expect(read("features/projects/JobExportPdf.tsx")).not.toMatch(/PDF exported as/);
    const source = read("features/projects/JobExport.tsx");
    expect(source.match(/notify\(savedMessage\(filename, isWebMode\(\)\)\)/g)).toHaveLength(2);
  });
});

// ------------------------------------------------------------ 4. data export

describe("the result exports as data (UX-22)", () => {
  const built = () => buildReportData(fullReport as never, "Solar vaccine cooler");

  it("holds the brief, verdict, scores, risks, next steps and sources", () => {
    const payload = fullReport.payload as never as {
      summary: string;
      risks: string[];
      decision: { nextSteps: string[] };
      evidence: { highlights: { title: string }[] };
      scorecard: { overall: number };
    };
    expect(Object.keys(built())).toEqual(["idea", "verdict", "scores", "risks", "assumptions", "nextSteps", "sources", "generatedAt", "sample"]);
    // The brief itself comes from the saved draft (runsAndBrief tests); the
    // report's summary is the verdict's reasoning, so it is not the idea.
    expect(built().idea.name).toBe("Solar vaccine cooler");
    expect(built().verdict.rationale).toBe((fullReport.payload as never as { decision: { rationale: string } }).decision.rationale);
    expect(built().verdict.label).toMatch(/\S/);
    expect(built().scores.overall).toBe(payload.scorecard.overall);
    expect(built().risks).toEqual(payload.risks);
    expect(built().nextSteps).toEqual(payload.decision.nextSteps);
    expect(built().sources.map((s) => s.title)).toEqual(payload.evidence.highlights.map((h) => h.title));
  });

  it("is not the run log", () => {
    expect(JSON.stringify(built())).not.toMatch(/"logs"|"stages"/);
  });

  it("is named after the idea and the date", () => {
    expect(reportDataFileName("Solar vaccine cooler", "2026-12-10T14:30:00.000Z")).toBe("solar-vaccine-cooler-2026-12-10.json");
    expect(reportDataFileName("  Café / Bike gloves!! ", "2026-01-02T00:00:00.000Z")).toBe("cafe-bike-gloves-2026-01-02.json");
  });

  describe("saving", () => {
    const saved: { name: string; body: string }[] = [];
    const g = globalThis as Record<string, unknown>;
    const before = { document: g.document, createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL };
    beforeEach(() => {
      saved.length = 0;
      let pending: Blob | null = null;
      URL.createObjectURL = ((blob: Blob) => {
        pending = blob;
        return "blob:test";
      }) as typeof URL.createObjectURL;
      URL.revokeObjectURL = noop;
      g.document = {
        createElement: () => {
          const link = {
            href: "",
            download: "",
            click: () => {
              void pending!.text().then((body) => saved.push({ name: link.download, body }));
            },
          };
          return link;
        },
      };
    });
    afterEach(() => {
      g.document = before.document;
      URL.createObjectURL = before.createObjectURL;
      URL.revokeObjectURL = before.revokeObjectURL;
    });

    it("downloads the data file and says where it went", async () => {
      const message = await exportReportData(fullReport as never, "Solar vaccine cooler");
      await new Promise((r) => setTimeout(r, 0));
      expect(saved).toHaveLength(1);
      expect(saved[0]!.name).toBe(reportDataFileName("Solar vaccine cooler", fullReport.payload.generatedAt));
      expect(JSON.parse(saved[0]!.body)).toEqual(JSON.parse(JSON.stringify(built())));
      expect(message).toBe(savedMessage(saved[0]!.name, false));
    });
  });

  it("is offered on the result page, next to Export PDF", () => {
    const page = render(
      <ProjectResult
        project={resultProject}
        onBack={noop}
        onEditIdea={noop}
        onRunAgain={noop}
        onRunScenarios={noop}
        onOpenReport={noop}
        onOpenWorkshop={noop}
        onOpenSettings={noop}
        initialReport={resultReport}
      />,
    );
    const [actions] = findAll(page, (x) => hasClass(x, "result__actions"));
    const labels = buttons(actions!).map(text);
    expect(labels.slice(0, 2)).toEqual(["Export PDF", "Data (JSON)"]);
    const data = buttons(actions!).find((b) => text(b) === "Data (JSON)")!;
    expect(data.attrs.title).toMatch(/verdict, scores, risks, next steps and sources/);
    expect(read("features/projects/ProjectResult.tsx")).toMatch(/exportReportData\(report, project\.name\)/);
  });

  it("is offered in the report's export group, next to Export PDF", () => {
    const page = render(<ReportViewer projectId={fullReport.projectId} initialReport={fullReport} onBack={noop} />);
    const [group] = findAll(page, (x) => hasClass(x, "report__export"));
    expect(buttons(group!).map(text).slice(0, 2)).toEqual(["Export PDF", "Data (JSON)"]);
    const data = buttons(group!).find((b) => text(b) === "Data (JSON)")!;
    expect(data.attrs.title).toMatch(/verdict, scores, risks, next steps and sources/);
    expect(read("features/report/ReportViewer.tsx")).toMatch(/exportReportData\(report, /);
  });
});

// ------------------------------------------------------------ 5. back paths

const READY: ConnectionState = { kind: "ready", label: "OpenAI connected", detail: "Analyses use your OpenAI key.", provider: "openai" } as ConnectionState;

describe("a way back from every page", () => {
  it("names where each back link goes", () => {
    expect(backLabel("home")).toBe("All ideas");
    expect(backLabel("details")).toBe("Back to result");
    expect(backLabel("workshop")).toBe("Back to workshop");
    expect(backLabel("brief")).toBe("Back to idea brief");
    expect(backLabel("report")).toBe("Back to full report");
    expect(backLabel("progress")).toBe("Back to the check");
    expect(backLabel("settings")).toBe("Back to settings");
    expect(projectBackTarget(true)).toBe("details");
    expect(projectBackTarget(false)).toBe("brief");
  });

  it("gives Settings a back link to the page it was opened from", () => {
    const page = render(
      <Settings section="ai" onSectionChange={noop} connection={READY} onConnectionChanged={asyncNoop} onTryDemo={asyncNoop} onBack={noop} backLabel="Back to result" />,
    );
    expect(findAll(page, (x) => hasClass(x, "back-link")).map(text)).toEqual(["Back to result"]);
    const app = read("App.tsx");
    expect(app).toMatch(/setSettingsReturn\(/);
    expect(app.match(/backLabel=\{backLabel\(settingsReturn\)\}/g)).toHaveLength(2);
  });

  it("names the report's back link after where it goes", () => {
    const page = render(<ReportViewer projectId={fullReport.projectId} initialReport={fullReport} onBack={noop} backLabel="Back to workshop" />);
    expect(findAll(page, (x) => hasClass(x, "back-link")).map(text)).toEqual(["Back to workshop"]);
    expect(read("App.tsx")).toMatch(/backLabel=\{backLabel\(reportReturn\)\}/);
  });

  it("keeps a way back on the progress page while a run is going", () => {
    type Seed = { jobStatus: string; stageStates: Record<string, string>; logEntries: never[]; startedAt: number; now: number };
    const page = render(
      React.createElement(AnalysisProgress as React.FC<React.ComponentProps<typeof AnalysisProgress> & { initialRun?: Seed }>, {
        projectId: "p1",
        projectName: "Self-watering planter",
        backLabel: "Back to idea brief",
        onBack: noop,
        onComplete: noop,
        onViewResult: noop,
        onEditIdea: noop,
        onOpenSettings: noop,
        initialRun: { jobStatus: "running", stageStates: { parse: "completed", evidence: "running" }, logEntries: [], startedAt: 0, now: 60_000 },
      }),
    );
    const [back] = findAll(page, (x) => hasClass(x, "back-link"));
    expect(back).toBeDefined();
    expect(text(back!)).toBe("Back to idea brief");
    expect(back!.attrs.title).toMatch(/keeps running/);
    expect(read("App.tsx")).toMatch(/backLabel=\{backLabel\(projectBackTarget\(/);
  });

  it("returns setup to Settings when it was opened from there", () => {
    const app = read("App.tsx");
    expect(app).toMatch(/setSetupReturn\("settings"\)/);
    expect(app).toMatch(/setView\(setupReturn\)/);
    const fromSettings = render(
      <GuidedSetup firstRun={false} onConnected={noop} onUseDemo={noop} onSkip={noop} onOpenSettings={noop} onBack={noop} backLabel="Back to settings" />,
    );
    expect(findAll(fromSettings, (x) => hasClass(x, "back-link")).map(text)).toEqual(["Back to settings"]);
    const firstRun = render(<GuidedSetup firstRun onConnected={noop} onUseDemo={noop} onSkip={noop} onOpenSettings={noop} />);
    expect(findAll(firstRun, (x) => hasClass(x, "back-link"))).toHaveLength(0);
  });
});

// ------------------------------------------------------------ 6. page headers

const workshopProject: WorkshopProject = {
  id: fullReport.projectId,
  name: "Solar vaccine cooler",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-10T14:32:00.000Z",
  draftUpdatedAt: null,
  lastRunAt: "2026-12-10T14:30:00.000Z",
};
const parsedIdea: WorkshopParsedIdea = {
  title: "Solar vaccine cooler",
  summary: "A solar-assisted vaccine cooler for clinics without reliable power.",
  constraints: [],
  assumptions: [],
  targetUsers: [],
  environment: [],
  risks: [],
  updatedAt: "2026-12-10T14:20:00.000Z",
};
const workshopJobs: WorkshopJob[] = [
  { id: "job-2", projectId: workshopProject.id, status: "completed", startedAt: "2026-12-10T14:25:00.000Z", endedAt: "2026-12-10T14:30:00.000Z" },
];

const PAGES: [string, () => El][] = [
  [
    "idea brief",
    () =>
      render(
        React.createElement(IdeaBrief as React.FC<React.ComponentProps<typeof IdeaBrief> & { initialDraft?: unknown }>, {
          project: resultProject,
          connection: READY,
          onBack: noop,
          onRenamed: noop,
          onStart: noop,
          onUseDemo: asyncNoop,
          onOpenSettings: noop,
          initialDraft: { title: "Planter", summary: "", description: "A planter that waters itself.", constraints: "", assumptions: "", targetUsers: "", environment: "" },
        }),
      ),
  ],
  [
    "result",
    () =>
      render(
        <ProjectResult
          project={resultProject}
          onBack={noop}
          onEditIdea={noop}
          onRunAgain={noop}
          onRunScenarios={noop}
          onOpenReport={noop}
          onOpenWorkshop={noop}
          onOpenSettings={noop}
          initialReport={resultReport}
        />,
      ),
  ],
  [
    "workshop",
    () =>
      render(
        <ProjectDetails
          project={workshopProject}
          onBack={noop}
          onOpenWizard={noop}
          onRunAnalysis={noop}
          onRunSimulation={noop}
          onViewReport={noop}
          onProjectUpdated={noop}
          initialData={{ report: fullReport as unknown as WorkshopReport, parsedIdea, jobs: workshopJobs, evidence: [] }}
        />,
      ),
  ],
  ["report", () => render(<ReportViewer projectId={fullReport.projectId} initialReport={fullReport} onBack={noop} backLabel="Back to result" />)],
  [
    "progress",
    () =>
      render(
        React.createElement(AnalysisProgress as React.FC<React.ComponentProps<typeof AnalysisProgress> & { initialRun?: object }>, {
          projectId: "p1",
          projectName: "Self-watering planter",
          backLabel: "Back to result",
          onBack: noop,
          onComplete: noop,
          onViewResult: noop,
          onEditIdea: noop,
          onOpenSettings: noop,
          initialRun: { jobStatus: "completed", stageStates: { parse: "completed" }, logEntries: [], startedAt: 0, now: 60_000 },
        }),
      ),
  ],
  [
    "settings",
    () =>
      render(
        <Settings section="ai" onSectionChange={noop} connection={READY} onConnectionChanged={asyncNoop} onTryDemo={asyncNoop} onBack={noop} backLabel="All ideas" />,
      ),
  ],
  [
    "setup from settings",
    () => render(<GuidedSetup firstRun={false} onConnected={noop} onUseDemo={noop} onSkip={noop} onOpenSettings={noop} onBack={noop} backLabel="Back to settings" />),
  ],
];

/** The element after `node` among its parent's element children. */
const nextSibling = (root: El, node: El): El | undefined => {
  const parent = [root, ...findAll(root, () => true)].find((x) => kids(x).includes(node));
  if (!parent) return undefined;
  const siblings = kids(parent);
  return siblings[siblings.indexOf(node) + 1];
};
const headerAfter = (root: El, back: El): El | undefined => {
  const next = nextSibling(root, back);
  if (!next) return undefined;
  if (next.tag === "header") return next;
  // Progress keeps its heading first inside its own section (createAndProgress tests).
  const first = kids(next)[0];
  return first?.tag === "header" ? first : undefined;
};

describe("one header pattern on every page", () => {
  it.each(PAGES)("%s: an arrow back link that names where it goes", (_name, page) => {
    const root = page();
    const [back] = findAll(root, (x) => x.tag === "button" && hasClass(x, "back-link"));
    expect(back).toBeDefined();
    expect(findAll(back!, (x) => x.tag === "svg")).toHaveLength(1);
    expect(text(back!)).toMatch(/^(Back to [a-z ]+|All ideas)$/);
  });

  it.each(PAGES)("%s: the title comes straight after the back link", (_name, page) => {
    const root = page();
    const [back] = findAll(root, (x) => x.tag === "button" && hasClass(x, "back-link"));
    const header = headerAfter(root, back!);
    expect(header).toBeDefined();
    expect(findAll(header!, (x) => x.tag === "h1")).toHaveLength(1);
  });

  it("puts the workshop's actions beside its title, not above it", () => {
    const root = PAGES[2]![1]();
    const [back] = findAll(root, (x) => x.tag === "button" && hasClass(x, "back-link"));
    const header = headerAfter(root, back!)!;
    expect(buttons(header).map(text)).toEqual(expect.arrayContaining(["Delete idea", "Edit idea"]));
  });

  it("uses the same back link on the progress page, not a button among the actions", () => {
    const root = PAGES[4]![1]();
    const [head] = findAll(root, (x) => x.tag === "header" && hasClass(x, "page-head"));
    expect(buttons(head!).map(text)).not.toContain("Back");
  });
});
