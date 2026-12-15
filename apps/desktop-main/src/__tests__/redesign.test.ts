import { runRedesign, describeRedesign, isImprovement, type RedesignReport } from "../labs/redesign.js";
import { runVariations, type VariationLabs, type VariationReport } from "../labs/variation.js";
import type { LabResults } from "../db.js";

/**
 * Redesign: change one variable, re-measure, keep it only if it survives more.
 *
 * The fakes here reimplement the real labs' formulae rather than returning
 * canned numbers. That matters more for this module than for any other: the
 * whole claim is that a changed design was genuinely re-measured, so a fake
 * that ignored the change would let a broken implementation pass. Every
 * expected figure below is hand-computed from those formulae and written out in
 * the comment beside it.
 *
 * Offline throughout: no key, no network, no Python.
 */

/** The real beam lab's formulae. */
const beamLab = (args: Record<string, number>) => {
  const { length_m, width_m, height_m, load_N_per_m } = args;
  const E = args.youngs_modulus_Pa ?? 200e9;
  const yieldStrength = args.yield_strength_Pa ?? 250e6;
  if (!(length_m > 0 && width_m > 0 && height_m > 0 && load_N_per_m > 0)) return { error: "height_m must be positive" };
  const I = (width_m * height_m ** 3) / 12;
  const sigma = ((load_N_per_m * length_m ** 2) / 8) * (height_m / 2) / I;
  const safetyFactor = yieldStrength / sigma;
  return {
    beam: { length_m, width_m, height_m },
    max_bending_stress_MPa: sigma / 1e6,
    max_deflection_mm: ((5 * load_N_per_m * length_m ** 4) / (384 * E * I)) * 1000,
    safety_factor: safetyFactor,
    safety_verdict: safetyFactor >= 2 ? "safe" : safetyFactor >= 1.3 ? "marginal" : "fails",
  };
};

/** The real unit-economics lab's formulae, including its own verdict rule. */
const economicsLab = (args: Record<string, number>) => {
  const { arpuPerMonth, grossMarginPct, churnPerMonth, cac } = args;
  if (!(churnPerMonth > 0)) return { error: "churnPerMonth must be positive" };
  const ltv = (arpuPerMonth * (grossMarginPct / 100)) / churnPerMonth;
  const ltvToCac = ltv / cac;
  const paybackMonths = cac / (arpuPerMonth * (grossMarginPct / 100));
  return {
    ltv,
    ltv_to_cac: ltvToCac,
    payback_months: paybackMonths,
    verdict: ltvToCac >= 3 && paybackMonths <= 18 ? "healthy" : ltvToCac >= 1 ? "risky" : "underwater",
  };
};

const unavailable = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

/**
 * A beam lab in which the variation conditions still bite but a design change
 * does nothing: any dimension the redesign improves is clamped back to the
 * original. Used for the baseline run as well as the redesigned one, so the
 * before/after comparison is between two runs of the same lab rather than two
 * different labs.
 */
const designChangeHasNoEffect = (over: Partial<VariationLabs> = {}): VariationLabs =>
  labs({
    runBeamBending: async (args: Record<string, number>) =>
      beamLab({
        ...args,
        height_m: Math.min(args.height_m, BEAM.height_m),
        width_m: Math.min(args.width_m, BEAM.width_m),
        length_m: Math.max(args.length_m, BEAM.length_m),
      }),
    ...over,
  });

const labs = (over: Partial<VariationLabs> = {}): VariationLabs =>
  ({
    runBeamBending: async (args: Record<string, number>) => beamLab(args),
    runColumnBuckling: unavailable("the column lab"),
    runHeatConduction: unavailable("the heat lab"),
    runMaterialLookup: async ({ name }: { name: string }) => ({
      key: name,
      query: name,
      source: "curated" as const,
      densityKgPerM3: 1050,
      youngsModulusPa: 2.3e9,
      yieldStrengthPa: 44e6,
      thermalConductivityWPerMK: 0.17,
    }),
    runCircuit: unavailable("the circuit solver"),
    runDock: unavailable("Vina"),
    runUnitEconomics: async (args: Record<string, number>) => economicsLab(args),
    ...over,
  }) as unknown as VariationLabs;

