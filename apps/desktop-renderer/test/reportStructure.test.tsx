// The full report's structure: one heading order, token-only spacing and
// type, an index inside each long tab, tabs wired to their panel, and every
// sub-score in the summary with the weakest one flagged.
import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import React from "react";
import * as Viewer from "../src/features/report/ReportViewer";
import { ReportViewer, type ReportTab, type ReportViewerReport } from "../src/features/report/ReportViewer";

// Looked up at run time so a missing export fails its own test, not the file.
const jumpToFold = (id: string, doc: Document): boolean =>
  (Viewer as unknown as { jumpToFold: (id: string, doc: Document) => boolean }).jumpToFold(id, doc);
import { findAll, hasClass, kids, render, text, visibleText, type El } from "./html";
import { nogoReport, report } from "./fixtures/report";

const TABS: ReportTab[] = ["verdict", "overview", "scorecard", "evidence", "simulation", "media", "bundles"];

// A report with every scenario and build section filled in, as a full
// simulation run produces.
const rich = {
  ...report,
  payload: {
    ...report.payload,
    simulation: {
      ...report.payload.simulation,
      recommendedPath: "Larger PCM pack with 40 mm panels",
      validationPlan: ["72 h chamber test at 43 °C"],
      parameterSweep: ["PCM mass 2–4 kg in 0.5 kg steps"],
      parameterSweepDetails: { focus: "Hold time versus pack mass", ranges: [{ name: "PCM mass", range: "2–4 kg" }] },
      testMatrix: [{ label: "43 °C, 6 openings a day", viability: 58, status: "hold", notes: "Short by 12 h" }],
      timeline: [{ label: "Thermal model run", durationMs: 4200, status: "completed" }],
      scenarioHeatmap: { rows: ["35 °C", "43 °C"], cols: ["2 kg", "3 kg"], values: [[70, 80], [50, 61]] },
      failureModes: [{ title: "Panel puncture", severity: "high", notes: "Drop test" }],
      realityGap: { score: 40, label: "Moderate", drivers: ["Lab chamber is cleaner than a clinic"] },
      materials: [{ item: "Vacuum insulated panel", quantity: "6", criticality: "high" }],
      actionPlan: ["Buy three loggers"],
      attempts: [{ label: "Larger pack", hypothesis: "More PCM", approach: "3 kg", viability: 61, blockers: ["Weight"], nextSteps: ["Test"] }],
    },
    buildPlan: ["Order panels"],
    buildTimeline: [{ label: "Mock-up complete", durationWeeks: 4, deliverable: "Mock-up" }],
    buildBudget: { currency: "GBP", low: 20000, medium: 30000, high: 45000, notes: ["Chamber hire"] },
    complianceChecklist: ["WHO PQS E004 dossier"],
    supplierScout: [{ category: "Vacuum panels", leadTimeWeeks: 6, vendors: ["Acme"] }],
    riskBurndown: [{ stage: "After chamber test", riskRemaining: 40 }],
    ipStrategy: { summary: "Narrow claims", claimThemes: ["Cassette latch"], filingPlan: ["UK first"], risks: ["Prior art"] },
    goToMarket: { positioning: "Clinics", targetSegments: ["NGO procurement"] },
    assumptionMap: [{ assumption: "43 °C peak", impact: "high", confidence: 60, evidenceIds: ["s1"] }],
  },
} as unknown as ReportViewerReport;

const REPORTS = { report, rich, nogo: nogoReport } as Record<string, ReportViewerReport>;

const view = (r: ReportViewerReport, tab: ReportTab, detail = false) =>
  render(<ReportViewer projectId={r.projectId} initialReport={r} onBack={() => undefined} initialTab={tab} initialDetail={detail} />);

const headings = (root: El) =>
  findAll(root, (x) => /^h[1-6]$/.test(x.tag)).map((h) => ({ level: Number(h.tag[1]), text: text(h) }));

const activePanel = (root: El) => {
  const panels = findAll(root, (x) => x.attrs.role === "tabpanel" && !("hidden" in x.attrs));
  expect(panels).toHaveLength(1);
  return panels[0]!;
};

/** Folds that are a section of their own: not inside another fold. */
const topFolds = (root: El): El[] =>
  kids(root).flatMap((child) => (child.tag === "details" ? [child] : topFolds(child)));
const foldLabel = (fold: El) => text(findAll(fold, (x) => hasClass(x, "fold__label"))[0]!);

