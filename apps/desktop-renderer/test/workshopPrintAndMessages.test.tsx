// Gaps from the review of 9835623:
// - the workshop's Export PDF prints in the browser, through the same helper
//   as the result and the report, and reads "Print / Save as PDF";
// - three browser messages name the buttons the browser really has;
// - UX-09 links the screenshot that shows the top numbers;
// - no after screenshot still shows the old "threshold the app chose" text
//   or the "Unable to export PDF." message.
import { afterEach, describe, expect, it } from "@jest/globals";
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { PRINT_LABEL } from "../src/features/common/print";
import {
  ProjectDetails,
  type WorkshopJob,
  type WorkshopParsedIdea,
  type WorkshopProject,
  type WorkshopReport,
} from "../src/features/projects/ProjectDetails";
import { RunHistoryPanel, type RunHistoryPanelProps } from "../src/features/projects/workshop/RunHistoryPanel";
import { BROWSER_BUNDLE_MESSAGE, bundleFailureMessage } from "../src/features/report/exportMessages";
import { findAll, render, text, visibleText, type El } from "./html";
import { report as fixtureReport } from "./fixtures/report";

const ROOT = path.join(__dirname, "../../..");
const SRC = path.join(__dirname, "../src");
const AFTER = path.join(ROOT, "docs/ux-review/after");
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf8");
const noop = () => undefined;
const asyncNoop = async () => undefined;
const buttons = (root: El) => findAll(root, (x) => x.tag === "button").map((b) => text(b).trim());

const g = globalThis as { window?: unknown };
const hadWindow = "window" in g;
const savedWindow = g.window;
const inBrowser = () => {
  g.window = { forge: { __webMode: true }, localStorage: { getItem: () => null, setItem: noop } };
};
afterEach(() => {
  if (hadWindow) g.window = savedWindow;
  else delete g.window;
});

// ------------------------------------------------- workshop Export PDF

const project: WorkshopProject = {
  id: fixtureReport.projectId,
  name: "Self-watering planter",
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-10T14:32:00.000Z",
  draftUpdatedAt: null,
  lastRunAt: "2026-12-10T14:30:00.000Z",
};
const parsedIdea: WorkshopParsedIdea = {
  title: "Self-watering planter",
  summary: "A planter that waters herbs from a reservoir.",
  constraints: [],
  assumptions: [],
  targetUsers: [],
  environment: [],
  risks: [],
  updatedAt: "2026-12-10T14:20:00.000Z",
};
const jobs: WorkshopJob[] = [
  { id: "job-2", projectId: project.id, status: "completed", startedAt: "2026-12-10T14:25:00.000Z", endedAt: "2026-12-10T14:30:00.000Z" },
];
const reportsGroup = () => {
  const page = render(
    <ProjectDetails
      project={project}
      onBack={noop}
      onOpenWizard={noop}
      onRunAnalysis={noop}
      onRunSimulation={noop}
      onViewReport={noop}
      onProjectUpdated={noop}
      initialData={{ report: fixtureReport as unknown as WorkshopReport, parsedIdea, jobs, evidence: [] }}
    />,
  );
  const group = findAll(page, (x) => x.attrs["aria-labelledby"] === "workshop-exports-reports")[0];
  expect(group).toBeDefined();
  return group!;
};

describe("workshop: Export PDF in the browser", () => {
  it("reads Print / Save as PDF in the browser", () => {
    inBrowser();
    const labels = buttons(reportsGroup());
    expect(labels).toContain(PRINT_LABEL);
    expect(labels).not.toContain("Export PDF");
  });

  it("keeps Export PDF in the desktop app", () => {
    const labels = buttons(reportsGroup());
    expect(labels).toContain("Export PDF");
    expect(labels).not.toContain(PRINT_LABEL);
  });

  it("prints through the same helper as the result and the report", () => {
    const source = read("features/projects/workshop/WorkshopPanel.tsx");
    expect(source).toMatch(/import \{[^}]*\bprintPage\b[^}]*\} from "\.\.\/\.\.\/common\/print";/);
    expect(source).toMatch(/onClick=\{\(\) => printPage\(\)\}/);
    // The desktop app still makes its PDF through the app.
    expect(source).toMatch(/onClick=\{handleQuickExport\}/);
  });
});

// ------------------------------------------------- messages name real buttons

const selectedJob = {
  id: "job-2",
  projectId: project.id,
  status: "completed",
  startedAt: "2026-12-10T14:25:00.000Z",
  endedAt: "2026-12-10T14:30:00.000Z",
  logs: [{ timestamp: "2026-12-10T14:25:01.000Z", stage: "parse", status: "completed", message: "Analysis started" }],
  stages: { parse: "completed" },
};
const runHint = () => {
  const props = {
    formatDate: (v: string | null) => v ?? "",
    formatStatus: (s: string) => s,
    handleViewLogs: asyncNoop,
    jobs,
    jobsError: null,
    jobsLoading: false,
    onViewReport: noop,
    project,
    selectedJob,
    selectedJobExplorer: null,
    setJobs: noop,
    setJobsError: noop,
    setJobsLoading: noop,
    setSelectedJob: noop,
    setSelectedJobExplorer: noop,
  } as unknown as RunHistoryPanelProps;
  const group = findAll(render(<RunHistoryPanel {...props} />), (x) => x.attrs["aria-label"] === "Export this run")[0]!;
  return visibleText(findAll(group, (x) => x.tag === "p")[0]!);
};

