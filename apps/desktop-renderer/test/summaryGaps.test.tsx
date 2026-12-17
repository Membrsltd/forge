// The four gaps an independent review found in the summary-first result page
// and report, each checked with the inputs that review used.
import { describe, expect, it } from "@jest/globals";
import React from "react";
import { ProjectResult, type ResultReport } from "../src/features/projects/ProjectResult";
import { CandidateTree } from "../src/features/projects/CandidateTree";
import { ReportViewer, type ReportViewerReport } from "../src/features/report/ReportViewer";
import { byClass, findAll, hasClass, render, text, visibleText, type El } from "./html";
import { explorer, project, report as result } from "./fixtures/result";
import { report as fullReport } from "./fixtures/report";

const noop = () => undefined;
const resultPage = (r: ResultReport) =>
  render(
    <ProjectResult
      project={project}
      initialReport={r}
      onBack={noop}
      onEditIdea={noop}
      onRunAgain={noop}
      onRunScenarios={noop}
      onOpenReport={noop}
      onOpenWorkshop={noop}
      onOpenSettings={noop}
    />,
  );
const withPayload = (changes: Record<string, unknown>): ResultReport => ({
  ...result,
  payload: { ...result.payload, ...changes } as ResultReport["payload"],
});
const summaryOf = (page: El) => byClass(page, "summary-card")!;
const lede = (page: El) => text(byClass(summaryOf(page), "summary-card__lede")!);

// [rationale, the one-line takeaway it should give]
const TAKEAWAYS: [string, string][] = [
  [
    "Standard parts (e.g. NEMA 17 steppers and a GRBL board) cover every function. Cost is the open question.",
    "Standard parts (e.g. NEMA 17 steppers and a GRBL board) cover every function.",
  ],
  [
    "Off-the-shelf sensors, e.g. the BME280, read every value the idea needs. Calibration is the risk.",
    "Off-the-shelf sensors, e.g. the BME280, read every value the idea needs.",
  ],
  ["It costs approx. £40 per unit at 1,000 units. That is under the target.", "It costs approx. £40 per unit at 1,000 units."],
  ["Similar products sell in the U.S. market for $120. Margins look healthy.", "Similar products sell in the U.S. market for $120."],
  ["Holds 2–8 °C for ~50 h (vs. 72 h needed). The pack is too small.", "Holds 2–8 °C for ~50 h (vs. 72 h needed)."],
  ["The pack weighs 2.5 kg and holds for 50 hours. That is short of 72.", "The pack weighs 2.5 kg and holds for 50 hours."],
];

describe("gap 1: the one-line takeaway is a whole sentence", () => {
  it.each(TAKEAWAYS)("on the result page: %s", (rationale, expected) => {
    const page = resultPage(
      withPayload({ scorecard: { ...result.payload.scorecard, rationale: { ...result.payload.scorecard.rationale, overall: rationale } } }),
    );
    expect(lede(page)).toBe(expected);
  });

  it.each(TAKEAWAYS)("in the full report: %s", (rationale, expected) => {
    const r: ReportViewerReport = {
      ...fullReport,
      payload: { ...fullReport.payload, decision: { ...fullReport.payload.decision!, rationale } },
    };
    expect(lede(render(<ReportViewer projectId={r.projectId} initialReport={r} onBack={noop} />))).toBe(expected);
  });
});

describe("gap 2: a verdict that overrides the score says why, in view", () => {
  const note =
    "The mechanism cannot reach the hold-time target anywhere in its own stated ranges, so the high score elsewhere does not rescue it.";
  const page = resultPage(
    withPayload({
      decision: { ...result.payload.decision, verdict: "No-go", note },
      scorecard: { ...result.payload.scorecard, overall: 82 },
    }),
  );

  it("shows No-go beside 82/100", () => {
    expect(visibleText(summaryOf(page))).toMatch(/No-go/);
    expect(visibleText(summaryOf(page))).toMatch(/82\/100/);
  });

  it("shows the note in the summary without opening anything", () => {
    expect(visibleText(summaryOf(page))).toContain(note);
  });
});

describe("gap 3: confidence is its own fact, even with no sources checked", () => {
  const page = resultPage(
    withPayload({
      analysisMode: "offline",
      decision: { ...result.payload.decision, confidence: 0.3 },
      evidence: { count: 0, highlights: [] },
    }),
  );
  const facts = findAll(summaryOf(page), (x) => hasClass(x, "summary-card__fact")).map(visibleText);

  it("shows the confidence band as a fact", () => {
    expect(facts.find((f) => f.startsWith("Confidence"))).toMatch(/Low confidence/);
  });

  it("still offers to turn on online research", () => {
    expect(facts.find((f) => f.startsWith("Sources checked"))).toMatch(/0.*Turn on online research/);
  });
});

describe("gap 4: the stress test keeps what nothing could model in view", () => {
  const tree = render(<CandidateTree explorer={explorer} />);
  const notModelled = explorer.variation!.notModelled;

  it("the fixture has a condition nothing modelled", () => {
    expect(notModelled.length).toBeGreaterThan(0);
  });

  it("shows the not-modelled warning and each condition without opening anything", () => {
    expect(visibleText(tree)).toContain("Not modelled by anything here:");
    expect(visibleText(tree)).toContain("untested is not fine");
    for (const item of notModelled) expect(visibleText(tree)).toContain(item.label);
  });

  it("shows it once, not again inside the stress-test fold", () => {
    expect(text(tree).split("Not modelled by anything here:").length - 1).toBe(1);
  });
});