describe("one heading order: h1 > h2 > h3", () => {
  for (const [name, r] of Object.entries(REPORTS)) {
    for (const tab of TABS) {
      for (const detail of [false, true]) {
        it(`${name}, ${tab} tab${detail ? ", all detail" : ""}: one h1, no skipped level, nothing below h3`, () => {
          const list = headings(view(r, tab, detail));
          expect(list[0]).toMatchObject({ level: 1 });
          expect(list.filter((h) => h.level === 1)).toHaveLength(1);
          const skips = list.filter((h, i) => i > 0 && h.level > list[i - 1]!.level + 1).map((h) => `h${h.level} ${h.text}`);
          expect(skips).toEqual([]);
          expect(list.filter((h) => h.level > 3).map((h) => `h${h.level} ${h.text}`)).toEqual([]);
        });
      }
    }
  }

  it("opens every tab panel with an h2", () => {
    for (const tab of TABS) {
      const first = findAll(activePanel(view(rich, tab, true)), (x) => /^h[1-6]$/.test(x.tag))[0];
      expect({ tab, heading: first?.tag }).toEqual({ tab, heading: "h2" });
    }
  });

  it("gives the Overview tab a heading of its own", () => {
    const panel = activePanel(view(rich, "overview"));
    expect(text(findAll(panel, (x) => x.tag === "h2")[0]!)).toBe("Overview");
  });
});

// ---------------------------------------------------------------- the CSS

const CSS_DIR = join(__dirname, "..", "src");
const reportCss = readFileSync(join(CSS_DIR, "features/report/report-viewer.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const cardCss = readFileSync(join(CSS_DIR, "features/common/summary-card.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

type Rule = { selector: string; decls: [string, string][] };
const rules = (css: string): Rule[] => {
  const out: Rule[] = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    const selector = m[1]!.trim().replace(/\s+/g, " ");
    if (selector.startsWith("@")) continue;
    const decls = m[2]!
      .split(";")
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const at = d.indexOf(":");
        return [d.slice(0, at).trim(), d.slice(at + 1).trim()] as [string, string];
      });
    out.push({ selector, decls });
  }
  return out;
};
const sizeOf = (list: Rule[], match: (selector: string) => boolean) =>
  list.filter((r) => match(r.selector)).flatMap((r) => r.decls.filter(([p]) => p === "font-size").map(([, v]) => v));

describe("heading sizes come from the type tokens", () => {
  const list = rules(reportCss);
  const cardTitle = sizeOf(rules(cardCss), (s) => s === ".summary-card__title")[0];

  it("sizes every report h2 like the summary card's h2", () => {
    expect(cardTitle).toBe("var(--type-heading-size)");
    const h2 = sizeOf(list, (s) => /(^|[\s,>])h2\b|__tool-heading|__tab-heading/.test(s));
    expect(h2.length).toBeGreaterThan(0);
    expect(new Set(h2)).toEqual(new Set([cardTitle]));
  });

  it("sizes every report h3 with the title token, one step below", () => {
    const h3 = sizeOf(list, (s) => /(^|[\s,>])h3\b|__subscores-title/.test(s));
    expect(h3.length).toBeGreaterThan(0);
    expect(new Set(h3)).toEqual(new Set(["var(--type-title-size)"]));
  });

  it("has no h4 styles left, as there are no h4s", () => {
    expect(list.filter((r) => /\bh[4-6]\b/.test(r.selector)).map((r) => r.selector)).toEqual([]);
  });
});

describe("spacing and type in report-viewer.css use the design tokens", () => {
  const PROPS = /^(gap|row-gap|column-gap|padding(-[a-z]+)?|margin(-[a-z]+)?|font-size|line-height|font-weight|letter-spacing)$/;
  // After the tokens are taken out, only keywords, zero and a sign flip remain.
  const leftover = (value: string) =>
    value
      .replace(/var\(--[a-z0-9-]+\)/g, "")
      .replace(/\b(calc|auto|inherit|normal)\b|[()*\s]|-1\b|\b0\b/g, "");

  it("has no hard-coded spacing, size, weight or tracking", () => {
    const raw = rules(reportCss).flatMap((r) =>
      r.decls.filter(([p, v]) => PROPS.test(p) && leftover(v) !== "").map(([p, v]) => `${r.selector} { ${p}: ${v} }`),
    );
    expect(raw).toEqual([]);
  });
});

// ------------------------------------------------- tabs and in-tab index

describe("tabs name the panel they control", () => {
  it("wires every tab to a tabpanel, and shows only the active one", () => {
    for (const tab of TABS) {
      const page = view(report, tab);
      const tabs = findAll(page, (x) => x.attrs.role === "tab");
      expect(tabs).toHaveLength(TABS.length);
      for (const t of tabs) {
        expect(t.attrs.id).toBeTruthy();
        const panel = findAll(page, (x) => x.attrs.id === t.attrs["aria-controls"]);
        expect(panel).toHaveLength(1);
        expect(panel[0]!.attrs.role).toBe("tabpanel");
        expect(panel[0]!.attrs["aria-labelledby"]).toBe(t.attrs.id);
        expect("hidden" in panel[0]!.attrs).toBe(t.attrs["aria-selected"] !== "true");
      }
      const selected = tabs.filter((t) => t.attrs["aria-selected"] === "true");
      expect(selected).toHaveLength(1);
      expect(activePanel(page).attrs.id).toBe(selected[0]!.attrs["aria-controls"]);
    }
  });
});

