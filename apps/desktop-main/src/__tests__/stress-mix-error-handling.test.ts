/**
 * Failure path in the stress-mix sample (labs/stress-mix.ts, the trial loop).
 *
 * A sampled trial that the lab refused was caught by a bare `catch {}` and
 * counted as notRun with its error thrown away. When every trial is refused
 * the subsystem's error said "The lab refused all N sampled combinations" and
 * nothing about why. The lab's own message now follows it.
 *
 * Only the all-refused path carries the reason. A sample with some refusals is
 * pinned in core-characterization (d.stressMix.labThrowsMidway: notRun 3, no
 * reason field), so that record is left exactly as it was; the last test here
 * holds it to that.
 */
import { describeStressMix, runStressMix } from "../labs/stress-mix.js";
import { runMargin } from "../labs/margin.js";
import type { VariationLabs } from "../labs/variation.js";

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

const labs = (overrides: Partial<VariationLabs> = {}): VariationLabs =>
  ({
    runBeamBending: beamLab,
    runColumnBuckling: async () => ({}),
    runHeatConduction: async () => ({ heat_flow_W: 1 }),
    runMaterialLookup: async () => ({}),
    runCircuit: async () => ({ nodeVoltages: {}, elements: [] }),
    runDock: async () => ({}),
    runUnitEconomics: async () => ({}),
    ...overrides,
  }) as unknown as VariationLabs;

const BEAM = { span_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 17000, yield_strength_Pa: 250e6 };
const candidate = { id: "cand-1", title: "Shelf bracket", domain: "engineering" as const };

/** A beam lab that answers `calls` times and then refuses with `message`. */
const refusingAfter = (calls: number, message: (call: number) => string) => {
  let seen = 0;
  return labs({
    runBeamBending: (async (inputs: Record<string, number>) => {
      seen += 1;
      if (seen > calls) throw new Error(message(seen));
      return beamLab(inputs);
    }) as VariationLabs["runBeamBending"],
  });
};

describe("a sample the lab refused entirely", () => {
  it("says why the lab refused, in the record and in the text", async () => {
    const margin = await runMargin({ candidate, inputs: { beam: BEAM }, labs: labs() });
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM },
      labs: refusingAfter(1, () => "solver subprocess exited with code 139"),
      margin,
      trials: 8,
    });
    const entry = report.subsystems[0]!;
    expect(entry.sample).toBeUndefined();
    // The existing sentence is kept word for word; the reason follows it.
    expect(entry.error).toBe(
      "The lab refused all 8 sampled combinations, so there is no share to report. The lab said: solver subprocess exited with code 139."
    );
    expect(describeStressMix(report)).toContain("The lab said: solver subprocess exited with code 139.");
  });

  it("gives the first refusal's message when the messages differ", async () => {
    const margin = await runMargin({ candidate, inputs: { beam: BEAM }, labs: labs() });
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM },
      labs: refusingAfter(1, (call) => `refusal number ${call}`),
      margin,
      trials: 3,
    });
    // Call 1 was the nominal read and call 2 the corner, so trials start at 3.
    expect(report.subsystems[0]!.corner?.error).toBe("refusal number 2");
    expect(report.subsystems[0]!.error).toBe(
      "The lab refused all 3 sampled combinations, so there is no share to report. The lab said: refusal number 3."
    );
  });

  it("cuts a very long lab message to the same 140 characters the corner uses", async () => {
    const margin = await runMargin({ candidate, inputs: { beam: BEAM }, labs: labs() });
    const long = "x".repeat(400);
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM },
      labs: refusingAfter(1, () => long),
      margin,
      trials: 2,
    });
    expect(report.subsystems[0]!.error).toBe(
      `The lab refused all 2 sampled combinations, so there is no share to report. The lab said: ${"x".repeat(140)}.`
    );
  });
});

describe("a sample with only some refusals", () => {
  it("is reported exactly as before: counts only, no reason field", async () => {
    const margin = await runMargin({ candidate, inputs: { beam: BEAM }, labs: labs() });
    let seen = 0;
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM },
      labs: labs({
        runBeamBending: (async (inputs: Record<string, number>) => {
          seen += 1;
          if (seen % 2 === 0 && seen > 2) throw new Error("intermittent");
          return beamLab(inputs);
        }) as VariationLabs["runBeamBending"],
      }),
      margin,
      trials: 6,
    });
    const entry = report.subsystems[0]!;
    expect(entry.error).toBeUndefined();
    expect(entry.sample?.notRun).toBe(3);
    expect(Object.keys(entry.sample!).sort()).toEqual(
      ["broke", "held", "label", "notRun", "seed", "share", "trials", "wilsonHigh", "wilsonLow"]
    );
  });
});
