import { runStressMix, describeStressMix, wilsonInterval } from "../labs/stress-mix.js";
import { runMargin } from "../labs/margin.js";
import type { VariationLabs } from "../labs/variation.js";
import type { LabResults } from "../db.js";
import { exploreCandidates } from "../analysis-agents.js";
import type { ExplorerLabs } from "../labs/explorer.js";
import type { CircuitComponent } from "../labs/lab-runner.js";

/*
 * The labs here do the real arithmetic, as in margin.test.ts: the beam lab
 * solves I = b h^3 / 12 and sigma = (w L^2 / 8)(h/2)/I, and the column lab
 * solves Pcr = pi^2 E I / L^2. A corner or a sample that breaks has therefore
 * broken for a real reason, and the figures can be checked by hand.
 */

const beamLab = async (inputs: Record<string, number>): Promise<Record<string, unknown>> => {
  const { span_m: L, width_m: b, height_m: h, load_N_per_m: w, yield_strength_Pa: yieldPa } = inputs;
  const I = (b * h ** 3) / 12;
  const sigma = ((w * L * L) / 8) * (h / 2) / I;
  const safetyFactor = yieldPa / sigma;
  return {
    safety_factor: safetyFactor,
    safety_verdict: safetyFactor >= 2 ? "safe" : safetyFactor >= 1.3 ? "marginal" : "fails",
  };
};

const columnLab = async (inputs: Record<string, unknown>): Promise<Record<string, unknown>> => {
  const L = Number(inputs.length_m);
  const E = Number(inputs.youngs_modulus_Pa);
  const I = Number(inputs.second_moment_m4);
  return { euler_critical_load_kN: (Math.PI ** 2 * E * I) / (L * L) / 1000 };
};

const economicsLab = async (inputs: {
  arpuPerMonth: number;
  grossMarginPct: number;
  churnPerMonth: number;
  cac: number;
}): Promise<Record<string, unknown>> => {
  const monthly = inputs.arpuPerMonth * (inputs.grossMarginPct / 100);
  const ltv = monthly / inputs.churnPerMonth;
  const payback = inputs.cac / monthly;
  return {
    ltv,
    payback_months: payback,
    ltv_to_cac: ltv / inputs.cac,
    verdict: ltv >= 3 * inputs.cac && payback <= 18 ? "healthy" : ltv >= 1.5 * inputs.cac ? "risky" : "underwater",
  };
};

const unavailable = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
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

const BEAM = { span_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 17000, yield_strength_Pa: 250e6 };
const COLUMN = { length_m: 3, youngs_modulus_Pa: 200e9, second_moment_m4: 4.9e-7, axial_load_kN: 80 };

const candidate = { id: "cand-1", title: "Shelf bracket", domain: "engineering" as const };

describe("the worst-case corner", () => {
  it("judges each corner by that subsystem's own lab", async () => {
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM, column: COLUMN },
      labs: labs(),
      trials: 8,
    });

    const beam = report.subsystems.find((entry) => entry.subsystem === "beam");
    const column = report.subsystems.find((entry) => entry.subsystem === "column");

    // The beam lab's words, and only the beam lab's.
    expect(beam?.nominalVerdict).toBe("safe");
    expect(["safe", "marginal", "fails"]).toContain(beam?.corner?.verdict);
    // The column lab's words, which the beam lab never produces.
    expect(column?.nominalVerdict).toBe("stands");
    expect(["stands", "buckles"]).toContain(column?.corner?.verdict);

    // Every axis of the subsystem is at its worst factor in the corner at once.
    expect(Object.keys(beam!.corner!.factors)).toEqual(["beam-load"]);
    expect(beam!.corner!.factors["beam-load"]).toBeCloseTo(beam!.axes[0]!.worstFactor, 6);
  });

  it("takes each axis's worst factor from its measured flip, inside the stated range", async () => {
    const report = await runStressMix({ candidate, inputs: { beam: BEAM }, labs: labs(), trials: 4 });

    const beam = report.subsystems.find((entry) => entry.subsystem === "beam");
    const axis = beam!.axes[0]!;
    expect(axis.axis).toBe("beam-load");
    expect(axis.direction).toBe("up");
    // The load axis is swept upward, so its stated range runs from nominal to 4x.
    expect(axis.minFactor).toBe(1);
    expect(axis.maxFactor).toBe(4);
    // Safety factor 2.4509803921568634 against the lab's 2.0 line, so the load
    // can rise by 1.2254901960784317 before the verdict changes.
    expect(axis.worstFactor).toBeCloseTo(1.2266, 3);
    expect(axis.worstFactor).toBeGreaterThanOrEqual(axis.minFactor);
    expect(axis.worstFactor).toBeLessThanOrEqual(axis.maxFactor);
  });

  it("falls back to how far the sweep searched when nothing flipped", async () => {
    // A tenth of the load: safety factor 24.5, which 4x cannot push under 2.0.
    const report = await runStressMix({
      candidate,
      inputs: { beam: { ...BEAM, load_N_per_m: 1700 } },
      labs: labs(),
      trials: 4,
    });

    const axis = report.subsystems[0]!.axes[0]!;
    expect(axis.worstFactor).toBe(4);
    // Safety factor at 4x load is 6.13, so even the corner holds.
    expect(report.subsystems[0]?.corner?.held).toBe(true);
  });
});

describe("the sampled combinations", () => {
  it("gives an identical sample for the same candidate id, and a different one for another", async () => {
    const run = (id: string) =>
      runStressMix({ candidate: { ...candidate, id }, inputs: { beam: BEAM }, labs: labs(), trials: 16 });

    const first = await run("cand-1");
    const again = await run("cand-1");
    const other = await run("cand-2");

    expect(first.subsystems[0]?.sample).toEqual(again.subsystems[0]?.sample);
    expect(first.subsystems[0]?.sample?.seed).toBe(again.subsystems[0]?.sample?.seed);
    expect(other.subsystems[0]?.sample?.seed).not.toBe(first.subsystems[0]?.sample?.seed);
  });

  it("counts every trial it ran and labels the share exactly", async () => {
    const report = await runStressMix({ candidate, inputs: { beam: BEAM }, labs: labs(), trials: 10 });

    const sample = report.subsystems[0]!.sample!;
    expect(sample.trials).toBe(10);
    expect(sample.held + sample.broke + (sample.notRun ?? 0)).toBe(10);
    expect(sample.label).toBe("share of sampled combinations within these ranges");
  });

  it("matches the published Wilson interval for 10 of 10", async () => {
    /*
     * The beam at a tenth of its load holds everywhere inside its own range,
     * so the sample is ten held out of ten. Wilson's 95% interval for 10/10 at
     * n = 10 is 0.7225 to 1.0, which is the point of using it: ten for ten is
     * not proof of certainty.
     */
    const report = await runStressMix({
      candidate,
      inputs: { beam: { ...BEAM, load_N_per_m: 1700 } },
      labs: labs(),
      trials: 10,
    });

    const sample = report.subsystems[0]!.sample!;
    expect(sample.held).toBe(10);
    expect(sample.broke).toBe(0);
    expect(sample.share).toBe(1);
    expect(sample.wilsonLow).toBeCloseTo(0.722459831, 6);
    expect(sample.wilsonHigh).toBe(1);
  });

  it("matches the published Wilson interval for 0 of 10", async () => {
    /*
     * A beam sized to a safety factor of exactly 2.0 sits on the lab's line, so
     * every combination above nominal breaks: zero held out of ten. Wilson for
     * 0/10 is 0.0 to 0.2775 -- not zero, because ten failures do not prove the
     * design never holds.
     */
    const report = await runStressMix({
      candidate,
      inputs: { beam: { ...BEAM, load_N_per_m: 20833.333333333336 } },
      labs: labs(),
      trials: 10,
    });

    const sample = report.subsystems[0]!.sample!;
    expect(sample.held).toBe(0);
    expect(sample.broke).toBe(10);
    expect(sample.share).toBe(0);
    expect(sample.wilsonLow).toBe(0);
    expect(sample.wilsonHigh).toBeCloseTo(0.277540169, 6);
  });

  it("samples every axis of a subsystem together, not one at a time", async () => {
    const report = await runStressMix({
      candidate: { id: "cand-3", title: "Subscription", domain: "business" },
      inputs: { unitEconomics: { arpuPerMonth: 50, grossMarginPct: 80, churnPerMonth: 0.05, cac: 200 } },
      labs: labs(),
      trials: 12,
    });

    const business = report.subsystems.find((entry) => entry.subsystem === "unitEconomics");
    expect(business?.axes.map((axis) => axis.axis).sort()).toEqual(["cac", "churn"]);
    // Every axis at ITS OWN worst, checked by value: a corner that moved only
    // the first axis and left the rest at nominal would match the key set.
    for (const axis of business!.axes) {
      expect(business!.corner!.factors[axis.axis]).toBeCloseTo(axis.worstFactor, 6);
      expect(business!.corner!.factors[axis.axis]).toBeGreaterThan(1);
    }
    expect(Object.keys(business!.corner!.factors).sort()).toEqual(["cac", "churn"]);
    // Both axes at their worst at once leaves the ratio well under 3.
    expect(business?.corner?.held).toBe(false);
    expect(business?.corner?.verdict).toBe("risky");
  });
});