describe("a jump index in each long tab", () => {
  for (const tab of ["overview", "simulation"] as ReportTab[]) {
    for (const detail of [false, true]) {
      it(`${tab}${detail ? ", all detail" : ""}: lists every fold, in order, each linking to it`, () => {
        const panel = activePanel(view(rich, tab, detail));
        const nav = findAll(panel, (x) => x.tag === "nav" && hasClass(x, "report__index"));
        expect(nav).toHaveLength(1);
        expect(nav[0]!.attrs["aria-label"]).toBeTruthy();
        const links = findAll(nav[0]!, (x) => x.tag === "a");
        const folds = topFolds(panel);
        expect(folds.length).toBeGreaterThan(5);
        expect(links.map(text)).toEqual(folds.map(foldLabel));
        links.forEach((link, i) => {
          const id = link.attrs.href!.replace(/^#/, "");
          const target = findAll(panel, (x) => x.attrs.id === id);
          expect(target).toHaveLength(1);
          expect(findAll(target[0]!, (x) => x.tag === "details")[0]).toBe(folds[i]);
          expect(link.attrs["aria-controls"]).toBe(id);
        });
      });
    }
  }

  it("comes before the folds it lists", () => {
    const panel = activePanel(view(rich, "simulation"));
    const order = findAll(panel, (x) => x.tag === "nav" || x.tag === "details");
    expect(order[0]!.tag).toBe("nav");
  });

  it("opens the fold it jumps to, scrolls to it and moves focus there", () => {
    const calls: string[] = [];
    const summary = { focus: () => calls.push("focus") };
    const fold = { open: false, querySelector: () => summary };
    const section = {
      querySelector: (sel: string) => (sel === "details" ? fold : null),
      scrollIntoView: () => calls.push("scroll"),
    };
    const doc = { getElementById: (id: string) => (id === "report-overview-risk-signals" ? section : null) };
    expect(jumpToFold("report-overview-risk-signals", doc as never)).toBe(true);
    expect(fold.open).toBe(true);
    expect(calls).toEqual(["scroll", "focus"]);
    expect(jumpToFold("missing", doc as never)).toBe(false);
  });
});

// ------------------------------------------------- summary scorecard

describe("the summary shows every sub-score and flags the weakest", () => {
  const card = (r: ReportViewerReport) => findAll(view(r, "overview"), (x) => hasClass(x, "summary-card"))[0]!;
  const items = (r: ReportViewerReport) => findAll(card(r), (x) => hasClass(x, "report__subscore"));

  it("lists all five, on screen", () => {
    const shown = visibleText(card(report));
    for (const part of ["Buildable 72", "Original 58", "Simple to build 49", "Cost realistic 44", "Resilient 63"]) {
      expect(shown).toContain(part);
    }
    expect(items(report)).toHaveLength(5);
  });

  it("flags only the weakest, in words and not by colour alone", () => {
    const flagged = items(report).filter((x) => hasClass(x, "is-weakest"));
    expect(flagged.map(text)).toEqual(["Cost realistic 44 Weakest"]);
  });

  it("moves the flag when another score is lowest", () => {
    const r = {
      ...report,
      payload: { ...report.payload, scorecard: { ...report.payload.scorecard, complexity: 31 } },
    } as ReportViewerReport;
    expect(items(r).filter((x) => hasClass(x, "is-weakest")).map(text)).toEqual(["Simple to build 31 Weakest"]);
  });

  it("titles the list as an h3 under the summary's h2", () => {
    const list = headings(card(report));
    expect(list.map((h) => h.level)).toEqual([2, 3, 3]);
    expect(list[1]!.text).toBe("Scorecard");
  });
});

describe("the summary's first fold keeps what the card trimmed", () => {
  const fold = (r: ReportViewerReport) => {
    const card = findAll(view(r, "overview"), (x) => hasClass(x, "summary-card"))[0]!;
    return { card, fold: findAll(card, (x) => x.tag === "details")[0]! };
  };
  const fiveRisks = {
    ...report,
    payload: { ...report.payload, risks: [...report.payload.risks, "Solar panel theft at rural clinics.", "Logger battery life under a year."] },
  } as ReportViewerReport;

  it("counts every risk flagged, not just the three it lists", () => {
    expect(text(fold(report).fold)).toContain("Risks flagged: 3");
    expect(text(fold(fiveRisks).fold)).toContain("Risks flagged: 5");
  });

  it("gives the evidence credibility, whatever its tier", () => {
    expect(text(fold(report).fold)).toContain("Evidence credibility: medium (64/100)");
  });

  it("keeps both behind the fold, so the card stays short", () => {
    const { card } = fold(report);
    expect(visibleText(card)).not.toContain("Risks flagged");
    expect(visibleText(card)).not.toContain("Evidence credibility");
  });
});
