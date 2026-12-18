import {
  runVariations,
  describeVariation,
  type VariationLabs,
  type VariationReport,
} from "../labs/variation.js";

/**
 * Re-running the winning candidate under varied real-world conditions.
 *
 * Every figure the labs produce is measured at one operating point. This asks
 * the question an engineer asks next: what happens at 25% over load, with the
 * section 5% thin, with a substituted alloy, or with the supply 10% low.
 *
 * The fake beam lab below is not a stub returning canned numbers -- it
 * reimplements the real lab's arithmetic (tools/lab-runner/engineering.py:12),
 * because the whole point of these tests is that a changed input produces a
 * correspondingly changed output. A stub that ignored its arguments could not
 * tell a working sweep from a broken one.
 *
 * Offline throughout: no key, no network, no Python.
 */

/** The real beam lab's formulae, so varied inputs really move the numbers. */
const beamLab = (args: Record<string, number>) => {
  const { length_m, width_m, height_m, load_N_per_m } = args;
  const E = args.youngs_modulus_Pa ?? 200e9;
  const yieldStrength = args.yield_strength_Pa ?? 250e6;
  for (const [name, value] of [["length_m", length_m], ["width_m", width_m], ["height_m", height_m], ["load_N_per_m", load_N_per_m]] as const) {
    if (!(value > 0)) return { error: `${name} must be positive` };
  }
  const I = (width_m * height_m ** 3) / 12;
  const moment = (load_N_per_m * length_m ** 2) / 8;
  const sigma = (moment * (height_m / 2)) / I;
  const deflection = (5 * load_N_per_m * length_m ** 4) / (384 * E * I);
  const safetyFactor = yieldStrength / sigma;
  return {
    beam: { length_m, width_m, height_m },
    max_bending_stress_MPa: sigma / 1e6,
    max_deflection_mm: deflection * 1000,
    safety_factor: safetyFactor,
    safety_verdict: safetyFactor >= 2 ? "safe" : safetyFactor >= 1.3 ? "marginal" : "fails",
  };
};

/** The real column lab's Euler formula. */
const columnLab = (args: Record<string, unknown>) => {
  const length = Number(args.length_m);
  const width = Number(args.width_m);
  const height = Number(args.height_m);
  const E = Number(args.youngs_modulus_Pa ?? 200e9);
  if (!(length > 0 && width > 0 && height > 0)) return { error: "length_m must be positive" };
  const I = Math.min((width * height ** 3) / 12, (height * width ** 3) / 12);
  const load = (Math.PI ** 2 * E * I) / (1.0 * length) ** 2;
  return { euler_critical_load_kN: load / 1000, length_m: length };
};

/** Fourier's law, as the real lab computes it. */
const heatLab = (args: Record<string, number>) => {
  const { thermal_conductivity_W_per_mK: k, area_m2: a, thickness_m: t, delta_T_K: dT } = args;
  if (!(k > 0 && a > 0 && t > 0)) return { error: "thermal_conductivity, area and thickness must be positive" };
  return { heat_flow_W: (k * a * dT) / t, formula: "q = k * A * ΔT / L (Fourier's law)" };
};

/** A resistive divider, solved as the real MNA solver would. */
const circuitLab = async (components: { kind: string; name: string; nodes: string[]; value: number }[]) => {
  const supply = components.find((part) => part.kind === "V");
  const resistors = components.filter((part) => part.kind === "R");
  if (!supply || resistors.length !== 2) throw new Error("the fake solver only handles a two-resistor divider");
  const [top, bottom] = resistors;
  const total = top.value + bottom.value;
  const vOut = (supply.value * bottom.value) / total;
  return {
    nodeVoltages: { "0": 0, in: supply.value, out: vOut },
    elements: [],
    totalResistorPowerW: (supply.value * supply.value) / total,
    size: 3,
  };
};

/*
 * The real curated table's figures, read back from the real lab runner rather
 * than remembered: `material_lookup` on each name returns exactly these. An
 * earlier draft of this file carried 68.9 GPa for aluminium and 40 MPa for
 * ABS, neither of which the table says, and keyed oak as "oak timber", which
 * it does not answer to. A fake whose numbers drift from the tool it stands in
 * for tests nothing.
 */
