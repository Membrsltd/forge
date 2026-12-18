// Item 5: every tab of the full report opens on its short answer, with the
// long text (rationale, evidence, caveats, the executive summary and the
// scoring formula) behind the shared Details, closed by default.
import { describe, expect, it } from "@jest/globals";
import React from "react";
import { ReportViewer, type ReportTab, type ReportViewerReport } from "../src/features/report/ReportViewer";
import { findAll, hasClass, render, text, visibleText, type El } from "./html";
import { report } from "./fixtures/report";

const noop = () => undefined;
const TABS: ReportTab[] = ["verdict", "overview", "scorecard", "evidence", "simulation", "media", "bundles"];

const page = (r: ReportViewerReport, tab: ReportTab, detail = false) =>
  render(<ReportViewer projectId={r.projectId} initialReport={r} onBack={noop} initialTab={tab} initialDetail={detail} />);

/** Every element in document order. */
const flatten = (root: El): El[] => [root, ...((root.children ?? []).filter((c): c is El => typeof c !== "string").flatMap(flatten))];
const folds = (root: El) => findAll(root, (x) => x.tag === "details");
const foldLabels = (root: El) => folds(root).map((d) => text(findAll(d, (x) => hasClass(x, "fold__label"))[0]!));

/** The text is in the page, inside a closed shared Details, and nowhere on screen. */
const folded = (root: El, snippet: string) => {
  expect(text(root)).toContain(snippet);
  expect(visibleText(root)).not.toContain(snippet);
  const holder = folds(root).find((d) => text(d).includes(snippet));
  expect(holder).toBeDefined();
  expect(hasClass(holder!, "fold")).toBe(true);
  expect(holder!.attrs?.open).toBeUndefined();
};

const FORMULA =
  "Weighted composite (technical 30%, novelty 25%, complexity 20%, cost 15%, assumptions 10%). Formula-based fallback — connect OpenAI API for AI-reasoned scoring.";
const TECHNICAL_REASON = "Constraints: 4, risks: 3, simulation penalty: 0.";

// A report whose scenario tab has every block the simulation fills in, as
// the analysis writes it.
const full: ReportViewerReport = {
  ...report,
  payload: {
    ...report.payload,
    scorecard: {
      ...report.payload.scorecard,
      rationale: { overall: FORMULA, technicalPlausibility: TECHNICAL_REASON },
    },
    simulation: {
      ...report.payload.simulation!,
      findings: ["Hold time drops 20% at 48 °C ambient.", "Door openings cost about 2 hours each above six a day."],
      parameterSweep: ["Pack mass 1.5–3 kg", "Ambient 25–48 °C"],
      testMatrix: [
        { label: "43 °C, 6 openings", viability: 62, status: "hold", notes: "Hold time 58 h, short of 72 h." },
        { label: "32 °C, 4 openings", viability: 81, status: "pass", notes: "Hold time 74 h." },
      ],
      timeline: [{ label: "Thermal sweep", durationMs: 4200, status: "completed", notes: "32 runs." }],
      scenarioHeatmap: { rows: ["25 °C", "43 °C"], cols: ["2 openings", "6 openings"], values: [[90, 80], [70, 55]] },
      failureModes: [{ title: "Panel puncture", severity: "high", notes: "A dropped carrier loses most of its insulation." }],
      realityGap: { score: 41, label: "Model untested against a bench rig", drivers: ["No measured panel conductivity"] },
      actionPlan: ["Build one carrier and log a 72-hour hold at 43 °C."],
      materials: [{ item: "Vacuum insulated panel", quantity: "6", notes: "10 mm, cut to size", criticality: "high" }],
      validationPlan: ["Bench test at 43 °C with six openings a day."],
      attempts: [
        {
          label: "Larger pack",
          hypothesis: "30% more PCM reaches 72 h.",
          approach: "Scale the pack and rerun the sweep.",
          viability: 66,
          blockers: ["Weight goes over 8 kg."],
          nextSteps: ["Try a denser PCM."],
        },
      ],
    },
  },
};

