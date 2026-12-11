import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildabilityScore, originalityScore, confidenceScore } from "../scoring.js";
import { diagnose, findLevers, findCeiling, type SimModel } from "../quant-sim.js";

/**
 * The scoring these replace came out of the language model. The same idea,
 * submitted twice with byte-identical text, scored 25/100 and 19/100, and a
 * third run of it scored 14. These tests exist to keep the replacement a
 * computation: reproducible, decomposed, and refusing to produce a number when
 * nothing was measured.
 */

/** A deliberately simple model whose answers can be worked out by hand. */
const model = (target: number, op: ">=" | "<=" = "<="): SimModel => ({
  title: "test",
  inputs: [
    { name: "a", label: "quantity A", low: 1, likely: 2, high: 3 },
    { name: "b", label: "quantity B", low: 10, likely: 20, high: 30 },
  ],
  outputs: [{ name: "total", label: "total", formula: "a * b" }],
  requirements: [{ label: "total within budget", output: "total", op, target }],
});

describe("computed buildability", () => {
  it("refuses to score when nothing was measured", () => {
    const score = buildabilityScore({});
    // A number here would be invention. The old scorecard always produced one.
    expect(score.value).toBeNull();
    expect(score.unmeasured).toMatch(/nothing to score/i);
  });

  it("scales with the measured pass rate and shows its arithmetic", () => {
    const low = buildabilityScore({ allPassRate: 0, trials: 20_000, requirementPassRates: [0] });
    const high = buildabilityScore({ allPassRate: 100, trials: 20_000, requirementPassRates: [100] });
    expect(low.value).toBe(0);
    expect(high.value).toBe(100);
    // Every component must carry the numbers that produced it, so a reader can
    // check the total by hand instead of trusting it.
    for (const component of high.components) {
      expect(component.basis).toBeTruthy();
      expect(component.outOf).toBeGreaterThan(0);
    }
    expect(high.components.some((c) => c.basis.includes("20000"))).toBe(true);
  });

  it("separates failing everything from failing one thing", () => {
    // Both have a 0% joint pass rate, which is why the joint rate alone cannot
    // tell them apart. Three real ideas landed within a point of each other
    // for exactly this reason.
    const everything = buildabilityScore({ allPassRate: 0, requirementPassRates: [2, 1, 0, 3] });
    const oneThing = buildabilityScore({ allPassRate: 0, requirementPassRates: [99, 98, 0, 97] });
    expect(oneThing.value!).toBeGreaterThan(everything.value!);
  });

  it("never lets novelty touch buildability", () => {
    // A battery-free doorbell is entirely buildable and entirely unoriginal.
    // Blending the two is what reported it as a failure.
    const evidence = { allPassRate: 50.3, requirementPassRates: [76.1, 99.8, 100, 66.3] };
    const withArt = buildabilityScore({ ...evidence, priorArt: [{ overlapLevel: "high" }, { overlapLevel: "high" }] });
    const withoutArt = buildabilityScore(evidence);
    expect(withArt.value).toBe(withoutArt.value);
  });

  it("keeps thin coverage out of the score and in the confidence", () => {
    const thin = { allPassRate: 80, requirementPassRates: [80], labsRan: 1, labsSkipped: 8 };
    const thorough = { allPassRate: 80, requirementPassRates: [80], labsRan: 9, labsSkipped: 0 };
    // An under-examined idea is uncertain, not bad.
    expect(buildabilityScore(thin).value).toBe(buildabilityScore(thorough).value);
    expect(confidenceScore(thin).value!).toBeLessThan(confidenceScore(thorough).value!);
  });

  it("marks a judgment as a judgment", () => {
    const score = buildabilityScore({ allPassRate: 10, physicsChecks: [{ dimensionsMatch: true }] });
    const physics = score.components.find((c) => c.label === "physics soundness");
    // The weight given to dimensional soundness is editorial. Presenting it as
    // a measurement is the thing being avoided.
    expect(physics?.policy).toBe(true);
  });
});