const MATERIALS: Record<string, { youngsModulusPa: number | null; yieldStrengthPa: number | null; densityKgPerM3: number; thermalConductivityWPerMK: number }> = {
  "6061-T6 aluminium": { youngsModulusPa: 69e9, yieldStrengthPa: 276e6, densityKgPerM3: 2700, thermalConductivityWPerMK: 167 },
  "ABS plastic": { youngsModulusPa: 2.3e9, yieldStrengthPa: 44e6, densityKgPerM3: 1050, thermalConductivityWPerMK: 0.17 },
  oak: { youngsModulusPa: 12e9, yieldStrengthPa: null, densityKgPerM3: 750, thermalConductivityWPerMK: 0.16 },
};

/**
 * The real unit-economics lab's arithmetic and its own verdict rule
 * (tools/lab-runner/business_calc.py:78-82), so varied inputs really move the
 * numbers and the verdict turns over where the lab says it does.
 */
const economicsLab = (args: { arpuPerMonth: number; grossMarginPct: number; churnPerMonth: number; cac: number }) => {
  const gm = args.grossMarginPct / 100;
  if (!(args.arpuPerMonth > 0 && gm > 0 && gm <= 1 && args.churnPerMonth > 0 && args.churnPerMonth <= 1 && args.cac >= 0)) {
    return { error: "arpu, gross_margin_pct, churn_per_month must be positive with gm<=100 and churn<=1; cac must be >=0" };
  }
  const contribution = args.arpuPerMonth * gm;
  const lifetimeMonths = 1 / args.churnPerMonth;
  const ltv = contribution * lifetimeMonths;
  const paybackMonths = args.cac / contribution;
  return {
    ltv: Math.round(ltv * 100) / 100,
    ltv_to_cac: args.cac > 0 ? Math.round((ltv / args.cac) * 100) / 100 : null,
    payback_months: Math.round(paybackMonths * 10) / 10,
    verdict: ltv >= 3 * args.cac && paybackMonths <= 18 ? "healthy" : ltv >= 1.5 * args.cac ? "risky" : "underwater",
  };
};

const absent = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

const labsFor = (over: Partial<VariationLabs> = {}): VariationLabs =>
  ({
    runBeamBending: async (args: Record<string, number>) => beamLab(args),
    runColumnBuckling: async (args: Record<string, unknown>) => columnLab(args),
    runHeatConduction: async (args: Record<string, number>) => heatLab(args),
    runMaterialLookup: async ({ name }: { name: string }) => ({
      key: name,
      query: name,
      source: "curated" as const,
      densityKgPerM3: MATERIALS[name]?.densityKgPerM3 ?? null,
      youngsModulusPa: MATERIALS[name]?.youngsModulusPa ?? null,
      yieldStrengthPa: MATERIALS[name]?.yieldStrengthPa ?? null,
      thermalConductivityWPerMK: MATERIALS[name]?.thermalConductivityWPerMK ?? null,
    }),
    runCircuit: circuitLab,
    runDock: absent("Vina"),
    runUnitEconomics: async (args: { arpuPerMonth: number; grossMarginPct: number; churnPerMonth: number; cac: number }) => economicsLab(args),
    ...over,
  }) as unknown as VariationLabs;

/** A steel beam that is comfortably safe as proposed. */
const BEAM = { length_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 4000, youngs_modulus_Pa: 200e9, yield_strength_Pa: 250e6 };

const beamCandidate = { id: "r0c1", title: "Welded steel spine", domain: "engineering" as const };

const run = (inputs: Record<string, unknown>, extra: Parameters<typeof runVariations>[0] extends infer _ ? Record<string, unknown> : never = {}) =>
  runVariations({ candidate: beamCandidate, inputs, labs: labsFor(), ...extra } as Parameters<typeof runVariations>[0]);

const at = (report: VariationReport, key: string) => report.outcomes.find((outcome) => outcome.condition.key === key)!;
const delta = (report: VariationReport, conditionKey: string, deltaKey: string) =>
  at(report, conditionKey).deltas.find((item) => item.key === deltaKey)!;