describe("every tab opens on the summary", () => {
  for (const detail of [false, true])
    for (const tab of TABS)
      it(`${tab}${detail ? ", all detail" : ""}: the summary card comes before any other Details`, () => {
        const root = page(full, tab, detail);
        const all = flatten(root);
        const card = all.findIndex((x) => hasClass(x, "summary-card"));
        expect(card).toBeGreaterThan(-1);
        const inCard = new Set(flatten(all[card]!));
        const firstOutsideCard = all.findIndex((x) => x.tag === "details" && !inCard.has(x));
        expect(firstOutsideCard).toBeGreaterThan(card);
      });
});

describe("verdict tab: the numbers stay, the long text folds", () => {
  for (const detail of [false, true]) {
    const root = page(full, "verdict", detail);
    const r = full.payload;

    it(`keeps the verdict and its numbers on screen${detail ? " (all detail)" : ""}`, () => {
      expect(visibleText(root)).toContain("One-page verdict");
      expect(visibleText(root)).toMatch(/Overall 61 \/100/);
      expect(visibleText(root)).toMatch(/GBP 40,000 – 65,000/);
    });

    it(`folds the summary, risks, gate notes and scenario prose${detail ? " (all detail)" : ""}`, () => {
      folded(root, r.summary.split(".")[0]!);
      folded(root, r.risks[0]!);
      folded(root, "Panels lose insulation after drops in the field");
      folded(root, "Best case 61 h against 72 h.");
    });
  }
});

describe("scorecard tab: every score shows, the reasons and the formula fold", () => {
  for (const detail of [false, true]) {
    const root = page(full, "scorecard", detail);
    it(`numbers on screen${detail ? " (all detail)" : ""}`, () => {
      expect(visibleText(root)).toMatch(/Overall 61\/100/);
      expect(visibleText(root)).toMatch(/Technical Plausibility 72\/100/);
    });
    it(`scoring formula and score reasons in a closed Details${detail ? " (all detail)" : ""}`, () => {
      folded(root, FORMULA);
      folded(root, TECHNICAL_REASON);
    });
  }
});

describe("evidence tab: sources listed, what they say folded", () => {
  for (const detail of [false, true]) {
    const root = page(full, "evidence", detail);
    it(`titles and links on screen, snippets folded${detail ? " (all detail)" : ""}`, () => {
      for (const hit of full.payload.evidence.highlights.slice(0, 2)) {
        expect(visibleText(root)).toContain(hit.title);
        folded(root, hit.snippet!);
      }
      expect(findAll(root, (x) => x.tag === "a" && x.attrs?.href === full.payload.evidence.highlights[0]!.url).length).toBe(1);
    });
  }
});

describe("scenarios tab: the summary shows, every block folds", () => {
  const BLOCKS = [
    "Findings",
    "Parameter sweep",
    "Test matrix",
    "Simulation timeline",
    "Scenario heatmap",
    "Failure modes",
    "Reality gap",
    "Action plan",
    "Material plan (BOM)",
    "Validation plan",
    "Simulation attempts",
  ];
  for (const detail of [false, true]) {
    const root = page(full, "simulation", detail);
    it(`summary and confidence on screen${detail ? " (all detail)" : ""}`, () => {
      expect(visibleText(root)).toContain("Thermal hold time across ambient and door-opening scenarios.");
      expect(visibleText(root)).toContain("Confidence: 58/100");
    });
    it(`each block is a closed Details with a hint${detail ? " (all detail)" : ""}`, () => {
      const labels = foldLabels(root);
      for (const block of BLOCKS) expect(labels).toContain(block);
      folded(root, "Door openings cost about 2 hours each above six a day.");
      folded(root, "A dropped carrier loses most of its insulation.");
      folded(root, "Model untested against a bench rig");
      folded(root, "Scale the pack and rerun the sweep.");
    });
  }
});
