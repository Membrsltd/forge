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

  it("will not say Go when nothing passes, however well the model scored it", () => {
    // This test used to assert the opposite: score 85 with allPassBase 0 was a
    // Go. A design that meets every target in none of its trials is not
    // something to tell someone to build, whatever opinion sits beside it.
    expect(decideWith(85, diag("reachable")).verdict).not.toBe("Go");
    expect(decideWith(99, diag("reachable")).verdict).not.toBe("Go");
  });

  it("says Go on a measured pass rate even when the model scored it badly", () => {
    // The case that matters for anything unoriginal. Go used to need
    // scorecard.overall >= 78, and that band cannot be reached at novelty 0:
    // the four non-novelty weights sum to 0.75, so the score caps at 75. A
    // microwave oven came back at 64 with technical plausibility 99, and no
    // amount of engineering merit could have produced a Go for it.
    const decision = decideWith(40, diag("reachable", { allPassBase: 70, requirementPassRates: [96, 92, 88] }));
    expect(decision.verdict).toBe("Go");
    expect(decision.note).toMatch(/92% of trials on average/);
    expect(decision.note).toMatch(/originality does not enter it/);
  });

  it("gates Go on the per-target mean, not the joint rate", () => {
    /**
     * The joint rate was the first gate and it was the wrong one. Measured
     * over five submissions of one unchanged idea:
     *
     *   joint pass rate   30.0 - 88.9   sd 22.8
     *   mean per-target   73.8 - 97.2   sd  8.8
     *
     * The joint rate falls as the model invents more targets — those runs
     * carried three, four and five — so it was the flimsiest number in the
     * app holding up its strongest recommendation.
     */
    // A low joint rate with every target individually comfortable: three
    // targets at 95% give a joint rate near 86%, and a model that reports it
     // as 40% is still describing targets that are each met.
    const comfortable = decideWith(40, diag("reachable", { allPassBase: 40, requirementPassRates: [95, 95, 95] }));
    expect(comfortable.verdict).toBe("Go");
    // And a high joint rate cannot carry a target that is barely met.
    const oneWeak = decideWith(40, diag("reachable", { allPassBase: 88, requirementPassRates: [99, 99, 40] }));
    expect(oneWeak.verdict).toBe("Hold");
  });

  it("holds just below the stated policy and goes just above", () => {
    // The threshold is a judgement, so it is pinned rather than left to drift.
    expect(decideWith(40, diag("reachable", { requirementPassRates: [84, 84] })).verdict).toBe("Hold");
    expect(decideWith(40, diag("reachable", { requirementPassRates: [85, 85] })).verdict).toBe("Go");
  });

  it("will not say Go with no per-target rates at all", () => {
    // Absent evidence is not favourable evidence.
    expect(decideWith(99, diag("reachable", { allPassBase: 99 })).verdict).not.toBe("Go");
  });

  it("proves the old Go band was unreachable without novelty", () => {
    // Asserted rather than described, so the defect cannot be waved away.
    const blended = (novelty: number) => 100 * 0.3 + novelty * 0.25 + 100 * 0.2 + 100 * 0.15 + 100 * 0.1;
    expect(blended(0)).toBe(75);
    expect(blended(0)).toBeLessThan(78);
    // Perfect on every other axis, and still short of the band.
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

  it("says Go to the microwave oven on its measured pass rate", () => {
    // The first Go any of these could earn. Its targets are met in 78% of
    // trials as specified, with the scenario check at 94, and its novelty is 0
    // because the thing exists. Under the old band it scored 64 and could not
    // have reached Go at any level of engineering merit.
    const microwave = real.find((entry) => entry.name === "microwave oven")!;
    const scorecard = buildScorecard(null, [], null, {
      overall: 0,
      technicalPlausibility: microwave.technicalPlausibility,
      noveltyRisk: microwave.noveltyRisk,
      complexity: microwave.complexity,
      costRealism: microwave.costRealism,
      assumptionImpact: microwave.assumptionImpact,
      rationale: { overall: "calibration" },
    });
    const decision = buildDecision(scorecard, { confidence: 94 } as never, [], ["step"], {
      kind: "reachable",
      allPassBase: microwave.base,
      allPassCeiling: microwave.ceiling,
      // The per-target rates from the run that produced base 78%.
      requirementPassRates: [97, 94, 91, 99],
      blocking: [],
    } as never);
    expect(decision.verdict).toBe("Go");
  });

  it("still holds the heat pump and the battery, on measurement not novelty", () => {
    // Both are reachable and both really were built, but their targets as I
    // wrote them are met in 25.3% and 7.1% of trials. Holding them is the
    // honest answer: that is engineering risk against those specific numbers,
    // which is a different thing from the old penalty for existing.
    for (const name of ["air-source heat pump", "lithium-ion battery"]) {
      const invention = real.find((entry) => entry.name === name)!;
      const scorecard = buildScorecard(null, [], null, {
        overall: 0,
        technicalPlausibility: invention.technicalPlausibility,
        noveltyRisk: invention.noveltyRisk,
        complexity: invention.complexity,
        costRealism: invention.costRealism,
        assumptionImpact: invention.assumptionImpact,
        rationale: { overall: "calibration" },
      });
      const decision = buildDecision(scorecard, { confidence: 88 } as never, [], ["step"], {
        kind: "reachable",
        allPassBase: invention.base,
        allPassCeiling: invention.ceiling,
        blocking: [],
      } as never);
      expect(decision.verdict).toBe("Hold");
      expect(decision.verdict).not.toBe("No-go");
    }
  });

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