/**
 * A beam that genuinely breaks under load.
 *
 * I = 0.05 * 0.1^3 / 12 = 4.16667e-6 m^4
 * sigma = (17000 * 2^2 / 8) * 0.05 / I = 8500 * 0.05 / 4.16667e-6 = 102.0 MPa
 * safety factor = 250 / 102 = 2.4510 -> "safe"
 * at +25% load: 2.4510 / 1.25 = 1.9608 -> "marginal", so it breaks
 * at +50% load: 2.4510 / 1.50 = 1.6340 -> "marginal", so it breaks
 */
const BEAM = { length_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 17_000, youngs_modulus_Pa: 200e9, yield_strength_Pa: 250e6 };

type Candidate = { id: string; title: string; domain?: LabResults["domain"]; smiles?: string };
const engineeringCandidate: Candidate = { id: "r0c1", title: "Mounting bracket", domain: "engineering" };
const businessCandidate: Candidate = { id: "r0c1", title: "UK subscription", domain: "business" };

const variationFor = async (inputs: Record<string, unknown>, candidate = engineeringCandidate): Promise<VariationReport> =>
  runVariations({ candidate, inputs, labs: labs() });

const redesignFor = async (
  inputs: Record<string, unknown>,
  candidate = engineeringCandidate,
  over: Partial<Parameters<typeof runRedesign>[0]> = {}
): Promise<RedesignReport> => {
  const baseline = await runVariations({ candidate, inputs, labs: labs() });
  return runRedesign({ candidate, inputs, baseline, labs: labs(), ...over });
};

describe("it only redesigns when there is something to fix", () => {
  it("does nothing when nothing broke", async () => {
    /*
     * A beam at 6000 N/m: sigma = (6000 * 4 / 8) * 0.05 / 4.16667e-6 = 36 MPa,
     * safety factor 250 / 36 = 6.944, and at +50% load still 4.63 -- comfortably
     * "safe" throughout, so no condition breaks.
     */
    const gentle = { beam: { ...BEAM, load_N_per_m: 6_000 } };
    const baseline = await variationFor(gentle);
    expect(baseline.broke).toEqual([]);

    const report = await redesignFor(gentle);
    expect(report.attempted).toBe(false);
    expect(report.attempts).toEqual([]);
    expect(report.kept).toBeUndefined();
    expect(describeRedesign(report)).toContain("No redesign was needed");
  });

  it("refuses by name in a domain with no variable it can move", async () => {
    const report = await runRedesign({
      candidate: { id: "x1", title: "A novel inhibitor", domain: "drug", smiles: "CCO" },
      inputs: { smiles: "CCO" },
      baseline: { candidateId: "x1", candidateTitle: "A novel inhibitor", domain: "drug", baseline: {}, outcomes: [],
        notModelled: [], survived: [], broke: [{ label: "binding affinity", underConditions: ["a smaller search budget"] }] },
      labs: labs(),
    });
    expect(report.attempted).toBe(false);
    expect(report.noLever?.domain).toBe("drug");
    // The reason has to be the real one, not "no improvement found".
    expect(report.noLever?.why).toContain("changing one atom is a different compound");
    expect(describeRedesign(report)).toContain("No redesign was attempted");
  });

  it("does not try a lever aimed at a figure that did not break", async () => {
    // Only the payback period broke, which no engineering lever targets.
    const report = await runRedesign({
      candidate: engineeringCandidate,
      inputs: { beam: BEAM },
      baseline: { candidateId: "r0c1", candidateTitle: "Mounting bracket", domain: "engineering", baseline: {},
        outcomes: [], notModelled: [], survived: [], broke: [{ label: "payback period", underConditions: ["x"] }] },
      labs: labs(),
    });
    expect(report.attempted).toBe(true);
    expect(report.attempts).toEqual([]);
    expect(report.error).toContain("payback period");
  });
});