describe("the ranges and the counts are the measured ones", () => {
  it("clamps a worst factor that falls outside the axis's stated range", async () => {
    /*
     * margin's own sweep is bounded by construction, so the clamp cannot be
     * reached through it. Handing runStressMix a margin whose flip sits outside
     * the range is how a caller reaches it -- and the only way to tell a real
     * clamp from a no-op.
     */
    const measured = await runMargin({ candidate, inputs: { beam: BEAM }, labs: labs() });
    const beyond = {
      ...measured,
      margins: measured.margins.map((entry) =>
        entry.axis === "beam-load" ? { ...entry, flipFactor: 9, searchedTo: undefined } : entry
      ),
    };

    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM },
      labs: labs(),
      margin: beyond,
      trials: 3,
    });

    const axis = report.subsystems[0]!.axes[0]!;
    expect(axis.maxFactor).toBe(4);
    expect(axis.worstFactor).toBe(4);
    expect(report.subsystems[0]?.corner?.factors["beam-load"]).toBe(4);

    // And below the range, not only above it.
    const under = {
      ...measured,
      margins: measured.margins.map((entry) =>
        entry.axis === "beam-load" ? { ...entry, flipFactor: 0.001, searchedTo: undefined } : entry
      ),
    };
    const low = await runStressMix({ candidate, inputs: { beam: BEAM }, labs: labs(), margin: under, trials: 3 });
    expect(low.subsystems[0]?.axes[0]?.worstFactor).toBe(1);
  });

  it("counts a refused trial as not-run and keeps it out of the share", async () => {
    /*
     * The share and the interval are about the trials the lab actually judged.
     * A lab that refuses part of the range -- a missing tool, a solver that
     * will not converge -- must not be counted as either holding or breaking.
     */
    const base = { unitEconomics: { arpuPerMonth: 50, grossMarginPct: 80, churnPerMonth: 0.05, cac: 200 } };
    const measured = await runMargin({
      candidate: { id: "cand-notrun", title: "Subscription", domain: "business" },
      inputs: base,
      labs: labs(),
    });

    const report = await runStressMix({
      candidate: { id: "cand-notrun", title: "Subscription", domain: "business" },
      inputs: base,
      labs: labs({
        runUnitEconomics: (async (inputs: { cac: number; arpuPerMonth: number; grossMarginPct: number; churnPerMonth: number }) => {
          if (inputs.cac > 240) throw new Error("the unit economics model is not installed");
          return economicsLab(inputs);
        }) as VariationLabs["runUnitEconomics"],
      }),
      margin: measured,
      trials: 30,
    });

    const sample = report.subsystems[0]!.sample!;
    expect(sample.notRun).toBeGreaterThan(0);
    expect(sample.held + sample.broke + sample.notRun!).toBe(sample.trials);
    expect(sample.held + sample.broke).toBeLessThan(sample.trials);

    // The denominator is the judged trials, not every trial attempted.
    const judged = sample.held + sample.broke;
    expect(sample.share).toBeCloseTo(sample.held / judged, 6);
    expect(sample.share).not.toBeCloseTo(sample.held / sample.trials, 6);

    // Wilson uses that same denominator, computed here independently.
    const z = 1.96;
    const p = sample.held / judged;
    const denominator = 1 + (z * z) / judged;
    const centre = (p + (z * z) / (2 * judged)) / denominator;
    const half = (z / denominator) * Math.sqrt((p * (1 - p)) / judged + (z * z) / (4 * judged * judged));
    expect(sample.wilsonLow).toBeCloseTo(Math.max(0, centre - half), 5);
    expect(sample.wilsonHigh).toBeCloseTo(Math.min(1, centre + half), 5);
  });

  it("drops an axis a handed-over margin claims but these inputs cannot move", async () => {
    /*
     * The `margin` parameter does not promise that the margin and the inputs
     * came from the same sweep. Handed one measured elsewhere, the corner used
     * to move an axis that does not apply, fail to assemble at all, and be
     * recorded as a corner nobody could measure -- where the record's own
     * `held` was unpinned, so it could have claimed that corner held.
     *
     * The axis is dropped instead, which keeps the corner measurable and makes
     * that branch unreachable rather than merely defended.
     */
    const report = await runStressMix({
      candidate: { id: "inconsistent-margin", title: "Margin from another proposal", domain: "business" },
      // Only cac is present; churn has nothing to scale.
      inputs: { unitEconomics: { cac: 40, arpu: 12, grossMarginPct: 80 } },
      labs: labs(),
      trials: 3,
      margin: {
        candidateId: "inconsistent-margin",
        candidateTitle: "Margin from another proposal",
        attempted: true,
        margins: [
          { axis: "cac", label: "cost of acquiring a customer", variable: "unitEconomics.cac",
            subsystem: "unitEconomics", direction: "up", basis: "probe", flipFactor: 2, labCalls: 1 },
          { axis: "churn", label: "monthly churn", variable: "unitEconomics.churnPerMonth",
            subsystem: "unitEconomics", direction: "up", basis: "probe", flipFactor: 1.5, labCalls: 1 },
        ],
        combined: [],
        stoppedBecause: "complete",
        labCalls: 2,
      } as unknown as Parameters<typeof runStressMix>[0]["margin"],
    });

    const entry = report.subsystems.find((item) => item.subsystem === "unitEconomics");
    // The axis that cannot move these inputs is not in the ranges at all.
    expect(entry?.axes.map((axis) => axis.axis)).toEqual(["cac"]);
    // And the corner is a measured one, not a corner that could not be built.
    expect(entry?.corner?.verdict).not.toBe("not-run");
    expect(entry?.corner?.factors).toEqual({ cac: 2 });
    expect(describeStressMix(report)).not.toContain("worst case: not measured");
  });

  it("blames the mismatched margin, not the design, when no axis survives the drop", async () => {
    /*
     * The guard that drops axes these inputs cannot move, taken to the point
     * where it empties the list. The record used to answer with the domain
     * catch-all -- "no lab here takes an operating parameter for this domain"
     * -- which is false for circuit, since it has two; with a nominalVerdict
     * copied from a margin measured on another design, which nobody measured
     * on this one; and with prose that carried no reason at all.
     */
    const report = await runStressMix({
      candidate: { id: "mismatched", title: "Margin from another proposal", domain: "business" },
      inputs: { unitEconomics: { arpu: 12, grossMarginPct: 80, churnPerMonth: 0.03 } },
      labs: labs(),
      trials: 3,
      margin: {
        candidateId: "mismatched",
        candidateTitle: "Margin from another proposal",
        attempted: true,
        margins: [
          { axis: "cac", label: "cost of acquiring a customer", variable: "unitEconomics.cac",
            subsystem: "unitEconomics", direction: "up", basis: "probe", flipFactor: 2,
            nominalVerdict: "healthy", labCalls: 1 },
        ],
        combined: [],
        stoppedBecause: "complete",
        labCalls: 1,
      } as unknown as Parameters<typeof runStressMix>[0]["margin"],
    });

    const entry = report.subsystems[0];
    expect(entry).toBeDefined();
    expect(entry?.axes).toEqual([]);
    {
      // The real reason, naming the axis the margin claimed.
      expect(entry.error ?? entry.noLine).toContain("cost of acquiring a customer");
      expect(entry.noLine).toBeUndefined();
      // And no verdict for a design this run never read.
      expect(entry.nominalVerdict).toBe("unknown");
      expect(entry.nominalVerdict).not.toBe("healthy");
      // The prose carries the reason rather than a bare "not run".
      const text = describeStressMix(report);
      expect(text).toContain("cost of acquiring a customer");
      expect(text).not.toBe("Several things at once: not run (complete).");
      // Some reason, always: the field cannot simply be dropped.
      expect(entry?.noLine ?? entry?.error).toBeDefined();
    }
  });

  it("does not call a corner the lab refused a failure", async () => {
    const base = { unitEconomics: { arpuPerMonth: 50, grossMarginPct: 80, churnPerMonth: 0.05, cac: 200 } };
    const subject = { id: "cand-refused", title: "Subscription", domain: "business" as const };
    const measured = await runMargin({ candidate: subject, inputs: base, labs: labs() });

    const report = await runStressMix({
      candidate: subject,
      inputs: base,
      labs: labs({
        runUnitEconomics: (async (inputs: { cac: number }) => {
          // Refuses exactly the corner, which sits above every sampled point.
          if (inputs.cac > 260) throw new Error("the unit economics model is not installed");
          return economicsLab(inputs as never);
        }) as VariationLabs["runUnitEconomics"],
      }),
      margin: measured,
      trials: 6,
    });

    const corner = report.subsystems[0]!.corner!;
    expect(corner.verdict).toBe("not-run");
    expect(corner.error).toContain("not installed");
    /*
     * The record's own value, which the prose cannot vouch for: it decides on
     * the verdict before it reads held, so a corner claiming it held while the
     * lab was never reached would print correctly and persist wrongly.
     */
    expect(corner.held).toBe(false);

    const text = describeStressMix(report);
    expect(text).toContain("worst case: not measured");
    // The lab was never reached, so no failure may be attributed to the design.
    expect(text).not.toContain("worst case: FAILS");
  });

  it("truncates the sample on the budget and says how much it missed", async () => {
    /*
     * The budget biting mid-sample, with a clock slow enough to let some
     * trials through. Without the checks inside the sampling loop this runs to
     * all 50 trials and reports a share nobody had time to measure.
     */
    let clock = 0;
    const measured = await runMargin({ candidate, inputs: { beam: BEAM }, labs: labs() });
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM },
      labs: labs(),
      margin: measured,
      trials: 50,
      budgetMs: 500,
      now: () => (clock += 100),
    });

    expect(report.stoppedBecause).toBe("budget");
    const sample = report.subsystems[0]?.sample;
    expect(sample!.trials).toBeLessThan(50);
    expect(sample!.trials).toBeGreaterThan(0);
    expect(report.notReached!.join(" ")).toContain("of 50 combinations");
  });

  it("says what it missed even when the budget left no trials at all", async () => {
    // The budget gone before the first trial: the sample is the module's
    // headline claim, so its absence has to be stated, not left blank.
    let clock = 0;
    const measured = await runMargin({ candidate, inputs: { beam: BEAM }, labs: labs() });
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM },
      labs: labs(),
      margin: measured,
      trials: 20,
      budgetMs: 300,
      now: () => (clock += 150),
    });

    expect(report.stoppedBecause).toBe("budget");
    expect(report.notReached).toBeDefined();
    expect(report.notReached!.join(" ")).toContain("of 20 combinations");
    expect(describeStressMix(report)).toContain("Not reached");
  });
});