describe("varying the load on a structure", () => {
  it("re-measures with the real formula rather than scaling the old answer", async () => {
    const report = await run({ beam: BEAM });
    // Baseline: sigma = (4000 * 4 / 8) * 0.05 / (0.05*0.001/12) = 24 MPa,
    // so the safety factor is 250/24 = 10.42.
    expect(report.baseline.safetyFactor).toBeCloseTo(10.42, 1);
    expect(report.baseline.safetyVerdict).toBe("safe");

    // 25% more load is 25% more stress, so the factor falls by exactly 20%.
    const safety = delta(report, "load-125", "safetyFactor");
    expect(safety.baseline).toBeCloseTo(10.42, 1);
    expect(safety.varied).toBeCloseTo(8.33, 1);
    expect(safety.changePct).toBe(-20);
  });

  it("calls a 20% fall a degradation, not a failure, while the lab still says safe", async () => {
    const report = await run({ beam: BEAM });
    expect(at(report, "load-125").measured.safetyVerdict).toBe("safe");
    expect(at(report, "load-125").verdict).toBe("degrades");
    expect(delta(report, "load-125", "safetyFactor").broke).toBe(false);
  });

  /**
   * The verdict comes from the lab, not from this module. A safety factor of
   * 1.8 is not "a 44% drop" to an engineer, it is marginal -- and the lab
   * already says so.
   */
  it("calls it broken when the lab's own safety verdict turns over", async () => {
    // 102 MPa gives a safety factor of 2.45, which the lab calls safe. At 25%
    // over the load that becomes 1.96, and the lab stops calling it safe.
    const report = await run({ beam: { ...BEAM, load_N_per_m: 17_000 } });
    expect(report.baseline.safetyFactor).toBeCloseTo(2.45, 2);
    expect(report.baseline.safetyVerdict).toBe("safe");
    expect(at(report, "load-125").measured.safetyVerdict).toBe("marginal");
    expect(at(report, "load-125").verdict).toBe("breaks");
    expect(delta(report, "load-125", "safetyFactor").standard).toContain('under 2 "marginal"');
  });

  it("reports which figures survived and which did not", async () => {
    const report = await run({ beam: { ...BEAM, load_N_per_m: 17_000 } });
    expect(report.broke).toEqual([
      { label: "safety factor", underConditions: ["25% over the stated load", "50% over the stated load"] },
    ]);
    expect(report.survived).toEqual(["maximum bending stress", "maximum deflection"]);
  });
});

describe("varying the dimensions within manufacturing tolerance", () => {
  it("shows height mattering more than width, because it is cubed", async () => {
    const report = await run({ beam: BEAM });
    const thin = delta(report, "tolerance-thin", "safetyFactor");
    const narrow = delta(report, "tolerance-narrow", "safetyFactor");
    // Stress goes as 1/(w h^2), so 5% off the height costs about 10% and 5%
    // off the width costs about 5%.
    expect(thin.changePct).toBeCloseTo(-9.8, 0);
    expect(narrow.changePct).toBeCloseTo(-5, 0);
    expect(Math.abs(thin.changePct)).toBeGreaterThan(Math.abs(narrow.changePct));
    expect(at(report, "tolerance-thin").condition.basis).toContain("cubed");
  });
});

