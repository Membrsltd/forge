// The four gaps an independent review found in the summary-first result page
// and report, each checked with the inputs that review used.
import { describe, expect, it } from "@jest/globals";
import React from "react";
import { ProjectResult, type ResultReport } from "../src/features/projects/ProjectResult";
import { CandidateTree } from "../src/features/projects/CandidateTree";
import { ReportViewer, type ReportViewerReport } from "../src/features/report/ReportViewer";
import { byClass, findAll, hasClass, render, text, visibleText, type El } from "./html";
import { explorer, project, report as result } from "./fixtures/result";
import { demoCircuitVariationReport } from "../src/features/projects/demoProject";
import * as textLib from "../src/lib/text";
import { firstSentence } from "../src/lib/text";
import { formatSubsystemLabel } from "../src/features/projects/redesignFormat";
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
// A report whose overall reason is `reason`: the field both pages read first.
const reportWithReason = (reason: string): ReportViewerReport => ({
  ...fullReport,
  payload: {
    ...fullReport.payload,
    scorecard: { ...fullReport.payload.scorecard, rationale: { ...fullReport.payload.scorecard.rationale, overall: reason } },
  },
});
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
    const r = reportWithReason(rationale);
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

describe("gap 5: the second-discipline stress test keeps what nothing could model in view", () => {
  const circuit = demoCircuitVariationReport;
  const tree = render(
    <CandidateTree
      explorer={{
        ...explorer,
        variation: { ...explorer.variation!, notModelled: [] },
        secondarySurvival: [
          { domain: "circuit", candidateId: circuit.candidateId, candidateTitle: circuit.candidateTitle, variation: circuit },
        ],
      }}
    />,
  );
  const fold = findAll(tree, (x) => x.tag === "details").find((d) => text(d).includes("Secondary discipline survival"))!;

  it("the circuit stress test has a condition nothing modelled", () => {
    expect(circuit.notModelled.length).toBeGreaterThan(0);
  });

  it("shows the not-modelled warning and each condition without opening anything", () => {
    expect(visibleText(tree)).toContain("Not modelled by anything here:");
    expect(visibleText(tree)).toContain("untested is not fine");
    for (const item of circuit.notModelled) expect(visibleText(tree)).toContain(item.label);
  });

  it("shows it once, not again inside the fold", () => {
    expect(text(tree).split("Not modelled by anything here:").length - 1).toBe(1);
  });

  it("counts it in the fold's hint", () => {
    expect(text(byClass(fold, "fold__hint")!)).toContain(`${circuit.notModelled.length} not modelled`);
  });
});

describe("gap 6: the takeaway ends at a lowercase unit, and protects the rest", () => {
  it.each<[string, string]>([
    ["It holds for 50 h. The target is 72 h.", "It holds for 50 h."],
    ["Runs at approx. 3 W. Battery life is the limit.", "Runs at approx. 3 W."],
    ["The arm reaches 2 m. The base is too light.", "The arm reaches 2 m."],
    ["Similar products sell in the U.S. market for $120. Margins look healthy.", "Similar products sell in the U.S. market for $120."],
    ["Cheap parts, i.e. hobby-grade servos, will do. Wear is the risk.", "Cheap parts, i.e. hobby-grade servos, will do."],
    ["Uses fans, pumps etc. Nothing needs custom tooling.", "Uses fans, pumps etc. Nothing needs custom tooling."],
    ["Dr. Patel's 2019 study supports it. Field data is thin.", "Dr. Patel's 2019 study supports it."],
    ["Part No. 5 is the limit. Everything else fits.", "Part No. 5 is the limit."],
    ["The pack weighs 2.5 kg and holds for 50 hours. That is short of 72.", "The pack weighs 2.5 kg and holds for 50 hours."],
  ])("%s", (input, expected) => {
    expect(firstSentence(input)).toBe(expected);
  });

  const unit = "It holds for 50 h. The target is 72 h.";
  it("on the result page", () => {
    const page = resultPage(
      withPayload({ scorecard: { ...result.payload.scorecard, rationale: { ...result.payload.scorecard.rationale, overall: unit } } }),
    );
    expect(lede(page)).toBe("It holds for 50 h.");
  });

  it("in the full report", () => {
    const r = reportWithReason(unit);
    expect(lede(render(<ReportViewer projectId={r.projectId} initialReport={r} onBack={noop} />))).toBe("It holds for 50 h.");
  });
});