describe("the interval itself", () => {
  it("is the published Wilson interval, and the full range for no observations", () => {
    // Checked against the published values for n = 10.
    expect(wilsonInterval(10, 10).low).toBeCloseTo(0.722459831, 6);
    expect(wilsonInterval(10, 10).high).toBe(1);
    expect(wilsonInterval(0, 10).low).toBe(0);
    expect(wilsonInterval(0, 10).high).toBeCloseTo(0.277540169, 6);

    /*
     * And no observations is no information: the whole range, not a zero-width
     * claim that nothing ever holds on the strength of nothing measured.
     */
    expect(wilsonInterval(0, 0)).toEqual({ low: 0, high: 1 });
  });
});

describe("a share needs something to be a share of", () => {
  const refusingAfter = (calls: number) => {
    let seen = 0;
    return labs({
      runBeamBending: (async (inputs: Record<string, number>) => {
        seen += 1;
        if (seen > calls) throw new Error("solver subprocess exited");
        return beamLab(inputs);
      }) as VariationLabs["runBeamBending"],
    });
  };

  it("reports no share and no interval when the lab judged nothing", async () => {
    /*
     * A solver that dies once the margins are measured leaves every sampled
     * combination refused. There is then no proportion and no interval:
     * reporting a share of 0 with a 95% interval of 0 to 0 would be a
     * zero-width certainty drawn from zero measurements -- the exact claim
     * Wilson is in this module to prevent.
     */
    const measured = await runMargin({ candidate, inputs: { beam: BEAM }, labs: labs() });
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM },
      labs: refusingAfter(1),
      margin: measured,
      trials: 8,
    });

    const entry = report.subsystems[0]!;
    expect(entry.sample).toBeUndefined();
    expect(entry.error).toContain("refused all 8 sampled combination");
    /*
     * The refusal belongs to the subsystem, not to notReached: a lab declining
     * to answer is not a reason the run stopped, and putting it there printed
     * "Not reached (complete)" and, alongside a real truncation, credited the
     * lab's refusal to the clock.
     */
    expect(report.notReached).toBeUndefined();
    expect(report.stoppedBecause).toBe("complete");

    const text = describeStressMix(report);
    expect(text).not.toContain("0 of 0");
    expect(text).not.toContain("interval 0 to 0");
    expect(text).toContain("refused all 8 sampled combination");
  });

  it("keeps reporting a real share when some trials were judged", async () => {
    // The guard must not swallow a sample that does have something in it.
    const measured = await runMargin({ candidate, inputs: { beam: BEAM }, labs: labs() });
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM },
      labs: labs(),
      margin: measured,
      trials: 8,
    });

    const sample = report.subsystems[0]!.sample!;
    expect(sample.held + sample.broke).toBeGreaterThan(0);
    expect(sample.share).toBeGreaterThan(0);
    expect(sample.wilsonHigh).toBeGreaterThan(sample.wilsonLow);
  });

  it("names the refused trials in the text instead of hiding them in the denominator", async () => {
    const base = { unitEconomics: { arpuPerMonth: 50, grossMarginPct: 80, churnPerMonth: 0.05, cac: 200 } };
    const subject = { id: "cand-prose", title: "Subscription", domain: "business" as const };
    const measured = await runMargin({ candidate: subject, inputs: base, labs: labs() });

    const report = await runStressMix({
      candidate: subject,
      inputs: base,
      labs: labs({
        runUnitEconomics: (async (inputs: { cac: number }) => {
          if (inputs.cac > 240) throw new Error("the unit economics model is not installed");
          return economicsLab(inputs as never);
        }) as VariationLabs["runUnitEconomics"],
      }),
      margin: measured,
      trials: 30,
    });

    const sample = report.subsystems[0]!.sample!;
    expect(sample.notRun).toBeGreaterThan(0);
    const judged = sample.held + sample.broke;

    const text = describeStressMix(report);
    // The figure's own denominator, named as judged rather than as sampled.
    expect(text).toContain(`${sample.held} of ${judged} judged combinations`);
    // And the refused trials accounted for, not dropped from the prose.
    expect(text).toContain(`${sample.notRun} of the ${sample.trials} drawn were refused`);
  });

  it("does not throw when the lab refuses the subsystem's own baseline", async () => {
    /*
     * The nominal read was the one lab call outside a try. A lab refusing it
     * threw out of runStressMix entirely, taking every other subsystem with it
     * -- and on the analysis path the whole survival record for a winner whose
     * variation, redesign and margins had all already been measured.
     */
    const both = { beam: BEAM, column: COLUMN };
    const measured = await runMargin({ candidate, inputs: both, labs: labs() });

    let seen = 0;
    const report = await runStressMix({
      candidate,
      inputs: both,
      labs: labs({
        runBeamBending: (async (inputs: Record<string, number>) => {
          seen += 1;
          throw new Error("the beam lab died");
        }) as VariationLabs["runBeamBending"],
      }),
      margin: measured,
      trials: 4,
    });

    expect(seen).toBeGreaterThan(0);
    const beam = report.subsystems.find((entry) => entry.subsystem === "beam");
    expect(beam?.error).toContain("the beam lab died");

    // The column was fine and is not lost with it.
    const column = report.subsystems.find((entry) => entry.subsystem === "column");
    expect(column?.corner?.verdict).toBe("buckles");
    expect(column?.sample?.trials).toBe(4);
  });

  it("blames the failing lab, not the domain, when the margin sweep itself failed", async () => {
    /*
     * margin returning attempted:false with an error is not the same as a
     * domain with nothing to sweep. Engineering has three axes; saying it has
     * none blames the design for a missing tool, in the one field a reader is
     * given to explain why nothing ran.
     */
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM },
      labs: labs({
        runBeamBending: (async () => {
          throw new Error("the beam lab is not installed");
        }) as VariationLabs["runBeamBending"],
      }),
      trials: 4,
    });

    expect(report.stoppedBecause).toBe("no-axes");
    expect(report.noAxes?.why).toContain("the beam lab is not installed");
    expect(report.noAxes?.why).not.toContain("nothing to sweep");
    expect(JSON.stringify(report)).not.toContain("nothing to sweep");
  });
});

