import { runVariations, type VariationLabs } from "../labs/variation.js";

/**
 * Every subsystem measured, not just the first that matched.
 *
 * Each domain branch in variation.ts used to end in `return finish(base)`, so
 * a candidate describing a beam and a column and a heat path had only its beam
 * measured. The other two were dropped without a word, and the report looked
 * complete because nothing in it said they existed. These tests drive a
 * candidate with all three and assert that each one produced measurements, and
 * that both of the two that can fail recorded a break.
 *
 * Offline: the labs below are the real formulae, not stubs.
 */

/** I = b*h^3/12; sigma = (w*L^2/8)*(h/2)/I; SF = yield/sigma. */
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

/** Euler, pinned-pinned: Pcr = pi^2*E*I/L^2, reported in kN. */
const columnLab = (args: Record<string, unknown>) => {
  const length = Number(args.length_m);
  const width = Number(args.width_m);
  const height = Number(args.height_m);
  const E = Number(args.youngs_modulus_Pa ?? 200e9);
  if (!(length > 0 && width > 0 && height > 0)) return { error: "the section must be positive" };
  const I = (width * height ** 3) / 12;
  return { euler_critical_load_kN: (Math.PI ** 2 * E * I) / (length * length) / 1000 };
};

/** Fourier: q = k*A*dT/t. */
const heatLab = (args: Record<string, number>) => {
  const { thermal_conductivity_W_per_mK, area_m2, delta_T_K, thickness_m } = args;
  if (!(thickness_m > 0)) return { error: "thickness_m must be positive" };
  return { heat_flow_W: (thermal_conductivity_W_per_mK * area_m2 * delta_T_K) / thickness_m };
};

const unavailable = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

const labs = (): VariationLabs =>
  ({
    runBeamBending: async (args: Record<string, number>) => beamLab(args),
    runColumnBuckling: async (args: Record<string, unknown>) => columnLab(args),
    runHeatConduction: async (args: Record<string, number>) => heatLab(args),
    runMaterialLookup: unavailable("the materials table"),
    runCircuit: unavailable("the circuit solver"),
    runDock: unavailable("Vina"),
    runUnitEconomics: unavailable("the unit economics model"),
  }) as unknown as VariationLabs;

/*
 * One candidate, three subsystems, every figure hand-computed first.
 *
 *   beam   SF 2.4509803921568634 "safe"; at 125% load 1.960784, which the lab calls
 *          "marginal" -- a verdict rank drop, so it breaks.
 *   column Pcr 114.23153242001575 kN against a stated 100 kN; 5% under on section
 *          height takes it to 97.939260108611 kN, at or below what it carries, so it
 *          has buckled.
 *   heat   170 W nominal; the lab is told no limit, so it can be measured but
 *          never failed.
 */
const CANDIDATE = { id: "frame", title: "Sensor mast frame", domain: "engineering" as const };

const INPUTS = {
  beam: {
    length_m: 2,
    width_m: 0.05,
    height_m: 0.1,
    load_N_per_m: 17_000,
    youngs_modulus_Pa: 200e9,
    yield_strength_Pa: 250e6,
  },
  column: {
    length_m: 3,
    width_m: 0.05,
    height_m: 0.05,
    youngs_modulus_Pa: 200e9,
    axial_load_kN: 100,
  },
  conduction: {
    thermal_conductivity_W_per_mK: 0.17,
    area_m2: 0.5,
    delta_T_K: 40,
    thickness_m: 0.02,
  },
};

const run = () => runVariations({ candidate: CANDIDATE, inputs: INPUTS, labs: labs() });

