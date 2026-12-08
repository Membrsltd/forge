import { buildDecision, buildScorecard, mergeRisks } from "../pipeline.js";

const agentScores = (overallish: number) => ({
  overall: overallish,
  technicalPlausibility: overallish,
  noveltyRisk: overallish,
  complexity: overallish,
  costRealism: overallish,
  assumptionImpact: overallish,
  rationale: { overall: "Because." },
});

const sim = (extra: Record<string, unknown>) =>
  ({ summary: "s", findings: [], confidence: 0, ...extra }) as never;

const decide = (score: number, simulation: ReturnType<typeof sim> | null) => {
  const scorecard = buildScorecard(null, [], simulation, agentScores(score));
  return { scorecard, decision: buildDecision(scorecard, simulation, [], ["step"]) };
};

describe("verdict rules", () => {
  it("follows the published score bands when no scenario check ran", () => {
    expect(decide(85, null).decision.verdict).toBe("Go");
    expect(decide(78, null).decision.verdict).toBe("Go");
    expect(decide(77, null).decision.verdict).toBe("Hold");
    expect(decide(55, null).decision.verdict).toBe("Hold");
    expect(decide(54, null).decision.verdict).toBe("No-go");
  });

  it("ignores a scenario check that did not run", () => {
    const notRun = sim({ engine: "disabled", confidence: 0 });
    const { scorecard, decision } = decide(85, notRun);
    expect(decision.verdict).toBe("Go");
    expect(decision.confidence).toBe(scorecard.overall);
    expect(scorecard.rationale?.overall).toBe("Because.");
  });

  it("keeps a high score at Hold, with a reason, when the scenario check is weak", () => {
    const { decision } = decide(90, sim({ engine: "openai", confidence: 40, success: true }));
    expect(decision.verdict).toBe("Hold");
    expect(decision.note).toMatch(/scenario check/i);
  });

  it("never turns a Hold-band score into No-go because of the scenario check", () => {
    const { scorecard, decision } = decide(66, sim({ engine: "openai", confidence: 45, success: false }));
    expect(scorecard.overall).toBeGreaterThanOrEqual(55);
    expect(decision.verdict).toBe("Hold");
  });
});

describe("mergeRisks", () => {
  it("joins both lists without repeating a risk", () => {
    expect(mergeRisks(["Leaks", "Cost"], ["cost ", "Battery"])).toEqual(["Leaks", "Cost", "Battery"]);
  });
});
