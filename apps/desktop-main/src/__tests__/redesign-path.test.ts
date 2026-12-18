import { runRedesignPath, describeRedesignPath, DEFAULT_PATH_BUDGET_MS } from "../labs/redesign-path.js";
import { runRedesign } from "../labs/redesign.js";
import { runVariations, type VariationLabs } from "../labs/variation.js";
import type { LabResults } from "../db.js";

/**
 * Chaining design changes when one is not enough.
 *
 * The fakes reimplement the real labs' formulae, so a chained change is really
 * re-measured at each step rather than scaled. Every figure asserted below was
 * hand-computed from those formulae first; the derivations are in the comments.
 *
 * Offline throughout: no key, no network, no Python.
 */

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

const unavailable = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

const labs = (over: Partial<VariationLabs> = {}): VariationLabs =>
  ({
    runBeamBending: async (args: Record<string, number>) => beamLab(args),
    runColumnBuckling: unavailable("the column lab"),
    runHeatConduction: unavailable("the heat lab"),
    // ABS plastic, as the real curated table carries it.
    runMaterialLookup: async ({ name }: { name: string }) => ({
      key: name, query: name, source: "curated" as const,
      densityKgPerM3: 1050, youngsModulusPa: 2.3e9, yieldStrengthPa: 44e6, thermalConductivityWPerMK: 0.17,
    }),
    runCircuit: unavailable("the circuit solver"),
    runDock: unavailable("Vina"),
    runUnitEconomics: unavailable("the unit economics model"),
    ...over,
  }) as unknown as VariationLabs;

type Candidate = { id: string; title: string; domain?: LabResults["domain"]; smiles?: string };
const candidate: Candidate = { id: "r0c1", title: "Mounting bracket", domain: "engineering" };

/*
 * A beam that no single change can save.
 *
 * I = 0.05 * 0.1^3 / 12 = 4.166667e-6
 * sigma = (20000 * 2^2 / 8) * 0.05 / I = 10000 * 0.05 / I = 120.0 MPa
 * safety factor = 250 / 120 = 2.0833, which the lab calls "safe" -- but only
 * just, so all four conditions push it below 2 and break it.
 *
 * A 15% deeper section: I = 6.3369792e-6, sigma = 575 / I = 90.73724 MPa,
 * safety factor 250 / 90.73724 = 2.7552083. Three of the four conditions now
 * hold; 50% over load still gives 1.8368, so one still breaks. An improvement,
 * kept, but not a rescue -- which is exactly when a chain is wanted.
 *
 * 15% wider as well: I = 7.2875260e-6, sigma = 575 / I = 78.901948 MPa, safety
 * factor 250 / 78.901948 = 3.1684896, and 50% over load gives 2.1123, still
 * safe. Nothing breaks. Two changes, neither sufficient alone.
 */
const NEEDS_A_CHAIN = { beam: { length_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 20_000, youngs_modulus_Pa: 200e9, yield_strength_Pa: 250e6 } };

/*
 * A beam no chain can save: safe at 250/78 = 3.205 and broken only by the
 * supplier substituting ABS plastic, whose yield is 44 MPa. No lever here
 * changes the material, and making a steel section 15% deeper or wider does
 * not make it survivable in a plastic five times weaker.
 */
const NO_CHAIN_HELPS = { beam: { length_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 13_000, youngs_modulus_Pa: 200e9, yield_strength_Pa: 250e6 } };

const variationFor = async (inputs: Record<string, unknown>, materialAlternatives?: string[]) =>
  runVariations({ candidate, inputs, labs: labs(), materialAlternatives });

