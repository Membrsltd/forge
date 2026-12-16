import {
  leverKeysFor,
  runRedesign,
  describeRedesign,
  type RedesignBaseline,
} from "../labs/redesign.js";
import { runRedesignPath, describeRedesignPath } from "../labs/redesign-path.js";
import { runVariations, type VariationLabs } from "../labs/variation.js";
import type { CircuitComponent, CircuitResult } from "../labs/lab-runner.js";
import type { LabResults } from "../db.js";

/**
 * Subsystem-attributed redesign and cross-subsystem path tests.
 *
 * All tests run offline against fake VariationLabs that reimplement the real
 * beam-bending, nodal divider, unit-economics, and docking interfaces.
 */

const beamLab = (args: Record<string, number>) => {
  const { length_m, width_m, height_m, load_N_per_m } = args;
  const E = args.youngs_modulus_Pa ?? 200e9;
  const yieldStrength = args.yield_strength_Pa ?? 250e6;
  if (!(length_m > 0 && width_m > 0 && height_m > 0 && load_N_per_m > 0)) {
    return { error: "height_m must be positive" };
  }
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

const solveDivider = (netlist: CircuitComponent[]): CircuitResult => {
  const source = netlist.find((part) => part.kind === "V");
  const resistors = netlist.filter((part) => part.kind === "R");
  if (!source || resistors.length !== 2) throw new Error("expected a two-resistor divider");

  const isGround = (node: string) => node === "0" || node.toLowerCase() === "gnd";
  const shunt = resistors.find((part) => part.nodes.some(isGround));
  const series = resistors.find((part) => !part.nodes.some(isGround));
  if (!shunt || !series) throw new Error("expected one series and one shunt resistor");

  const total = series.value + shunt.value;
  const current = source.value / total;
  const outputNode = shunt.nodes.find((node) => !isGround(node)) ?? "OUT";
  const supplyNode = source.nodes.find((node) => !isGround(node)) ?? "IN";

  const elements = [series, shunt].map((part) => ({
    name: part.name,
    kind: "R",
    nodes: part.nodes,
    vDrop: current * part.value,
    current,
    power: current * current * part.value,
  }));

  return {
    nodeVoltages: { "0": 0, [supplyNode]: source.value, [outputNode]: current * shunt.value },
    elements,
    totalResistorPowerW: elements.reduce((sum, element) => sum + element.power, 0),
    size: netlist.length,
  };
};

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

const fakeLabs = (over: Partial<VariationLabs> = {}): VariationLabs =>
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
    runCircuit: async (netlist: CircuitComponent[]) => solveDivider(netlist),
    runDock: async (_smiles: string, _receptor: string, opts?: { exhaustiveness?: number }) => ({
      bestAffinity: opts?.exhaustiveness === 2 ? -5.0 : -8.5,
      exhaustiveness: opts?.exhaustiveness ?? 8,
    }),
    runUnitEconomics: async (args: Record<string, number>) => economicsLab(args),
    ...over,
  }) as unknown as VariationLabs;

const BEAM = {
  length_m: 2,
  width_m: 0.05,
  height_m: 0.1,
  load_N_per_m: 17_000,
  youngs_modulus_Pa: 200e9,
  yield_strength_Pa: 250e6,
};

const NETLIST: CircuitComponent[] = [
  { kind: "V", name: "V1", nodes: ["IN", "0"], value: 12 },
  { kind: "R", name: "R1", nodes: ["IN", "OUT"], value: 100 },
  { kind: "R", name: "R2", nodes: ["OUT", "0"], value: 1000 },
];

const CIRCUIT_REQUIREMENTS = {
  outputVoltsMin: 9.5,
  outputVoltsMax: 12.5,
  resistorPowerRatingW: 0.13,
};

const tagReport = (report: RedesignBaseline, subsystem: string): RedesignBaseline => ({
  ...report,
  outcomes: report.outcomes.map((o) => ({ ...o, subsystem })),
  broke: report.broke.map((b) => ({ ...b, subsystem })),
});

