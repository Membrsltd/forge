// Export and sidebar navigation clarity: the sidebar marks where you are in
// plain words, the report has one place to export, the per-run exports say
// what they export, long text sits in the shared Details, and spacing and
// type come from the design tokens. Every export and nav action still works.
import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import type { Project, ProjectSummary } from "../src/App";
import { JobExport } from "../src/features/projects/JobExport";
import { JobExportPdf } from "../src/features/projects/JobExportPdf";
import { ReportViewer } from "../src/features/report/ReportViewer";
import { Sidebar } from "../src/features/shell/Sidebar";
import type { ConnectionState } from "../src/lib/connection";
import { findAll, hasClass, kids, render, text, visibleText, words, type El } from "./html";
import { report } from "./fixtures/report";

const SRC = join(__dirname, "..", "src");
const read = (file: string) => readFileSync(join(SRC, file), "utf8");
const noop = () => undefined;

// ------------------------------------------------------------ sidebar

const projects: Project[] = [
  { id: "p1", name: "Self-watering planter", createdAt: "2026-12-01T09:00:00.000Z", updatedAt: "2026-12-10T14:32:00.000Z", draftUpdatedAt: "2026-12-10T14:00:00.000Z", lastRunAt: "2026-12-10T14:30:00.000Z" },
  { id: "p2", name: "Bike indicator gloves", createdAt: "2026-12-02T09:00:00.000Z", updatedAt: "2026-12-11T14:32:00.000Z", draftUpdatedAt: null, lastRunAt: null },
];
const summaries = {
  p1: { verdict: { tone: "hold", label: "Hold" } },
} as unknown as Record<string, ProjectSummary>;
const READY: ConnectionState = { kind: "ready", label: "OpenAI connected", detail: "Analyses use your OpenAI API key.", provider: "openai" };

type SidebarProps = React.ComponentProps<typeof Sidebar>;
const sidebarProps = (over: Partial<SidebarProps> = {}): SidebarProps => ({
  projects,
  summaries,
  runningProjectIds: [],
  loading: false,
  activeProjectId: null,
  view: "home",
  connection: READY,
  onHome: noop,
  onOpenProject: noop,
  onOpenSettings: noop,
  ...over,
});
const sidebar = (over: Partial<SidebarProps> = {}) => render(<Sidebar {...sidebarProps(over)} />);
const current = (root: El) => findAll(root, (x) => x.attrs["aria-current"] === "page");

const PROJECT_VIEWS: [string, string][] = [
  ["brief", "Idea brief"],
  ["details", "Result"],
  ["workshop", "Workshop"],
  ["progress", "Check in progress"],
  ["report", "Full report"],
];

describe("sidebar: the current section is marked", () => {
  it("marks New idea on the home page", () => {
    const marked = current(sidebar({ view: "home" }));
    expect(marked.map((x) => visibleText(x))).toEqual(["New idea"]);
  });

  it("marks Settings on the settings page", () => {
    expect(current(sidebar({ view: "settings" })).map((x) => visibleText(x))).toEqual(["Settings"]);
  });

  it("marks the AI connection while setting it up", () => {
    const marked = current(sidebar({ view: "setup" }));
    expect(marked).toHaveLength(1);
    expect(hasClass(marked[0]!, "sidebar__status")).toBe(true);
  });

  it.each(PROJECT_VIEWS)("on the %s page, marks only the open idea and names the page", (view, where) => {
    const page = sidebar({ view, activeProjectId: "p1" });
    const marked = current(page);
    expect(marked).toHaveLength(1);
    expect(visibleText(marked[0]!)).toContain("Self-watering planter");
    const [here] = findAll(marked[0]!, (x) => hasClass(x, "sidebar__project-where"));
    expect(here && text(here)).toBe(where);
    // The other idea does not say where you are.
    expect(findAll(page, (x) => hasClass(x, "sidebar__project-where"))).toHaveLength(1);
  });
});

describe("sidebar: plain labels", () => {
  const CONNECTIONS: ConnectionState[] = [
    READY,
    { kind: "none", label: "API key needed", detail: "OpenAI is selected but no API key is saved.", provider: "openai" },
    { kind: "none", label: "API key needed", detail: "Anthropic is selected but no API key is saved.", provider: "anthropic" },
    { kind: "none", label: "Sign-in needed", detail: "ChatGPT sign-in is selected but not connected yet.", provider: "codex" },
    { kind: "demo", label: "Demo mode", detail: "Analyses use built-in sample results." },
  ];

  it.each(CONNECTIONS.map((c) => [c.label, c] as const))("shows no technical words for %s", (_label, connection) => {
    const shown = visibleText(sidebar({ connection }));
    expect(shown).not.toMatch(/\b(API|LLM|provider|OAuth|mock)\b/);
  });

  it("says a key is needed in plain words, with the detail in the tooltip", () => {
    const page = sidebar({ connection: CONNECTIONS[1]! });
    const [status] = findAll(page, (x) => hasClass(x, "sidebar__status"));
    expect(visibleText(status!)).toContain("Key needed");
    expect(status!.attrs.title).toBe("OpenAI is selected but no API key is saved.");
  });
});