describe("it changes exactly one variable", () => {
  it("leaves every other field of the proposal untouched", async () => {
    const report = await redesignFor({ beam: BEAM });
    expect(report.kept).toBeDefined();
    const revised = report.revisedInputs!.beam as Record<string, number>;
    const changed = Object.keys(revised).filter((key) => revised[key] !== (BEAM as Record<string, number>)[key]);
    expect(changed).toEqual(["height_m"]);
  });

  it("names the variable it moved and the values either side", async () => {
    const report = await redesignFor({ beam: BEAM });
    const kept = report.kept!;
    expect(kept.variable).toBe("beam.height_m");
    expect(kept.from).toBe(0.1);
    // Bounded at 15%: 0.1 * 1.15 = 0.115.
    expect(kept.to).toBe(0.115);
  });

  it("stops at the first change that works rather than stacking several", async () => {
    const report = await redesignFor({ beam: BEAM });
    expect(report.attempts.filter((a) => a.verdict === "kept")).toHaveLength(1);
    // The deeper section is tried first and succeeds, so the wider section and
    // shorter span are never reached.
    expect(report.attempts).toHaveLength(1);
    expect(report.attempts[0].lever).toBe("deeper-section");
  });

  it("does not move a variable the proposal does not have", async () => {
    // No beam at all: every engineering lever has nothing to change.
    const report = await runRedesign({
      candidate: engineeringCandidate,
      inputs: { somethingElse: 1 },
      baseline: { candidateId: "r0c1", candidateTitle: "Mounting bracket", domain: "engineering", baseline: {},
        outcomes: [], notModelled: [], survived: [], broke: [{ label: "safety factor", underConditions: ["25% over the stated load"] }] },
      labs: labs(),
    });
    expect(report.attempts.every((a) => a.verdict === "not-run")).toBe(true);
    expect(report.attempts[0].note).toContain("no usable beam.height_m");
    expect(report.kept).toBeUndefined();
  });
});

describe("it re-measures rather than extrapolating", () => {
  it("computes the deeper beam from the real formula, not by scaling the old answer", async () => {
    const report = await redesignFor({ beam: BEAM });
    const after = report.kept!.report!;
    /*
     * Hand-computed for height 0.115:
     * I = 0.05 * 0.115^3 / 12 = 6.3385e-6
     * sigma = 8500 * 0.0575 / 6.3385e-6 = 77.1 MPa
     * safety factor = 250 / 77.1 = 3.2419
     * A naive scale of the old 2.4510 by 1.15 would give 2.8186, which is wrong,
     * so this figure also proves the lab was really called again.
     */
    expect(after.baseline.safetyFactor as number).toBeCloseTo(3.2419, 3);
    expect(after.baseline.safetyFactor).not.toBeCloseTo(2.451 * 1.15, 3);
    expect(after.baseline.safetyVerdict).toBe("safe");
  });

  it("re-runs every condition on the changed design", async () => {
    const report = await redesignFor({ beam: BEAM });
    const before = report.attempts[0].breaksBefore;
    const after = report.kept!.report!;
    // The same conditions were generated for both runs.
    expect(after.outcomes.length).toBeGreaterThan(0);
    expect(before).toBeGreaterThan(0);
    /*
     * At height 0.115 the safety factor is 3.2419, so +25% load gives 2.594 and
     * +50% gives 2.161 -- both still at or above 2, so both now hold where they
     * previously broke.
     */
    const overload = after.outcomes.find((o) => o.condition.key === "load-125");
    expect(overload!.verdict).not.toBe("breaks");
    expect(overload!.deltas.find((d) => d.label === "safety factor")!.varied).toBeCloseTo(2.5935, 3);
  });
});