const mergeBaselines = (
  candidate: { id: string; title: string; domain?: LabResults["domain"] },
  parts: RedesignBaseline[]
): RedesignBaseline => ({
  candidateId: candidate.id,
  candidateTitle: candidate.title,
  domain: candidate.domain,
  baseline: Object.assign({}, ...parts.map((p) => p.baseline)),
  outcomes: parts.flatMap((p) => p.outcomes),
  notModelled: parts.flatMap((p) => p.notModelled),
  survived: parts.flatMap((p) => p.survived),
  broke: parts.flatMap((p) => p.broke),
});

describe("leverKeysFor subsystem routing", () => {
  it("preserves single-argument behavior by domain", () => {
    expect(leverKeysFor("engineering")).toEqual([
      "deeper-section",
      "wider-section",
      "shorter-span",
      "stronger-material",
    ]);
    expect(leverKeysFor("circuit")).toEqual([
      "raise-shunt-resistor",
      "lower-shunt-resistor",
      "raise-series-resistor",
    ]);
    expect(leverKeysFor("business")).toEqual([
      "lower-acquisition-cost",
      "lower-churn",
      "higher-price",
    ]);
    expect(leverKeysFor("drug")).toEqual([]);
  });

  it("selects levers from the subsystem when given, overriding the candidate domain", () => {
    expect(leverKeysFor("drug", "circuit")).toEqual([
      "raise-shunt-resistor",
      "lower-shunt-resistor",
      "raise-series-resistor",
    ]);
    expect(leverKeysFor("circuit", "beam")).toEqual([
      "deeper-section",
      "wider-section",
      "shorter-span",
      "stronger-material",
    ]);
    expect(leverKeysFor("engineering", "unitEconomics")).toEqual([
      "lower-acquisition-cost",
      "lower-churn",
      "higher-price",
    ]);
    expect(leverKeysFor("circuit", "molecule")).toEqual([]);
    expect(leverKeysFor("engineering", "column")).toEqual([]);
    expect(leverKeysFor("engineering", "conduction")).toEqual([]);
  });

  it("falls back to domain when subsystem is omitted or blank", () => {
    expect(leverKeysFor("circuit", undefined)).toEqual(leverKeysFor("circuit"));
    expect(leverKeysFor("circuit", "  ")).toEqual(leverKeysFor("circuit"));
  });
});

