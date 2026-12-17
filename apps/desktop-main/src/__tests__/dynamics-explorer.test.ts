import { runAutonomousExplorer, type ExplorerLabs } from "../labs/explorer.js";
import { measureCoverage } from "../labs/candidate-coverage.js";
import type { DynamicsResult } from "../labs/lab-runner.js";
import type { ParsedIdeaInput } from "../db.js";

const idea: ParsedIdeaInput = {
  title: "Compact thermal actuator",
  summary: "A lightweight spring-loaded release mechanism with a battery heater.",
  constraints: ["peak temperature <= 85 C"],
  assumptions: [],
  targetUsers: ["field engineers"],
  environment: ["ambient 20 C"],
  risks: [],
};

const unavailable = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

const makeLabs = (over: Partial<ExplorerLabs> = {}): ExplorerLabs => ({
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
  runMaterialLookup: async ({ name }) => ({
    key: "al6061",
    query: name,
    source: "curated",
    densityKgPerM3: 2700,
    youngsModulusPa: 69e9,
    yieldStrengthPa: 276e6,
    thermalConductivityWPerMK: 167,
  }),
  runPhysicsCheck: async () => ({
    formula: "a*b",
    siValue: "6*m**2",
    dimensionsMatch: true,
    ratioActualOverTarget: 1.0,
    withinTolerance: true,
  }),
  runCircuit: unavailable("circuit"),
  runCircuitDynamic: unavailable("circuit_dynamic"),
  runMarketSize: unavailable("market"),
  runUnitEconomics: unavailable("unit_econ"),
  runMathSolve: unavailable("math_solve"),
  runMathConjecture: unavailable("math_conjecture"),
  runMathDiscover: unavailable("math_discover"),
  runBeamBending: async () => ({
    safety_factor: 2.5,
    max_deflection_mm: 4.0,
    max_bending_stress_MPa: 110,
  }),
  runColumnBuckling: unavailable("column"),
  runHeatConduction: unavailable("heat"),
  runBoltz2: unavailable("boltz2"),
  runUniprotSequence: unavailable("uniprot"),
  runDynamics: unavailable("dynamics"),
  fetchChemblBioactivity: unavailable("chembl"),
  fetchClinicalTrials: unavailable("trials"),
  fetchOpenFda: unavailable("fda"),
  fetchSecEdgar: unavailable("sec"),
  ...over,
});

const singleRound = (candidates: unknown[]) => {
  const prompts: string[] = [];
  return {
    prompts,
    client: {
      chat: async (messages: any) => {
        prompts.push(String(messages[messages.length - 1]?.content ?? ""));
        return JSON.stringify({ candidates });
      },
    },
  };
};

const fakeThermalResult = (verdict: "meets" | "fails" | null, withLimit = true): DynamicsResult => ({
  kind: "lumped_thermal",
  figures: {
    peak_temperature_C: verdict === "fails" ? 110 : 72,
    final_temperature_C: verdict === "fails" ? 110 : 72,
    time_constant_s: 50,
  },
  series: { t_s: [0, 25, 50], temperature_C: [20, 50, verdict === "fails" ? 110 : 72] },
  convergence_pct: 0.001,
  verdict,
  verdict_reason: verdict ? `peak_temperature_C ${verdict} limit` : "No pass/fail limit stated.",
  ...(withLimit ? { limit: { figure: "peak_temperature_C", op: "<=", value: 85 } } : {}),
  stopped_because: "duration_reached",
  assumptions: ["Lumped-capacitance model; computational prediction."],
});

