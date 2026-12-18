import { runStressMix } from "../labs/stress-mix.js";
import { runHarden } from "../labs/harden.js";
import { resolveEngineeringInputs } from "../labs/engineering-inputs.js";
import { realVariationLabs, type VariationLabs } from "../labs/variation.js";
import type { MaterialRecord } from "../labs/lab-runner.js";

/*
 * A named material has to follow the design all the way through the survival
 * chain, not just as far as the explorer.
 *
 * engineering.py fills in mild steel (200 GPa, 250 MPa) for a beam or column
 * that arrives without a modulus or a yield strength. That default is right
 * for a proposal that named no material and wrong for one that said "Al 6061":
 * aluminium is a third as stiff and, at the 6061-T6 figures here, a little
 * over half as strong, so a corner judged against steel's numbers is a corner
 * judged on the wrong design. The explorer resolves the material onto the
 * inputs; these tests are about what the stress mix and the hardening re-runs
 * actually send to the labs afterwards.
 *
 * The labs here record every call and do the real arithmetic, so a figure that
 * arrives wrong shows up as a wrong verdict rather than as a silent pass.
 */

const AL_6061: MaterialRecord = {
  key: "aluminium 6061-t6",
  query: "Al 6061",
  source: "curated",
  youngsModulusPa: 68.9e9,
  yieldStrengthPa: 276e6,
  thermalConductivityWPerMK: 167,
};

const STEEL_E = 200e9;
const STEEL_YIELD = 250e6;

type Call = { lab: string; inputs: Record<string, unknown> };

const recordingLabs = (calls: Call[], overrides: Partial<VariationLabs> = {}): VariationLabs =>
  ({
    runBeamBending: async (inputs: Record<string, number>) => {
      calls.push({ lab: "beam", inputs: { ...inputs } });
      // engineering.py's own field names and defaults, so an omitted property
      // is answered the way the real lab answers it: with mild steel.
      const yieldPa = Number(inputs.yield_strength_Pa ?? STEEL_YIELD);
      const { length_m: L, width_m: b, height_m: h, load_N_per_m: w } = inputs;
      const I = (b * h ** 3) / 12;
      const sigma = ((w * L * L) / 8) * (h / 2) / I;
      const safetyFactor = yieldPa / sigma;
      return {
        safety_factor: safetyFactor,
        safety_verdict: safetyFactor >= 2 ? "safe" : safetyFactor >= 1.3 ? "marginal" : "fails",
      };
    },
    runColumnBuckling: async (inputs: Record<string, unknown>) => {
      calls.push({ lab: "column", inputs: { ...inputs } });
      // engineering.py's own column: I_min of a rectangle, an effective length
      // from the end conditions, and mild steel when no modulus is sent.
      const L = Number(inputs.length_m);
      const b = Number(inputs.width_m);
      const h = Number(inputs.height_m);
      const E = Number(inputs.youngs_modulus_Pa ?? STEEL_E);
      const K =
        ({ "pin-pin": 1, "fixed-pin": 0.7, "fixed-fixed": 0.5, "fixed-free": 2 } as Record<string, number>)[
          String(inputs.end_conditions ?? "pin-pin")
        ] ?? 1;
      const I = Math.min((b * h ** 3) / 12, (h * b ** 3) / 12);
      return { euler_critical_load_kN: (Math.PI ** 2 * E * I) / (K * L) ** 2 / 1000 };
    },
    runHeatConduction: async (inputs: Record<string, unknown>) => {
      calls.push({ lab: "heat", inputs: { ...inputs } });
      const k = Number(inputs.thermal_conductivity_W_per_mK ?? 50);
      const area = Number(inputs.area_m2);
      const thickness = Number(inputs.thickness_m);
      const deltaT = Number(inputs.delta_T_K);
      return { heat_flow_W: (k * area * deltaT) / thickness };
    },
    runMaterialLookup: async () => ({}),
    runCircuit: async () => ({ nodeVoltages: {}, elements: [] }),
    runDock: async () => ({}),
    runUnitEconomics: async () => ({ verdict: "healthy" }),
    ...overrides,
  }) as unknown as VariationLabs;