describe("subsystem-attributed redesign", () => {
  it("repairs a circuit break on an engineering candidate and touches only the netlist", async () => {
    const candidate = { id: "dev-1", title: "Smart bracket", domain: "engineering" as const };
    const inputs = {
      beam: { ...BEAM, load_N_per_m: 6_000 },
      netlist: NETLIST,
      circuitRequirements: CIRCUIT_REQUIREMENTS,
    };
    const circuitRun = await runVariations({
      candidate: { ...candidate, domain: "circuit" },
      inputs,
      labs: fakeLabs(),
    });
    const baseline = tagReport(circuitRun, "circuit");

    const report = await runRedesign({
      candidate,
      inputs,
      baseline,
      labs: fakeLabs(),
    });

    expect(report.attempted).toBe(true);
    expect(report.kept).toBeDefined();
    expect(report.kept!.lever).toBe("raise-shunt-resistor");
    expect(report.kept!.subsystem).toBe("circuit");
    expect(report.kept!.variable).toBe("netlist.shunt");
    expect(report.kept!.from).toBe(1000);
    expect(report.kept!.to).toBe(1200);
    expect(report.kept!.breaksBefore).toBe(1);
    expect(report.kept!.breaksAfter).toBe(0);
    expect(report.revisedInputs?.beam).toEqual(inputs.beam);
    expect((report.revisedInputs?.netlist as CircuitComponent[]).find((p) => p.name === "R2")?.value).toBe(1200);

    const text = describeRedesign(report);
    expect(text).toContain("circuit");
    expect(text).toContain("netlist.shunt");
  });

  it("repairs a circuit break even when candidate.domain has no levers of its own", async () => {
    const candidate = { id: "dev-drug", title: "Drug pump controller", domain: "drug" as const };
    const inputs = { netlist: NETLIST, circuitRequirements: CIRCUIT_REQUIREMENTS };
    const circuitRun = await runVariations({
      candidate: { ...candidate, domain: "circuit" },
      inputs,
      labs: fakeLabs(),
    });
    const baseline = tagReport(circuitRun, "circuit");

    const report = await runRedesign({
      candidate,
      inputs,
      baseline,
      labs: fakeLabs(),
    });

    expect(report.noLever).toBeUndefined();
    expect(report.kept?.lever).toBe("raise-shunt-resistor");
    expect(report.kept?.subsystem).toBe("circuit");
    expect(report.kept?.breaksAfter).toBe(0);
  });

  it("repairs a beam break on a circuit candidate and leaves the netlist untouched", async () => {
    const candidate = { id: "dev-2", title: "PCB chassis mount", domain: "circuit" as const };
    const inputs = {
      beam: BEAM,
      netlist: NETLIST,
      circuitRequirements: CIRCUIT_REQUIREMENTS,
    };
    const beamRun = await runVariations({
      candidate: { ...candidate, domain: "engineering" },
      inputs,
      labs: fakeLabs(),
    });
    const baseline = tagReport(beamRun, "beam");

    const report = await runRedesign({
      candidate,
      inputs,
      baseline,
      labs: fakeLabs(),
    });

    expect(report.kept).toBeDefined();
    expect(report.kept!.lever).toBe("deeper-section");
    expect(report.kept!.subsystem).toBe("beam");
    expect(report.kept!.variable).toBe("beam.height_m");
    expect(report.kept!.to).toBe(0.115);
    expect(report.revisedInputs?.netlist).toEqual(NETLIST);
  });

  it("names the unrepairable part rather than the candidate domain in NO_LEVER", async () => {
    const candidate = { id: "dev-mol", title: "Electro-chemical sensor", domain: "circuit" as const, smiles: "CCO" };
    const inputs = {
      netlist: NETLIST,
      circuitRequirements: CIRCUIT_REQUIREMENTS,
      receptor_key: "1a2b",
    };
    const dockRun = await runVariations({
      candidate: { ...candidate, domain: "drug" },
      inputs,
      labs: fakeLabs(),
    });
    const baseline = tagReport(dockRun, "molecule");
    expect(baseline.broke.map((b) => b.label)).toEqual(["best docked binding affinity"]);

    const report = await runRedesign({
      candidate,
      inputs,
      baseline,
      labs: fakeLabs(),
    });

    expect(report.attempted).toBe(false);
    expect(report.noLever).toBeDefined();
    expect(report.noLever!.subsystem).toBe("molecule");
    expect(report.noLever!.domain).toBe("molecule");
    expect(report.noLever!.why).toContain("Nothing here changes a variable in the molecule");
    expect(describeRedesign(report)).toContain("Nothing here changes a variable in the molecule");
  });

  it("names column or conduction in NO_LEVER when an engineering candidate breaks only there", async () => {
    const candidate = { id: "eng-col", title: "Strut", domain: "engineering" as const };
    const report = await runRedesign({
      candidate,
      inputs: { column: { length_m: 2, width_m: 0.05, height_m: 0.05 } },
      baseline: {
        candidateId: candidate.id,
        candidateTitle: candidate.title,
        domain: candidate.domain,
        baseline: {},
        outcomes: [],
        notModelled: [],
        survived: [],
        broke: [{ label: "Euler critical buckling load", underConditions: ["5% under on section height"], subsystem: "column" }],
      },
      labs: fakeLabs(),
    });

    expect(report.attempted).toBe(false);
    expect(report.noLever?.subsystem).toBe("column");
    expect(report.noLever?.why).toContain("column");
  });

  it("falls back to candidate.domain when breaks carry no subsystem key", async () => {
    const candidate = { id: "legacy-1", title: "Divider", domain: "circuit" as const };
    const inputs = { netlist: NETLIST, circuitRequirements: CIRCUIT_REQUIREMENTS };
    const baseline: RedesignBaseline = await runVariations({ candidate, inputs, labs: fakeLabs() });
    expect(baseline.broke.every((b) => b.subsystem === undefined)).toBe(true);

    const report = await runRedesign({ candidate, inputs, baseline, labs: fakeLabs() });
    expect(report.kept?.lever).toBe("raise-shunt-resistor");
    expect(report.kept?.breaksAfter).toBe(0);
  });

  it("enforces one variable at a time and rejects cross-subsystem regressions", async () => {
    const candidate = { id: "hybrid-reg", title: "Coupled mount", domain: "engineering" as const };
    const inputs = {
      beam: BEAM,
      netlist: NETLIST,
      circuitRequirements: CIRCUIT_REQUIREMENTS,
    };
    const beamRun = tagReport(
      await runVariations({ candidate: { ...candidate, domain: "engineering" }, inputs, labs: fakeLabs() }),
      "beam"
    );
    // Construct a circuit baseline that held (resistor power rating 0.2 W so supply-high holds at 0.144 W).
    const safeCircuitInputs = {
      ...inputs,
      circuitRequirements: { outputVoltsMin: 9.5, outputVoltsMax: 12.5, resistorPowerRatingW: 0.2 },
    };
    const circuitRun = tagReport(
      await runVariations({ candidate: { ...candidate, domain: "circuit" }, inputs: safeCircuitInputs, labs: fakeLabs() }),
      "circuit"
    );
    const baseline = mergeBaselines(candidate, [beamRun, circuitRun]);
    expect(baseline.broke.map((b) => b.label)).toEqual(["safety factor"]);

    // One-variable-at-a-time: normal labs keep beam.height_m and leave netlist untouched.
    const normalReport = await runRedesign({
      candidate,
      inputs: safeCircuitInputs,
      baseline,
      labs: fakeLabs(),
    });
    expect(normalReport.kept?.lever).toBe("deeper-section");
    expect(normalReport.revisedInputs?.netlist).toEqual(NETLIST);

    // Cross-subsystem regression: if beam levers cause the held circuit figure to break,
    // that lever must be rejected with the circuit figure named in `regressed`.
    let beamDeepened = false;
    const coupledWithBeamFlag = fakeLabs({
      runBeamBending: async (args: Record<string, number>) => {
        if (args.height_m > BEAM.height_m) beamDeepened = true;
        return beamLab(args);
      },
      runCircuit: async (netlist: CircuitComponent[]) => {
        const res = solveDivider(netlist);
        if (beamDeepened) {
          return {
            ...res,
            elements: res.elements.map((el) => (el.name === "R2" ? { ...el, power: 0.25 } : el)),
          };
        }
        return res;
      },
    });

    const regReport = await runRedesign({
      candidate,
      inputs: safeCircuitInputs,
      baseline,
      labs: coupledWithBeamFlag,
      maxAttempts: 1,
    });
    expect(regReport.attempts).toHaveLength(1);
    expect(regReport.attempts[0].verdict).toBe("rejected");
    expect(regReport.attempts[0].regressed).toContain("power in the hottest resistor");
    expect(regReport.kept).toBeUndefined();
  });
});