describe("substituting the material", () => {
  /**
   * The substitute's properties are read out of the real materials table, not
   * assumed. Aluminium's yield strength is about the same as steel's here, but
   * its modulus is a third, so the stress-based safety factor barely moves
   * while the deflection roughly triples -- which is exactly the trap a
   * supply substitution sets, and the reason this is worth measuring.
   */
  it("uses the substitute's real properties from the table", async () => {
    const report = await runVariations({
      candidate: beamCandidate,
      inputs: { beam: BEAM },
      labs: labsFor(),
      materialAlternatives: ["6061-T6 aluminium"],
    });
    const outcome = at(report, "material-6061-T6 aluminium");
    expect(outcome.condition.basis).toContain("curated materials table, not assumed");
    // Hand-computed. Yield 276 MPa against steel's 250 at an unchanged 24 MPa
    // of bending stress: 276/24 = 11.5 against 250/24 = 10.4167, so +10.4%.
    expect(delta(report, "material-6061-T6 aluminium", "safetyFactor").varied).toBeCloseTo(11.5, 6);
    expect(delta(report, "material-6061-T6 aluminium", "safetyFactor").changePct).toBe(10.4);
    // Stress does not depend on E at all, so it must not move.
    expect(delta(report, "material-6061-T6 aluminium", "stressMPa").changePct).toBe(0);
    // Deflection goes as 1/E: 1.0 mm * 200/69 = 2.8986 mm, so +189.9%.
    expect(delta(report, "material-6061-T6 aluminium", "deflectionMm").baseline).toBeCloseTo(1.0, 6);
    expect(delta(report, "material-6061-T6 aluminium", "deflectionMm").varied).toBeCloseTo(2.898551, 5);
    expect(delta(report, "material-6061-T6 aluminium", "deflectionMm").changePct).toBe(189.9);
    expect(outcome.verdict).toBe("degrades");
  });

  it("breaks the beam when the substitute really is too weak", async () => {
    const report = await runVariations({
      candidate: beamCandidate,
      // The 17 kN/m beam, where the substitution genuinely fails rather than
      // merely becoming marginal.
      inputs: { beam: { ...BEAM, load_N_per_m: 17_000 } },
      labs: labsFor(),
      materialAlternatives: ["ABS plastic"],
    });
    // Hand-computed. Bending stress is 102 MPa whatever the material; ABS
    // yields at 44 MPa, so the safety factor is 44/102 = 0.4314, which is
    // under the 1.3 the lab calls failure.
    expect(delta(report, "material-ABS plastic", "safetyFactor").varied).toBeCloseTo(0.431373, 5);
    expect(delta(report, "material-ABS plastic", "safetyFactor").changePct).toBe(-82.4);
    expect(at(report, "material-ABS plastic").measured.safetyVerdict).toBe("fails");
    expect(at(report, "material-ABS plastic").verdict).toBe("breaks");
    // Deflection goes as 1/E: 4.25 mm * 200/2.3 = 369.57 mm.
    expect(delta(report, "material-ABS plastic", "deflectionMm").varied).toBeCloseTo(369.565217, 4);
  });

  /**
   * The honesty rule in its sharpest form. The table has a modulus for oak but
   * no yield strength, so the safety factor cannot be computed. Filling it in
   * with a typical value would put a plausible number in the right units next
   * to figures that are real, which is the most convincing kind of fiction.
   */
  it("refuses to guess a property the table does not have", async () => {
    const report = await runVariations({
      candidate: beamCandidate,
      inputs: { beam: BEAM },
      labs: labsFor(),
      materialAlternatives: ["oak"],
    });
    const outcome = at(report, "material-oak");
    expect(outcome.verdict).toBe("not-run");
    expect(outcome.deltas).toEqual([]);
    expect(outcome.note).toContain("no yield strength for oak");
    expect(outcome.note).toContain("would be a guess presented as a measurement");
  });

  it("says so when the materials table cannot be read at all", async () => {
    const report = await runVariations({
      candidate: beamCandidate,
      inputs: { beam: BEAM },
      labs: labsFor({ runMaterialLookup: absent("the materials table") }),
      materialAlternatives: ["6061-T6 aluminium"],
    });
    expect(at(report, "material-6061-T6 aluminium").verdict).toBe("not-run");
    expect(at(report, "material-6061-T6 aluminium").note).toContain("materials table could not be read");
  });
});

describe("conditions nothing here can model", () => {
  /**
   * The rule that keeps this module honest. The materials table carries one
   * modulus per material, at room temperature, with no temperature
   * coefficient. A hot-weather figure would mean inventing a derating curve.
   */
  it("names temperature as unmodelled for a structure instead of estimating it", async () => {
    const report = await run({ beam: BEAM });
    expect(report.outcomes.every((outcome) => outcome.condition.kind !== "temperature")).toBe(true);
    expect(report.notModelled.map((item) => item.key)).toEqual(["temperature"]);
    expect(report.notModelled[0].why).toContain("no temperature coefficient");
    expect(report.notModelled[0].why).toContain("inventing a derating curve nobody measured");
  });

  it("names everything a compound cannot be varied under", async () => {
    const report = await runVariations({
      candidate: { id: "x1", title: "Hybrid", domain: "drug", smiles: "CCO" },
      inputs: { receptor_key: "cox2" },
      labs: labsFor({
        runDock: (async () => ({ bestAffinity: -9.2, exhaustiveness: 8, poses: [], seconds: 1, smiles: "CCO", target: { key: "cox2", label: "COX-2" } })) as unknown as VariationLabs["runDock"],
      }),
    });
    expect(report.notModelled.map((item) => item.key)).toEqual(["temperature", "load", "material"]);
    expect(report.notModelled[0].why).toContain("no temperature term");
  });

  /**
   * Temperature is genuinely an input to Fourier's law, so this is the one
   * place the question can really be answered rather than declined.
   */
  it("really does vary temperature where the tool takes it as an input", async () => {
    const report = await runVariations({
      candidate: { ...beamCandidate, title: "Insulated wall" },
      inputs: { conduction: { thermal_conductivity_W_per_mK: 0.04, area_m2: 10, thickness_m: 0.1, delta_T_K: 20 } },
      labs: labsFor(),
    });
    expect(report.notModelled).toEqual([]);
    expect(report.baseline.heatFlowW).toBeCloseTo(80, 5);
    expect(delta(report, "temperature-hot", "heatFlowW").varied).toBeCloseTo(120, 5);
    expect(delta(report, "temperature-hot", "heatFlowW").changePct).toBe(50);
    expect(at(report, "temperature-hot").condition.basis).toContain("real input to the tool rather than a derating guess");
  });
});