/** A bracket that passes nominally, so a corner that breaks broke for a reason. */
const PROPOSAL = {
  material: "Al 6061",
  beam: { length_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 17000 },
  column: { length_m: 3, width_m: 0.06, height_m: 0.06, end_conditions: "pin-pin", axial_load_kN: 20 },
  heat: { area_m2: 0.02, thickness_m: 0.004, delta_T_K: 30 },
};

const candidate = { id: "cand-al", title: "Al 6061 shelf bracket", domain: "engineering" as const };

const beamCalls = (calls: Call[]) => calls.filter((call) => call.lab === "beam");
const columnCalls = (calls: Call[]) => calls.filter((call) => call.lab === "column");

describe("an Al 6061 beam through the stress mix", () => {
  it("sends Al's yield strength to every beam call, never engineering.py's steel default", async () => {
    const { inputs } = resolveEngineeringInputs(PROPOSAL, { material: AL_6061 });
    const calls: Call[] = [];

    const report = await runStressMix({ candidate, inputs, labs: recordingLabs(calls), trials: 6 });

    const beam = report.subsystems.find((entry) => entry.subsystem === "beam");
    expect(beam?.corner).toBeTruthy();
    expect(beamCalls(calls).length).toBeGreaterThan(1);
    for (const call of beamCalls(calls)) {
      expect(call.inputs.yield_strength_Pa).toBe(276e6);
      expect(call.inputs.yield_strength_Pa).not.toBe(STEEL_YIELD);
    }
  });

  it("sends Al's modulus to every column call", async () => {
    const { inputs } = resolveEngineeringInputs(PROPOSAL, { material: AL_6061 });
    const calls: Call[] = [];

    await runStressMix({ candidate, inputs, labs: recordingLabs(calls), trials: 6 });

    expect(columnCalls(calls).length).toBeGreaterThan(1);
    for (const call of columnCalls(calls)) {
      expect(call.inputs.youngs_modulus_Pa).toBe(68.9e9);
      expect(call.inputs.youngs_modulus_Pa).not.toBe(STEEL_E);
    }
  });

  it("judges the corner on Al's numbers, which are not steel's", async () => {
    const { inputs } = resolveEngineeringInputs(PROPOSAL, { material: AL_6061 });
    const al = await runStressMix({ candidate, inputs, labs: recordingLabs([]), trials: 6 });

    /*
     * The same geometry with steel's yield strength. Nominal safety factor is
     * 276e6 / 102e6 = 2.7059 in Al and 250e6 / 102e6 = 2.4510 in steel, so the
     * load can rise further before the verdict flips in Al: the worst factor
     * the corner is built from has to differ.
     */
    const steel = await runStressMix({
      candidate,
      inputs: resolveEngineeringInputs({ ...PROPOSAL, material: "" }).inputs,
      labs: recordingLabs([]),
      trials: 6,
    });

    const alAxis = al.subsystems.find((entry) => entry.subsystem === "beam")!.axes[0]!;
    const steelAxis = steel.subsystems.find((entry) => entry.subsystem === "beam")!.axes[0]!;
    expect(alAxis.worstFactor).toBeGreaterThan(steelAxis.worstFactor);
  });

  it("carries Al's conductivity on the heat path, and refuses it only for want of a limit", async () => {
    const { inputs } = resolveEngineeringInputs(PROPOSAL, { material: AL_6061 });

    /*
     * The explorer states a heat block; the resolver mirrors it to `conduction`
     * with the material's conductivity, which is what stops the lab rejecting
     * it. The stress mix still cannot judge it, and that is not a material
     * problem: engineering.py's conduction lab returns a heat flow and no
     * limit, so there is no verdict for a corner to flip. The refusal has to
     * say that, and not blame an unresolved material.
     */
    expect((inputs.conduction as Record<string, unknown>).thermal_conductivity_W_per_mK).toBe(167);
    expect(inputs.conduction).not.toHaveProperty("materialUnresolved");

    const report = await runStressMix({ candidate, inputs, labs: recordingLabs([]), trials: 6 });
    const heat = report.subsystems.find((entry) => entry.subsystem === "conduction");
    const why = `${heat?.noLine ?? ""} ${heat?.error ?? ""}`;
    expect(why).toMatch(/no limit to judge it against/);
    expect(why).not.toMatch(/could not be resolved|Untested/);
  });
});