describe("one entry per subsystem", () => {
  it("reports every subsystem the candidate has, each with its own axes", async () => {
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM, column: COLUMN },
      labs: labs(),
      trials: 6,
    });

    expect(report.attempted).toBe(true);
    expect(report.subsystems.map((entry) => entry.subsystem).sort()).toEqual(["beam", "column"]);
    for (const entry of report.subsystems) {
      expect(entry.axes.length).toBeGreaterThan(0);
      expect(entry.sample?.trials).toBe(6);
      expect(entry.labCalls).toBeGreaterThan(0);
    }
    // Each subsystem's axes belong to it alone.
    expect(report.subsystems.find((e) => e.subsystem === "beam")?.axes.map((a) => a.axis)).toEqual(["beam-load"]);
    expect(report.subsystems.find((e) => e.subsystem === "column")?.axes.map((a) => a.axis)).toEqual(["column-load"]);
  });

  it("says so honestly when there is nothing to sweep", async () => {
    const report = await runStressMix({
      candidate: { id: "cand-4", title: "Candidate compound", domain: "drug" },
      inputs: { smiles: "CC(=O)Oc1ccccc1C(=O)O" },
      labs: labs(),
    });

    expect(report.attempted).toBe(false);
    expect(report.stoppedBecause).toBe("no-axes");
    expect(report.subsystems).toEqual([]);
    expect(report.noAxes?.why).toContain("no operating parameter to sweep");
    expect(describeStressMix(report)).toContain("not run");
  });

  it("never returns a blank subsystem: no ranges means a stated reason", async () => {
    /*
     * A heat path has no stated limit, so it has no measurable range. The
     * entry must carry the lab's reason; without it the record degrades to
     * { subsystem, label, nominalVerdict: "unknown", axes: [], labCalls: 0 }
     * and the prose to a bare "heat path ()" -- an empty claim with nothing
     * saying why.
     */
    const report = await runStressMix({
      candidate,
      inputs: {
        beam: BEAM,
        conduction: { area_m2: 1, delta_T_K: 20, thickness_m: 0.1, conductivity_W_per_mK: 0.04 },
      },
      labs: labs(),
      trials: 4,
    });

    const heat = report.subsystems.find((entry) => entry.subsystem === "conduction");
    expect(heat).toBeDefined();
    expect(heat?.axes).toEqual([]);
    // Either a reason it has no line, or a reason the lab could not measure it.
    expect(heat?.noLine ?? heat?.error).toBeDefined();
    expect(heat?.noLine).toContain("no limit to judge it against");
    expect(describeStressMix(report)).toContain("heat path: nothing to combine");
    expect(describeStressMix(report)).not.toContain("heat path ()");
  });

  it("reports no line rather than inventing a threshold", async () => {
    const report = await runStressMix({
      candidate,
      inputs: { conduction: { area_m2: 1, delta_T_K: 20, thickness_m: 0.1, conductivity_W_per_mK: 0.04 } },
      labs: labs(),
    });

    expect(report.attempted).toBe(false);
    expect(report.stoppedBecause).toBe("no-axes");
    expect(report.noAxes?.why).toContain("no limit to judge it against");
  });
});

describe("the run is bounded", () => {
  it("stops on the budget with a fake clock and names what it never reached", async () => {
    let clock = 0;
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM, column: COLUMN },
      labs: labs(),
      trials: 200,
      budgetMs: 1000,
      // Each reading advances the clock, so no real time passes.
      now: () => (clock += 250),
    });

    expect(report.stoppedBecause).toBe("budget");
    expect(report.notReached).toBeDefined();
    expect(report.notReached!.length).toBeGreaterThan(0);
    expect(clock).toBeLessThan(200_000);
  });

  it("stops when the run is cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM, column: COLUMN },
      labs: labs(),
      signal: controller.signal,
    });

    expect(report.stoppedBecause).toBe("cancelled");
    expect(report.notReached).toEqual(["beam", "column"]);
  });
});