/** The elements Sidebar returns, without rendering, so their handlers can be called. */
type Node = React.ReactElement<{ children?: React.ReactNode; onClick?: () => void; className?: string }>;
const elements = (node: React.ReactNode): Node[] => {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!React.isValidElement(node)) return [];
  const el = node as Node;
  return [el, ...elements(el.props.children)];
};
const label = (node: React.ReactNode): string => {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(label).join("");
  if (React.isValidElement(node)) return label((node as Node).props.children);
  return "";
};

describe("sidebar: every nav action still works", () => {
  it("wires New idea, each idea, the AI connection and Settings", () => {
    const calls: string[] = [];
    const tree = (Sidebar as (p: SidebarProps) => React.ReactElement)(
      sidebarProps({
        view: "workshop",
        activeProjectId: "p1",
        onHome: () => calls.push("home"),
        onOpenProject: (p) => calls.push(`open:${p.id}`),
        onOpenSettings: (s) => calls.push(`settings:${s ?? ""}`),
      }),
    );
    const buttons = elements(tree).filter((e) => e.type === "button");
    const click = (match: RegExp) => {
      const button = buttons.find((b) => match.test(label(b.props.children)));
      expect(button).toBeDefined();
      button!.props.onClick!();
    };
    click(/^Forge$/);
    click(/New idea/);
    click(/Self-watering planter/);
    click(/Bike indicator gloves/);
    click(/AI connection/);
    click(/^Settings$/);
    expect(calls).toEqual(["home", "home", "open:p1", "open:p2", "settings:ai", "settings:ai"]);
  });
});

describe("sidebar: spacing and type from the design tokens", () => {
  it("uses tokens for every gap, padding, margin and font size", () => {
    const css = read("design/theme.css");
    const start = css.indexOf("/* ---------------------------------------------------------------- Sidebar */");
    const end = css.indexOf("/* ---------------------------------------------------------------- Buttons */");
    const block = css.slice(start, end);
    expect(block.length).toBeGreaterThan(500);
    const raw = [...block.matchAll(/(?:^|[;{\s])((?:gap|padding(?:-\w+)?|margin(?:-\w+)?|font-size)\s*:\s*([^;}]+))/g)]
      .map((m) => m[1]!.trim())
      .filter((decl) => /(?<![\w-])\d*\.?\d+(px|rem|em)\b/.test(decl));
    expect(raw).toEqual([]);
  });
});

// ------------------------------------------------------------ report exports

const page = render(<ReportViewer projectId={report.projectId} initialReport={report} onBack={noop} />);
const fold = (root: El, name: string) =>
  findAll(root, (x) => x.tag === "details" && hasClass(x, "fold")).find((d) =>
    findAll(d, (x) => hasClass(x, "fold__label")).some((l) => text(l) === name),
  );
const EXPORT_LABELS = [
  "Export PDF",
  "Data (JSON)",
  "Choose export folder",
  "Executive PDF",
  "Executive brief with images (zip)",
  "Pitch pack",
  "Compliance pack",
  "Supplier quote pack",
  "Export bundle",
];

