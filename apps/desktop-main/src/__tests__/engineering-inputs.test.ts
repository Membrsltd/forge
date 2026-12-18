import {
  resolveEngineeringInputs,
  STEEL_DEFAULT_YIELD_STRENGTH_PA,
  STEEL_DEFAULT_YOUNGS_MODULUS_PA,
} from "../labs/engineering-inputs.js";
import { runAutonomousExplorer, type ExplorerLabs } from "../labs/explorer.js";
import { runVariations, type VariationLabs } from "../labs/variation.js";
import { runMargin } from "../labs/margin.js";
import type { MaterialRecord } from "../labs/lab-runner.js";
import type { ParsedIdeaInput } from "../db.js";

const PLA: MaterialRecord = {
  key: "pla",
  query: "PLA",
  source: "curated",
  densityKgPerM3: 1240,
  youngsModulusPa: 3.5e9,
  yieldStrengthPa: 59e6,
  thermalConductivityWPerMK: 0.13,
};

const PINE: MaterialRecord = {
  key: "pine",
  query: "pine",
  source: "curated",
  densityKgPerM3: 530,
  youngsModulusPa: 9e9,
  yieldStrengthPa: null,
  thermalConductivityWPerMK: 0.13,
};

const AIR: MaterialRecord = {
  key: "air",
  query: "air",
  source: "curated",
  densityKgPerM3: 1.225,
  youngsModulusPa: 0,
  yieldStrengthPa: null,
  thermalConductivityWPerMK: 0.024,
};

