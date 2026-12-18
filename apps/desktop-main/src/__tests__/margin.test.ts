import { runMargin, describeMargin, marginAxesFor, BISECTION_TOLERANCE } from "../labs/margin.js";
import type { VariationLabs } from "../labs/variation.js";

/*
 * The labs here do the real arithmetic.
 *
 * Nothing is canned: the beam lab solves I = b h^3 / 12 and sigma = (w L^2 / 8)(h/2)/I,
 * and the economics lab reproduces tools/lab-runner/business_calc.py line for line,
 * including its "healthy at 3x with payback inside 18 months" rule. A sweep that
 * finds a flip has therefore found a real one, and the factor it reports can be
 * checked against the closed-form threshold by hand.
 */

const beamLab = async (inputs: Record<string, number>): Promise<Record<string, unknown>> => {
  const { span_m: L, width_m: b, height_m: h, load_N_per_m: w, yield_strength_Pa: yieldPa } = inputs;
  const I = (b * h ** 3) / 12;
  const sigma = ((w * L * L) / 8) * (h / 2) / I;
  const safetyFactor = yieldPa / sigma;
  return {
    second_moment_m4: I,
    max_stress_Pa: sigma,
    safety_factor: safetyFactor,
    safety_verdict: safetyFactor >= 2 ? "safe" : safetyFactor >= 1.3 ? "marginal" : "fails",
  };
};

const economicsLab = async (inputs: {
  arpuPerMonth: number;
  grossMarginPct: number;
  churnPerMonth: number;
  cac: number;
}): Promise<Record<string, unknown>> => {
  const monthly = inputs.arpuPerMonth * (inputs.grossMarginPct / 100);
  const ltv = monthly / inputs.churnPerMonth;
  const paybackMonths = inputs.cac / monthly;
  const verdict =
    ltv >= 3 * inputs.cac && paybackMonths <= 18 ? "healthy" : ltv >= 1.5 * inputs.cac ? "risky" : "underwater";
  return { ltv, payback_months: paybackMonths, ltv_to_cac: ltv / inputs.cac, verdict };
};

const columnLab = async (inputs: Record<string, unknown>): Promise<Record<string, unknown>> => {
  const L = Number(inputs.length_m);
  const E = Number(inputs.youngs_modulus_Pa);
  const I = Number(inputs.second_moment_m4);
  return { euler_critical_load_kN: (Math.PI ** 2 * E * I) / (L * L) / 1000 };
};

const labs = (overrides: Partial<VariationLabs> = {}): VariationLabs =>
  ({
    runBeamBending: beamLab,
    runColumnBuckling: columnLab,
    runHeatConduction: async () => ({ heat_flow_W: 1 }),
    runMaterialLookup: async () => ({}),
    runCircuit: async () => ({ nodeVoltages: {}, elements: [] }),
    runDock: async () => ({}),
    runUnitEconomics: economicsLab,
    ...overrides,
  }) as unknown as VariationLabs;

/** A beam whose safety factor is 2.45: safe, with room above the 2.0 line. */
const BEAM_INPUTS = {
  beam: { span_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 17000, yield_strength_Pa: 250e6 },
};
/** LTV/CAC of exactly 4.0 and payback of 5 months: healthy, with room. */
const BUSINESS_INPUTS = {
  unitEconomics: { arpuPerMonth: 50, grossMarginPct: 80, churnPerMonth: 0.05, cac: 200 },
};

const beamCandidate = { id: "c1", title: "Shelf bracket", domain: "engineering" as const };
const businessCandidate = { id: "c2", title: "Subscription", domain: "business" as const };