describe("computed originality", () => {
  it("reports unknown rather than high when no search ran", () => {
    expect(originalityScore({}).value).toBeNull();
    expect(originalityScore({}).unmeasured).toMatch(/unknown rather than high/i);
  });

  it("falls sharply on art that does the same thing the same way", () => {
    const clean = originalityScore({ priorArt: [] });
    const conflicted = originalityScore({ priorArt: [{ overlapLevel: "high" }] });
    expect(clean.value).toBe(100);
    expect(conflicted.value!).toBeLessThan(65);
  });
});

describe("diagnosis by re-running the model", () => {
  it("is reproducible", () => {
    // The whole point. The old number drifted 11 points on identical input.
    const subject = model(40);
    const runs = new Set(Array.from({ length: 5 }, () => JSON.stringify(diagnose(subject))));
    expect(runs.size).toBe(1);
  });

  it("calls a comfortable target reachable", () => {
    // a*b ranges 10..90 with a likely near 40; a target of 90 is always met.
    const result = diagnose(model(90));
    expect(result.kind).toBe("reachable");
    expect(result.allPassCeiling).toBeGreaterThan(result.allPassBase - 0.001);
  });

  it("calls an impossible target a mechanism failure, not a tight spec", () => {
    // Best case is 10 against a target of 0.001: short by 10,000x. No
    // renegotiation of other requirements reaches it.
    const result = diagnose(model(0.001));
    expect(result.kind).toBe("mechanism_fails");
    expect(result.blocking[0].shortBy).toBeGreaterThan(100);
  });

  it("reports a wrong-sign best case as never reaching the target", () => {
    const subject: SimModel = {
      title: "sign",
      inputs: [{ name: "a", label: "A", low: -3, likely: -2, high: -1 }],
      outputs: [{ name: "out", label: "out", formula: "a" }],
      requirements: [{ label: "must be positive", output: "out", op: ">=", target: 5 }],
    };
    const result = diagnose(subject);
    // A negative best case against a positive target is not "a few times
    // short" — saying so would invent a reassuring number.
    expect(result.blocking[0].shortBy).toBe(Number.POSITIVE_INFINITY);
    expect(result.kind).toBe("mechanism_fails");
    expect(result.verdict).toMatch(/never reaches its target/);
  });

  it("finds the favourable direction for itself", () => {
    // Nothing tells it whether a bigger or smaller input helps; it tries both.
    // On a <= budget, smaller inputs help.
    const levers = findLevers(model(25));
    expect(levers.length).toBe(2);
    for (const lever of levers) expect(lever.movedTo).toBeLessThan(lever.likely);
    // On a >= target, the same model wants bigger inputs.
    for (const lever of findLevers(model(25, ">="))) expect(lever.movedTo).toBeGreaterThan(lever.likely);
  });

  it("ranks levers by measured gain", () => {
    const levers = findLevers(model(25));
    for (let at = 1; at < levers.length; at += 1) {
      expect(levers[at - 1].gain).toBeGreaterThanOrEqual(levers[at].gain);
    }
    // The gain has to be the difference between two real pass rates.
    for (const lever of levers) {
      expect(Math.round((lever.allPassAfter - lever.allPassBefore) * 10) / 10).toBeCloseTo(lever.gain, 5);
    }
  });

  it("never proposes a value outside the stated range", () => {
    // A lever that leaves the range the analysis itself called plausible would
    // be a fantasy dressed as a plan.
    const subject = model(25);
    for (const lever of findLevers(subject)) {
      const input = subject.inputs.find((i) => i.name === lever.input)!;
      expect(lever.movedTo).toBeGreaterThanOrEqual(input.low);
      expect(lever.movedTo).toBeLessThanOrEqual(input.high);
    }
  });

  it("gives a path when no single input can help", () => {
    // An over-constrained design has a zero pass rate before and after every
    // single-input change, so findLevers correctly returns nothing and the
    // report showed no way forward at all. A real shelter run came back like
    // this while in fact relaxing three numbers made it buildable.
    const subject = model(5);
    expect(findLevers(subject).filter((lever) => lever.gain > 0)).toHaveLength(0);

    const result = diagnose(subject);
    expect(result.retarget!.length).toBeGreaterThan(0);
    for (const entry of result.retarget!) {
      // The proposed target is what the design already achieves at its best,
      // so meeting it needs no further engineering. Proposing anything better
      // than the measured best case would be invention.
      const blocking = result.blocking.find((b) => b.label === entry.label)!;
      expect(entry.to).toBe(blocking.bestCase);
      expect(entry.from).toBe(blocking.target);
    }
  });

  it("offers no retarget when the mechanism is what fails", () => {
    // Moving a target by 10,000x is not a specification change anyone would
    // accept, so presenting it as a path would be dishonest.
    const result = diagnose(model(0.001));
    expect(result.kind).toBe("mechanism_fails");
    expect(result.retarget).toBeUndefined();
  });

  it("puts the ceiling at or above the base case", () => {
    for (const target of [0.5, 5, 25, 40, 90]) {
      const ceiling = findCeiling(model(target));
      expect(ceiling.allPassCeiling).toBeGreaterThanOrEqual(ceiling.allPassBase);
    }
  });
});