describe("cross-subsystem redesign paths", () => {
  it("chains a beam lever then a circuit lever to save a multi-part device", async () => {
    const candidate = { id: "hybrid-2", title: "Actuator & driver", domain: "engineering" as const };
    const inputs = {
      beam: BEAM,
      netlist: NETLIST,
      circuitRequirements: CIRCUIT_REQUIREMENTS,
    };

    const beamRun = tagReport(
      await runVariations({ candidate: { ...candidate, domain: "engineering" }, inputs, labs: fakeLabs() }),
      "beam"
    );
    const circuitRun = tagReport(
      await runVariations({ candidate: { ...candidate, domain: "circuit" }, inputs, labs: fakeLabs() }),
      "circuit"
    );
    const baseline = mergeBaselines(candidate, [beamRun, circuitRun]);
    expect(baseline.broke.map((b) => [b.subsystem, b.label])).toEqual([
      ["beam", "safety factor"],
      ["circuit", "power in the hottest resistor"],
    ]);

    const path = await runRedesignPath({
      candidate,
      inputs,
      baseline,
      labs: fakeLabs(),
    });

    expect(path.attempted).toBe(true);
    expect(path.saved).toBe(true);
    expect(path.stoppedBecause).toBe("saved");
    expect(path.breaksAtStart).toBe(3);
    expect(path.breaksAtEnd).toBe(0);
    expect(path.stillBreaking).toEqual([]);
    expect(path.steps).toHaveLength(2);

    expect(path.steps[0]).toMatchObject({
      order: 1,
      lever: "deeper-section",
      subsystem: "beam",
      variable: "beam.height_m",
      from: 0.1,
      to: 0.115,
      breaksBefore: 3,
      breaksAfter: 1,
    });
    expect(path.steps[1]).toMatchObject({
      order: 2,
      lever: "raise-shunt-resistor",
      subsystem: "circuit",
      variable: "netlist.shunt",
      from: 1000,
      to: 1200,
      breaksBefore: 1,
      breaksAfter: 0,
    });

    expect(path.revisedInputs?.beam).toEqual({ ...BEAM, height_m: 0.115 });
    expect((path.revisedInputs?.netlist as CircuitComponent[]).find((p) => p.name === "R2")?.value).toBe(1200);
    expect((path.revisedInputs?.netlist as CircuitComponent[]).find((p) => p.name === "R1")?.value).toBe(100);

    const text = describeRedesignPath(path);
    expect(text).toContain("Step 1: 15% deeper section (beam.height_m 0.1 → 0.115) [beam]");
    expect(text).toContain("Step 2: 20% larger shunt resistor (netlist.shunt 1000 → 1200) [circuit]");
    expect(text).toContain("from 3 breaking to none");
  });

  it("keeps excludeLevers globally unique and never applies the same lever twice", async () => {
    const candidate = { id: "hybrid-uniq", title: "Actuator & driver", domain: "engineering" as const };
    const inputs = {
      beam: { ...BEAM, load_N_per_m: 20_000 },
      netlist: NETLIST,
      circuitRequirements: CIRCUIT_REQUIREMENTS,
    };
    const beamRun = tagReport(
      await runVariations({ candidate: { ...candidate, domain: "engineering" }, inputs, labs: fakeLabs() }),
      "beam"
    );
    const circuitRun = tagReport(
      await runVariations({ candidate: { ...candidate, domain: "circuit" }, inputs, labs: fakeLabs() }),
      "circuit"
    );
    const baseline = mergeBaselines(candidate, [beamRun, circuitRun]);
    // 4 beam breaks + 1 circuit break = 5 breaks.
    // Step 1: deeper-section (5 -> 2: 1 beam + 1 circuit).
    // Step 2: wider-section (2 -> 1: 0 beam + 1 circuit).
    // Step 3: raise-shunt-resistor (1 -> 0).
    const path = await runRedesignPath({
      candidate,
      inputs,
      baseline,
      labs: fakeLabs(),
      maxDepth: 3,
    });

    expect(path.saved).toBe(true);
    expect(path.steps.map((s) => s.lever)).toEqual([
      "deeper-section",
      "wider-section",
      "raise-shunt-resistor",
    ]);
    expect(new Set(path.steps.map((s) => s.lever)).size).toBe(3);

    // Passing an already-spent lever to runRedesign excludes it cleanly.
    const secondPass = await runRedesign({
      candidate,
      inputs: path.revisedInputs!,
      baseline,
      labs: fakeLabs(),
      excludeLevers: ["deeper-section", "wider-section", "shorter-span", "stronger-material", "raise-shunt-resistor"],
    });
    expect(secondPass.attempts.map((a) => a.lever)).toEqual(["raise-series-resistor"]);
  });

  it("stops honestly when a repairable circuit is fixed and only an unrepairable molecule remains", async () => {
    const candidate = {
      id: "dev-hybrid-mol",
      title: "Bio-electronic probe",
      domain: "circuit" as const,
      smiles: "CCO",
    };
    const inputs = {
      netlist: NETLIST,
      circuitRequirements: CIRCUIT_REQUIREMENTS,
      receptor_key: "1a2b",
    };

    const circuitRun = tagReport(
      await runVariations({ candidate: { ...candidate, domain: "circuit" }, inputs, labs: fakeLabs() }),
      "circuit"
    );
    const dockRun = tagReport(
      await runVariations({ candidate: { ...candidate, domain: "drug" }, inputs, labs: fakeLabs() }),
      "molecule"
    );
    const baseline = mergeBaselines(candidate, [circuitRun, dockRun]);

    const path = await runRedesignPath({
      candidate,
      inputs,
      baseline,
      labs: fakeLabs(),
    });

    expect(path.attempted).toBe(true);
    expect(path.saved).toBe(false);
    expect(path.stoppedBecause).toBe("stalled");
    expect(path.steps).toHaveLength(1);
    expect(path.steps[0].lever).toBe("raise-shunt-resistor");
    expect(path.steps[0].subsystem).toBe("circuit");
    expect(path.breaksAtStart).toBe(2);
    expect(path.breaksAtEnd).toBe(1);
    expect(path.stillBreaking.map((b) => [b.subsystem, b.label])).toEqual([
      ["molecule", "best docked binding affinity"],
    ]);
    expect(path.noLever?.subsystem).toBe("molecule");
    expect(path.noLever?.why).toContain("Nothing here changes a variable in the molecule");

    const text = describeRedesignPath(path);
    expect(text).toContain("Step 1: 20% larger shunt resistor (netlist.shunt 1000 → 1200) [circuit]");
    expect(text).toContain("It was not saved");
    expect(text).toContain("Nothing here changes a variable in the molecule");
    expect(text).toContain("best docked binding affinity");
  });

  it("refuses up front in runRedesignPath when only an unrepairable subsystem broke", async () => {
    const candidate = {
      id: "dev-mol-only",
      title: "Electro-chemical sensor",
      domain: "circuit" as const,
      smiles: "CCO",
    };
    const inputs = {
      netlist: NETLIST,
      circuitRequirements: CIRCUIT_REQUIREMENTS,
      receptor_key: "1a2b",
    };
    const dockRun = tagReport(
      await runVariations({ candidate: { ...candidate, domain: "drug" }, inputs, labs: fakeLabs() }),
      "molecule"
    );

    const path = await runRedesignPath({
      candidate,
      inputs,
      baseline: dockRun,
      labs: fakeLabs(),
    });

    expect(path.attempted).toBe(false);
    expect(path.steps).toEqual([]);
    expect(path.noLever?.subsystem).toBe("molecule");
    expect(path.noLever?.why).toContain("Nothing here changes a variable in the molecule");
    expect(describeRedesignPath(path)).toContain("No chain of changes was attempted");
  });
});