describe("varying a circuit", () => {
  const netlist = [
    { kind: "V" as const, name: "V1", nodes: ["in", "0"], value: 12 },
    { kind: "R" as const, name: "R1", nodes: ["in", "out"], value: 1000 },
    { kind: "R" as const, name: "R2", nodes: ["out", "0"], value: 2000 },
  ];

  it("holds when every resistor drifts the same way, because a divider is a ratio", async () => {
    const report = await runVariations({ candidate: { id: "r0c1", title: "Divider", domain: "circuit" }, inputs: { netlist }, labs: labsFor() });
    expect(report.baseline.outputVolts).toBeCloseTo(8, 5);
    // Both resistors 5% high leaves the ratio untouched, so the output does
    // not move -- but the power drops, because the total resistance rose.
    expect(delta(report, "tolerance-high", "outputVolts").changePct).toBe(0);
    expect(delta(report, "tolerance-high", "totalPowerW").changePct).toBeCloseTo(-4.8, 0);
  });

  it("moves the output when the supply moves", async () => {
    const report = await runVariations({ candidate: { id: "r0c1", title: "Divider", domain: "circuit" }, inputs: { netlist }, labs: labsFor() });
    expect(delta(report, "supply-high", "outputVolts").varied).toBeCloseTo(8.8, 5);
    expect(delta(report, "supply-high", "outputVolts").changePct).toBe(10);
    expect(at(report, "supply-high").verdict).toBe("degrades");
    expect(delta(report, "supply-low", "outputVolts").changePct).toBe(-10);
  });

  it("admits it has no pass/fail line for a circuit", async () => {
    const report = await runVariations({ candidate: { id: "r0c1", title: "Divider", domain: "circuit" }, inputs: { netlist }, labs: labsFor() });
    for (const item of at(report, "supply-high").deltas) {
      expect(item.broke).toBeNull();
      expect(item.standard).toContain("no pass/fail line");
    }
  });
});