describe("a chain that saves the design", () => {
  it("is only reached because no single change was enough", async () => {
    const baseline = await variationFor(NEEDS_A_CHAIN);
    expect(baseline.baseline.safetyFactor as number).toBeCloseTo(2.0833, 4);
    expect(baseline.outcomes.filter((o) => o.verdict === "breaks")).toHaveLength(4);

    // runRedesign on its own keeps a change but does not save it, which is the
    // precondition this whole module exists for.
    const single = await runRedesign({ candidate, inputs: NEEDS_A_CHAIN, baseline, labs: labs() });
    expect(single.kept).toBeDefined();
    expect(single.kept!.breaksAfter).toBe(1);
    expect(single.kept!.report!.broke).not.toEqual([]);
  });

  it("chains two changes and reports the design as saved", async () => {
    const baseline = await variationFor(NEEDS_A_CHAIN);
    const path = await runRedesignPath({ candidate, inputs: NEEDS_A_CHAIN, baseline, labs: labs() });

    expect(path.attempted).toBe(true);
    expect(path.saved).toBe(true);
    expect(path.stoppedBecause).toBe("saved");
    expect(path.breaksAtStart).toBe(4);
    expect(path.breaksAtEnd).toBe(0);
    expect(path.stillBreaking).toEqual([]);
    expect(path.steps).toHaveLength(2);
  });

  it("applies one variable per step, on top of the last kept state", async () => {
    const baseline = await variationFor(NEEDS_A_CHAIN);
    const path = await runRedesignPath({ candidate, inputs: NEEDS_A_CHAIN, baseline, labs: labs() });

    expect(path.steps.map((s) => s.variable)).toEqual(["beam.height_m", "beam.width_m"]);
    expect(path.steps.map((s) => s.order)).toEqual([1, 2]);
    // Step two starts from step one's result: 4 breaks -> 1 -> 0.
    expect(path.steps[0].breaksBefore).toBe(4);
    expect(path.steps[0].breaksAfter).toBe(1);
    expect(path.steps[1].breaksBefore).toBe(1);
    expect(path.steps[1].breaksAfter).toBe(0);
  });

  it("re-measures each step from the real formula rather than scaling", async () => {
    const baseline = await variationFor(NEEDS_A_CHAIN);
    const path = await runRedesignPath({ candidate, inputs: NEEDS_A_CHAIN, baseline, labs: labs() });

    // Hand-computed above and checked independently: 2.7552083 after the deeper
    // section, 3.1684896 after both. Asserted to seven places, because at a
    // looser tolerance a scaled figure would also pass.
    expect(path.steps[0].report!.baseline.safetyFactor as number).toBeCloseTo(2.7552083, 7);
    expect(path.steps[1].report!.baseline.safetyFactor as number).toBeCloseTo(3.1684896, 7);
    // The stress follows the width exactly, which is the part a scaled safety
    // factor could never reproduce.
    expect(path.steps[1].report!.baseline.stressMPa as number).toBeCloseTo(78.901948, 6);
  });

  it("carries every kept change in the revised proposal, and nothing else", async () => {
    const baseline = await variationFor(NEEDS_A_CHAIN);
    const path = await runRedesignPath({ candidate, inputs: NEEDS_A_CHAIN, baseline, labs: labs() });
    expect(path.revisedInputs!.beam).toEqual({
      length_m: 2, width_m: 0.0575, height_m: 0.115, load_N_per_m: 20_000,
      youngs_modulus_Pa: 200e9, yield_strength_Pa: 250e6,
    });
  });

  it("never moves the same variable twice", async () => {
    const baseline = await variationFor(NEEDS_A_CHAIN);
    const path = await runRedesignPath({ candidate, inputs: NEEDS_A_CHAIN, baseline, labs: labs(), maxDepth: 3 });
    const levers = path.steps.map((s) => s.lever);
    expect(new Set(levers).size).toBe(levers.length);
  });

  it("says it is several changes, not one, and still a prediction", async () => {
    const baseline = await variationFor(NEEDS_A_CHAIN);
    const path = await runRedesignPath({ candidate, inputs: NEEDS_A_CHAIN, baseline, labs: labs() });
    const text = describeRedesignPath(path);
    expect(text).toContain("Step 1: 15% deeper section (beam.height_m 0.1 → 0.115)");
    expect(text).toContain("Step 2: 15% wider section (beam.width_m 0.05 → 0.0575)");
    expect(text).toContain("from 4 breaking to none");
    expect(text).toContain("computational prediction from the same tools, not a tested build");
    expect(text).toContain("2 changes rather than one");
  });
});

describe("a chain that stalls", () => {
  it("reports an honest refusal when no step improves at all", async () => {
    const alternatives = ["ABS plastic"];
    const baseline = await variationFor(NO_CHAIN_HELPS, alternatives);
    expect(baseline.outcomes.filter((o) => o.verdict === "breaks")).toHaveLength(1);

    const path = await runRedesignPath({
      candidate, inputs: NO_CHAIN_HELPS, baseline, labs: labs(), materialAlternatives: alternatives,
    });

    expect(path.attempted).toBe(true);
    expect(path.saved).toBe(false);
    expect(path.stoppedBecause).toBe("stalled");
    expect(path.steps).toEqual([]);
    expect(path.breaksAtEnd).toBe(1);
    expect(path.stillBreaking.map((b) => b.label)).toEqual(["safety factor"]);
  });

  it("shows what was tried at the step that stalled", async () => {
    const alternatives = ["ABS plastic"];
    const baseline = await variationFor(NO_CHAIN_HELPS, alternatives);
    const path = await runRedesignPath({
      candidate, inputs: NO_CHAIN_HELPS, baseline, labs: labs(), materialAlternatives: alternatives,
    });
    // "No chain survived" is only honest if a reader can see what was attempted.
    // All four engineering levers appear: the three geometric ones are rejected
    // against real numbers, and stronger-material cannot run against this
    // offline table, which lists only ABS at 44 MPa and so offers nothing
    // stronger than the steel the beam already specifies.
    expect(path.stalledAttempts!.map((a) => a.lever)).toEqual([
      "deeper-section",
      "wider-section",
      "shorter-span",
      "stronger-material",
    ]);
    expect(path.stalledAttempts!.slice(0, 3).every((a) => a.verdict === "rejected")).toBe(true);
    expect(path.stalledAttempts![3].verdict).toBe("not-run");
  });

  it("does not dress the last state up as a solution", async () => {
    const alternatives = ["ABS plastic"];
    const baseline = await variationFor(NO_CHAIN_HELPS, alternatives);
    const path = await runRedesignPath({
      candidate, inputs: NO_CHAIN_HELPS, baseline, labs: labs(), materialAlternatives: alternatives,
    });
    const text = describeRedesignPath(path);
    expect(text).toContain("the chain never started");
    expect(text).toContain("It was not saved");
    expect(text).toContain("no further single change improved");
    expect(text).toContain("safety factor");
    expect(text).toContain("a different mechanism, a different material");
  });

  it("stops at the depth limit and says so", async () => {
    const baseline = await variationFor(NEEDS_A_CHAIN);
    const path = await runRedesignPath({ candidate, inputs: NEEDS_A_CHAIN, baseline, labs: labs(), maxDepth: 1 });
    expect(path.steps).toHaveLength(1);
    expect(path.saved).toBe(false);
    expect(path.stoppedBecause).toBe("depth");
    expect(path.breaksAtEnd).toBe(1);
    expect(describeRedesignPath(path)).toContain("reached its depth limit");
  });
});