describe("legacy no-subsystem, no-lever-domain behavior", () => {
  const OLD_DRUG_WHY =
    "A molecule has no single numeric design variable to move: changing one atom is a different compound, not a redesigned one, and nothing here can judge that from a docking score.";

  it("refuses with the old NO_LEVER wording in runRedesign when broke is empty and no subsystem is attributed", async () => {
    const drugReport = await runRedesign({
      candidate: { id: "legacy-drug-empty", title: "Novel inhibitor", domain: "drug", smiles: "CCO" },
      inputs: { smiles: "CCO" },
      baseline: {
        candidateId: "legacy-drug-empty",
        candidateTitle: "Novel inhibitor",
        domain: "drug",
        baseline: {},
        outcomes: [],
        notModelled: [],
        survived: [],
        broke: [],
      },
      labs: fakeLabs(),
    });

    expect(drugReport.attempted).toBe(false);
    expect(drugReport.noLever).toEqual({
      domain: "drug",
      why: OLD_DRUG_WHY,
    });
    expect(drugReport.noLever?.subsystem).toBeUndefined();
    expect(describeRedesign(drugReport)).toContain("No redesign was attempted");

    const chemReport = await runRedesign({
      candidate: { id: "legacy-chem-empty", title: "Catalyst route", domain: "chemistry" },
      inputs: {},
      baseline: {
        candidateId: "legacy-chem-empty",
        candidateTitle: "Catalyst route",
        domain: "chemistry",
        baseline: {},
        outcomes: [],
        notModelled: [],
        survived: [],
        broke: [],
      },
      labs: fakeLabs(),
    });

    expect(chemReport.attempted).toBe(false);
    expect(chemReport.noLever).toEqual({
      domain: "chemistry",
      why: "Nothing in this software changes a reaction's design variables and re-measures the result.",
    });

    const unknownReport = await runRedesign({
      candidate: { id: "legacy-unknown-empty", title: "Unclassified" },
      inputs: {},
      baseline: {
        candidateId: "legacy-unknown-empty",
        candidateTitle: "Unclassified",
        domain: undefined,
        baseline: {},
        outcomes: [],
        notModelled: [],
        survived: [],
        broke: [],
      },
      labs: fakeLabs(),
    });

    expect(unknownReport.attempted).toBe(false);
    expect(unknownReport.noLever).toEqual({
      domain: "unknown",
      why: "No design levers are defined for this domain.",
    });
  });

  it("refuses with the old NO_LEVER wording in runRedesign when broke is non-empty and unattributed", async () => {
    const report = await runRedesign({
      candidate: { id: "legacy-drug-broke", title: "Novel inhibitor", domain: "drug", smiles: "CCO" },
      inputs: { smiles: "CCO" },
      baseline: {
        candidateId: "legacy-drug-broke",
        candidateTitle: "Novel inhibitor",
        domain: "drug",
        baseline: {},
        outcomes: [],
        notModelled: [],
        survived: [],
        broke: [{ label: "best docked binding affinity", underConditions: ["search budget cut to a quarter"] }],
      },
      labs: fakeLabs(),
    });

    expect(report.attempted).toBe(false);
    expect(report.noLever).toEqual({
      domain: "drug",
      why: OLD_DRUG_WHY,
    });
    expect(report.noLever?.subsystem).toBeUndefined();
    expect(report.noLever?.why).not.toContain("Nothing here changes a variable in the molecule");
  });

  it("refuses before checking broke.length === 0 in runRedesignPath for unattributed lever-less domains", async () => {
    const emptyBrokePath = await runRedesignPath({
      candidate: { id: "legacy-path-empty", title: "Novel inhibitor", domain: "drug", smiles: "CCO" },
      inputs: { smiles: "CCO" },
      baseline: {
        candidateId: "legacy-path-empty",
        candidateTitle: "Novel inhibitor",
        domain: "drug",
        baseline: {},
        outcomes: [],
        notModelled: [],
        survived: [],
        broke: [],
      },
      labs: fakeLabs(),
    });

    expect(emptyBrokePath.attempted).toBe(false);
    expect(emptyBrokePath.steps).toEqual([]);
    expect(emptyBrokePath.stoppedBecause).toBe("stalled");
    expect(emptyBrokePath.noLever).toEqual({
      domain: "drug",
      why: OLD_DRUG_WHY,
    });
    expect(emptyBrokePath.noLever?.subsystem).toBeUndefined();
    expect(describeRedesignPath(emptyBrokePath)).toContain("No chain of changes was attempted");

    const nonEmptyBrokePath = await runRedesignPath({
      candidate: { id: "legacy-path-broke", title: "Novel inhibitor", domain: "drug", smiles: "CCO" },
      inputs: { smiles: "CCO" },
      baseline: {
        candidateId: "legacy-path-broke",
        candidateTitle: "Novel inhibitor",
        domain: "drug",
        baseline: {},
        outcomes: [],
        notModelled: [],
        survived: [],
        broke: [{ label: "best docked binding affinity", underConditions: ["search budget cut to a quarter"] }],
      },
      labs: fakeLabs(),
    });

    expect(nonEmptyBrokePath.attempted).toBe(false);
    expect(nonEmptyBrokePath.steps).toEqual([]);
    expect(nonEmptyBrokePath.stoppedBecause).toBe("stalled");
    expect(nonEmptyBrokePath.noLever).toEqual({
      domain: "drug",
      why: OLD_DRUG_WHY,
    });
    expect(nonEmptyBrokePath.noLever?.subsystem).toBeUndefined();
  });
});