describe("gap 7: the takeaway does not cut at citation abbreviations", () => {
  it.each<[string, string]>([
    ["Chen et al. (2020) reported a 48 h hold. Ours is smaller.", "Chen et al. (2020) reported a 48 h hold."],
    ["Smith et al. 2021 measured the same loss. It matches ours.", "Smith et al. 2021 measured the same loss."],
    ["The loss follows eq. 3 in the datasheet. It is small.", "The loss follows eq. 3 in the datasheet."],
    ["See ref. 12 for the method. It is standard.", "See ref. 12 for the method."],
    ["The rule is in sec. 4 of the standard. We meet it.", "The rule is in sec. 4 of the standard."],
    ["It is printed in vol. 2 of the handbook. Nothing else covers it.", "It is printed in vol. 2 of the handbook."],
    ["The derivation is on pp. 40–45 of the report. It holds.", "The derivation is on pp. 40–45 of the report."],
    ["The Mk. II housing fits the cells. The lid does not.", "The Mk. II housing fits the cells."],
    ["See p. 45 of the datasheet for the curve. It is flat.", "See p. 45 of the datasheet for the curve."],
    // Still protected, and still ending at a unit:
    ["Standard parts (e.g. NEMA 17 steppers) cover it. Cost is open.", "Standard parts (e.g. NEMA 17 steppers) cover it."],
    ["It costs approx. £40 per unit. That is under target.", "It costs approx. £40 per unit."],
    ["Part No. 5 is the limit. Everything else fits.", "Part No. 5 is the limit."],
    ["Similar products sell in the U.S. market for $120. Margins look healthy.", "Similar products sell in the U.S. market for $120."],
    ["The pack weighs 2.5 kg in total. That is fine.", "The pack weighs 2.5 kg in total."],
    ["It holds for 50 h. The target is 72 h.", "It holds for 50 h."],
    ["It draws 2 A. The fuse is rated 3 A.", "It draws 2 A."],
  ])("%s", (input, expected) => {
    expect(firstSentence(input)).toBe(expected);
  });
});

describe("gap 8: a closing quote or bracket after the full stop still ends the sentence", () => {
  it.each<[string, string]>([
    ['He said "ship it." Next step is a pilot run.', 'He said "ship it."'],
    ["It is “good enough.” The margin is thin.", "It is “good enough.”"],
    ["The housing is already sold (see above.) Then the cost drops.", "The housing is already sold (see above.)"],
    ["Will it hold 72 h?” The data says no.", "Will it hold 72 h?”"],
    ['The reviewer wrote "it cannot hold 72 h." The pack is too small.', 'The reviewer wrote "it cannot hold 72 h."'],
    // A quote that does not close a sentence is left alone.
    ['The "U.S." version costs more. Shipping is slower.', 'The "U.S." version costs more.'],
  ])("%s", (input, expected) => {
    expect(firstSentence(input)).toBe(expected);
  });

  const quoted = 'He said "ship it." Next step is a pilot run.';
  it("on the result page", () => {
    const page = resultPage(
      withPayload({ scorecard: { ...result.payload.scorecard, rationale: { ...result.payload.scorecard.rationale, overall: quoted } } }),
    );
    expect(lede(page)).toBe('He said "ship it."');
  });

  it("in the full report", () => {
    const r = reportWithReason(quoted);
    expect(lede(render(<ReportViewer projectId={r.projectId} initialReport={r} onBack={noop} />))).toBe('He said "ship it."');
  });
});

describe("gap 9: a lone second-discipline not-modelled note names its discipline", () => {
  const circuit = demoCircuitVariationReport;
  const tree = render(
    <CandidateTree
      explorer={{
        ...explorer,
        variation: { ...explorer.variation!, notModelled: [] },
        secondarySurvival: [
          { domain: "circuit", candidateId: circuit.candidateId, candidateTitle: circuit.candidateTitle, variation: circuit },
        ],
      }}
    />,
  );

  it("labels the note with the discipline, outside the fold", () => {
    const visible = visibleText(tree);
    const at = visible.indexOf("Not modelled by anything here:");
    expect(at).toBeGreaterThan(-1);
    expect(visible.slice(Math.max(0, at - 60), at)).toContain(`${formatSubsystemLabel("circuit")}:`);
  });
});