describe("report: one place to export", () => {
  const [group] = findAll(page, (x) => hasClass(x, "report__export"));

  it("puts every export in one labelled group, straight after the summary card", () => {
    expect(group).toBeDefined();
    expect(group!.attrs.role).toBe("group");
    expect(group!.attrs["aria-label"]).toBe("Export");
    // The summary card stays first after the heading (reportTabs and
    // ReportViewer tests); the export group comes right after it.
    const blocks = kids(findAll(page, (x) => hasClass(x, "report"))[0]!);
    const card = blocks.findIndex((b) => hasClass(b, "summary-card"));
    expect(blocks[card + 1]).toBe(group);
    expect(findAll(group!, (x) => x.tag === "button").map(text)).toEqual(EXPORT_LABELS);
  });

  it("leaves no export button outside it", () => {
    const outside = findAll(page, (x) => x.tag === "button" && EXPORT_LABELS.includes(text(x))).filter(
      (b) => findAll(group!, (x) => x === b).length === 0,
    );
    expect(outside.map(text)).toEqual([]);
  });

  it("keeps Export PDF as the one obvious action, with the rest in a closed More exports", () => {
    const pdf = findAll(group!, (x) => x.tag === "button" && text(x) === "Export PDF")[0]!;
    expect(hasClass(pdf, "primary")).toBe(true);
    const more = fold(group!, "More exports");
    expect(more).toBeDefined();
    expect(more!.attrs.open).toBeUndefined();
    expect(findAll(more!, (x) => x.tag === "button").map(text)).toEqual(EXPORT_LABELS.slice(3));
    // Still hidden while showing highlights, as before.
    expect(hasClass(more!, "report__advanced-action")).toBe(true);
    expect(words(visibleText(group!))).toBeLessThanOrEqual(14);
  });

  it("names the packs plainly, with the technical names in tooltips", () => {
    const named = (name: string) => findAll(group!, (x) => x.tag === "button" && text(x) === name)[0];
    expect(named("Supplier quote pack")!.attrs.title).toMatch(/RFQ/);
    expect(named("Executive brief with images (zip)")!.attrs.title).toMatch(/reel/i);
    expect(visibleText(group!)).not.toMatch(/\bRFQ\b|\breel\b/i);
    const hint = findAll(fold(group!, "More exports")!, (x) => hasClass(x, "fold__hint"))[0];
    expect(hint && text(hint)).not.toMatch(/\bRFQ\b/);
  });

  it("keeps the listen and pin tools in their own fold", () => {
    const listen = fold(page, "Listen and pin");
    expect(listen).toBeDefined();
    expect(listen!.attrs.open).toBeUndefined();
    expect(findAll(listen!, (x) => x.tag === "button").map(text)).toEqual(["Voice summary", "Pin summary to corner"]);
    expect(fold(page, "More exports and tools")).toBeUndefined();
  });

  it("words the export messages plainly", () => {
    const source = read("features/report/ReportViewer.tsx");
    for (const old of ["RFQ pack export unavailable.", "RFQ pack exported:", "Unable to export RFQ pack.", "Executive reel saved to:", "Unable to export executive reel."]) {
      expect(source).not.toContain(old);
    }
    for (const plain of [
      "Supplier quote pack export isn't available.",
      "Supplier quote pack saved: ",
      "Couldn't save the supplier quote pack.",
      "Executive brief saved to: ",
      "Couldn't save the executive brief.",
    ]) {
      expect(source).toContain(plain);
    }
  });

  it("still wires every export to its handler", () => {
    const source = read("features/report/ReportViewer.tsx");
    for (const handler of [
      "handleExportPdf", "handlePickDestination", "handleExportExecutivePdf", "handleExportExecutiveReel",
      "handleExportPitchPack", "handleExportCompliancePack", "handleExportRfqPack", "handleExportBundle",
      "handleVoiceSummary",
    ]) {
      expect(source.match(new RegExp(`onClick=\\{${handler}\\}`, "g"))?.length).toBe(1);
    }
  });

  it("styles the export group with the design tokens only", () => {
    const css = read("features/report/report-viewer.css");
    const start = css.indexOf("/* One place to export */");
    expect(start).toBeGreaterThanOrEqual(0);
    const block = css.slice(start, css.indexOf("/* End: one place to export */"));
    expect(block.match(/(?<![\w-])\d*\.?\d+(px|rem|em)\b/g) ?? []).toEqual([]);
    expect(block).toMatch(/var\(--space-/);
  });
});

// ------------------------------------------------------------ run history exports

const job = {
  id: "job-1",
  projectId: "p1",
  status: "completed",
  createdAt: "2026-12-10T14:00:00.000Z",
  updatedAt: "2026-12-10T14:30:00.000Z",
  logs: [],
} as unknown as React.ComponentProps<typeof JobExport>["job"];

describe("run history: the per-run exports say what they export", () => {
  it("labels them as this run's PDF, Markdown and data", () => {
    const pdf = render(<JobExportPdf jobId="job-1" job={job as React.ComponentProps<typeof JobExportPdf>["job"]} />);
    const others = render(<JobExport job={job} />);
    const label = (b: El) => text(findAll(b, (x) => hasClass(x, "export-choice__label"))[0] ?? b);
    expect(findAll(pdf, (x) => x.tag === "button").map(label)).toEqual(["Run log (PDF)"]);
    expect(findAll(others, (x) => x.tag === "button").map(label)).toEqual(["Run log (Markdown)", "Run data (JSON)"]);
  });

  it("groups them under 'Export this run' in the run history", () => {
    const source = read("features/projects/workshop/RunHistoryPanel.tsx");
    expect(source).toMatch(/role="group" aria-label="Export this run"/);
    expect(source).toMatch(/Export this run[\s\S]*<JobExportPdf[\s\S]*<JobExport\b/);
  });
});