describe("an Al 6061 beam through the hardening re-runs", () => {
  it("carries Al's yield strength into every re-run the hardening does", async () => {
    const { inputs } = resolveEngineeringInputs(PROPOSAL, { material: AL_6061 });
    const stressMix = await runStressMix({ candidate, inputs, labs: recordingLabs([]), trials: 6 });

    const calls: Call[] = [];
    const hardening = await runHarden({
      candidate,
      inputs,
      stressMix,
      labs: recordingLabs(calls),
      trials: 6,
    });

    expect(hardening.attempted).toBe(true);
    // The hardening re-runs the mix on each changed design, so the beam lab is
    // called again; every one of those calls is still an Al beam.
    expect(beamCalls(calls).length).toBeGreaterThan(0);
    for (const call of beamCalls(calls)) {
      expect(call.inputs.yield_strength_Pa).toBe(276e6);
      expect(call.inputs.yield_strength_Pa).not.toBe(STEEL_YIELD);
    }
  });

  it("keeps Al's modulus on the column through the re-runs", async () => {
    const { inputs } = resolveEngineeringInputs(PROPOSAL, { material: AL_6061 });
    const stressMix = await runStressMix({ candidate, inputs, labs: recordingLabs([]), trials: 6 });

    const calls: Call[] = [];
    await runHarden({ candidate, inputs, stressMix, labs: recordingLabs(calls), trials: 6 });

    for (const call of columnCalls(calls)) {
      expect(call.inputs.youngs_modulus_Pa).toBe(68.9e9);
    }
  });
});

describe("a material that cannot be resolved", () => {
  const UNKNOWN = { ...PROPOSAL, material: "unobtainium" };

  it("reports the beam as untested rather than judging it as steel", async () => {
    const { inputs } = resolveEngineeringInputs(UNKNOWN, { material: null, error: "" });
    const calls: Call[] = [];

    const report = await runStressMix({ candidate, inputs, labs: recordingLabs(calls), trials: 6 });

    const beam = report.subsystems.find((entry) => entry.subsystem === "beam");
    expect(beam).toBeTruthy();
    /*
     * No verdict was reached, and none was invented. "unknown" is this
     * record's word for that; what must never appear is one of the beam lab's
     * own verdicts, because reaching one would mean a steel beam was judged.
     */
    expect(beam?.corner?.verdict ?? null).toBeNull();
    expect(beam?.nominalVerdict).toBe("unknown");
    expect(["safe", "marginal", "fails"]).not.toContain(beam?.nominalVerdict);
    // The reason is carried, in the words the resolver wrote.
    expect(beam?.noLine ?? "").toMatch(/^Untested: /);
    expect(beam?.noLine ?? "").toMatch(/unobtainium/);
    // And the lab was never asked to judge an unresolved design as steel.
    expect(beamCalls(calls)).toEqual([]);
  });

  it("reports the column as untested too, and asks no lab to guess", async () => {
    const { inputs } = resolveEngineeringInputs(UNKNOWN, { material: null, error: "" });
    const calls: Call[] = [];

    const report = await runStressMix({ candidate, inputs, labs: recordingLabs(calls), trials: 6 });

    const column = report.subsystems.find((entry) => entry.subsystem === "column");
    expect(column?.corner?.verdict ?? null).toBeNull();
    expect(column?.noLine ?? "").toMatch(/^Untested: /);
    expect(column?.noLine ?? "").toMatch(/unobtainium/);
    expect(columnCalls(calls)).toEqual([]);
  });

  it("does not claim a hardening pass over an untested design", async () => {
    const { inputs } = resolveEngineeringInputs(UNKNOWN, { material: null, error: "" });
    const stressMix = await runStressMix({ candidate, inputs, labs: recordingLabs([]), trials: 6 });

    const calls: Call[] = [];
    const hardening = await runHarden({
      candidate,
      inputs,
      stressMix,
      labs: recordingLabs(calls),
      trials: 6,
    });

    // Nothing measured broke, because nothing was measured; that is not a pass.
    expect(hardening.subsystems.some((entry) => entry.kept)).toBe(false);
    expect(beamCalls(calls)).toEqual([]);
    expect(columnCalls(calls)).toEqual([]);
  });
});