describe("it keeps a change only if it survives more conditions", () => {
  it("keeps a change that removes the breaks", async () => {
    const report = await redesignFor({ beam: BEAM });
    const kept = report.kept!;
    expect(kept.verdict).toBe("kept");
    expect(kept.breaksAfter).toBeLessThan(kept.breaksBefore);
    expect(kept.breaksAfter).toBe(0);
    expect(kept.fixed).toContain("safety factor");
    expect(kept.regressed).toEqual([]);
  });

  /*
   * A true regression needs a second figure with a pass/fail line of its own.
   * The beam lab has only one -- the safety factor -- so this is built in the
   * business domain, where the lab draws a line under both the ratio and the
   * payback period. Lowering acquisition cost genuinely fixes the ratio; the
   * sabotaged lab makes the payback breach 18 months at the same time, which is
   * exactly the trade this module must refuse.
   */
  it("rejects a change that fixes one figure by breaking another that held", async () => {
    const ECONOMICS = { unitEconomics: { arpuPerMonth: 18, grossMarginPct: 72, churnPerMonth: 0.06, cac: 45 } };
    let sawLoweredCac = false;
    const sabotaged = labs({
      runUnitEconomics: async (args: Record<string, number>) => {
        const real = economicsLab(args) as Record<string, unknown>;
        if (args.cac < 45) {
          sawLoweredCac = true;
          // Payback past the 18 months the lab requires, so a figure that held
          // at the original design now breaks.
          return { ...real, payback_months: 30, verdict: "risky" };
        }
        return real;
      },
    });
    const baseline = await runVariations({ candidate: businessCandidate, inputs: ECONOMICS, labs: labs() });
    expect(baseline.broke.map((b) => b.label)).toEqual(["lifetime value over acquisition cost"]);

    const report = await runRedesign({ candidate: businessCandidate, inputs: ECONOMICS, baseline, labs: sabotaged });

    expect(sawLoweredCac).toBe(true);
    const attempt = report.attempts.find((a) => a.lever === "lower-acquisition-cost")!;
    expect(attempt.verdict).toBe("rejected");
    // Caught because the design is worse at its own operating point, which the
    // condition sweep cannot see: every condition is compared against the new
    // baseline, and that baseline is the thing that got worse.
    expect(attempt.note).toContain("worse where it started");
    expect(attempt.note).toContain('fell from "healthy" to "risky"');
    // A later lever the sabotage does not touch may still succeed; what matters
    // is that this one was refused, not that the whole redesign gave up.
    expect(report.kept?.lever).not.toBe("lower-acquisition-cost");
  });

  it("rejects a change that leaves exactly the same conditions breaking", async () => {
    const noEffect = designChangeHasNoEffect();
    const baseline = await runVariations({ candidate: engineeringCandidate, inputs: { beam: BEAM }, labs: noEffect });
    const report = await runRedesign({ candidate: engineeringCandidate, inputs: { beam: BEAM }, baseline, labs: noEffect });

    expect(report.kept).toBeUndefined();
    expect(report.attempts.slice(0, 3).every((a) => a.verdict === "rejected")).toBe(true);
    expect(report.attempts[0].note).toContain("still break");
    // All four engineering levers were tried before giving up (stronger-material
    // is not-run against the offline mock table, which lists only ABS at 44 MPa).
    expect(report.attempts).toHaveLength(4);
    expect(report.attempts.map((a) => a.lever)).toEqual([
      "deeper-section",
      "wider-section",
      "shorter-span",
      "stronger-material",
    ]);
    expect(report.attempts[3].verdict).toBe("not-run");
  });

  it("says plainly when no single change was enough", async () => {
    const noEffect = designChangeHasNoEffect();
    const baseline = await runVariations({ candidate: engineeringCandidate, inputs: { beam: BEAM }, labs: noEffect });
    const report = await runRedesign({ candidate: engineeringCandidate, inputs: { beam: BEAM }, baseline, labs: noEffect });
    const text = describeRedesign(report);
    expect(text).toContain("No single change survived more conditions than the original");
    expect(text).toContain("fixing them needs more than one variable");
  });
});