describe("what it says when a lab fails or a design already fails", () => {
  it("blames the lab, not the design, when the sweep crashed", async () => {
    /*
     * The beam lab refusing mid-sweep is what a missing Python install looks
     * like. The domain does have an operating parameter, so reporting "this
     * domain has nothing to sweep" would blame the design for a missing tool.
     */
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM },
      labs: labs({
        runBeamBending: (async (inputs: Record<string, number>) => {
          if (inputs.load_N_per_m > 19_500) throw new Error("the beam lab is not installed");
          return beamLab(inputs);
        }) as VariationLabs["runBeamBending"],
      }),
      trials: 4,
    });

    const beam = report.subsystems.find((entry) => entry.subsystem === "beam");
    expect(beam?.error).toContain("the beam lab is not installed");
    expect(beam?.noLine).toBeUndefined();
    expect(report.error).toContain("the beam lab is not installed");
    // The honest reason, not the catch-all about the domain.
    expect(JSON.stringify(report)).not.toContain("nothing to sweep");
  });

  it("does not call a design that already fails 'holding' at its worst corner", async () => {
    // Safety factor 0.69: the lab calls this "fails" as proposed.
    const report = await runStressMix({
      candidate,
      inputs: { beam: { ...BEAM, load_N_per_m: 60_000 } },
      labs: labs(),
      trials: 6,
    });

    const beam = report.subsystems.find((entry) => entry.subsystem === "beam")!;
    expect(beam.nominalVerdict).toBe("fails");
    // Nothing got worse, because nothing could: it was already failing.
    expect(beam.corner?.held).toBe(true);
    expect(beam.corner?.verdict).toBe("fails");

    const text = describeStressMix(report);
    expect(text).toContain('no worse than as proposed ("fails")');
    expect(text).not.toContain("worst case: holds");
  });

  it("reuses a margin the caller already measured instead of sweeping twice", async () => {
    let beamCalls = 0;
    const counting = labs({
      runBeamBending: (async (inputs: Record<string, number>) => {
        beamCalls += 1;
        return beamLab(inputs);
      }) as VariationLabs["runBeamBending"],
    });

    const fresh = await runStressMix({ candidate, inputs: { beam: BEAM }, labs: counting, trials: 5 });
    const sweptTwice = beamCalls;

    beamCalls = 0;
    const measured = await runMargin({ candidate, inputs: { beam: BEAM }, labs: counting });
    const afterMargin = beamCalls;
    const reused = await runStressMix({
      candidate,
      inputs: { beam: BEAM },
      labs: counting,
      margin: measured,
      trials: 5,
    });

    // Handed the margin, it spends nothing on measuring the ranges again.
    expect(beamCalls - afterMargin).toBeLessThan(sweptTwice);
    expect(reused.subsystems[0]?.axes).toEqual(fresh.subsystems[0]?.axes);
    expect(reused.subsystems[0]?.sample).toEqual(fresh.subsystems[0]?.sample);
  });
});

describe("what it says when it never got started", () => {
  it("gives the reason and the list, not a bare 'not run'", async () => {
    /*
     * A run cancelled before any subsystem was reached still has a reason and a
     * list of what it missed. The prose used to discard both and print one
     * bare sentence -- the sentence notReached was added to replace.
     */
    const controller = new AbortController();
    controller.abort();
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM },
      labs: labs(),
      trials: 4,
      signal: controller.signal,
    });

    expect(report.attempted).toBe(false);
    expect(report.stoppedBecause).toBe("cancelled");
    const text = describeStressMix(report);
    expect(text).toContain("cancelled");
    expect(text).toContain("Not reached");
    expect(text).toContain("beam");
  });
});

describe("two stop causes in one run", () => {
  it("keeps the first cause rather than letting the later one rewrite it", async () => {
    /*
     * The budget truncates the first subsystem's sample; the run is then
     * cancelled. Reporting the whole run as cancelled credits the clock's
     * truncation to the abort -- the sampling loop already guarded this, the
     * per-subsystem gate did not.
     */
    const controller = new AbortController();
    let clock = 0;
    const report = await runStressMix({
      candidate: { id: "two-causes", title: "Two causes", domain: "engineering" },
      inputs: { beam: BEAM, column: COLUMN },
      labs: labs(),
      trials: 40,
      budgetMs: 6_000,
      now: () => {
        clock += 200;
        /*
         * The budget bites inside the first subsystem's sample; the abort
         * lands only after that, before the second subsystem is reached. So
         * both causes occur, in that order.
         */
        if (clock > 6_000) controller.abort();
        return clock;
      },
      signal: controller.signal,
    });

    /*
     * The abort really fires -- an earlier version of this test set the
     * threshold above the clock's final reading, so the signal was never
     * aborted and the test pinned nothing about precedence at all.
     */
    expect(controller.signal.aborted).toBe(true);
    expect(report.notReached?.join(" ")).toMatch(/combinations/);
    // The budget bit first, so the budget is the reason, abort or no abort.
    expect(report.stoppedBecause).toBe("budget");
    expect(report.notReached?.length).toBeGreaterThan(0);
  });
});