describe("a candidate with three subsystems", () => {
  it("measures every one of them, not just the first that matched", async () => {
    const report = await run();

    expect(report.error).toBeUndefined();
    expect(report.subsystems?.map((entry) => entry.key)).toEqual(["beam", "column", "conduction"]);
    // Each actually produced measurements; a zero here is a dropped subsystem.
    for (const entry of report.subsystems ?? []) {
      expect(entry.measured).toBeGreaterThan(0);
      expect(entry.error).toBeUndefined();
    }
  });

  it("keeps each subsystem's baseline under its own name", async () => {
    const report = await run();

    expect(report.baseline["beam.safetyFactor"] as number).toBeCloseTo(2.45098039, 8);
    expect(report.baseline["column.eulerCriticalLoadKN"] as number).toBeCloseTo(114.23153242, 8);
    expect(report.baseline["conduction.heatFlowW"] as number).toBeCloseTo(170, 9);
    // Unqualified names would have collided between subsystems.
    expect(report.baseline.safetyFactor).toBeUndefined();
  });

  it("records a break for each subsystem that failed", async () => {
    const report = await run();

    const broken = report.broke.map((entry) => entry.label);
    expect(broken).toContain("safety factor (beam bending)");
    expect(broken).toContain("Euler critical buckling load (column buckling)");
    expect(report.broke).toHaveLength(2);
  });

  it("names the condition that broke each of them", async () => {
    const report = await run();

    // `broke` records each condition by its label, qualified by subsystem.
    const beamBreak = report.broke.find((entry) => entry.label.startsWith("safety factor"));
    expect(beamBreak?.underConditions).toContain("25% over the stated load (beam bending)");

    const columnBreak = report.broke.find((entry) => entry.label.startsWith("Euler"));
    expect(columnBreak?.underConditions).toEqual(["5% under on section height (column buckling)"]);
  });

  it("measures the heat path without ever calling it failed, having no line", async () => {
    const report = await run();

    const heat = report.outcomes.filter((outcome) => outcome.condition.key.startsWith("conduction:"));
    expect(heat.length).toBeGreaterThan(0);
    expect(heat.every((outcome) => outcome.verdict !== "breaks")).toBe(true);

    const hot = heat.find((outcome) => outcome.condition.key === "conduction:temperature-hot");
    const flow = hot?.deltas.find((delta) => delta.label.startsWith("conductive heat flow"));
    expect(flow?.varied as number).toBeCloseTo(255, 9);
    expect(flow?.broke).toBeNull();
    expect(report.survived).toContain("conductive heat flow (heat path)");
  });

  it("keeps the conditions of different subsystems apart", async () => {
    const report = await run();

    const keys = report.outcomes.map((outcome) => outcome.condition.key);
    expect(new Set(keys).size).toBe(keys.length);
    // Both subsystems have a "tolerance-thin" condition of their own.
    expect(keys).toContain("beam:tolerance-thin");
    expect(keys).toContain("column:tolerance-thin");
  });
});

describe("a candidate with one subsystem", () => {
  it("reads exactly as it did before, with nothing qualified", async () => {
    const report = await runVariations({
      candidate: CANDIDATE,
      inputs: { beam: INPUTS.beam },
      labs: labs(),
    });

    // Qualifying exists to disambiguate; with one subsystem there is nothing
    // to disambiguate, so the output must not change.
    expect(report.baseline.safetyFactor as number).toBeCloseTo(2.45098039, 8);
    expect(report.baseline["beam.safetyFactor"]).toBeUndefined();
    expect(report.broke.map((entry) => entry.label)).toContain("safety factor");
    expect(report.outcomes.map((outcome) => outcome.condition.key)).toContain("load-125");
    expect(report.subsystems?.map((entry) => entry.key)).toEqual(["beam"]);
  });
});

describe("a subsystem whose lab refuses the figures", () => {
  it("does not stop the others from being measured", async () => {
    const report = await runVariations({
      candidate: CANDIDATE,
      // A column with no length: the lab rejects it, the rest stand.
      inputs: { ...INPUTS, column: { ...INPUTS.column, length_m: 0 } },
      labs: labs(),
    });

    const column = report.subsystems?.find((entry) => entry.key === "column");
    expect(column?.measured).toBe(0);
    expect(column?.error).toMatch(/column lab rejected/);

    // The beam was measured and still reports its break.
    expect(report.subsystems?.find((entry) => entry.key === "beam")?.measured).toBeGreaterThan(0);
    expect(report.broke.map((entry) => entry.label)).toContain("safety factor (beam bending)");
    expect(report.error).toBeUndefined();
  });
});