describe("the wall-clock budget", () => {
  it("stops before a step it cannot afford, and reports the budget", async () => {
    const baseline = await variationFor(NEEDS_A_CHAIN);
    // Four minutes a reading against a five-minute budget: the first step is
    // affordable, the second is not.
    let elapsed = 0;
    const path = await runRedesignPath({
      candidate, inputs: NEEDS_A_CHAIN, baseline, labs: labs(),
      budgetMs: 5 * 60_000, now: () => (elapsed += 4 * 60_000),
    });
    expect(path.steps).toHaveLength(1);
    expect(path.saved).toBe(false);
    expect(path.stoppedBecause).toBe("budget");
    expect(describeRedesignPath(path)).toContain("ran out of its time budget");
  });

  it("takes no step at all when the budget is already spent", async () => {
    const baseline = await variationFor(NEEDS_A_CHAIN);
    const path = await runRedesignPath({
      candidate, inputs: NEEDS_A_CHAIN, baseline, labs: labs(), budgetMs: 0,
    });
    expect(path.steps).toEqual([]);
    expect(path.stoppedBecause).toBe("budget");
    // The original breaks stand, unchanged and not quietly reported as fixed.
    expect(path.breaksAtEnd).toBe(path.breaksAtStart);
  });

  it("completes the chain when the budget is generous", async () => {
    const baseline = await variationFor(NEEDS_A_CHAIN);
    const path = await runRedesignPath({
      candidate, inputs: NEEDS_A_CHAIN, baseline, labs: labs(), budgetMs: DEFAULT_PATH_BUDGET_MS, now: () => 0,
    });
    expect(path.saved).toBe(true);
    expect(path.stoppedBecause).toBe("saved");
  });

  it("stops when cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const baseline = await variationFor(NEEDS_A_CHAIN);
    const path = await runRedesignPath({
      candidate, inputs: NEEDS_A_CHAIN, baseline, labs: labs(), signal: controller.signal,
    });
    expect(path.steps).toEqual([]);
    expect(path.stoppedBecause).toBe("cancelled");
  });
});

describe("a domain with no lever", () => {
  it("refuses by name and gives the real reason", async () => {
    const drug: Candidate = { id: "x1", title: "A novel inhibitor", domain: "drug", smiles: "CCO" };
    const path = await runRedesignPath({
      candidate: drug,
      inputs: { smiles: "CCO" },
      baseline: { candidateId: "x1", candidateTitle: "A novel inhibitor", domain: "drug", baseline: {}, outcomes: [],
        notModelled: [], survived: [], broke: [{ label: "binding affinity", underConditions: ["a smaller search budget"] }] },
      labs: labs(),
    });
    expect(path.attempted).toBe(false);
    expect(path.steps).toEqual([]);
    expect(path.noLever?.domain).toBe("drug");
    expect(path.noLever?.why).toContain("changing one atom is a different compound");
    expect(describeRedesignPath(path)).toContain("No chain of changes was attempted");
  });

  it("does nothing when nothing broke", async () => {
    // 6000 N/m: sigma = 3000 * 0.05 / 4.166667e-6 = 36 MPa, safety factor
    // 250/36 = 6.944, and even 50% over load leaves 4.63 -- nothing breaks.
    const gentle = { beam: { ...NEEDS_A_CHAIN.beam, load_N_per_m: 6_000 } };
    const baseline = await variationFor(gentle);
    expect(baseline.broke).toEqual([]);
    const path = await runRedesignPath({ candidate, inputs: gentle, baseline, labs: labs() });
    expect(path.attempted).toBe(false);
    expect(path.steps).toEqual([]);
    expect(describeRedesignPath(path)).toContain("No chain of changes was needed");
  });
});