describe("browser messages name the buttons the browser has", () => {
  it("the run history points to Print / Save as PDF in the browser", () => {
    inBrowser();
    expect(runHint()).toContain(
      "For the verdict and findings, use Print / Save as PDF or Data (JSON) on the result page or the full report.",
    );
    expect(runHint()).not.toContain("Export PDF");
  });

  it("the run history keeps Export PDF in the desktop app", () => {
    expect(runHint()).toContain("For the verdict and findings, use Export PDF or Data (JSON) on the result page or the full report.");
  });

  it("a bundle in the browser says what to use, not 'open the full report and print it'", () => {
    // The browser adapter's own error tells someone already on the full
    // report to open the full report; the report shows its own words.
    const adapterError = new Error(
      "printToPDF is not available in the browser version: making a PDF needs the desktop app, which embeds Chromium. Open the full report and print it from your browser instead.",
    );
    expect(BROWSER_BUNDLE_MESSAGE).toBe(
      "Bundles hold PDFs, which only the desktop app can make. In the browser, use Print / Save as PDF or Data (JSON) at the top of the report.",
    );
    expect(bundleFailureMessage(adapterError, true)).toBe(BROWSER_BUNDLE_MESSAGE);
    expect(bundleFailureMessage(new Error("Disk full"), false)).toBe("Disk full");
    expect(bundleFailureMessage("odd", false)).toBe("Unable to export bundle.");
    const handler = read("features/report/ReportViewer.tsx").match(/const handleExportBundle = async \(\) => \{[\s\S]*?\n  \};/)?.[0] ?? "";
    expect(handler).toContain("setBundleMessage(bundleFailureMessage(error, isWebMode()))");
    // The Exports tab says the same sentence.
    expect(read("features/report/ReportViewer.tsx")).toContain("{BROWSER_BUNDLE_MESSAGE}");
  });

  it("the desktop PDF error names where Data (JSON) is", () => {
    const handler = read("features/report/ReportViewer.tsx").match(/const handleExportPdf = async \(\) => \{[\s\S]*?\n  \};/)?.[0] ?? "";
    expect(handler).not.toContain("under Export");
    expect(handler).toContain(
      "Couldn't create the PDF. Try again; to keep the result meanwhile, use Data (JSON), next to Export PDF at the top of the report.",
    );
  });
});

// ------------------------------------------------- UX_REVIEW.md and screenshots

const review = fs.readFileSync(path.join(ROOT, "UX_REVIEW.md"), "utf8");
const statusOf = (id: string) => {
  const line = review.split("\n").find((l) => l.startsWith(`| ${id} |`)) ?? "";
  const cells = line.split("|").map((c) => c.trim());
  return cells[cells.length - 2] ?? "";
};

describe("UX_REVIEW.md evidence", () => {
  it("UX-09 links the screenshot with the top numbers", () => {
    expect(statusOf("UX-09")).toContain("[after/05-results.png](docs/ux-review/after/05-results.png)");
  });

  it("records the workshop's PDF export as fixed, with its screenshot", () => {
    const row = review.split("\n").find((l) => /^\| UX-\d+ \| Workshop → Export PDF \|/.test(l));
    expect(row).toBeDefined();
    const status = row!.split("|").map((c) => c.trim()).slice(-2)[0]!;
    expect(status).toMatch(/^Fixed: /);
    expect(status).toContain("[after/07c-workshop-print.png](docs/ux-review/after/07c-workshop-print.png)");
  });
});

// The phrases are matched in text read from each image, so a screenshot taken
// before a fix cannot pass for one taken after it.
// "Export PDF or Data (JSON)" is the run history's desktop wording; the
// browser says "Print / Save as PDF or Data (JSON)". "48 entries" is the log
// count from before UX-06 (24 events).
const OLD_TEXT = [/threshold the app chose/i, /unable to export pdf/i, /Export PDF or Data \(JSON\)/i, /\b48 entries/i];
const shots = fs.readdirSync(AFTER).filter((f) => f.endsWith(".png"));
const flat = (s: string) => s.replace(/\s+/g, " ");
const sha = (file: string) => crypto.createHash("sha256").update(fs.readFileSync(path.join(AFTER, file))).digest("hex");
const haveOcr = ["tesseract", "convert"].every((cmd) => spawnSync("which", [cmd]).status === 0);
// Same reading as docs/ux-review/ocr-after.sh: grey, double size, so small
// messages in a corner and white text on teal buttons are read too.
const ocr = (file: string) =>
  execFileSync("bash", ["-c", 'convert "$1" -colorspace Gray -resize 200% png:- | tesseract stdin - 2>/dev/null', "_", path.join(AFTER, file)], {
    encoding: "utf8",
  });

describe("after screenshots show the fixed app", () => {
  it.each(shots)("%s has its text saved for this exact image, without the old wording", (file) => {
    const saved = path.join(AFTER, "ocr", file.replace(/\.png$/, ".txt"));
    expect(fs.existsSync(saved)).toBe(true);
    const [first, ...rest] = fs.readFileSync(saved, "utf8").split("\n");
    expect(first).toBe(`sha256 ${sha(file)}`);
    for (const old of OLD_TEXT) expect(flat(rest.join("\n"))).not.toMatch(old);
  });

  (haveOcr ? it.each(shots) : it.skip.each(shots))(
    "%s, read again now, has no old wording",
    (file) => {
      const words = flat(ocr(file));
      for (const old of OLD_TEXT) expect(words).not.toMatch(old);
    },
    60_000,
  );
});