describe("re-docking the same compound", () => {
  const dockReturning = (affinities: number[]) => {
    let call = 0;
    return (async () => ({
      bestAffinity: affinities[Math.min(call++, affinities.length - 1)],
      exhaustiveness: 8,
      poses: [],
      seconds: 1,
      smiles: "CCO",
      target: { key: "cox2", label: "COX-2" },
    })) as unknown as VariationLabs["runDock"];
  };
  const dockRun = (affinities: number[]) =>
    runVariations({
      candidate: { id: "x1", title: "Hybrid", domain: "drug", smiles: "CCO" },
      inputs: { receptor_key: "cox2" },
      labs: labsFor({ runDock: dockReturning(affinities) }),
    });

  it("holds when cutting the search budget barely moves the figure", async () => {
    const report = await dockRun([-9.2, -9.1]);
    expect(report.baseline.bestAffinityKcalPerMol).toBe(-9.2);
    expect(at(report, "search-budget").verdict).toBe("holds");
    expect(delta(report, "search-budget", "bestAffinityKcalPerMol").broke).toBe(false);
  });

  /*
   * Why this varies the budget rather than simply docking twice: the lab pins
   * Vina's seed at 42 (tools/lab-runner/runner.py:208), so the same input
   * returns the same number every time. A bare repeat is a condition that
   * cannot fail, which is worse than no condition at all -- it reports a
   * robustness nothing tested. Running it against the real Vina confirmed
   * this: two docks of celecoxib both gave exactly -8.58 kcal/mol, while a
   * quarter of the search budget gave -8.49.
   */
  it("cuts the search budget rather than re-running a fixed seed", async () => {
    const seen: (number | undefined)[] = [];
    await runVariations({
      candidate: { id: "x1", title: "Hybrid", domain: "drug", smiles: "CCO" },
      inputs: { receptor_key: "cox2" },
      labs: labsFor({
        runDock: (async (_smiles: string, _target: string, options?: { exhaustiveness?: number }) => {
          seen.push(options?.exhaustiveness);
          return { bestAffinity: -9.2, exhaustiveness: options?.exhaustiveness ?? 8, poses: [], seconds: 1, smiles: "CCO", target: { key: "cox2", label: "COX-2" } };
        }) as unknown as VariationLabs["runDock"],
      }),
    });
    // Baseline at the lab's own default, then the varied run at a quarter.
    expect(seen).toEqual([undefined, 2]);
  });

  /**
   * Vina's own stated error is about 2 kcal/mol. A repeat that disagrees by
   * more than that means the reported affinity, and the ranking built on it,
   * is partly the search rather than the compound.
   */
  /**
   * The canary for the seed-42 defect.
   *
   * This fake returns one affinity at the lab's default search budget and a
   * different one at a quarter of it, which is how the real Vina behaves. If
   * the module ever goes back to docking the same input twice, both calls
   * land on the same budget, both return the same figure, and the assertions
   * below fail: a varied run identical to its baseline is the symptom the
   * original defect presented with, and it must not pass silently again.
   */
  it("fails if the two docks are identical, because then nothing was varied", async () => {
    const budgets: (number | undefined)[] = [];
    const report = await runVariations({
      candidate: { id: "x1", title: "Hybrid", domain: "drug", smiles: "CCO" },
      inputs: { receptor_key: "cox2" },
      labs: labsFor({
        runDock: (async (_smiles: string, _target: string, options?: { exhaustiveness?: number }) => {
          budgets.push(options?.exhaustiveness);
          // Cheaper search, worse pose: the real behaviour, exaggerated so the
          // difference cannot be mistaken for rounding.
          return {
            bestAffinity: options?.exhaustiveness === 2 ? -6.0 : -9.2,
            exhaustiveness: options?.exhaustiveness ?? 8,
            poses: [],
            seconds: 1,
            smiles: "CCO",
            target: { key: "cox2", label: "COX-2" },
          };
        }) as unknown as VariationLabs["runDock"],
      }),
    });

    const affinity = delta(report, "search-budget", "bestAffinityKcalPerMol");
    // The load-bearing assertion: baseline and varied must not be the same
    // figure. Re-running a fixed seed would make them equal.
    expect(affinity.varied).not.toBe(affinity.baseline);
    expect(affinity.changePct).not.toBe(0);
    // And the two runs must genuinely have used different search budgets.
    expect(budgets).toHaveLength(2);
    expect(new Set(budgets).size).toBe(2);
    expect(budgets[1]).toBe(2);
    // With a 3.2 kcal/mol gap, past Vina's own stated error, this is a break.
    expect(affinity.baseline).toBe(-9.2);
    expect(affinity.varied).toBe(-6.0);
    expect(at(report, "search-budget").verdict).toBe("breaks");
  });

  it("breaks when a cheaper search disagrees by more than Vina's own error", async () => {
    const report = await dockRun([-9.2, -6.1]);
    expect(at(report, "search-budget").verdict).toBe("breaks");
    expect(delta(report, "search-budget", "bestAffinityKcalPerMol").standard).toContain("around 2 kcal/mol");
    expect(report.broke).toEqual([
      { label: "best docked binding affinity", underConditions: ["search budget cut to a quarter"] },
    ]);
  });

  it("says so when there is no receptor to dock against", async () => {
    const report = await runVariations({
      candidate: { id: "x1", title: "Hybrid", domain: "drug", smiles: "CCO" },
      inputs: {},
      labs: labsFor(),
    });
    expect(report.error).toBe("No receptor was recorded for this candidate, so there is nothing to re-dock against.");
  });
});