describe("how much room a design has before it breaks", () => {
  it("sweeps the load until the beam lab stops calling it safe", async () => {
    const report = await runMargin({ candidate: beamCandidate, inputs: BEAM_INPUTS, labs: labs() });

    expect(report.attempted).toBe(true);
    const load = report.margins.find((margin) => margin.axis === "beam-load");
    expect(load).toBeDefined();
    expect(load?.nominalVerdict).toBe("safe");
    expect(load?.flipVerdict).toBe("marginal");

    /*
     * The beam is safe at a safety factor of 2.0, and its nominal factor is
     * 250e6 / sigma = 2.4509803921568634, so the load can rise by
     * 2.4509803921568634 / 2 = 1.2254901960784317 before the lab's verdict
     * changes. The reported flip is the first factor known to fail, so it sits
     * at or just above that, inside the bisection tolerance.
     */
    const analyticThreshold = 2.4509803921568634 / 2;
    expect(load?.flipFactor).toBeGreaterThanOrEqual(analyticThreshold);
    expect(load?.flipFactor).toBeLessThanOrEqual(analyticThreshold + BISECTION_TOLERANCE);
    expect(load?.flipFactor).toBeCloseTo(1.2266, 3);

    // The value, not just the multiplier: 17000 N/m x 1.2266.
    expect(load?.nominalValue).toBe(17000);
    expect(load?.flipValue).toBeCloseTo(17000 * load!.flipFactor!, 6);
    expect(load?.headroomPct).toBeCloseTo(22.66, 1);
  });

  it("reports a sweep that found no flip as the end of the range, not as no limit", async () => {
    // Same beam with a tenth of the load: a safety factor of 24.5 cannot be
    // pushed under 2.0 inside the range the sweep covers.
    const strong = { beam: { ...BEAM_INPUTS.beam, load_N_per_m: 1700 } };
    const report = await runMargin({ candidate: beamCandidate, inputs: strong, labs: labs() });

    const load = report.margins.find((margin) => margin.axis === "beam-load");
    expect(load?.flipFactor).toBeUndefined();
    expect(load?.searchedTo).toBe(4);
    expect(describeMargin(report)).toContain("no flip found, which is not the same as no limit");
  });

  it("counts the lab calls a sweep spent", async () => {
    const report = await runMargin({ candidate: beamCandidate, inputs: BEAM_INPUTS, labs: labs() });
    const load = report.margins.find((margin) => margin.axis === "beam-load");
    // Two coarse steps to bracket the flip, then four to bisect to 1%.
    expect(load?.labCalls).toBe(6);
  });

  it("judges each subsystem by its own lab, not by the first one that matches", async () => {
    /*
     * A candidate with both a beam and a column. If the column's axial load
     * were judged by the beam's verdict, raising it would change nothing and
     * the sweep would report no flip at all.
     */
    const both = {
      ...BEAM_INPUTS,
      column: { length_m: 3, youngs_modulus_Pa: 200e9, second_moment_m4: 4.9e-7, axial_load_kN: 80 },
    };
    const report = await runMargin({ candidate: beamCandidate, inputs: both, labs: labs() });

    const column = report.margins.find((margin) => margin.axis === "column-load");
    expect(column?.subsystem).toBe("column");
    expect(column?.nominalVerdict).toBe("stands");
    expect(column?.flipVerdict).toBe("buckles");

    // Pcr = pi^2 E I / L^2 = 107.49 kN against a stated 80 kN, so the load can
    // rise by 107.49 / 80 = 1.3436 before the column no longer carries it.
    const critical = (Math.PI ** 2 * 200e9 * 4.9e-7) / 9 / 1000;
    expect(column?.flipFactor).toBeGreaterThanOrEqual(critical / 80);
    expect(column?.flipFactor).toBeLessThanOrEqual(critical / 80 + BISECTION_TOLERANCE);

    // And the beam still has its own, different margin.
    const load = report.margins.find((margin) => margin.axis === "beam-load");
    expect(load?.flipFactor).toBeCloseTo(1.2266, 3);
    expect(load?.flipFactor).not.toBeCloseTo(column!.flipFactor!, 2);
  });

  it("says there is no margin to measure where no line exists", async () => {
    // Fourier's law returns a heat flow and the proposal states no limit for it.
    const report = await runMargin({
      candidate: beamCandidate,
      inputs: { conduction: { area_m2: 1, delta_T_K: 20, thickness_m: 0.1, conductivity_W_per_mK: 0.04 } },
      labs: labs(),
    });

    // Every axis this candidate has is lineless, so the whole report refuses
    // and gives the lab's own reason, rather than reporting a margin of zero.
    expect(report.attempted).toBe(false);
    expect(report.stoppedBecause).toBe("no-axes");
    expect(report.noAxes?.why).toContain("no limit to judge it against");
    expect(describeMargin(report)).toContain("not run");
  });

  it("still measures the subsystems that do have a line when another does not", async () => {
    // A beam (which has a line) alongside conduction (which has none).
    const mixed = {
      ...BEAM_INPUTS,
      conduction: { area_m2: 1, delta_T_K: 20, thickness_m: 0.1, conductivity_W_per_mK: 0.04 },
    };
    const report = await runMargin({ candidate: beamCandidate, inputs: mixed, labs: labs() });

    expect(report.attempted).toBe(true);
    const heat = report.margins.find((margin) => margin.axis === "heat-delta");
    expect(heat?.flipFactor).toBeUndefined();
    expect(heat?.noLine).toContain("no limit to judge it against");
    expect(report.margins.find((margin) => margin.axis === "beam-load")?.flipFactor).toBeCloseTo(1.2266, 3);
  });

  it("refuses a domain with nothing to sweep rather than inventing a parameter", async () => {
    const report = await runMargin({
      candidate: { id: "c3", title: "Candidate compound", domain: "drug" },
      inputs: { smiles: "CC(=O)Oc1ccccc1C(=O)O" },
      labs: labs(),
    });

    expect(report.attempted).toBe(false);
    expect(report.stoppedBecause).toBe("no-axes");
    expect(report.margins).toEqual([]);
    expect(report.noAxes?.why).toContain("no operating parameter to sweep");
    expect(marginAxesFor("drug")).toEqual([]);
  });
});