describe("resolveEngineeringInputs", () => {
  it("resolves named material properties onto beam, column and conduction without mutating the proposal", () => {
    const proposal = {
      title: "PLA frame",
      rationale: "Lightweight printed rig",
      material: "PLA",
      beam: { length_m: 2, width_m: 0.05, height_m: 0.05, load_N_per_m: 1500 },
      column: { length_m: 1.5, width_m: 0.05, height_m: 0.05, end_conditions: "pin-pin", axial_load_kN: 12 },
      heat: { area_m2: 0.1, thickness_m: 0.01, delta_T_K: 40 },
    };
    const snapshot = JSON.stringify(proposal);

    const { inputs, assumptions } = resolveEngineeringInputs(proposal, { material: PLA });

    expect(JSON.stringify(proposal)).toBe(snapshot);
    expect(assumptions).toEqual([]);
    expect(inputs.title).toBe("PLA frame");
    expect(inputs.material).toBe("PLA");
    expect(inputs.beam).toEqual({
      length_m: 2,
      width_m: 0.05,
      height_m: 0.05,
      load_N_per_m: 1500,
      youngs_modulus_Pa: 3.5e9,
      yield_strength_Pa: 59e6,
    });
    expect(inputs.column).toEqual({
      length_m: 1.5,
      width_m: 0.05,
      height_m: 0.05,
      end_conditions: "pin-pin",
      axial_load_kN: 12,
      youngs_modulus_Pa: 3.5e9,
    });
    expect(inputs.heat).toEqual(proposal.heat);
    expect(inputs.conduction).toEqual({
      area_m2: 0.1,
      thickness_m: 0.01,
      delta_T_K: 40,
      thermal_conductivity_W_per_mK: 0.13,
    });
  });

  it("lets explicit numbers win over the material table for both snake_case and camelCase spellings", () => {
    const proposal = {
      material: "PLA",
      beam: {
        length_m: 2,
        width_m: 0.05,
        height_m: 0.05,
        load_N_per_m: 1500,
        youngsModulusPa: 10e9,
        yield_strength_Pa: 120e6,
      },
      column: {
        length_m: 2,
        width_m: 0.05,
        height_m: 0.05,
        youngsModulusPa: 15e9,
        axialLoadKN: 25,
      },
      heat: {
        area_m2: 0.1,
        thickness_m: 0.01,
        delta_T_K: 20,
        thermalConductivityWPerMK: 42,
      },
    };

    const { inputs } = resolveEngineeringInputs(proposal, { material: PLA });

    expect((inputs.beam as Record<string, unknown>).youngs_modulus_Pa).toBe(10e9);
    expect((inputs.beam as Record<string, unknown>).yield_strength_Pa).toBe(120e6);
    expect((inputs.column as Record<string, unknown>).youngs_modulus_Pa).toBe(15e9);
    expect((inputs.column as Record<string, unknown>).axial_load_kN).toBe(25);
    expect((inputs.conduction as Record<string, unknown>).thermal_conductivity_W_per_mK).toBe(42);
  });

  it("lets an existing conduction block win over heat while preserving heat", () => {
    const proposal = {
      material: "PLA",
      heat: { area_m2: 1, thickness_m: 0.5, delta_T_K: 10 },
      conduction: { area_m2: 0.2, thickness_m: 0.02, delta_T_K: 30 },
    };

    const { inputs } = resolveEngineeringInputs(proposal, { material: PLA });

    expect(inputs.heat).toEqual(proposal.heat);
    expect(inputs.conduction).toEqual({
      area_m2: 0.2,
      thickness_m: 0.02,
      delta_T_K: 30,
      thermal_conductivity_W_per_mK: 0.13,
    });
  });

  it("never invents axial_load_kN on a column when none is stated", () => {
    const proposal = {
      material: "PLA",
      column: { length_m: 2, width_m: 0.05, height_m: 0.05, end_conditions: "pin-pin" },
    };

    const { inputs } = resolveEngineeringInputs(proposal, { material: PLA });

    expect((inputs.column as Record<string, unknown>).axial_load_kN).toBeUndefined();
    expect("axial_load_kN" in (inputs.column as Record<string, unknown>)).toBe(false);
  });

  it("marks beam with materialUnresolved when the named material lacks yield strength (pine), while keeping E and resolving column/heat", () => {
    const proposal = {
      material: "pine",
      beam: { length_m: 2, width_m: 0.05, height_m: 0.05, load_N_per_m: 500 },
      column: { length_m: 2, width_m: 0.05, height_m: 0.05, end_conditions: "pin-pin" },
      heat: { area_m2: 0.1, thickness_m: 0.02, delta_T_K: 20 },
    };

    const { inputs, assumptions } = resolveEngineeringInputs(proposal, { material: PINE });
    expect(assumptions).toEqual([]);

    const beam = inputs.beam as Record<string, unknown>;
    expect(beam.youngs_modulus_Pa).toBe(9e9);
    expect(beam.yield_strength_Pa).toBeUndefined();
    expect(typeof beam.materialUnresolved).toBe("string");
    expect(String(beam.materialUnresolved)).toMatch(/yield strength/i);

    const column = inputs.column as Record<string, unknown>;
    expect(column.youngs_modulus_Pa).toBe(9e9);
    expect(column.materialUnresolved).toBeUndefined();

    const conduction = inputs.conduction as Record<string, unknown>;
    expect(conduction.thermal_conductivity_W_per_mK).toBe(0.13);
    expect(conduction.materialUnresolved).toBeUndefined();
  });

  it("marks blocks with materialUnresolved instead of steel defaults when lookup fails", () => {
    const proposal = {
      material: "unobtanium",
      beam: { length_m: 2, width_m: 0.05, height_m: 0.05, load_N_per_m: 500 },
      column: { length_m: 2, width_m: 0.05, height_m: 0.05 },
      heat: { area_m2: 0.1, thickness_m: 0.02, delta_T_K: 20 },
    };

    const { inputs, assumptions } = resolveEngineeringInputs(proposal, {
      material: null,
      error: "No curated or Wikidata match for 'unobtanium'.",
    });

    expect(assumptions).toEqual([]);
    for (const key of ["beam", "column", "conduction"] as const) {
      const block = inputs[key] as Record<string, unknown>;
      expect(block.youngs_modulus_Pa).toBeUndefined();
      expect(block.yield_strength_Pa).toBeUndefined();
      expect(block.thermal_conductivity_W_per_mK).toBeUndefined();
      expect(typeof block.materialUnresolved).toBe("string");
      expect(String(block.materialUnresolved)).toContain("unobtanium");
    }
  });

  it("treats zero Young's modulus from the table (air) as absent rather than valid", () => {
    const proposal = {
      material: "air",
      beam: { length_m: 2, width_m: 0.05, height_m: 0.05, load_N_per_m: 500 },
      column: { length_m: 2, width_m: 0.05, height_m: 0.05 },
      heat: { area_m2: 0.1, thickness_m: 0.02, delta_T_K: 20 },
    };

    const { inputs } = resolveEngineeringInputs(proposal, { material: AIR });
    expect((inputs.beam as Record<string, unknown>).youngs_modulus_Pa).toBeUndefined();
    expect(typeof (inputs.beam as Record<string, unknown>).materialUnresolved).toBe("string");
    expect((inputs.column as Record<string, unknown>).youngs_modulus_Pa).toBeUndefined();
    expect(typeof (inputs.column as Record<string, unknown>).materialUnresolved).toBe("string");
    expect((inputs.conduction as Record<string, unknown>).thermal_conductivity_W_per_mK).toBe(0.024);
    expect((inputs.conduction as Record<string, unknown>).materialUnresolved).toBeUndefined();
  });

  it("writes explicit steel defaults and reports the assumption when no material is named and no properties are given", () => {
    const proposal = {
      beam: { length_m: 2, width_m: 0.05, height_m: 0.05, load_N_per_m: 1500 },
      column: { length_m: 2, width_m: 0.05, height_m: 0.05 },
    };

    const { inputs, assumptions } = resolveEngineeringInputs(proposal);

    expect((inputs.beam as Record<string, unknown>).youngs_modulus_Pa).toBe(STEEL_DEFAULT_YOUNGS_MODULUS_PA);
    expect((inputs.beam as Record<string, unknown>).yield_strength_Pa).toBe(STEEL_DEFAULT_YIELD_STRENGTH_PA);
    expect((inputs.column as Record<string, unknown>).youngs_modulus_Pa).toBe(STEEL_DEFAULT_YOUNGS_MODULUS_PA);
    expect(assumptions.length).toBe(2);
    expect(assumptions.every((note) => /steel/i.test(note) && /assumed/i.test(note))).toBe(true);
  });

  it("reports no steel assumption when no material is named but explicit properties are already given", () => {
    const proposal = {
      beam: {
        length_m: 2,
        width_m: 0.05,
        height_m: 0.05,
        load_N_per_m: 1500,
        youngs_modulus_Pa: 200e9,
        yield_strength_Pa: 250e6,
      },
    };

    const { inputs, assumptions } = resolveEngineeringInputs(proposal);

    expect(assumptions).toEqual([]);
    expect((inputs.beam as Record<string, unknown>).youngs_modulus_Pa).toBe(200e9);
    expect((inputs.beam as Record<string, unknown>).yield_strength_Pa).toBe(250e6);
  });

  it("clears materialUnresolved when explicit proposal numbers supply the missing table property", () => {
    const proposal = {
      material: "pine",
      beam: { length_m: 2, width_m: 0.05, height_m: 0.05, load_N_per_m: 500, yield_strength_Pa: 40e6 },
    };

    const { inputs } = resolveEngineeringInputs(proposal, { material: PINE });
    const beam = inputs.beam as Record<string, unknown>;
    expect(beam.youngs_modulus_Pa).toBe(9e9);
    expect(beam.yield_strength_Pa).toBe(40e6);
    expect(beam.materialUnresolved).toBeUndefined();
  });
});