/*
 * The decision rule itself. Two of its refusals cannot be produced honestly
 * through the labs -- the engineering lab lines only one figure, and the
 * business lab's verdict covers all three of its figures together -- so they
 * are pinned here, where the rule lives, rather than by bending a fake until it
 * fires.
 */
describe("the rule for keeping a change", () => {
  const base = { breaksBefore: 2, breaksAfter: 0, regressed: [] as string[], nominalFell: false };

  it("keeps a change that breaks under strictly fewer conditions", () => {
    expect(isImprovement(base)).toBe(true);
  });

  it("refuses a change that breaks under the same number of conditions", () => {
    expect(isImprovement({ ...base, breaksAfter: 2 })).toBe(false);
  });

  it("refuses a change that breaks under more conditions", () => {
    expect(isImprovement({ ...base, breaksAfter: 3 })).toBe(false);
  });

  it("refuses a change that fixes more than it breaks but still breaks something that held", () => {
    // Four fixed, one regressed: the totals favour it and it is still refused,
    // because trading one failure for another is not an improvement.
    expect(isImprovement({ breaksBefore: 5, breaksAfter: 1, regressed: ["payback period"], nominalFell: false })).toBe(false);
  });

  it("refuses a change that is worse where it started, however well it sweeps", () => {
    expect(isImprovement({ breaksBefore: 9, breaksAfter: 0, regressed: [], nominalFell: true })).toBe(false);
  });
});

/*
 * End to end, through the real code path, with nothing hand-built.
 *
 * Every other test that needs a particular refusal builds the baseline report
 * or bends a lab to produce it. These two do neither: runVariations is called
 * for real, its "breaks" verdict comes from the engineering lab's own words,
 * and that verdict is what triggers the redesign. The labs are the ordinary
 * fakes that reimplement the real formulae, so every figure below follows from
 * physics rather than from a fixture.
 */