describe("what happens when several things go wrong at once", () => {
  it("measures a pair that is survivable apart and not together", async () => {
    const report = await runMargin({ candidate: businessCandidate, inputs: BUSINESS_INPUTS, labs: labs() });

    const cac = report.margins.find((margin) => margin.axis === "cac");
    const churn = report.margins.find((margin) => margin.axis === "churn");
    expect(cac?.nominalVerdict).toBe("healthy");
    // LTV is 800 against a CAC of 200, so either can worsen by 4/3 before the
    // ratio drops under 3 and the lab stops calling it healthy.
    expect(cac?.flipFactor).toBeGreaterThanOrEqual(4 / 3);
    expect(cac?.flipFactor).toBeLessThanOrEqual(4 / 3 + BISECTION_TOLERANCE);
    expect(churn?.flipFactor).toBeCloseTo(cac!.flipFactor!, 6);

    const together = report.combined.find((entry) => entry.axes.includes("cac") && entry.axes.includes("churn"));
    expect(together).toBeDefined();
    expect(together?.fractionOfEachMargin).toBe(0.5);
    expect(together?.failedTogether).toBe(true);
    expect(together?.verdict).toBe("risky");

    /*
     * The point of the case, checked independently.
     *
     * Both are loaded to half their own room, a factor of about 1.168. Alone,
     * each leaves the ratio at 3.42 and the lab still calls it healthy; applied
     * together the ratio is 2.93 and it does not. The combined case is the only
     * thing in this report that catches that.
     */
    const [cacFactor, churnFactor] = together!.factors;
    const base = BUSINESS_INPUTS.unitEconomics;
    const alone = async (over: Partial<typeof base>) =>
      (await economicsLab({ ...base, ...over })).verdict;
    expect(await alone({ cac: base.cac * cacFactor })).toBe("healthy");
    expect(await alone({ churnPerMonth: base.churnPerMonth * churnFactor })).toBe("healthy");
    expect(await alone({ cac: base.cac * cacFactor, churnPerMonth: base.churnPerMonth * churnFactor })).toBe("risky");
  });

  it("does not pair axes from different subsystems, which share no verdict", async () => {
    const both = {
      ...BEAM_INPUTS,
      column: { length_m: 3, youngs_modulus_Pa: 200e9, second_moment_m4: 4.9e-7, axial_load_kN: 80 },
    };
    const report = await runMargin({ candidate: beamCandidate, inputs: both, labs: labs() });

    expect(report.margins.filter((margin) => margin.flipFactor !== undefined).length).toBe(2);
    expect(report.combined).toEqual([]);
  });

  it("holds a combined case open rather than claiming it when the lab refuses", async () => {
    let calls = 0;
    const flaky = labs({
      runUnitEconomics: (async (inputs: Parameters<typeof economicsLab>[0]) => {
        calls += 1;
        // Let the two sweeps finish, then fail the combined measurement.
        if (calls > 15) throw new Error("the economics lab refused these inputs");
        return economicsLab(inputs);
      }) as VariationLabs["runUnitEconomics"],
    });

    const report = await runMargin({ candidate: businessCandidate, inputs: BUSINESS_INPUTS, labs: flaky });
    const together = report.combined[0];
    expect(together?.verdict).toBe("not-run");
    expect(together?.failedTogether).toBe(false);
    expect(together?.error).toContain("refused");
    expect(together?.note).toContain("nothing is claimed about it");
  });
});

describe("the sweep is bounded", () => {
  it("stops on the budget with a fake clock and says which axes it never reached", async () => {
    let clock = 0;
    const report = await runMargin({
      candidate: businessCandidate,
      inputs: BUSINESS_INPUTS,
      labs: labs(),
      budgetMs: 1000,
      // Every reading of the clock advances it, so the budget is spent without
      // the test waiting for any real time to pass.
      now: () => (clock += 400),
    });

    expect(report.stoppedBecause).toBe("budget");
    expect(report.notReached).toBeDefined();
    expect(report.notReached!.length).toBeGreaterThan(0);
    expect(clock).toBeLessThan(10_000);
  });

  it("stops when the run is cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const report = await runMargin({
      candidate: businessCandidate,
      inputs: BUSINESS_INPUTS,
      labs: labs(),
      signal: controller.signal,
    });

    expect(report.stoppedBecause).toBe("cancelled");
    expect(report.notReached).toEqual(["cac", "churn"]);
  });

  it("honours a tighter step budget", async () => {
    const report = await runMargin({
      candidate: beamCandidate,
      inputs: { beam: { ...BEAM_INPUTS.beam, load_N_per_m: 1700 } },
      labs: labs(),
      maxSteps: 2,
    });

    const load = report.margins.find((margin) => margin.axis === "beam-load");
    // Two coarse steps only, so the search reaches 1.5x rather than 4x.
    expect(load?.labCalls).toBe(2);
    expect(load?.searchedTo).toBe(1.5);
  });
});

describe("the report reads plainly", () => {
  it("states the headroom, the verdict it flips to, and the combined cases", async () => {
    const report = await runMargin({ candidate: businessCandidate, inputs: BUSINESS_INPUTS, labs: labs() });
    const text = describeMargin(report);

    expect(text).toContain('How much room "Subscription" has before it breaks');
    expect(text).toContain("cost of acquiring a customer");
    expect(text).toContain('then the lab calls it "risky"');
    expect(text).toContain("Several things going wrong at once");
    expect(text).toContain("FAILS");
  });
});