describe("gap 10: the takeaway ends only where a new sentence clearly starts", () => {
  it.each<[string, string]>([
    ["Figs. 2 and 3 show the loss. It is small.", "Figs. 2 and 3 show the loss."],
    ["Eqs. 3-4 hold. Fine.", "Eqs. 3-4 hold."],
    ["Refs. 5 and 6 agree. Good.", "Refs. 5 and 6 agree."],
    ["Prof. Smith measured it. It holds.", "Prof. Smith measured it."],
    ["Smith v. Jones set the rule. It applies.", "Smith v. Jones set the rule."],
    ["It holds for 50 h. The target is 72 h.", "It holds for 50 h."],
    ["It held at 40 °C. Étude data agrees.", "It held at 40 °C."],
    ["The pack is too small. Övergång to a larger cell fixes it.", "The pack is too small."],
  ])("%s", (input, expected) => {
    expect(firstSentence(input)).toBe(expected);
  });

  it("caps a long run-on with an ellipsis at a word boundary", () => {
    const long =
      "The cooler uses a phase-change pack (see the U.S. and EU suppliers listed in the plan, e.g. PCM Products and Rubitherm) " +
      "with a 10-litre chamber, a solar lid and a 12 V fan that cycles on when the chamber passes 7 °C, which keeps the vials in range for about fifty hours";
    const line = firstSentence(long);
    expect(line.endsWith("…")).toBe(true);
    expect(line.length).toBeLessThanOrEqual(180);
    expect(long.startsWith(line.slice(0, -1).trimEnd())).toBe(true);
    expect(long.charAt(line.length - 1)).toMatch(/[\s,]/);
  });
});

describe("gap 11: the offline scoring formula is not the takeaway", () => {
  const formula =
    "Weighted composite (technical 30%, novelty 25%, complexity 20%, cost 15%, assumptions 10%). Formula-based fallback — connect OpenAI API for AI-reasoned scoring.";
  const plain = (meaning: string) => new RegExp(`^A rough score from the built-in checks alone.*${meaning.toLowerCase()}`, "i");

  it("on the result page: a plain line from the verdict, with the formula kept in Details", () => {
    const page = resultPage(
      withPayload({
        analysisMode: "offline",
        scorecard: { ...result.payload.scorecard, rationale: { ...result.payload.scorecard.rationale, overall: formula } },
      }),
    );
    expect(lede(page)).not.toMatch(/Weighted composite/);
    expect(lede(page)).toMatch(plain("Promising, but resolve the open risks first"));
    expect(visibleText(summaryOf(page))).not.toMatch(/Weighted composite/);
    expect(text(summaryOf(page))).toContain(formula);
  });

  it("in the full report: the same", () => {
    const r = reportWithReason(formula);
    const page = render(<ReportViewer projectId={r.projectId} initialReport={r} onBack={noop} />);
    expect(lede(page)).not.toMatch(/Weighted composite/);
    expect(lede(page)).toMatch(/^A rough score from the built-in checks alone/);
    expect(visibleText(summaryOf(page))).not.toMatch(/Weighted composite/);
    expect(text(summaryOf(page))).toContain(formula);
  });

  it("both pages use one shared helper", () => {
    expect(typeof (textLib as Record<string, unknown>).takeaway).toBe("function");
  });
});

