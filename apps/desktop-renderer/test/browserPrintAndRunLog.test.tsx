// The last renderer-only UX_REVIEW fixes:
// UX-06 the live activity log shows each line once;
// UX-08 a skipped step says why;
// UX-10 demo targets are called samples, never "the idea does not give one";
// UX-18 the readiness level says what the 1–9 scale means;
// UX-20 (and the report's button, UX-21) in the browser, Export PDF prints;
// UX-24 the Exports tab says where the one bundle control is, and the
//       browser build hides "Choose export folder".
import { afterEach, describe, expect, it } from "@jest/globals";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { AnalysisProgress } from "../src/features/analysis/AnalysisProgress";
import { appendLogEntry, skipReason } from "../src/features/analysis/runLog";
import { PRINT_LABEL, printPage } from "../src/features/common/print";
import { ProjectResult } from "../src/features/projects/ProjectResult";
import { ReportViewer } from "../src/features/report/ReportViewer";
import { findAll, hasClass, render, text, visibleText, type El } from "./html";
import { project, report as resultReport } from "./fixtures/result";
import { report as fullReport } from "./fixtures/report";

const noop = () => undefined;
const SRC = path.join(__dirname, "../src");
const buttons = (page: El) => findAll(page, (x) => x.tag === "button").map(visibleText);

const g = globalThis as Record<string, unknown>;
const hadWindow = "window" in g;
const savedWindow = g.window;
const inBrowser = () => {
  g.window = { forge: { __webMode: true }, localStorage: { getItem: () => null, setItem: noop } };
};
afterEach(() => {
  if (hadWindow) g.window = savedWindow;
  else delete g.window;
});

// ------------------------------------------------------------------ UX-06

const SKIP = "Real-world simulations are not run in demo or offline mode (they need an AI connection).";
const LOG = [
  { timestamp: "2026-12-17T18:45:56.000Z", stage: "parse", status: "running", message: "Started Parsing" },
  { timestamp: "2026-12-17T18:45:56.000Z", stage: "parse", status: "completed", message: "Parsed idea loaded from storage." },
  { timestamp: "2026-12-17T18:45:57.000Z", stage: "realworld", status: "skipped", message: SKIP },
];

describe("UX-06: the live activity log shows each line once", () => {
  it("does not add a line it already has", () => {
    let log: typeof LOG = [];
    // The saved job's lines first, then the same lines again as live events.
    for (const entry of [...LOG, ...LOG]) log = appendLogEntry(log, entry);
    expect(log).toEqual(LOG);
  });
  it("keeps two different lines with the same text at different times", () => {
    const again = { ...LOG[0]!, timestamp: "2026-12-17T18:50:00.000Z" };
    expect(appendLogEntry(LOG, again)).toEqual([...LOG, again]);
  });
  it("adds live lines through appendLogEntry on the progress page", () => {
    const source = fs.readFileSync(path.join(SRC, "features/analysis/AnalysisProgress.tsx"), "utf8");
    expect(source).toMatch(/setLogEntries\(\(prev\) => appendLogEntry\(prev, nextLog\)\)/);
    expect(source).not.toMatch(/setLogEntries\(\(prev\) => \[\.\.\.prev, nextLog\]\)/);
  });
});

// ------------------------------------------------------------------ UX-08

describe("UX-08: a skipped step says why", () => {
  it("finds the reason in the log", () => {
    expect(skipReason(LOG, "realworld")).toBe(SKIP);
    expect(skipReason(LOG, "parse")).toBeUndefined();
  });
  it("shows the reason under the skipped step", () => {
    const STEPS = ["parse", "evidence", "technical", "novelty", "modelling", "realworld", "scoring", "review", "prototype", "cad", "simulation"];
    const page = render(
      React.createElement(AnalysisProgress as React.FC<React.ComponentProps<typeof AnalysisProgress>>, {
        projectId: "p-planter",
        projectName: "Self-watering planter",
        onBack: noop,
        onComplete: noop,
        onViewResult: noop,
        onEditIdea: noop,
        onOpenSettings: noop,
        initialRun: {
          jobStatus: "completed",
          stageStates: Object.fromEntries(STEPS.map((id) => [id, id === "realworld" ? "skipped" : "completed"])),
          logEntries: LOG,
          startedAt: 0,
          now: 60_000,
        },
      }),
    );
    const step = findAll(page, (x) => x.tag === "li" && hasClass(x, "run__stage--skipped"))[0]!;
    expect(text(step)).toContain("Real-world simulations");
    expect(text(step)).toContain("Skipped");
    expect(text(step)).toContain("not run in demo or offline mode (they need an AI connection)");
  });
});

// ------------------------------------------------------------------ result page

const result = (payload: Record<string, unknown> = {}) =>
  render(
    <ProjectResult
      project={project}
      onBack={noop}
      onEditIdea={noop}
      onRunAgain={noop}
      onRunScenarios={noop}
      onOpenReport={noop}
      onOpenWorkshop={noop}
      onOpenSettings={noop}
      initialReport={{ ...resultReport, payload: { ...resultReport.payload, ...payload } } as never}
    />,
  );