/**
 * The real winning candidate from the database as of this commit: "Topical
 * Minoxidil 5% Foam DTC Subscription (UK)", 85/100, with the figures the
 * business lab actually measured for it.
 */
describe("varying a subscription business", () => {
  const ECONOMICS = { arpuPerMonth: 18, grossMarginPct: 72, churnPerMonth: 0.06, cac: 45 };
  const bizRun = (over: Partial<typeof ECONOMICS> = {}) =>
    runVariations({
      candidate: { id: "r0c1", title: "Topical Minoxidil 5% Foam DTC Subscription (UK)", domain: "business" },
      inputs: { unitEconomics: { ...ECONOMICS, ...over } },
      labs: labsFor(),
    });

  it("reproduces the candidate's own measured figures as its baseline", async () => {
    const report = await bizRun();
    // Hand-computed: contribution 18 * 0.72 = 12.96/month, lifetime 1/0.06 =
    // 16.667 months, so LTV = 216.00 and LTV/CAC = 216/45 = 4.8, with payback
    // 45/12.96 = 3.47 rounding to 3.5.
    expect(report.baseline).toMatchObject({ ltv: 216, ltvToCac: 4.8, paybackMonths: 3.5, verdict: "healthy" });
  });

  it("holds a 50% rise in acquisition cost, and breaks when it doubles", async () => {
    const report = await bizRun();
    // CAC 67.50: LTV is untouched, so the ratio is 216/67.5 = 3.2, still at or
    // above the 3x the lab wants. Payback 67.5/12.96 = 5.2.
    expect(delta(report, "cac-150", "ltvToCac").varied).toBe(3.2);
    expect(delta(report, "cac-150", "ltv").changePct).toBe(0);
    expect(delta(report, "cac-150", "paybackMonths").varied).toBe(5.2);
    expect(at(report, "cac-150").measured.verdict).toBe("healthy");
    expect(at(report, "cac-150").verdict).toBe("degrades");

    // CAC 90: 216/90 = 2.4, under 3x, so the lab's verdict drops to risky.
    expect(delta(report, "cac-200", "ltvToCac").varied).toBe(2.4);
    expect(at(report, "cac-200").measured.verdict).toBe("risky");
    expect(at(report, "cac-200").verdict).toBe("breaks");
    expect(delta(report, "cac-200", "ltvToCac").broke).toBe(true);
  });

  it("shows churn cutting lifetime value while leaving payback alone", async () => {
    const report = await bizRun();
    // Lifetime is 1/churn, so churn 0.09 gives 11.111 months and LTV 144.00 --
    // a third gone. Payback depends on CAC over contribution, neither of which
    // churn touches, so it cannot move.
    expect(delta(report, "churn-150", "ltv").varied).toBe(144);
    expect(delta(report, "churn-150", "ltv").changePct).toBe(-33.3);
    expect(delta(report, "churn-150", "paybackMonths").changePct).toBe(0);
    // Churn 0.12: 8.333 months, LTV 108.00, ratio 2.4 -- risky.
    expect(delta(report, "churn-200", "ltv").varied).toBe(108);
    expect(at(report, "churn-200").measured.verdict).toBe("risky");
    expect(at(report, "churn-200").verdict).toBe("breaks");
  });

  it("measures a price cut and a margin squeeze separately", async () => {
    const report = await bizRun();
    // ARPU 16.20: contribution 11.664, LTV 194.40, so exactly -10%.
    expect(delta(report, "price-down", "ltv").varied).toBe(194.4);
    expect(delta(report, "price-down", "ltv").changePct).toBe(-10);
    // Margin 67%: contribution 12.06, LTV 201.00, which is -6.94%.
    expect(delta(report, "margin-down", "ltv").varied).toBe(201);
    expect(delta(report, "margin-down", "ltv").changePct).toBe(-6.9);
    expect(at(report, "margin-down").verdict).toBe("holds");
  });

  it("reports which figures survived the whole sweep", async () => {
    const report = await bizRun();
    expect(report.broke).toEqual([
      { label: "lifetime value over acquisition cost", underConditions: ["acquisition cost doubled", "churn doubled"] },
    ]);
    expect(report.survived).toEqual(["lifetime value", "payback period"]);
  });

  /**
   * The honesty rule where the physical axes genuinely do not exist. A
   * subscription has no operating temperature and nothing mechanical is being
   * loaded, so both are declared rather than mapped onto a loose analogy.
   */
  it("declines temperature and mechanical load instead of inventing analogues", async () => {
    const report = await bizRun();
    expect(report.notModelled.map((item) => item.key)).toEqual(["temperature", "load"]);
    expect(report.notModelled[0].why).toContain("no operating temperature");
    expect(report.notModelled[1].why).toContain("measured below as churn");
    // But the condition kinds that do apply are all present.
    expect([...new Set(report.outcomes.map((outcome) => outcome.condition.kind))].sort()).toEqual([
      "load",
      "material",
      "supply",
      "tolerance",
    ]);
  });

  it("rejects figures the lab itself will not accept", async () => {
    const report = await bizRun({ churnPerMonth: 0 });
    expect(report.error).toContain("The unit-economics lab rejected the candidate's own figures");
  });
});