describe("end to end: a real break drives a real redesign", () => {
  it("keeps the change when re-measuring really does clear the breaks", async () => {
    const inputs = { beam: BEAM };

    // Step one: the real variation path finds the break.
    const variation = await runVariations({ candidate: engineeringCandidate, inputs, labs: labs() });
    expect(variation.error).toBeUndefined();
    const overload = variation.outcomes.find((o) => o.condition.key === "load-150")!;
    expect(overload.verdict).toBe("breaks");
    // The verdict is the lab's own, quoted in the delta's standard.
    expect(overload.deltas.find((d) => d.label === "safety factor")!.standard).toContain(
      'the lab calls a safety factor under 2 "marginal"'
    );
    expect(variation.broke.map((b) => b.label)).toEqual(["safety factor"]);

    // Step two: that break, and only that, drives the redesign.
    const report = await runRedesign({ candidate: engineeringCandidate, inputs, baseline: variation, labs: labs() });
    expect(report.attempted).toBe(true);
    expect(report.kept).toBeDefined();
    expect(report.kept!.variable).toBe("beam.height_m");
    expect(report.kept!.breaksBefore).toBe(2);
    expect(report.kept!.breaksAfter).toBe(0);

    // Step three: the kept version really is measured, and really holds.
    const after = report.kept!.report!;
    expect(after.broke).toEqual([]);
    expect(after.outcomes.find((o) => o.condition.key === "load-150")!.verdict).not.toBe("breaks");
  });

  /*
   * A real refusal, from physics rather than a sabotaged lab.
   *
   * At 13 kN/m the beam is comfortably safe and every load and tolerance
   * condition holds: I = 0.05 * 0.1^3 / 12 = 4.16667e-6, sigma = 6500 * 0.05 /
   * I = 78.0 MPa, safety factor 250 / 78 = 3.205. The one condition that breaks
   * it is the supplier substituting ABS, whose yield is 44 MPa: 44 / 78 = 0.564,
   * which the lab calls "fails".
   *
   * Making the section 15% deeper drops the stress to 58.98 MPa, so in steel it
   * improves to 4.238 -- but in ABS it is still only 44 / 58.98 = 0.746, and
   * still "fails". A 15% deeper beam does not survive a material five times
   * weaker, and the module must refuse the change rather than claim progress
   * because one number moved.
   */
  it("refuses the change when the real numbers still break the same condition", async () => {
    const inputs = { beam: { ...BEAM, load_N_per_m: 13_000 } };
    const alternatives = ["ABS plastic"];

    const variation = await runVariations({
      candidate: engineeringCandidate, inputs, labs: labs(), materialAlternatives: alternatives,
    });
    expect(variation.baseline.safetyFactor as number).toBeCloseTo(3.2051, 4);
    expect(variation.baseline.safetyVerdict).toBe("safe");

    const substitution = variation.outcomes.find((o) => o.condition.key === "material-ABS plastic")!;
    expect(substitution.verdict).toBe("breaks");
    expect(substitution.measured.safetyFactor as number).toBeCloseTo(0.5641, 4);
    // Nothing else broke, so the comparison turns on this one condition.
    expect(variation.outcomes.filter((o) => o.verdict === "breaks")).toHaveLength(1);

    const report = await runRedesign({
      candidate: engineeringCandidate, inputs, baseline: variation, labs: labs(), materialAlternatives: alternatives,
    });

    expect(report.attempted).toBe(true);
    expect(report.kept).toBeUndefined();
    const deeper = report.attempts.find((a) => a.lever === "deeper-section")!;
    expect(deeper.verdict).toBe("rejected");
    expect(deeper.breaksBefore).toBe(1);
    expect(deeper.breaksAfter).toBe(1);
    expect(deeper.note).toContain("the same 1 condition still break");
    // The steel figure really did improve; that is what makes the refusal
    // meaningful rather than a failure to measure.
    expect(deeper.report!.baseline.safetyFactor as number).toBeCloseTo(4.2389, 3);
    // And in ABS it is still failing.
    const stillBroken = deeper.report!.outcomes.find((o) => o.condition.key === "material-ABS plastic")!;
    expect(stillBroken.measured.safetyFactor as number).toBeCloseTo(0.746, 3);
    expect(stillBroken.verdict).toBe("breaks");
    // All four levers were tried before giving up (the three geometric levers
    // are rejected against real numbers; stronger-material is not-run against
    // the offline mock table, which lists only ABS at 44 MPa).
    expect(report.attempts.map((a) => a.lever)).toEqual([
      "deeper-section",
      "wider-section",
      "shorter-span",
      "stronger-material",
    ]);
    expect(report.attempts.slice(0, 3).every((a) => a.verdict === "rejected")).toBe(true);
    expect(report.attempts[3].verdict).toBe("not-run");
  });

  it("re-runs the material substitutions too, not only the conditions it finds by default", async () => {
    // The guard this pins: dropping materialAlternatives on the re-run would
    // leave no shared material condition, and the comparison would silently
    // narrow to the load and tolerance cases.
    const inputs = { beam: { ...BEAM, load_N_per_m: 13_000 } };
    const variation = await runVariations({
      candidate: engineeringCandidate, inputs, labs: labs(), materialAlternatives: ["ABS plastic"],
    });
    const report = await runRedesign({
      candidate: engineeringCandidate, inputs, baseline: variation, labs: labs(), materialAlternatives: ["ABS plastic"],
    });
    const keys = report.attempts[0].report!.outcomes.map((o) => o.condition.key);
    expect(keys).toContain("material-ABS plastic");
  });
});