describe("gap 12: the report's takeaway comes from the same reason as the result page", () => {
  const formula =
    "Weighted composite (technical 30%, novelty 25%, complexity 20%, cost 15%, assumptions 10%). Formula-based fallback — connect OpenAI API for AI-reasoned scoring.";
  // What pipeline.ts buildDecision really writes into decision.rationale.
  const pipelineRationale = "Score 41/100. Scenario check not run. No sources reviewed.";
  const pipelineReport = (overallReason: string, overall: number): ReportViewerReport => ({
    ...fullReport,
    payload: {
      ...fullReport.payload,
      analysisMode: "offline",
      scorecard: {
        ...fullReport.payload.scorecard,
        overall,
        rationale: { overall: overallReason, technicalPlausibility: "Constraints: 4, risks: 3, simulation penalty: 0." },
      },
      decision: { ...fullReport.payload.decision!, verdict: overall >= 55 ? "Hold" : "No-go", rationale: pipelineRationale },
    } as ReportViewerReport["payload"],
  });

  describe("offline: the scoring formula", () => {
    const page = render(<ReportViewer projectId={fullReport.projectId} initialReport={pipelineReport(formula, 41)} onBack={noop} />);

    it("is not the takeaway, and neither is 'Score 41/100.'", () => {
      expect(lede(page)).not.toMatch(/^Score \d+\/100/);
      expect(lede(page)).not.toMatch(/Weighted composite/);
    });

    it("gives the plain line from the verdict instead", () => {
      expect(lede(page)).toMatch(/^A rough score from the built-in checks alone.*not feasible as described/i);
    });

    it("keeps the formula and the decision's own reasoning in the card's Details", () => {
      const card = summaryOf(page);
      expect(visibleText(card)).not.toMatch(/Weighted composite/);
      expect(text(card)).toContain(formula);
      expect(text(card)).toContain(pipelineRationale);
    });
  });

  it("online: the scorecard's own reason, the same takeaway the result page gives", () => {
    const reason =
      "The cooler holds 2–8 °C for about 50 hours, short of the 72 hours asked for. A larger phase-change pack would close the gap.";
    const report = render(<ReportViewer projectId={fullReport.projectId} initialReport={pipelineReport(reason, 61)} onBack={noop} />);
    const resultPageLede = lede(
      resultPage(
        withPayload({ scorecard: { ...result.payload.scorecard, rationale: { ...result.payload.scorecard.rationale, overall: reason } } }),
      ),
    );
    expect(lede(report)).toBe("The cooler holds 2–8 °C for about 50 hours, short of the 72 hours asked for.");
    expect(lede(report)).toBe(resultPageLede);
  });
});

describe("gap 13: with no overall reason, both pages fall back in the same order", () => {
  const pipelineRationale = "Score 61/100. Scenario check 74/100. 6 sources reviewed.";
  const technicalReason =
    "Every part of this design exists and has shipped in related products. The open question is the hold time.";
  const summary = "A solar-charged cooler that keeps vaccines at 2–8 °C for three days off-grid. It targets rural clinics.";
  const noOverall = { technicalPlausibility: "Constraints: 4, risks: 3, simulation penalty: 0." };

  const pages = (extra: { technical?: { rationale: string }; summary?: string }) => {
    const resultLede = lede(
      resultPage(
        withPayload({
          scorecard: { ...result.payload.scorecard, rationale: noOverall },
          decision: { ...result.payload.decision, rationale: pipelineRationale },
          technical: extra.technical ? { ...result.payload.technical!, rationale: extra.technical.rationale } : undefined,
          summary: extra.summary ?? result.payload.summary,
        }),
      ),
    );
    const r = {
      ...fullReport,
      payload: {
        ...fullReport.payload,
        ...(extra.technical ? { technical: extra.technical } : {}),
        summary: extra.summary ?? fullReport.payload.summary,
        executiveBrief: undefined,
        scorecard: { ...fullReport.payload.scorecard, rationale: noOverall },
        decision: { ...fullReport.payload.decision!, rationale: pipelineRationale },
      },
    } as ReportViewerReport;
    const reportPage = render(<ReportViewer projectId={r.projectId} initialReport={r} onBack={noop} />);
    return { resultLede, reportLede: lede(reportPage), reportCard: summaryOf(reportPage) };
  };

  it("uses the technical reason on both pages, not 'Score 61/100.'", () => {
    const { resultLede, reportLede } = pages({ technical: { rationale: technicalReason } });
    expect(resultLede).toBe("Every part of this design exists and has shipped in related products.");
    expect(reportLede).toBe(resultLede);
  });

  it("then the summary, on both pages", () => {
    const { resultLede, reportLede } = pages({ summary });
    expect(resultLede).toBe("A solar-charged cooler that keeps vaccines at 2–8 °C for three days off-grid.");
    expect(reportLede).toBe(resultLede);
  });

  it("keeps the decision's own text in the report's Details", () => {
    const { reportCard } = pages({ technical: { rationale: technicalReason } });
    expect(visibleText(reportCard)).not.toContain(pipelineRationale);
    expect(text(reportCard)).toContain(pipelineRationale);
  });

  it("is one shared helper", () => {
    expect(typeof (textLib as Record<string, unknown>).takeawayReason).toBe("function");
  });
});