describe("when a condition cannot be measured", () => {
  it("reports a lab that refuses the varied inputs rather than skipping it", async () => {
    // A beam 5% thinner than zero height is still zero, so the lab rejects it.
    const report = await run({ beam: { ...BEAM, height_m: 0 } });
    expect(report.error).toContain("The beam lab rejected the candidate's own figures");
    expect(report.error).toContain("height_m must be positive");
  });

  it("reports a lab that throws at one operating point without losing the others", async () => {
    let calls = 0;
    const report = await runVariations({
      candidate: beamCandidate,
      inputs: { beam: BEAM },
      labs: labsFor({
        runBeamBending: (async (args: Record<string, number>) => {
          calls += 1;
          if (calls === 3) throw new Error("the lab runner is not bundled with this build");
          return beamLab(args);
        }) as unknown as VariationLabs["runBeamBending"],
      }),
    });
    const notRun = report.outcomes.filter((outcome) => outcome.verdict === "not-run");
    expect(notRun).toHaveLength(1);
    expect(notRun[0].note).toContain("the lab runner is not bundled with this build");
    expect(report.outcomes.filter((outcome) => outcome.verdict !== "not-run")).toHaveLength(3);
  });

  it("says plainly when the domain has nothing to vary", async () => {
    const report = await runVariations({
      candidate: { id: "r0c1", title: "A market", domain: "math" },
      inputs: {},
      labs: labsFor(),
    });
    expect(report.error).toContain("Nothing in this software varies operating conditions for the math domain");
  });

  it("stops when the run is cancelled", async () => {
    const controller = new AbortController();
    const report = await runVariations({
      candidate: beamCandidate,
      inputs: { beam: BEAM },
      signal: controller.signal,
      labs: labsFor({
        runBeamBending: (async (args: Record<string, number>) => {
          controller.abort();
          return beamLab(args);
        }) as unknown as VariationLabs["runBeamBending"],
      }),
    });
    expect(report.outcomes).toEqual([]);
  });
});

describe("what the report reads like", () => {
  it("shows each condition, what moved, and by how much", async () => {
    const report = await run({ beam: { ...BEAM, load_N_per_m: 17_000 } });
    const text = describeVariation(report);
    expect(text).toContain('Varied conditions for "Welded steel spine"');
    expect(text).toContain("25% over the stated load — BREAKS.");
    expect(text).toContain("safety factor:");
    expect(text).toContain("past the line the lab draws");
    expect(text).toContain("Did not survive: safety factor (under 25% over the stated load, 50% over the stated load)");
  });

  it("states that the 10% degradation line is its own, not a lab's", async () => {
    const text = describeVariation(await run({ beam: BEAM }));
    expect(text).toContain('That 10% is this tool\'s own threshold, not a standard from the lab.');
  });

  it("prints the unmodelled conditions as untested rather than fine", async () => {
    const text = describeVariation(await run({ beam: BEAM }));
    expect(text).toContain("Not modelled by anything here, so untested rather than fine: temperature");
  });

  it("reports the reason when nothing could be varied", async () => {
    const text = describeVariation(await runVariations({ candidate: { id: "a", title: "b", domain: "math" }, inputs: {}, labs: labsFor() }));
    expect(text).toContain("Varied conditions: Nothing in this software varies operating conditions");
  });
});