describe("UX-10: demo targets are called samples", () => {
  it("never says the idea does not give a number in demo mode", () => {
    const all = text(result({ analysisMode: "demo" }));
    expect(all).not.toContain("does not give one");
    expect(all).not.toContain("threshold the app chose");
    expect(all).toContain("sample targets from demo mode, not taken from your description");
  });
  it("still names the assumed targets for a real analysis", () => {
    const all = text(result());
    expect(all).toContain("1 of 3 targets use a threshold the app chose");
  });
});

describe("UX-18: the readiness level says what the scale means", () => {
  it("explains levels 1 to 9 next to the level", () => {
    const all = visibleText(result());
    expect(all).toContain("Level 4 of 9");
    expect(all).toContain("The scale runs from 1 (an idea on paper) to 9 (proven in real use).");
  });
});

describe("UX-20 and UX-21: Export PDF prints in the browser", () => {
  it("the result offers Print / Save as PDF in the browser", () => {
    inBrowser();
    const labels = buttons(result());
    expect(labels).toContain(PRINT_LABEL);
    expect(labels).not.toContain("Export PDF");
  });
  it("the result keeps Export PDF in the desktop app", () => {
    expect(buttons(result())).toContain("Export PDF");
  });
  it("the report offers Print / Save as PDF in the browser", () => {
    inBrowser();
    const page = render(<ReportViewer projectId={fullReport.projectId} initialReport={fullReport} onBack={noop} />);
    expect(buttons(page)).toContain(PRINT_LABEL);
    expect(buttons(page)).not.toContain("Export PDF");
  });
  it("opens every fold while the print window is up, then closes them again", () => {
    const folds = [{ open: false }, { open: true }, { open: false }];
    let openWhilePrinting: boolean[] = [];
    let afterPrint: (() => void) | undefined;
    const root = { querySelectorAll: () => folds } as unknown as ParentNode;
    printPage(root, {
      print: () => {
        openWhilePrinting = folds.map((f) => f.open);
      },
      addEventListener: (type, f) => {
        if (type === "afterprint") afterPrint = f;
      },
      removeEventListener: noop,
    });
    expect(openWhilePrinting).toEqual([true, true, true]);
    afterPrint?.();
    expect(folds.map((f) => f.open)).toEqual([false, true, false]);
  });
  it("prints the page without the app around it", () => {
    const css = fs.readFileSync(path.join(SRC, "design/theme.css"), "utf8");
    const print = css.match(/@media print \{([\s\S]*?)\n\}/g)?.join("\n") ?? "";
    for (const selector of [".sidebar", ".toaster", ".back-link", ".result__actions"]) expect(print).toContain(selector);
    expect(print).toMatch(/\.shell__main[^{]*\{[^}]*overflow: visible/);
  });
});

describe("UX-24: the Exports tab", () => {
  const exportsTab = () => {
    const page = render(<ReportViewer projectId={fullReport.projectId} initialReport={fullReport} onBack={noop} initialTab="bundles" />);
    return findAll(page, (x) => hasClass(x, "report__panel--summary")).find((p) => text(p).includes("Export bundles"))!;
  };
  it("offers a way to the bundle control when there is no bundle yet", () => {
    // The report keeps one control per export (exportAndNav: each handler
    // wired once), and that control sits under More exports, which the
    // highlights view hides; so the tab has a button that shows it.
    const panel = exportsTab();
    expect(visibleText(panel)).toContain("No bundles exported yet. The bundle options are under More exports, at the top of the report.");
    expect(buttons(panel)).toContain("Show bundle options");
  });
  it("says in the browser that bundles need the desktop app, and what to use instead", () => {
    inBrowser();
    const panel = exportsTab();
    // A bundle holds PDFs made by the desktop app's PDF engine; the browser
    // build cannot make one, so the tab does not send the user to a control
    // that fails there.
    expect(visibleText(panel)).toContain(
      "Bundles hold PDFs, which only the desktop app can make. In the browser, use Print / Save as PDF or Data (JSON) at the top of the report.",
    );
    expect(buttons(panel)).not.toContain("Show bundle options");
  });
  it("hides Choose export folder in the browser", () => {
    inBrowser();
    const page = render(<ReportViewer projectId={fullReport.projectId} initialReport={fullReport} onBack={noop} />);
    expect(buttons(page)).not.toContain("Choose export folder");
  });
  it("keeps Choose export folder in the desktop app", () => {
    const page = render(<ReportViewer projectId={fullReport.projectId} initialReport={fullReport} onBack={noop} />);
    expect(buttons(page)).toContain("Choose export folder");
  });
});

describe("UX-21: the report's PDF error says what to do", () => {
  it("names a way forward instead of only 'Unable to export PDF.'", () => {
    const source = fs.readFileSync(path.join(SRC, "features/report/ReportViewer.tsx"), "utf8");
    const handler = source.match(/const handleExportPdf = async \(\) => \{[\s\S]*?\n  \};/)?.[0] ?? "";
    expect(handler).not.toContain('notify("Unable to export PDF.")');
    expect(handler).toContain(
      "Couldn't create the PDF. Try again; to keep the result meanwhile, use Data (JSON), next to Export PDF at the top of the report.",
    );
  });
});
