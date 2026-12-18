import { runAutonomousExplorer, realLabs, type ExplorerLabs } from "../labs/explorer.js";
import { runVariations, realVariationLabs } from "../labs/variation.js";
import { runMargin } from "../labs/margin.js";
import type { ParsedIdeaInput } from "../db.js";

/**
 * End-to-end tests against the REAL Python engineering and material labs.
 *
 * Every test drives `runAutonomousExplorer` with a fake LLM client and the real
 * Python lab runner, then feeds the stored `candidate.inputs` into
 * `runVariations` and `runMargin` so that the named material's real properties
 * are verified all the way through scoring, variation and margin sweeps.
 */

const idea: ParsedIdeaInput = {
  title: "Lightweight structural frame",
  summary: "Compare candidate materials and geometries for a load-bearing frame with a heat path.",
  constraints: ["must carry stated loads without yielding or buckling"],
  assumptions: [],
  targetUsers: ["mechanical engineers"],
  environment: ["indoor workshop"],
  risks: [],
};

const realEngineeringLabs = (): ExplorerLabs => ({
  ...realLabs,
  listTargets: () => [],
  probeLabs: async () => ({
    python: process.env.FORGE_PYTHON ?? "python3",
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
});

const clientReturning = (replies: unknown[]) => {
  let call = 0;
  return {
    chat: async () => {
      const payload = replies[Math.min(call, replies.length - 1)];
      call += 1;
      return JSON.stringify(payload);
    },
  };
};

describe("engineering materials end-to-end against real Python labs", () => {
  jest.setTimeout(30_000);

  it("scores a PLA beam with PLA properties (not steel) and carries them into variation and margin", async () => {
    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      domain: "engineering",
      rounds: 1,
      candidatesPerRound: 2,
      concurrency: 1,
      client: clientReturning([
        {
          candidates: [
            {
              title: "PLA shelf beam",
              rationale: "3D-printed PLA span.",
              material: "PLA",
              beam: { length_m: 2, width_m: 0.05, height_m: 0.05, load_N_per_m: 1500 },
            },
          ],
        },
      ]),
      labs: realEngineeringLabs(),
    });

    const candidate = report.candidates[0]!;
    expect(candidate).toBeDefined();
    // PLA: E = 3.5 GPa, sigma_y = 59 MPa -> sigma = 36 MPa, SF = 59/36 ≈ 1.639 ("marginal"), delta ≈ 171.43 mm.
    // With the camelCase bug, the lab silently used steel (200 GPa / 250 MPa) -> SF = 6.94 ("safe"), delta = 3.0 mm.
    expect(Number(candidate.realNumbers.safetyFactor)).toBeCloseTo(59 / 36, 2);
    expect(Number(candidate.realNumbers.deflectionMm)).toBeCloseTo(171.43, 1);
    expect(Number(candidate.realNumbers.stressMPa)).toBeCloseTo(36, 2);
    expect(candidate.outcomes.some((o) => o.includes("(marginal)"))).toBe(true);
    expect(candidate.outcomes.some((o) => o.includes("(safe)"))).toBe(false);

    const inputs = candidate.inputs!;
    expect((inputs.beam as Record<string, unknown>).youngs_modulus_Pa).toBe(3.5e9);
    expect((inputs.beam as Record<string, unknown>).yield_strength_Pa).toBe(59e6);

    const variation = await runVariations({
      candidate: { id: candidate.id, title: candidate.title, domain: "engineering" },
      inputs,
      labs: realVariationLabs,
    });
    expect(variation.error).toBeUndefined();
    expect(Number(variation.baseline.safetyFactor)).toBeCloseTo(Number(candidate.realNumbers.safetyFactor), 4);
    expect(Number(variation.baseline.deflectionMm)).toBeCloseTo(Number(candidate.realNumbers.deflectionMm), 4);
    expect(Number(variation.baseline.stressMPa)).toBeCloseTo(Number(candidate.realNumbers.stressMPa), 4);
    expect(variation.baseline.safetyVerdict).toBe("marginal");

    const margin = await runMargin({
      candidate: { id: candidate.id, title: candidate.title, domain: "engineering" },
      inputs,
      labs: realVariationLabs,
    });
    expect(margin.attempted).toBe(true);
    const beamLoad = margin.margins.find((m) => m.axis === "beam-load");
    expect(beamLoad?.nominalVerdict).toBe("marginal");
    expect(beamLoad?.flipVerdict).toBe("fails");
    // Nominal SF = 1.6389; fails below 1.3 -> flip factor ≈ 1.6389 / 1.3 ≈ 1.2607.
    expect(beamLoad?.flipFactor).toBeGreaterThanOrEqual(59 / 36 / 1.3);
    expect(beamLoad?.flipFactor).toBeLessThanOrEqual(59 / 36 / 1.3 + 0.02);
  });

  it("produces distinct real measurements for aluminium and CFRP vs steel", async () => {
    const geom = { length_m: 2, width_m: 0.05, height_m: 0.05, load_N_per_m: 1500 };
    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      domain: "engineering",
      rounds: 1,
      candidatesPerRound: 3,
      concurrency: 1,
      client: clientReturning([
        {
          candidates: [
            { title: "Steel beam", rationale: "Baseline steel.", material: "mild steel", beam: geom },
            { title: "Aluminium beam", rationale: "6061-T6 alloy.", material: "Al 6061-T6", beam: geom },
            { title: "CFRP beam", rationale: "Quasi-iso carbon.", material: "CFRP", beam: geom },
          ],
        },
      ]),
      labs: realEngineeringLabs(),
    });

    const byTitle = (title: string) => report.candidates.find((c) => c.title === title)!;
    const steel = byTitle("Steel beam");
    const al = byTitle("Aluminium beam");
    const cfrp = byTitle("CFRP beam");

    expect(Number(steel.realNumbers.safetyFactor)).toBeCloseTo(250 / 36, 2);
    expect(Number(steel.realNumbers.deflectionMm)).toBeCloseTo(3.0, 2);

    // Al 6061-T6: E = 69 GPa, yield = 276 MPa
    expect(Number(al.realNumbers.safetyFactor)).toBeCloseTo(276 / 36, 2);
    expect(Number(al.realNumbers.deflectionMm)).toBeCloseTo((3.0 * 200) / 69, 2);
    expect(Number(al.realNumbers.safetyFactor)).not.toBeCloseTo(Number(steel.realNumbers.safetyFactor), 1);
    expect(Number(al.realNumbers.deflectionMm)).not.toBeCloseTo(Number(steel.realNumbers.deflectionMm), 1);

    // CFRP: E = 70 GPa, yield = 600 MPa
    expect(Number(cfrp.realNumbers.safetyFactor)).toBeCloseTo(600 / 36, 2);
    expect(Number(cfrp.realNumbers.deflectionMm)).toBeCloseTo((3.0 * 200) / 70, 2);
    expect(Number(cfrp.realNumbers.safetyFactor)).not.toBeCloseTo(Number(steel.realNumbers.safetyFactor), 1);
    expect(Number(cfrp.realNumbers.deflectionMm)).not.toBeCloseTo(Number(steel.realNumbers.deflectionMm), 1);
  });

  it("computes a real heat flow and carries 'heat' into variation as 'conduction'", async () => {
    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      domain: "engineering",
      rounds: 1,
      candidatesPerRound: 2,
      concurrency: 1,
      client: clientReturning([
        {
          candidates: [
            {
              title: "Copper heat spreader",
              rationale: "High conductivity copper slab.",
              material: "copper",
              heat: { area_m2: 0.01, thickness_m: 0.02, delta_T_K: 50 },
            },
          ],
        },
      ]),
      labs: realEngineeringLabs(),
    });

    const candidate = report.candidates[0]!;
    // Copper k = 401 W/(m*K) -> q = 401 * 0.01 * 50 / 0.02 = 10025 W
    expect(Number(candidate.realNumbers.heatFlowW)).toBeCloseTo(10025, 2);
    expect(candidate.failures).toBeUndefined();

    const inputs = candidate.inputs!;
    expect(inputs.heat).toBeDefined();
    expect((inputs.conduction as Record<string, unknown>).thermal_conductivity_W_per_mK).toBe(401);

    const variation = await runVariations({
      candidate: { id: candidate.id, title: candidate.title, domain: "engineering" },
      inputs,
      labs: realVariationLabs,
    });
    expect(variation.error).toBeUndefined();
    const condSub = variation.subsystems?.find((s) => s.key === "conduction");
    expect(condSub).toBeDefined();
    expect(condSub?.measured).toBeGreaterThan(0);
    expect(condSub?.error).toBeUndefined();
    expect(Number(variation.baseline.heatFlowW)).toBeCloseTo(10025, 2);

    // Heat flow has no pass/fail limit (out of scope), so margin reports no line.
    const margin = await runMargin({
      candidate: { id: candidate.id, title: candidate.title, domain: "engineering" },
      inputs,
      labs: realVariationLabs,
    });
    expect(margin.attempted).toBe(false);
    expect(margin.stoppedBecause).toBe("no-axes");
    expect(margin.noAxes?.why).toContain("no limit to judge it against");
  });

  it("gives a column with a stated axial load a stands/buckles verdict in margin, and noLine without one", async () => {
    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      domain: "engineering",
      rounds: 1,
      candidatesPerRound: 2,
      concurrency: 1,
      client: clientReturning([
        {
          candidates: [
            {
              title: "Loaded aluminium strut",
              rationale: "Carries 50 kN axial load.",
              material: "Al 6061-T6",
              column: { length_m: 2, width_m: 0.05, height_m: 0.05, end_conditions: "pin-pin", axial_load_kN: 50 },
            },
            {
              title: "Unloaded aluminium strut",
              rationale: "No axial load stated in the idea.",
              material: "Al 6061-T6",
              column: { length_m: 2, width_m: 0.05, height_m: 0.05, end_conditions: "pin-pin" },
            },
          ],
        },
      ]),
      labs: realEngineeringLabs(),
    });

    const loaded = report.candidates.find((c) => c.title === "Loaded aluminium strut")!;
    const unloaded = report.candidates.find((c) => c.title === "Unloaded aluminium strut")!;

    // Al 6061-T6 E = 69 GPa -> Pcr = pi^2 * 69e9 * (0.05^4 / 12) / 4 / 1000 ≈ 88.672 kN (steel would be ~257 kN).
    const expectedPcr = (Math.PI ** 2 * 69e9 * (0.05 ** 4 / 12)) / 4 / 1000;
    expect(Number(loaded.realNumbers.eulerCriticalLoadKN)).toBeCloseTo(expectedPcr, 2);
    expect(Number(unloaded.realNumbers.eulerCriticalLoadKN)).toBeCloseTo(expectedPcr, 2);
    expect((loaded.inputs!.column as Record<string, unknown>).axial_load_kN).toBe(50);
    expect((unloaded.inputs!.column as Record<string, unknown>).axial_load_kN).toBeUndefined();

    const loadedVar = await runVariations({
      candidate: { id: loaded.id, title: loaded.title, domain: "engineering" },
      inputs: loaded.inputs!,
      labs: realVariationLabs,
    });
    expect(Number(loadedVar.baseline.eulerCriticalLoadKN)).toBeCloseTo(expectedPcr, 2);

    const loadedMargin = await runMargin({
      candidate: { id: loaded.id, title: loaded.title, domain: "engineering" },
      inputs: loaded.inputs!,
      labs: realVariationLabs,
    });
    expect(loadedMargin.attempted).toBe(true);
    const colAxis = loadedMargin.margins.find((m) => m.axis === "column-load");
    expect(colAxis?.nominalVerdict).toBe("stands");
    expect(colAxis?.flipVerdict).toBe("buckles");
    expect(colAxis?.flipFactor).toBeGreaterThanOrEqual(expectedPcr / 50);
    expect(colAxis?.flipFactor).toBeLessThanOrEqual(expectedPcr / 50 + 0.02);

    const unloadedMargin = await runMargin({
      candidate: { id: unloaded.id, title: unloaded.title, domain: "engineering" },
      inputs: unloaded.inputs!,
      labs: realVariationLabs,
    });
    expect(unloadedMargin.attempted).toBe(false);
    expect(unloadedMargin.stoppedBecause).toBe("no-axes");
    expect(unloadedMargin.noAxes?.why).toContain("no axial load");
  });

  it("measures pine stress and deflection but never gives pine a safety verdict anywhere", async () => {
    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      domain: "engineering",
      rounds: 1,
      candidatesPerRound: 2,
      concurrency: 1,
      client: clientReturning([
        {
          candidates: [
            {
              title: "Pine timber joist",
              rationale: "Softwood span.",
              material: "pine",
              beam: { length_m: 2, width_m: 0.05, height_m: 0.05, load_N_per_m: 500 },
            },
          ],
        },
      ]),
      labs: realEngineeringLabs(),
    });

    const pine = report.candidates[0]!;
    // Pine has E = 9 GPa and no yield strength in the curated table.
    expect(Number(pine.realNumbers.stressMPa)).toBeCloseTo(12, 2);
    expect(Number(pine.realNumbers.deflectionMm)).toBeCloseTo((5 * 500 * 16) / (384 * 9e9 * (0.05 ** 4 / 12)) * 1000, 2);
    expect(pine.realNumbers.safetyFactor).toBeUndefined();
    expect(pine.outcomes.join(" ")).not.toMatch(/safety factor|\(safe\)|\(marginal\)|\(fails\)/i);
    expect((pine.failures ?? []).some((f) => /yield strength/i.test(f))).toBe(true);

    const beamInputs = pine.inputs!.beam as Record<string, unknown>;
    expect(beamInputs.youngs_modulus_Pa).toBe(9e9);
    expect(beamInputs.yield_strength_Pa).toBeUndefined();
    expect(typeof beamInputs.materialUnresolved).toBe("string");

    const variation = await runVariations({
      candidate: { id: pine.id, title: pine.title, domain: "engineering" },
      inputs: pine.inputs!,
      labs: realVariationLabs,
    });
    expect(variation.baseline.safetyVerdict).toBeUndefined();
    expect(variation.baseline.safetyFactor).toBeUndefined();
    const beamSub = variation.subsystems?.find((s) => s.key === "beam");
    expect(beamSub?.measured).toBe(0);
    expect(beamSub?.error).toBe(beamInputs.materialUnresolved);

    const margin = await runMargin({
      candidate: { id: pine.id, title: pine.title, domain: "engineering" },
      inputs: pine.inputs!,
      labs: realVariationLabs,
    });
    expect(margin.attempted).toBe(false);
    expect(margin.stoppedBecause).toBe("no-axes");
    expect(margin.noAxes?.why).toContain(String(beamInputs.materialUnresolved));
  });

  it("leaves an unknown material untested and never marks it safe", async () => {
    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      domain: "engineering",
      rounds: 1,
      candidatesPerRound: 2,
      concurrency: 1,
      client: clientReturning([
        {
          candidates: [
            {
              title: "Mystery alloy beam",
              rationale: "Unverified material.",
              material: "xyznonexistentmaterial999",
              beam: { length_m: 2, width_m: 0.05, height_m: 0.05, load_N_per_m: 500 },
            },
          ],
        },
      ]),
      labs: realEngineeringLabs(),
    });

    const mystery = report.candidates[0]!;
    expect(mystery.realNumbers.safetyFactor).toBeUndefined();
    expect(mystery.realNumbers.deflectionMm).toBeUndefined();
    expect(mystery.realNumbers.stressMPa).toBeUndefined();
    expect(mystery.outcomes.join(" ")).not.toMatch(/safety factor|\(safe\)/i);
    expect((mystery.failures ?? []).length).toBeGreaterThan(0);

    const beamInputs = mystery.inputs!.beam as Record<string, unknown>;
    expect(beamInputs.youngs_modulus_Pa).toBeUndefined();
    expect(beamInputs.yield_strength_Pa).toBeUndefined();
    expect(typeof beamInputs.materialUnresolved).toBe("string");

    const variation = await runVariations({
      candidate: { id: mystery.id, title: mystery.title, domain: "engineering" },
      inputs: mystery.inputs!,
      labs: realVariationLabs,
    });
    expect(variation.baseline.safetyVerdict).toBeUndefined();
    expect(variation.subsystems?.find((s) => s.key === "beam")?.measured).toBe(0);
    expect(variation.subsystems?.find((s) => s.key === "beam")?.error).toBe(beamInputs.materialUnresolved);

    const margin = await runMargin({
      candidate: { id: mystery.id, title: mystery.title, domain: "engineering" },
      inputs: mystery.inputs!,
      labs: realVariationLabs,
    });
    expect(margin.attempted).toBe(false);
    expect(margin.stoppedBecause).toBe("no-axes");
    expect(margin.noAxes?.why).toContain(String(beamInputs.materialUnresolved));
  });

  it("writes steel defaults explicitly and reports the assumption when no material is named", async () => {
    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      domain: "engineering",
      rounds: 1,
      candidatesPerRound: 2,
      concurrency: 1,
      client: clientReturning([
        {
          candidates: [
            {
              title: "Unnamed material beam",
              rationale: "No material specified.",
              beam: { length_m: 2, width_m: 0.05, height_m: 0.05, load_N_per_m: 1500 },
            },
          ],
        },
      ]),
      labs: realEngineeringLabs(),
    });

    const candidate = report.candidates[0]!;
    expect((candidate.inputs!.beam as Record<string, unknown>).youngs_modulus_Pa).toBe(200e9);
    expect((candidate.inputs!.beam as Record<string, unknown>).yield_strength_Pa).toBe(250e6);
    expect(candidate.outcomes.some((o) => /steel/i.test(o) && /assumed/i.test(o))).toBe(true);
  });

  it("stores resolved material inputs on crossover candidates too", async () => {
    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      domain: "engineering",
      rounds: 1,
      candidatesPerRound: 2,
      crossoverCount: 1,
      concurrency: 1,
      client: clientReturning([
        {
          candidates: [
            {
              title: "Steel frame",
              rationale: "Stiff frame.",
              material: "mild steel",
              beam: { length_m: 2, width_m: 0.05, height_m: 0.05, load_N_per_m: 1500 },
            },
            {
              title: "Aluminium frame",
              rationale: "Light frame.",
              material: "Al 6061-T6",
              beam: { length_m: 2, width_m: 0.05, height_m: 0.05, load_N_per_m: 1500 },
            },
          ],
        },
        {
          candidates: [
            {
              title: "Hybrid PLA test",
              rationale: "Combined geometry with PLA.",
              from_a: "span geometry",
              from_b: "lightweight section",
              material: "PLA",
              beam: { length_m: 2, width_m: 0.05, height_m: 0.05, load_N_per_m: 1500 },
            },
          ],
        },
      ]),
      labs: realEngineeringLabs(),
    });

    const cross = report.candidates.find((c) => c.origin === "crossover")!;
    expect(cross).toBeDefined();
    expect(Number(cross.realNumbers.safetyFactor)).toBeCloseTo(59 / 36, 2);
    expect(Number(cross.realNumbers.deflectionMm)).toBeCloseTo(171.43, 1);
    expect((cross.inputs!.beam as Record<string, unknown>).youngs_modulus_Pa).toBe(3.5e9);
    expect((cross.inputs!.beam as Record<string, unknown>).yield_strength_Pa).toBe(59e6);
  });
});
