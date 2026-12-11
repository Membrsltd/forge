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

describe("verdict answers to the measured diagnosis", () => {
  const diag = (kind: "reachable" | "over_constrained" | "mechanism_fails", extra: Record<string, unknown> = {}) =>
    ({
      kind,
      allPassBase: 0,
      allPassCeiling: kind === "reachable" ? 100 : 0,
      blocking: [{ label: "limit of detection", target: 10, op: "<=" as const, bestCase: 56000, shortBy: 5600 }],
      ...extra,
    });

  const decideWith = (score: number, d: ReturnType<typeof diag> | null) => {
    const scorecard = buildScorecard(null, [], null, agentScores(score));
    return buildDecision(scorecard, null, [], ["step"], d as never);
  };

  it("reserves No-go for a measured, order-of-magnitude miss", () => {
    // The only verdict that now requires evidence rather than an opinion.
    const decision = decideWith(25, diag("mechanism_fails"));
    expect(decision.verdict).toBe("No-go");
    expect(decision.note).toMatch(/5600x|never reaches/);
  });

  it("will not call an over-specified design a No-go", () => {
    // A real flat-pack shelter scored 26 and got No-go, though at its ceiling
    // it held +11 C, survived 130 km/h and erected in 7 minutes. Its weight
    // and cost targets were the problem, and telling someone to abandon it
    // sends them away from something they could build.
    const decision = decideWith(26, diag("over_constrained"));
    expect(decision.verdict).not.toBe("No-go");
    expect(decision.note).toMatch(/tighter than it can be|moving them/i);
  });

  it("will not call a reachable idea a No-go however low the model scored it", () => {
    // The cooling panel scored 34 and the itch cream 32; both reach 100% of
    // targets when their quantities land favourably.
    for (const score of [5, 20, 34, 54]) {
      expect(decideWith(score, diag("reachable")).verdict).not.toBe("No-go");
    }
  });

  it("still allows Go for a reachable idea the model scored well", () => {
    expect(decideWith(85, diag("reachable")).verdict).toBe("Go");
  });

  it("leaves the old bands alone when nothing was measured", () => {
    // No simulation means no measured finding, so there is nothing to override
    // the score with and the published bands still apply.
    expect(decideWith(54, null).verdict).toBe("No-go");
    expect(decideWith(85, null).verdict).toBe("Go");
  });

  it("does not let novelty decide buildability", () => {
    // noveltyRisk is a quarter of the blended score. A buildable, unoriginal
    // idea must not be reported as unbuildable.
    const unoriginal = buildScorecard(null, [], null, {
      ...agentScores(70),
      noveltyRisk: 8,
      technicalPlausibility: 90,
    });
    const decision = buildDecision(unoriginal, null, [], ["step"], diag("reachable") as never);
    expect(decision.verdict).not.toBe("No-go");
  });
});

/**
 * Calibration against inventions that demonstrably work.
 *
 * Three were put through the real pipeline, written as their inventors' problem
 * with the actual target numbers. All three came back "reachable" with a 100%
 * ceiling and no blocking requirement, and novelty correctly near zero because
 * they exist. These are the scorecards the model produced, recorded verbatim.
 *
 * The old blended score would have told you not to build two of them:
 *
 *   heat pump     technical 87, novelty 1  -> overall 50 -> No-go
 *   lithium-ion   technical 93, novelty 5  -> overall 51 -> No-go
 *   microwave     technical 99, novelty 0  -> overall 64 -> Hold
 *
 * A tool that rates the lithium-ion battery 93 out of 100 for technical
 * plausibility and then refuses it is not giving an opinion, it is broken. The
 * novelty term, at a quarter of the weight with the No-go band at 55, pulled
 * both under the line for the sole offence of already existing.
 *
 * These stay as a regression guard. If a change ever makes a known-good
 * invention a No-go again, it fails here.
 */
describe("calibration against inventions that worked", () => {
  const real = [
    { name: "air-source heat pump", technicalPlausibility: 87, noveltyRisk: 1, complexity: 65, costRealism: 40, assumptionImpact: 50, ceiling: 100, base: 25.3 },
    { name: "lithium-ion battery", technicalPlausibility: 93, noveltyRisk: 5, complexity: 50, costRealism: 50, assumptionImpact: 45, ceiling: 100, base: 7.1 },
    { name: "microwave oven", technicalPlausibility: 99, noveltyRisk: 0, complexity: 85, costRealism: 60, assumptionImpact: 82, ceiling: 100, base: 78 },
  ];

  it.each(real)("does not refuse the $name", (invention) => {
    const scorecard = buildScorecard(null, [], null, {
      overall: 0,
      technicalPlausibility: invention.technicalPlausibility,
      noveltyRisk: invention.noveltyRisk,
      complexity: invention.complexity,
      costRealism: invention.costRealism,
      assumptionImpact: invention.assumptionImpact,
      rationale: { overall: "calibration" },
    });
    const decision = buildDecision(scorecard, null, [], ["step"], {
      kind: "reachable",
      allPassBase: invention.base,
      allPassCeiling: invention.ceiling,
      blocking: [],
    } as never);
    expect(decision.verdict).not.toBe("No-go");
  });

  it("records that the old bands refused two of the three", () => {
    // Kept as an explicit assertion rather than a comment, so the size of the
    // old error is not something a reader has to take on trust.
    const blended = (s: { technicalPlausibility: number; noveltyRisk: number; complexity: number; costRealism: number; assumptionImpact: number }) =>
      s.technicalPlausibility * 0.3 + s.noveltyRisk * 0.25 + s.complexity * 0.2 + s.costRealism * 0.15 + s.assumptionImpact * 0.1;
    const refused = real.filter((invention) => blended(invention) < 55).map((invention) => invention.name);
    expect(refused).toEqual(["air-source heat pump", "lithium-ion battery"]);
    // And each was rated highly buildable in the very same report.
    for (const invention of real) expect(invention.technicalPlausibility).toBeGreaterThan(85);
  });
});