describe("dynamics integration in explorer and coverage", () => {
  it("mentions all four dynamics kinds in physics and engineering proposal prompts", async () => {
    for (const domain of ["physics", "engineering"] as const) {
      const { client, prompts } = singleRound([]);
      await runAutonomousExplorer({
        parsedIdea: idea,
        client,
        domain,
        rounds: 1,
        candidatesPerRound: 2,
        labs: makeLabs(),
      });
      expect(prompts).toHaveLength(1);
      for (const kind of ["motion", "spring_mass_damper", "lumped_thermal", "battery_discharge"]) {
        expect(prompts[0]).toContain(kind);
      }
    }
  });

  it("writes flat scalar dynamics results without series and adjusts score only on meets/fails", async () => {
    const dynCalls: unknown[] = [];
    const { client } = singleRound([
      {
        title: "Meets thermal limit",
        rationale: "Good heat sink",
        material: "Al 6061-T6",
        beam: { length_m: 0.5, width_m: 0.04, height_m: 0.02, load_N_per_m: 500 },
        dynamics: { kind: "lumped_thermal", duration_s: 100, limit: { figure: "peak_temperature_C", op: "<=", value: 85 } },
      },
      {
        title: "Fails thermal limit",
        rationale: "Small heat sink",
        material: "Al 6061-T6",
        beam: { length_m: 0.5, width_m: 0.04, height_m: 0.02, load_N_per_m: 500 },
        dynamics: { kind: "lumped_thermal", duration_s: 100, limit: { figure: "peak_temperature_C", op: "<=", value: 85 } },
      },
      {
        title: "No thermal limit",
        rationale: "Unconstrained dynamics",
        material: "Al 6061-T6",
        beam: { length_m: 0.5, width_m: 0.04, height_m: 0.02, load_N_per_m: 500 },
        dynamics: { kind: "lumped_thermal", duration_s: 100 },
      },
      {
        title: "No dynamics block",
        rationale: "Static bracket only",
        material: "Al 6061-T6",
        beam: { length_m: 0.5, width_m: 0.04, height_m: 0.02, load_N_per_m: 500 },
      },
    ]);

    let idx = 0;
    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      client,
      domain: "engineering",
      rounds: 1,
      candidatesPerRound: 4,
      concurrency: 1,
      labs: makeLabs({
        runDynamics: async (args) => {
          dynCalls.push(args);
          const current = idx++;
          if (current === 0) return fakeThermalResult("meets", true);
          if (current === 1) return fakeThermalResult("fails", true);
          return fakeThermalResult(null, false);
        },
      }),
    });

    expect(dynCalls).toHaveLength(3);
    const byTitle = Object.fromEntries(report.candidates.map((c) => [c.title, c]));

    const meets = byTitle["Meets thermal limit"];
    const fails = byTitle["Fails thermal limit"];
    const noLimit = byTitle["No thermal limit"];
    const noDyn = byTitle["No dynamics block"];

    // Flat scalars only; never the series.
    expect(meets.realNumbers.dynamicsKind).toBe("lumped_thermal");
    expect(meets.realNumbers.dynamicsVerdict).toBe("meets");
    expect(meets.realNumbers.dynamicsLimit).toBe("peak_temperature_C <= 85");
    expect(meets.realNumbers.dyn_peak_temperature_C).toBe(72);
    expect(meets.realNumbers.dyn_time_constant_s).toBe(50);
    expect(meets.realNumbers.series).toBeUndefined();
    expect(meets.realNumbers.dynamicsSeries).toBeUndefined();

    // Score adjusted only for meets / fails; null verdict keeps base score.
    expect(meets.score).toBeGreaterThan(noDyn.score);
    expect(fails.score).toBeLessThan(noDyn.score);
    expect(noLimit.score).toBe(noDyn.score);

    // Plain-words outcome lines present for all dynamics candidates, absent when no dynamics block.
    expect(meets.outcomes.some((line) => /dynamics/i.test(line) && /meets/i.test(line))).toBe(true);
    expect(fails.outcomes.some((line) => /dynamics/i.test(line) && /fails/i.test(line))).toBe(true);
    expect(noLimit.outcomes.some((line) => /dynamics/i.test(line))).toBe(true);
    expect(noDyn.outcomes.some((line) => /dynamics/i.test(line))).toBe(false);

    // Coverage counts dynamics only when the candidate asked for it.
    expect(noDyn.tested.measured).toHaveLength(2);
    expect(noDyn.tested.completeness).toBe(100);
    expect(meets.tested.measured).toHaveLength(3);
    expect(meets.tested.completeness).toBe(100);
  });

  it("runs dynamics on physics candidates too and keeps non-dynamics coverage identical", async () => {
    const { client } = singleRound([
      {
        title: "Physics with dynamics",
        rationale: "Drop time verified",
        formula: "a*b",
        substitutions: { a: "2*m", b: "3*m" },
        target: "6*m**2",
        dynamics: { kind: "motion", duration_s: 10, limit: { figure: "flight_time_s", op: "<=", value: 3 } },
      },
      {
        title: "Physics without dynamics",
        rationale: "Formula only",
        formula: "a*b",
        substitutions: { a: "2*m", b: "3*m" },
        target: "6*m**2",
      },
    ]);

    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      client,
      domain: "physics",
      rounds: 1,
      candidatesPerRound: 2,
      concurrency: 1,
      labs: makeLabs({
        runDynamics: async () => ({
          kind: "motion",
          figures: { flight_time_s: 2.02, range_m: 0, max_height_m: 20, impact_speed_m_s: 19.8 },
          series: { t_s: [0, 2.02], y_m: [20, 0] },
          convergence_pct: 0.001,
          verdict: "meets",
          limit: { figure: "flight_time_s", op: "<=", value: 3 },
          stopped_because: "ground_contact",
          assumptions: ["Constant gravity"],
        }),
      }),
    });

    const byTitle = Object.fromEntries(report.candidates.map((c) => [c.title, c]));
    expect(byTitle["Physics with dynamics"].realNumbers.dyn_flight_time_s).toBe(2.02);
    expect(byTitle["Physics with dynamics"].tested.measured).toHaveLength(3);
    expect(byTitle["Physics without dynamics"].tested.measured).toHaveLength(2);
    expect(byTitle["Physics without dynamics"].tested.completeness).toBe(100);
  });

  it("records a dynamics failure cleanly and marks requested dynamics as missing in coverage", async () => {
    const { client } = singleRound([
      {
        title: "Broken dynamics",
        rationale: "Bad parameters",
        material: "Al 6061-T6",
        beam: { length_m: 0.5, width_m: 0.04, height_m: 0.02, load_N_per_m: 500 },
        dynamics: { kind: "motion", duration_s: -5 },
      },
    ]);

    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      client,
      domain: "engineering",
      rounds: 1,
      candidatesPerRound: 2,
      labs: makeLabs({
        runDynamics: async () => {
          throw new Error("duration_s must be positive");
        },
      }),
    });

    const candidate = report.candidates[0];
    expect(candidate.failures).toEqual(["dynamics: duration_s must be positive"]);
    expect(candidate.realNumbers.safetyFactor).toBe(2.5);
    expect(candidate.realNumbers.dynamicsKind).toBeUndefined();
    expect(candidate.tested.missing).toContain("time-domain dynamics simulated");
    expect(candidate.tested.completeness).toBe(67);
  });

  it("aborts cleanly when cancelled during runDynamics without recording a failure", async () => {
    const controller = new AbortController();
    const { client } = singleRound([
      {
        title: "Slow dynamics",
        rationale: "Will be cancelled",
        material: "Al 6061-T6",
        beam: { length_m: 0.5, width_m: 0.04, height_m: 0.02, load_N_per_m: 500 },
        dynamics: { kind: "lumped_thermal", duration_s: 100 },
      },
    ]);

    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      client,
      domain: "engineering",
      rounds: 1,
      candidatesPerRound: 2,
      signal: controller.signal,
      labs: makeLabs({
        runDynamics: async () =>
          await new Promise<DynamicsResult>((_resolve, reject) => {
            controller.abort();
            setTimeout(() => reject(new Error("should not surface after abort")), 50);
          }),
      }),
    });

    expect(report.truncated?.reason).toBe("cancelled");
    for (const candidate of report.candidates) {
      expect(candidate.failures ?? []).not.toEqual(expect.arrayContaining([expect.stringMatching(/^dynamics:/)]));
    }
  });

  it("does not move existing completeness figures when measureCoverage is called without dynamics", () => {
    const physics = measureCoverage({
      domain: "physics",
      realNumbers: { dimensionsMatch: true, ratioActualOverTarget: 1.0 },
    });
    expect(physics.completeness).toBe(100);
    expect(physics.measured).toHaveLength(2);
    expect(physics.notApplicable).toEqual([]);

    const eng = measureCoverage({
      domain: "engineering",
      realNumbers: { material: { key: "s275" }, safetyFactor: 2.5 },
    });
    expect(eng.completeness).toBe(100);
    expect(eng.measured).toHaveLength(2);
    expect(eng.notApplicable).toEqual(["conductive heat flow — this candidate describes no thermal path"]);
  });
});