describe("variation and margin guards for materialUnresolved", () => {
  const boom = (name: string) =>
    jest.fn(async (): Promise<never> => {
      throw new Error(`${name} must not be called when materialUnresolved is set`);
    });

  const makeSpyLabs = () => {
    const runBeamBending = boom("runBeamBending");
    const runColumnBuckling = boom("runColumnBuckling");
    const runHeatConduction = boom("runHeatConduction");
    const labs = {
      runBeamBending,
      runColumnBuckling,
      runHeatConduction,
      runMaterialLookup: boom("runMaterialLookup"),
      runCircuit: boom("runCircuit"),
      runDock: boom("runDock"),
      runUnitEconomics: boom("runUnitEconomics"),
    } as unknown as VariationLabs;
    return { labs, runBeamBending, runColumnBuckling, runHeatConduction };
  };

  it("never calls engineering labs in variation or margin when blocks carry materialUnresolved", async () => {
    const { labs, runBeamBending, runColumnBuckling, runHeatConduction } = makeSpyLabs();
    const inputs = {
      beam: { length_m: 2, width_m: 0.05, height_m: 0.05, load_N_per_m: 500, materialUnresolved: "beam material unresolved" },
      column: { length_m: 2, width_m: 0.05, height_m: 0.05, axial_load_kN: 10, materialUnresolved: "column material unresolved" },
      conduction: { area_m2: 0.1, thickness_m: 0.01, delta_T_K: 20, materialUnresolved: "heat material unresolved" },
    };

    const variation = await runVariations({
      candidate: { id: "c1", title: "Unresolved rig", domain: "engineering" },
      inputs,
      labs,
    });
    expect(runBeamBending).not.toHaveBeenCalled();
    expect(runColumnBuckling).not.toHaveBeenCalled();
    expect(runHeatConduction).not.toHaveBeenCalled();
    expect(variation.subsystems).toEqual([
      { key: "beam", label: "beam bending", measured: 0, error: "beam material unresolved" },
      { key: "column", label: "column buckling", measured: 0, error: "column material unresolved" },
      { key: "conduction", label: "heat path", measured: 0, error: "heat material unresolved" },
    ]);
    expect(variation.error).toContain("beam material unresolved");
    expect(variation.error).toContain("column material unresolved");
    expect(variation.error).toContain("heat material unresolved");

    const margin = await runMargin({
      candidate: { id: "c1", title: "Unresolved rig", domain: "engineering" },
      inputs,
      labs,
    });
    expect(runBeamBending).not.toHaveBeenCalled();
    expect(runColumnBuckling).not.toHaveBeenCalled();
    expect(runHeatConduction).not.toHaveBeenCalled();
    expect(margin.attempted).toBe(false);
    expect(margin.stoppedBecause).toBe("no-axes");
    expect(margin.noAxes?.why).toContain("beam material unresolved");
    expect(margin.noAxes?.why).toContain("column material unresolved");
    expect(margin.noAxes?.why).toContain("heat material unresolved");
  });

  it("keeps measuring resolved sibling subsystems when one block is materialUnresolved", async () => {
    const runBeamBending = boom("runBeamBending");
    const runColumnBuckling = jest.fn(async (args: Record<string, unknown>) => {
      const E = Number(args.youngs_modulus_Pa);
      const L = Number(args.length_m);
      const w = Number(args.width_m);
      const h = Number(args.height_m);
      const I = Math.min((w * h ** 3) / 12, (h * w ** 3) / 12);
      return { euler_critical_load_kN: (Math.PI ** 2 * E * I) / (L * L) / 1000 };
    });
    const labs = {
      runBeamBending,
      runColumnBuckling,
      runHeatConduction: boom("runHeatConduction"),
      runMaterialLookup: boom("runMaterialLookup"),
      runCircuit: boom("runCircuit"),
      runDock: boom("runDock"),
      runUnitEconomics: boom("runUnitEconomics"),
    } as unknown as VariationLabs;

    const { inputs } = resolveEngineeringInputs(
      {
        material: "pine",
        beam: { length_m: 2, width_m: 0.05, height_m: 0.05, load_N_per_m: 500 },
        column: { length_m: 2, width_m: 0.05, height_m: 0.05, axial_load_kN: 5 },
      },
      { material: PINE }
    );

    const variation = await runVariations({
      candidate: { id: "c2", title: "Pine frame", domain: "engineering" },
      inputs,
      labs,
    });
    expect(runBeamBending).not.toHaveBeenCalled();
    expect(runColumnBuckling).toHaveBeenCalled();
    expect(variation.subsystems?.find((s) => s.key === "beam")?.measured).toBe(0);
    expect(variation.subsystems?.find((s) => s.key === "beam")?.error).toMatch(/yield strength/i);
    expect(variation.subsystems?.find((s) => s.key === "column")?.measured).toBe(1);

    const margin = await runMargin({
      candidate: { id: "c2", title: "Pine frame", domain: "engineering" },
      inputs,
      labs,
    });
    expect(runBeamBending).not.toHaveBeenCalled();
    expect(margin.attempted).toBe(true);
    const beamAxis = margin.margins.find((m) => m.axis === "beam-load");
    expect(beamAxis?.noLine).toMatch(/yield strength/i);
    expect(beamAxis?.labCalls).toBe(0);
    const colAxis = margin.margins.find((m) => m.axis === "column-load");
    expect(colAxis?.nominalVerdict).toBe("stands");
    expect(colAxis?.flipVerdict).toBe("buckles");
  });
});