/*
 * The stronger-material lever, against the real materials table.
 *
 * runMaterialLookup and the material list are the real ones here, so the
 * stronger material is whatever materials.py actually lists; only the beam and
 * column labs are wrapped, to record what they were sent. The claim is not
 * which material gets chosen -- that is the table's business -- but that one
 * material reaches every part made of it.
 */
describe("the stronger-material lever through the hardening", () => {
  const recordingReal = (calls: Call[]): VariationLabs =>
    ({
      ...realVariationLabs,
      runBeamBending: async (inputs: Record<string, number>) => {
        calls.push({ lab: "beam", inputs: { ...inputs } });
        return realVariationLabs.runBeamBending(inputs);
      },
      runColumnBuckling: async (inputs: Parameters<VariationLabs["runColumnBuckling"]>[0]) => {
        calls.push({ lab: "column", inputs: { ...(inputs as Record<string, unknown>) } });
        return realVariationLabs.runColumnBuckling(inputs);
      },
    }) as unknown as VariationLabs;

  /** A36 steel, so the table has something stronger to move to. */
  const STEEL_PROPOSAL = {
    material: "steel_a36",
    beam: { length_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 23_200 },
    column: { length_m: 3, width_m: 0.06, height_m: 0.06, end_conditions: "pin-pin", axial_load_kN: 20 },
  };
  const steelCandidate = { id: "cand-steel", title: "A36 shelf bracket", domain: "engineering" as const };

  it("is tried, instead of being dismissed as absent from the proposal", async () => {
    const { inputs } = resolveEngineeringInputs(STEEL_PROPOSAL, {
      material: {
        key: "steel_a36",
        query: "steel_a36",
        source: "curated",
        youngsModulusPa: 200e9,
        yieldStrengthPa: 250e6,
      },
    });
    const stressMix = await runStressMix({ candidate: steelCandidate, inputs, labs: recordingReal([]), trials: 4 });

    const hardening = await runHarden({
      candidate: steelCandidate,
      inputs,
      stressMix,
      labs: recordingReal([]),
      trials: 4,
    });

    const attempts = hardening.subsystems.flatMap((entry) => entry.attempts);
    const material = attempts.filter((attempt) => attempt.lever === "stronger-material");
    expect(material.length).toBeGreaterThan(0);
    /*
     * The old reason. apply() declines this lever by design, so calling only
     * apply() told every proposal that names a material that it does not have
     * one.
     */
    for (const attempt of material) {
      expect(attempt.reason ?? "").not.toMatch(/material is not in this proposal/);
    }
  }, 120_000);

  it("moves the column to the same material as the beam, never leaving it on the old one", async () => {
    const { inputs } = resolveEngineeringInputs(STEEL_PROPOSAL, {
      material: {
        key: "steel_a36",
        query: "steel_a36",
        source: "curated",
        youngsModulusPa: 200e9,
        yieldStrengthPa: 250e6,
      },
    });
    const stressMix = await runStressMix({ candidate: steelCandidate, inputs, labs: recordingReal([]), trials: 4 });

    const calls: Call[] = [];
    await runHarden({ candidate: steelCandidate, inputs, stressMix, labs: recordingReal(calls), trials: 4 });

    /*
     * Every re-run of the pair happens on one material: a column still on
     * 200 GPa beside a beam the lever moved would be two designs, and
     * engineering.py would answer for both without complaint.
     */
    const moduli = new Set(columnCalls(calls).map((call) => Number(call.inputs.youngs_modulus_Pa)));
    for (const modulus of moduli) {
      expect(Number.isFinite(modulus)).toBe(true);
      expect(modulus).toBeGreaterThan(0);
    }
    const beamModuli = new Set(beamCalls(calls).map((call) => Number(call.inputs.youngs_modulus_Pa)));
    // The lever changes the material, so more than one may appear across the
    // run; what must never appear is a column modulus no beam call ever saw.
    for (const modulus of moduli) {
      expect([...beamModuli]).toContain(modulus);
    }
  }, 120_000);
});