describe("the business domain", () => {
  /*
   * arpu 18, margin 72%, churn 0.06, cac 45:
   * ltv = 18 * 0.72 / 0.06 = 216
   * ltv/cac = 216 / 45 = 4.8, payback = 45 / 12.96 = 3.472 -> "healthy"
   * The variation engine doubles cac to 90: ltv/cac = 2.4, which breaks.
   */
  const ECONOMICS = { unitEconomics: { arpuPerMonth: 18, grossMarginPct: 72, churnPerMonth: 0.06, cac: 45 } };

  it("reaches for acquisition cost first, because it is the denominator", async () => {
    const report = await redesignFor(ECONOMICS, businessCandidate);
    expect(report.kept?.variable).toBe("unitEconomics.cac");
    // 20% lower: 45 * 0.8 = 36.
    expect(report.kept?.to).toBe(36);
  });

  it("re-measures the ratio from the real formula", async () => {
    const report = await redesignFor(ECONOMICS, businessCandidate);
    const after = report.kept!.report!;
    // ltv unchanged at 216; 216 / 36 = 6.0.
    expect(after.baseline.ltv as number).toBeCloseTo(216, 6);
    expect(after.baseline.ltvToCac as number).toBeCloseTo(6, 6);
    // Doubling 36 gives 72, so 216 / 72 = 3.0, still at the lab's own line.
    const doubled = after.outcomes.find((o) => o.condition.key === "cac-200");
    expect(doubled!.deltas.find((d) => d.label === "lifetime value over acquisition cost")!.varied).toBeCloseTo(3, 6);
    expect(doubled!.verdict).not.toBe("breaks");
  });

  it("changes only the one figure it said it would", async () => {
    const report = await redesignFor(ECONOMICS, businessCandidate);
    const revised = report.revisedInputs!.unitEconomics as Record<string, number>;
    expect(revised).toEqual({ arpuPerMonth: 18, grossMarginPct: 72, churnPerMonth: 0.06, cac: 36 });
  });
});

describe("it survives a lab that fails", () => {
  it("reports a lab that throws while re-measuring, instead of losing the attempt", async () => {
    const baseline = await runVariations({ candidate: engineeringCandidate, inputs: { beam: BEAM }, labs: labs() });
    const broken = labs({ runBeamBending: unavailable("the beam lab") as unknown as VariationLabs["runBeamBending"] });
    const report = await runRedesign({ candidate: engineeringCandidate, inputs: { beam: BEAM }, baseline, labs: broken });

    expect(report.kept).toBeUndefined();
    expect(report.attempts.length).toBeGreaterThan(0);
    expect(report.attempts.every((a) => a.verdict === "not-run")).toBe(true);
    expect(report.attempts[0].note).toContain("the beam lab is not installed");
  });

  it("stops when cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const baseline = await runVariations({ candidate: engineeringCandidate, inputs: { beam: BEAM }, labs: labs() });
    const report = await runRedesign({
      candidate: engineeringCandidate, inputs: { beam: BEAM }, baseline, labs: labs(), signal: controller.signal,
    });
    expect(report.attempts).toEqual([]);
    expect(report.kept).toBeUndefined();
  });
});

describe("the report tells the truth about what it is", () => {
  it("calls a kept change a prediction, not a tested build", async () => {
    const report = await redesignFor({ beam: BEAM });
    const text = describeRedesign(report);
    expect(text).toContain("computational prediction from the same tools, not a tested build");
  });

  it("states the bound, so a kept change is not mistaken for an unlimited one", async () => {
    const report = await redesignFor({ beam: BEAM });
    const text = describeRedesign(report);
    expect(text).toContain("dimensions within 15%");
    expect(text).toContain("would always \"survive\" and would mean nothing");
  });

  it("shows the variable, both values and the change in breaking conditions", async () => {
    const report = await redesignFor({ beam: BEAM });
    const text = describeRedesign(report);
    expect(text).toContain("beam.height_m 0.1 → 0.115");
    expect(text).toContain("breaking conditions 2 → 0");
    expect(text).toContain("KEPT");
  });

  it("limits how many changes it will try when asked", async () => {
    const noEffect = designChangeHasNoEffect();
    const baseline = await runVariations({ candidate: engineeringCandidate, inputs: { beam: BEAM }, labs: noEffect });
    const report = await runRedesign({
      candidate: engineeringCandidate, inputs: { beam: BEAM }, baseline, labs: noEffect, maxAttempts: 1,
    });
    expect(report.attempts).toHaveLength(1);
  });
});