describe("engineering prompt schema for column axial_load_kN", () => {
  it("requests axial_load_kN only when stated and warns not to invent one", async () => {
    const prompts: string[] = [];
    const unavailable = (name: string) => async (): Promise<never> => {
      throw new Error(`${name} unavailable`);
    };
    const labs: ExplorerLabs = {
      listTargets: () => [],
      probeLabs: async () => ({
        python: "/fake/python3",
        canCheminfo: false,
        canDock: false,
        canCircuit: false,
        canPhysics: true,
        canMath: false,
        canStats: false,
        canBusiness: false,
        canEngineering: true,
        canAlphaFold: false,
        canNgspice: false,
        canBoltz2: false,
        canRfdiffusion: false,
        canDynamics: true,
      }),
      runCheminfo: unavailable("RDKit"),
      runDock: unavailable("Vina"),
      runAlphaFoldDock: unavailable("AlphaFold"),
      runMaterialLookup: unavailable("materials"),
      runPhysicsCheck: unavailable("physics"),
      runCircuit: unavailable("circuit"),
      runCircuitDynamic: unavailable("circuit_dynamic"),
      runMarketSize: unavailable("market"),
      runUnitEconomics: unavailable("unit_econ"),
      runMathSolve: unavailable("math_solve"),
      runMathConjecture: unavailable("math_conjecture"),
      runMathDiscover: unavailable("math_discover"),
      runBeamBending: unavailable("beam"),
      runColumnBuckling: unavailable("column"),
      runHeatConduction: unavailable("heat"),
      runBoltz2: unavailable("boltz2"),
      runUniprotSequence: unavailable("uniprot"),
      runDynamics: unavailable("dynamics"),
      fetchChemblBioactivity: unavailable("chembl"),
      fetchClinicalTrials: unavailable("trials"),
      fetchOpenFda: unavailable("fda"),
      fetchSecEdgar: unavailable("sec"),
    };
    const idea: ParsedIdeaInput = {
      title: "Support strut",
      summary: "Vertical strut for an instrument rig.",
      constraints: [],
      assumptions: [],
      targetUsers: [],
      environment: [],
      risks: [],
    };

    await runAutonomousExplorer({
      parsedIdea: idea,
      domain: "engineering",
      rounds: 1,
      candidatesPerRound: 2,
      labs,
      client: {
        chat: async (messages: any) => {
          prompts.push(String(messages[messages.length - 1]?.content ?? ""));
          return JSON.stringify({ candidates: [] });
        },
      },
    });

    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('"axial_load_kN"');
    expect(prompts[0]).toMatch(/axial_load_kN[\s\S]*only when[\s\S]*never invent/i);
  });
});