describe("the computed scores reach the reader", () => {
  /**
   * This module was written, tested and left connected to nothing. Grepping
   * the app for buildabilityScore outside this file returned nothing, so every
   * report still carried only the blended score the model wrote — the one that
   * gave identical input 25 on one run and 19 on another. Nineteen passing
   * tests said the arithmetic was right and none of them could notice that no
   * user would ever see it.
   */
  const read = (...parts: string[]) =>
    readFileSync(resolve(__dirname, "..", ...parts), "utf8");

  it("is called when the report is assembled", () => {
    const pipeline = read("pipeline.ts");
    expect(pipeline).toMatch(/from "\.\/scoring\.js"/);
    for (const call of ["buildabilityScore(measured)", "originalityScore(measured)", "confidenceScore(measured)"]) {
      expect(pipeline).toContain(call);
    }
    expect(pipeline).toMatch(/computedScore,/);
  });

  it("is carried in the saved payload, optionally", () => {
    // Optional, because reports saved before this existed must still open.
    const db = read("db.ts");
    expect(db).toMatch(/computedScore\?:/);
    expect(db).toMatch(/ComputedScoreValue/);
  });

  it("is rendered with its arithmetic, not just a total", () => {
    const view = readFileSync(
      resolve(__dirname, "..", "..", "..", "desktop-renderer", "src", "features", "projects", "ProjectResult.tsx"),
      "utf8",
    );
    expect(view).toMatch(/payload\.computedScore && \(/);
    // The itemisation is the point: a number the reader can check.
    expect(view).toMatch(/computed__component-basis/);
    expect(view).toMatch(/component\.basis/);
    // A null is a real answer and has to be shown as one.
    expect(view).toMatch(/not measured/);
    expect(view).toMatch(/computed__unmeasured/);
    // Policy thresholds are marked as judgements rather than passed off as
    // measurements.
    expect(view).toMatch(/This threshold is a stated judgement, not a measurement/);
  });

  it("uses only design tokens that exist", () => {
    // The first version of the stylesheet used six tokens I had invented.
    // Unknown custom properties resolve to nothing, so it built cleanly and
    // would have rendered with collapsed spacing and unset colours.
    const theme = readFileSync(
      resolve(__dirname, "..", "..", "..", "desktop-renderer", "src", "design", "theme.css"),
      "utf8",
    );
    const tokens = readFileSync(
      resolve(__dirname, "..", "..", "..", "desktop-renderer", "src", "design", "tokens.css"),
      "utf8",
    );
    const defined = new Set([...`${tokens}${theme}`.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    const withFallback = new Set([...theme.matchAll(/var\((--[a-z0-9-]+),/g)].map((m) => m[1]));
    const missing = [...new Set([...theme.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]))]
      .filter((token) => !defined.has(token) && !withFallback.has(token));
    // Guards the whole stylesheet, not only the block added here: this caught
    // --color-line, used three times and defined nowhere.
    expect(missing).toEqual([]);
  });
});

describe("confidence counts what was checked, and adds up", () => {
  /**
   * Two defects, both found by reading a real run's output rather than the
   * tests, which all passed throughout.
   *
   * The total was earned/available, where `available` was the sum of whichever
   * components happened to be present. A component that never ran was dropped
   * from the denominator instead of scoring zero, so the less the app checked,
   * the higher its confidence could climb: a real microwave run reported
   * 100/100 from three components worth 60.
   *
   * And those three components did not sum to the number printed above them,
   * which makes showing the arithmetic worse than hiding it.
   */
  const fullyChecked = {
    allPassRate: 75.6,
    trials: 20000,
    physicsChecks: [{ dimensionsMatch: true, withinTolerance: true }],
    sourceCount: 12,
    labsRan: 3,
  };

  it("adds up to the number it reports", () => {
    for (const evidence of [fullyChecked, { ...fullyChecked, labsRan: 0 }, { allPassRate: 10, trials: 5 }]) {
      const score = confidenceScore(evidence);
      const summed = score.components.reduce((total, component) => total + component.points, 0);
      expect(score.value).toBe(Math.round(summed));
    }
  });

  it("scores a missing check as zero rather than removing it from the total", () => {
    // The defect: no lab, no physics and no sources used to leave simulation
    // alone in the denominator and score 100.
    const barely = confidenceScore({ allPassRate: 50, trials: 100 });
    expect(barely.value).not.toBe(100);
    expect(barely.value).toBeLessThanOrEqual(20);
    // Every component is listed even when it contributes nothing, so the
    // reader can see what was not done.
    expect(barely.components.map((component) => component.label)).toEqual(
      expect.arrayContaining(["labs that returned a result", "physics checked", "numerical simulation", "independent sources"]),
    );
  });

  it("cannot be raised by checking less", () => {
    const more = confidenceScore(fullyChecked);
    const less = confidenceScore({ ...fullyChecked, labsRan: 0, sourceCount: 0 });
    expect(less.value!).toBeLessThan(more.value!);
  });

  it("counts labs rather than dividing by every lab that exists", () => {
    // The run records a boolean per lab and cannot distinguish "did not apply"
    // from "asked and failed", so a ratio would mark a physics idea down for
    // not needing a docking lab.
    const one = confidenceScore({ ...fullyChecked, labsRan: 1 });
    const three = confidenceScore({ ...fullyChecked, labsRan: 3 });
    expect(one.value!).toBeLessThan(three.value!);
    // And more than enough does not overflow the weight.
    const many = confidenceScore({ ...fullyChecked, labsRan: 11 });
    expect(many.value).toBe(three.value);
  });

  it("reaches 100 only when everything was checked", () => {
    expect(confidenceScore(fullyChecked).value).toBe(100);
  });
});

describe("originality adds up too", () => {
  // Same defect as the confidence score, in the sibling function: originality
  // counts downwards from 100 and that 100 was never shown, so a real run's
  // lines read -55 and 0 beneath a headline of 45.
  it("accounts for the number it reports", () => {
    for (const art of [
      [{ overlapLevel: "high" }, { overlapLevel: "high" }],
      [{ overlapLevel: "medium" }],
      [],
      [{ overlapLevel: "high" }, { overlapLevel: "medium" }, { overlapLevel: "low" }],
    ]) {
      const score = originalityScore({ priorArt: art });
      const summed = score.components.reduce((total, component) => total + component.points, 0);
      expect(score.value).toBe(Math.round(Math.max(0, Math.min(100, summed))));
    }
  });

  it("is unknown, not high, when no search ran", () => {
    const none = originalityScore({});
    expect(none.value).toBeNull();
    expect(none.unmeasured).toMatch(/unknown rather than high/);
  });
});