describe("the analysis path", () => {
  /*
   * Drives `exploreCandidates`, the function the real-world stage calls, and
   * asserts on what lands in the project record -- not on a direct call to
   * runStressMix.
   */
  const NETLIST: CircuitComponent[] = [
    { kind: "V", name: "V1", nodes: ["IN", "0"], value: 12 },
    { kind: "R", name: "R1", nodes: ["IN", "OUT"], value: 100 },
    { kind: "R", name: "R2", nodes: ["OUT", "0"], value: 1000 },
  ];

  const solveDivider = (netlist: CircuitComponent[]) => {
    const supply = netlist.find((part) => part.kind === "V")!.value;
    const series = netlist.find((part) => part.name === "R1")!.value;
    const shunt = netlist.find((part) => part.name === "R2")!.value;
    const current = supply / (series + shunt);
    return {
      nodeVoltages: { "0": 0, IN: supply, OUT: current * shunt },
      elements: [
        { kind: "R", name: "R1", power: current * current * series },
        { kind: "R", name: "R2", power: current * current * shunt },
      ],
    };
  };

  const PROPOSAL = {
    title: "100R / 1k divider",
    rationale: "Cheapest way to drop the rail to the sensor's reference.",
    netlist: NETLIST,
    vout_node: "OUT",
    target_voltage: 10.909091,
    output_tolerance_pct: 15,
    resistor_power_rating_W: 0.13,
  };

  const explorerLabs = (): ExplorerLabs =>
    ({
      listTargets: () => [],
      probeLabs: async () => ({
        python: "/fake/python3",
        canCheminfo: false, canDock: false, canCircuit: true, canPhysics: true,
        canMath: true, canStats: true, canBusiness: true, canEngineering: false,
        canAlphaFold: false, canNgspice: false, canBoltz2: false, canRfdiffusion: false,
      }),
      runCircuit: async (netlist: CircuitComponent[]) => solveDivider(netlist),
      runCircuitDynamic: unavailable("the dynamic circuit solver"),
      runBeamBending: unavailable("the beam lab"),
      runColumnBuckling: unavailable("the column lab"),
      runHeatConduction: unavailable("the heat lab"),
      runMaterialLookup: unavailable("the materials table"),
      runCheminfo: unavailable("RDKit"),
      runDock: unavailable("Vina"),
      runAlphaFoldDock: unavailable("AlphaFold docking"),
      runPhysicsCheck: unavailable("the units check"),
      runMarketSize: unavailable("the market model"),
      runUnitEconomics: unavailable("the unit economics model"),
      runMathSolve: unavailable("SymPy"),
      runMathConjecture: unavailable("the conjecture checker"),
      runMathDiscover: unavailable("the relation search"),
      runBoltz2: unavailable("Boltz-2"),
      runUniprotSequence: unavailable("the UniProt lookup"),
      fetchChemblBioactivity: async () => null,
      fetchClinicalTrials: async () => null,
      fetchOpenFda: async () => null,
      fetchSecEdgar: async () => null,
    }) as unknown as ExplorerLabs;

  const scriptedClient = () => ({
    chat: async (messages: { content?: unknown }[]) => {
      const prompt = String(messages[messages.length - 1]?.content ?? "");
      if (prompt.includes("Two approaches scored highest")) return JSON.stringify({ candidates: [] });
      if (prompt.includes("ordered route")) {
        return JSON.stringify({
          steps: [{ action: "Fit the divider.", success: "Output within band.", grounding: ["vout"], assumptions: [] }],
        });
      }
      if (prompt.includes("REFINED variants")) return JSON.stringify({ candidates: [] });
      return JSON.stringify({ candidates: [PROPOSAL] });
    },
  });

  it("spends the shared exploration budget on the primary winner, and records the stage it cost", async () => {
    /*
     * The clock is injected at exploreCandidates, which is the only budget the
     * run has. Before this was wired, the primary winner's margin and stress
     * mix were handed no budget and no clock at all: they fell back to their
     * own three-minute defaults on the real Date.now, so an injected clock was
     * ignored on this path and the shared budget was neither seen nor spent.
     */
    const outcome = {
      message: "Real-world checks ran.",
      labResults: {
        domain: "circuit",
        ran: {
          bioactivity: false, trials: false, targets: false, cheminfo: false, docking: false,
          circuit: true, physics: false, fda: false, protein: false, papers: false,
          market: false, unitEconomics: false, secEdgar: false, github: false,
          worldBank: false, math: false, engineering: false, europePmc: false,
          explorer: false, materials: false,
        },
        compounds: [],
      } as unknown as LabResults,
    };

    // A clock that races past the "fast" depth's five-minute budget.
    let clock = 0;
    await exploreCandidates(outcome, {
      parsedIdea: { summary: "A divider for a sensor reference.", domain: "circuit", constraints: [] },
      client: scriptedClient(),
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: labs({
        runCircuit: (async (netlist: CircuitComponent[]) => solveDivider(netlist)) as unknown as VariationLabs["runCircuit"],
      }),
      now: () => (clock += 20_000),
    } as unknown as Parameters<typeof exploreCandidates>[1]);

    const stressMix = outcome.labResults.explorer?.stressMix;
    /*
     * The shared budget was both consulted and spent: the margin stage stops
     * on it, and the stress mix is not started at all because there is no time
     * left for it. Handed no budget and no clock, as before this was wired,
     * both stages ignored the racing clock and ran to "complete" on real time.
     */
    expect(outcome.labResults.explorer?.margin?.stoppedBecause).toBe("budget");

    /*
     * And the stress mix, which the budget left no time for, says so rather
     * than being absent: a reader cannot otherwise tell a design nobody
     * combined anything for from one that was combined and held.
     */
    expect(stressMix).toBeDefined();
    expect(stressMix?.attempted).toBe(false);
    expect(stressMix?.stoppedBecause).toBe("budget");
    expect(stressMix?.notReached?.join(" ")).toContain("shared budget ran out");
    expect(stressMix?.subsystems).toEqual([]);
    // The injected clock is the one being consulted.
    expect(clock).toBeGreaterThan(0);
  });

  it("persists the stress mix on the project record", async () => {
    const outcome = {
      message: "Real-world checks ran.",
      labResults: {
        domain: "circuit",
        ran: {
          bioactivity: false, trials: false, targets: false, cheminfo: false, docking: false,
          circuit: true, physics: false, fda: false, protein: false, papers: false,
          market: false, unitEconomics: false, secEdgar: false, github: false,
          worldBank: false, math: false, engineering: false, europePmc: false,
          explorer: false, materials: false,
        },
        compounds: [],
      } as unknown as LabResults,
    };

    await exploreCandidates(outcome, {
      parsedIdea: { summary: "A divider for a sensor reference.", domain: "circuit", constraints: [] },
      client: scriptedClient(),
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: labs({
        runCircuit: (async (netlist: CircuitComponent[]) => solveDivider(netlist)) as unknown as VariationLabs["runCircuit"],
      }),
    } as unknown as Parameters<typeof exploreCandidates>[1]);

    const stressMix = outcome.labResults.explorer?.stressMix;
    expect(stressMix).toBeDefined();
    expect(stressMix?.candidateTitle).toBe("100R / 1k divider");
    // The circuit has a stated window and rating, so it has real axes.
    expect(stressMix?.subsystems.map((entry) => entry.subsystem)).toEqual(["circuit"]);
    expect(stressMix?.subsystems[0]?.axes.map((axis) => axis.axis).sort()).toEqual(["resistor-tolerance", "supply"]);
    expect(stressMix?.subsystems[0]?.sample?.label).toBe("share of sampled combinations within these ranges");

    /*
     * Each axis at ITS OWN worst, checked by value on the one subsystem whose
     * axes differ. The engineering and business fixtures above cannot catch
     * this: their axes happen to flip at the identical factor, so a corner that
     * used one axis's worst for all of them would pass every assertion.
     */
    const factors = stressMix?.subsystems[0]?.corner?.factors ?? {};
    const worsts = Object.fromEntries(
      (stressMix?.subsystems[0]?.axes ?? []).map((axis) => [axis.axis, axis.worstFactor])
    );
    expect(worsts["supply"]).not.toBe(worsts["resistor-tolerance"]);
    expect(factors["supply"]).toBe(worsts["supply"]);
    expect(factors["resistor-tolerance"]).toBe(worsts["resistor-tolerance"]);
  });

  /*
   * The budget can run out at any stage, and every one of those points has to
   * say what it cost. Three reviews running found a fix applied at one of these
   * gates and not at its siblings, so all of them are pinned here.
   */
  const outcomeFor = () => ({
    message: "Real-world checks ran.",
    labResults: {
      domain: "circuit",
      ran: {
        bioactivity: false, trials: false, targets: false, cheminfo: false, docking: false,
        circuit: true, physics: false, fda: false, protein: false, papers: false,
        market: false, unitEconomics: false, secEdgar: false, github: false,
        worldBank: false, math: false, engineering: false, europePmc: false,
        explorer: false, materials: false,
      },
      compounds: [],
    } as unknown as LabResults,
  });

  const exploreWithClock = async (step: number) => {
    const outcome = outcomeFor();
    let clock = 0;
    await exploreCandidates(outcome, {
      parsedIdea: { summary: "A divider for a sensor reference.", domain: "circuit", constraints: [] },
      client: scriptedClient(),
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: labs({
        runCircuit: (async (netlist: CircuitComponent[]) => solveDivider(netlist)) as unknown as VariationLabs["runCircuit"],
      }),
      now: () => (clock += step),
    } as unknown as Parameters<typeof exploreCandidates>[1]);
    return outcome;
  };

  /*
   * Every stage field, at every step the clock can stop on.
   *
   * The budget gates in runSurvivalChain are a closed set, and five rounds of
   * review found a fix applied at one of them and not its siblings. So this
   * enumerates them: at each step, every stage that did not run must be named
   * in the prose. Checking only the stress-mix field, as this did before, left
   * `margin` silently absent at three of the five steps it covered -- and none
   * of those steps even landed on the gate the round had just changed.
   */
  it.each([10_000, 15_000, 20_000, 28_000, 32_000, 40_000, 45_000, 50_000, 55_000, 80_000])(
    "names every stage the clock cost (clock step %ims)",
    async (step) => {
      const outcome = await exploreWithClock(step);
      const explorer = outcome.labResults.explorer;
      const message = outcome.message;

      /*
       * A stage is either present, or the prose says it was skipped. Absent
       * with nothing saying why is the state a reader cannot tell from
       * "measured and fine".
       */
      if (explorer?.margin === undefined) {
        expect(message).toMatch(/margins of "100R \/ 1k divider" were not measured/);
        /*
         * And which cause it was. The sentence shipped with its reason
         * unpinned in both directions, so either wording hard-coded would have
         * passed -- including "the run was cancelled" on a run nobody
         * cancelled.
         */
        expect(message).toContain("margins of \"100R / 1k divider\" were not measured: the exploration budget ran out");
        expect(message).not.toContain("were not measured: the run was cancelled");
      }
      if (explorer?.redesign === undefined && (explorer?.variation?.broke.length ?? 0) > 0) {
        expect(message).toMatch(/repair( chain)? for "100R \/ 1k divider" was skipped|no single change/);
        /*
         * And the right stage is named: the single-change repair and the
         * chained one are different stages, and saying "repair" when the
         * chain was what the clock cost misreports which was skipped.
         */
        expect(message).toContain('The repair for "100R / 1k divider" was skipped');
      }
      /*
       * No guard for the chained repair here: on this candidate the
       * single-lever repair is always kept, so runRedesignPath is never
       * reached and a guard for it would never fire.
       *
       * It is NOT covered elsewhere. An earlier version of this comment
       * pointed at a test called "names the chained repair", which does not
       * exist in this repo -- so the comment was doing the job of the missing
       * coverage. Reaching it needs a candidate whose single-lever repair is
       * rejected; analysis-subsystems.test.ts covers the secondary path's
       * version of that gate, the primary's is unexercised.
       */

      const stressMix = explorer?.stressMix;

      /*
       * Whatever stage the clock killed -- redesign, margin, or the stress mix
       * itself -- the field is present and carries a reason. Absent, a reader
       * cannot tell a design nobody stressed from one that was stressed and
       * held, which is the whole point of persisting it.
       */
      expect(stressMix).toBeDefined();
      expect(["complete", "budget", "cancelled", "no-axes"]).toContain(stressMix?.stoppedBecause);
      if (stressMix?.attempted === false) {
        /*
         * And the reason is the one that actually stopped it. These runs are
         * starved of clock, so "no-axes" here would blame the design for the
         * budget -- the catch-all this module exists to avoid.
         */
        expect(["budget", "cancelled"]).toContain(stressMix.stoppedBecause);
        expect(stressMix.notReached?.length).toBeGreaterThan(0);
        // And the prose says it too, not just the record.
        expect(message).toContain("Several things at once");
      }
    }
  );

  it("stresses the repaired design, reusing the margins rather than sweeping twice", async () => {
    /*
     * Two clauses of the spec that nothing pinned: the stage runs on the
     * repaired design when a repair was kept, and it reuses the margins
     * measured a moment ago. Stressing the design as proposed would describe a
     * thing nobody would build; re-sweeping would double every lab call inside
     * a budget the chain shares.
     */
    const seen: { value: number | undefined }[] = [];
    const outcome = outcomeFor();
    await exploreCandidates(outcome, {
      parsedIdea: { summary: "A divider for a sensor reference.", domain: "circuit", constraints: [] },
      client: scriptedClient(),
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: labs({
        runCircuit: (async (netlist: CircuitComponent[]) => {
          seen.push({ value: netlist.find((part) => part.name === "R2")?.value as number | undefined });
          return solveDivider(netlist);
        }) as unknown as VariationLabs["runCircuit"],
      }),
    } as unknown as Parameters<typeof exploreCandidates>[1]);

    const stressMix = outcome.labResults.explorer?.stressMix;
    expect(stressMix?.attempted).toBe(true);

    /*
     * The repair IS kept for this candidate, so the spec's "on the repaired
     * design" clause is exercised on every run of this test -- and can be
     * asserted rather than described. The corner multiplies the repaired
     * shunt, never the proposed one; stressing the proposal would describe a
     * design nobody is going to build.
     */
    expect(outcome.labResults.explorer?.redesign?.kept).toBeDefined();
    const shunt = (outcome.labResults.explorer?.redesign?.kept as { to?: unknown } | undefined)?.to;
    expect(typeof shunt).toBe("number");
    const worst = stressMix?.subsystems[0]?.axes.find((axis) => axis.axis === "resistor-tolerance")?.worstFactor;
    expect(worst).toBeDefined();
    const repairedCorner = (shunt as number) * (worst as number);
    const proposedCorner = 1000 * (worst as number);
    expect(repairedCorner).not.toBe(proposedCorner);
    const values = seen.map((call) => call.value);
    expect(values).toContain(repairedCorner);
    expect(values).not.toContain(proposedCorner);

    /*
     * And the margins were handed over rather than swept again.
     *
     * This used to be a flat ceiling on the whole run's calls, which only held
     * while the chain ended at the stress mix. Hardening now re-runs the
     * corner and the sample once per lever, so the honest form of the same
     * check is per pass: every pass must cost about one corner plus its
     * sample, because a pass that swept the margins again would carry a whole
     * bisection on top of that. Per pass is also stricter than one total,
     * which a single re-sweep could hide inside a larger budget.
     */
    const entry = stressMix?.subsystems[0];
    const perPassCeiling = (entry?.sample?.trials ?? 0) + 3;
    expect(entry?.labCalls).toBeLessThanOrEqual(perPassCeiling);

    const hardening = outcome.labResults.explorer?.hardening;
    const judgedAttempts = (hardening?.subsystems ?? []).flatMap((part) =>
      part.attempts.filter((attempt) => attempt.corner !== undefined)
    );
    for (const attempt of judgedAttempts) {
      expect(attempt.labCalls ?? 0).toBeLessThanOrEqual(perPassCeiling);
    }
    /*
     * And the run as a whole: the stages before this one (variation, the
     * repair, and the one margin sweep the chain is allowed) plus one pass
     * each. A second sweep carries a full bisection per axis, which is well
     * outside this.
     */
    const beforeStressMix = 33;
    expect(seen.length).toBeLessThanOrEqual(
      beforeStressMix + perPassCeiling * (1 + judgedAttempts.length)
    );
  });

  it("persists the stress mix on each secondary winner too, not only the primary", async () => {
    const outcome = outcomeFor();
    (outcome.labResults as unknown as { secondaryDomains: string[] }).secondaryDomains = ["business"];
    await exploreCandidates(outcome, {
      parsedIdea: { summary: "A divider for a sensor reference.", domain: "circuit", constraints: [] },
      client: scriptedClient(),
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: labs({
        runCircuit: (async (netlist: CircuitComponent[]) => solveDivider(netlist)) as unknown as VariationLabs["runCircuit"],
      }),
    } as unknown as Parameters<typeof exploreCandidates>[1]);

    const secondaries = outcome.labResults.explorer?.secondarySurvival ?? [];
    /*
     * The guard below only means something if a secondary really did get a
     * margin, so that is asserted rather than assumed: without this the loop
     * passes on an empty list and reads like coverage it is not.
     */
    expect(secondaries.filter((entry) => entry.margin !== undefined).length).toBeGreaterThan(0);
    for (const entry of secondaries) {
      // Every secondary that got as far as a margin got a stress mix as well.
      if (entry.margin !== undefined) expect(entry.stressMix).toBeDefined();
    }
  });

  it("runs the hardening pass after the stress mix and persists it on both entries", async () => {
    const outcome = outcomeFor();
    (outcome.labResults as unknown as { secondaryDomains: string[] }).secondaryDomains = ["business"];
    await exploreCandidates(outcome, {
      parsedIdea: { summary: "A divider for a sensor reference.", domain: "circuit", constraints: [] },
      client: scriptedClient(),
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: labs({
        runCircuit: (async (netlist: CircuitComponent[]) => solveDivider(netlist)) as unknown as VariationLabs["runCircuit"],
      }),
    } as unknown as Parameters<typeof exploreCandidates>[1]);

    const explorer = outcome.labResults.explorer;
    expect(explorer?.stressMix).toBeDefined();
    expect(explorer?.hardening).toBeDefined();
    expect(explorer?.hardening?.candidateId).toBe(explorer?.stressMix?.candidateId);

    /*
     * And it was decided from the corner the stress mix measured, not from
     * nothing: either a corner broke and the pass ran, or none did and it says
     * so. "Absent" is the one answer that would be wrong.
     */
    const broke = (explorer?.stressMix?.subsystems ?? []).some(
      (entry) => entry.corner !== undefined && entry.corner.error === undefined && !entry.corner.held
    );
    if (broke) {
      expect(explorer?.hardening?.attempted).toBe(true);
    } else {
      expect(explorer?.hardening?.stoppedBecause).toBe("nothing-to-harden");
    }

    const secondaries = outcome.labResults.explorer?.secondarySurvival ?? [];
    expect(secondaries.filter((entry) => entry.stressMix !== undefined).length).toBeGreaterThan(0);
    for (const entry of secondaries) {
      if (entry.stressMix !== undefined) expect(entry.hardening).toBeDefined();
    }
  });

  /*
   * The other axis. Every gate in runSurvivalChain has two causes, and six
   * rounds of review found the budget one handled and the cancellation one
   * silent -- so this runs the same enumeration against an abort instead of a
   * clock. Aborting after N lab calls walks the cancellation through the same
   * stages the clock steps walk above.
   */
  it.each([1, 2, 3, 4, 6, 10])("names every stage a cancellation cost (abort after %i lab calls)", async (limit) => {
    const controller = new AbortController();
    const outcome = outcomeFor();
    let calls = 0;
    await exploreCandidates(outcome, {
      parsedIdea: { summary: "A divider for a sensor reference.", domain: "circuit", constraints: [] },
      client: scriptedClient(),
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: labs({
        runCircuit: (async (netlist: CircuitComponent[]) => {
          calls += 1;
          if (calls >= limit) controller.abort();
          return solveDivider(netlist);
        }) as unknown as VariationLabs["runCircuit"],
      }),
      signal: controller.signal,
    } as unknown as Parameters<typeof exploreCandidates>[1]);

    expect(controller.signal.aborted).toBe(true);
    const explorer = outcome.labResults.explorer;
    const message = outcome.message;

    // The margins: present, or named with the cancellation as the reason.
    if (explorer !== undefined && explorer.margin === undefined) {
      expect(message).toContain('The margins of "100R / 1k divider" were not measured: the run was cancelled');
    }
    /*
     * The repair: a design that broke and was never repaired must not read
     * like one that needed no repair. Before this, the cancellation twins of
     * both repair gates set no stage and pushed no sentence.
     */
    if (explorer !== undefined && explorer.redesign === undefined && (explorer.variation?.broke.length ?? 0) > 0) {
      expect(message).toMatch(/repair( chain)? for "100R \/ 1k divider" was skipped: the run was cancelled/);
    }
    // And the stress mix says cancelled, not budget.
    if (explorer?.stressMix !== undefined && explorer.stressMix.attempted === false) {
      expect(explorer.stressMix.stoppedBecause).toBe("cancelled");
    }
  });

  it("says the winner was never stressed when the run is cancelled before the chain starts", async () => {
    /*
     * The gate at the top of the primary survival pass. Aborting from inside
     * the lab, as the enumerations above do, is always already inside the
     * chain; aborting from the LLM client stops it before the chain begins.
     *
     * That arm used to record nothing at all: variation, redesign,
     * redesignPath, margin and stressMix all absent, with no sentence -- the
     * structural sibling of the secondary loop's skip gate, which records the
     * discipline and names it.
     */
    const controller = new AbortController();
    const outcome = outcomeFor();
    const client = scriptedClient();
    let chats = 0;
    await exploreCandidates(outcome, {
      parsedIdea: { summary: "A divider for a sensor reference.", domain: "circuit", constraints: [] },
      client: {
        chat: async (messages: unknown) => {
          const text = await client.chat(messages as never);
          // After the candidates exist, so the explorer still has a winner.
          chats += 1;
          if (chats >= 2) controller.abort();
          return text;
        },
      },
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: labs({
        runCircuit: (async (netlist: CircuitComponent[]) => solveDivider(netlist)) as unknown as VariationLabs["runCircuit"],
      }),
      signal: controller.signal,
    } as unknown as Parameters<typeof exploreCandidates>[1]);

    expect(controller.signal.aborted).toBe(true);
    const explorer = outcome.labResults.explorer;
    /*
     * Unconditional: this abort point reliably leaves a winner with no chain,
     * so a guard here would only hide the case if the fixture drifted.
     */
    expect(explorer?.candidates?.length).toBeGreaterThan(0);
    expect(explorer?.variation).toBeUndefined();
    expect(explorer?.stressMix).toBeUndefined();
    expect(explorer?.primarySkipped).toEqual({
      candidateId: "r0c1",
      candidateTitle: "100R / 1k divider",
      because: "cancelled",
    });
    expect(outcome.message).toContain('"100R / 1k divider" was never stressed: the run was cancelled');
  });

  it("says cancelled when a cancellation is what stopped it, and budget when the clock was first", async () => {
    /*
     * Two halves of the same rule. A run aborted while there is still budget
     * is a cancellation; a run whose budget had already gone and which was
     * then aborted is still the budget's doing. Reading the signal at the
     * moment the stage is skipped gets the second one wrong, blaming an abort
     * for a stage the clock had already cost.
     */
    const controller = new AbortController();
    const outcome = outcomeFor();
    let calls = 0;
    await exploreCandidates(outcome, {
      parsedIdea: { summary: "A divider for a sensor reference.", domain: "circuit", constraints: [] },
      client: scriptedClient(),
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: labs({
        runCircuit: (async (netlist: CircuitComponent[]) => {
          calls += 1;
          // Abort once the exploration is under way, with budget to spare.
          if (calls > 4) controller.abort();
          return solveDivider(netlist);
        }) as unknown as VariationLabs["runCircuit"],
      }),
      signal: controller.signal,
    } as unknown as Parameters<typeof exploreCandidates>[1]);

    expect(controller.signal.aborted).toBe(true);
    const stressMix = outcome.labResults.explorer?.stressMix;
    if (stressMix !== undefined && stressMix.attempted === false) {
      expect(stressMix.stoppedBecause).toBe("cancelled");
      expect(stressMix.notReached?.join(" ")).toContain("run was cancelled");
      expect(outcome.message).toContain("not run (cancelled)");
    }

    // The other half: budget first, abort after, still reported as the budget.
    const second = outcomeFor();
    const late = new AbortController();
    let clock = 0;
    await exploreCandidates(second, {
      parsedIdea: { summary: "A divider for a sensor reference.", domain: "circuit", constraints: [] },
      client: scriptedClient(),
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: labs({
        runCircuit: (async (netlist: CircuitComponent[]) => solveDivider(netlist)) as unknown as VariationLabs["runCircuit"],
      }),
      now: () => {
        clock += 50_000;
        // Just past the budget, so the budget is the first cause and the abort the second.
        if (clock > 310_000) late.abort();
        return clock;
      },
      signal: late.signal,
    } as unknown as Parameters<typeof exploreCandidates>[1]);

    const lateMix = second.labResults.explorer?.stressMix;
    expect(lateMix?.attempted).toBe(false);
    expect(lateMix?.stoppedBecause).toBe("budget");
    expect(lateMix?.notReached?.join(" ")).toContain("shared budget ran out");
  });

  it("says the repair was skipped for the primary winner, not only for the secondaries", async () => {
    /*
     * runSurvivalChain reports which repair stage the clock cost. Only the
     * secondary entries were reading it, so a primary winner that broke and was
     * never repaired read exactly like one that needed no repair.
     */
    const outcome = await exploreWithClock(50_000);
    expect(outcome.message).toMatch(/repair( chain)? for "100R \/ 1k divider" was skipped/);
    expect(outcome.message).toContain("budget ran out");
  });
});
