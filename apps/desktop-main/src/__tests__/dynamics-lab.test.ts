import { spawnSync } from "node:child_process";

import { guessPython, probeLabs, runDynamics } from "../labs/lab-runner.js";

const G = 9.80665;

/*
 * These drive the real Python solver, so they need an interpreter with numpy.
 *
 * Without the guard the suite fails with "No module named 'numpy'" on any
 * machine whose python lacks it -- which is what happened on the CI runner the
 * first time this branch ran there. The repo's other Python-backed suites
 * (untrusted-input, circuit-dynamic) probe the same way.
 *
 * Skipping is honest here and nothing more: CI sets FORGE_PYTHON to the
 * interpreter it installed numpy into, so these run for real there. A skip
 * means the machine cannot run the solver, not that the solver is fine.
 */
const pythonWithNumpy = (): boolean => {
  /*
   * Ask guessPython, because the runner's answer is the only one that matters.
   *
   * Two earlier versions of this guard each probed an interpreter of their own
   * choosing and disagreed with the runner, which is worse than no guard: the
   * suite reported "numpy is here" and then failed on the import. The first
   * tried FORGE_PYTHON then fell back to python3; the second honoured
   * FORGE_PYTHON as a name, while guessPython requires a path that exists and
   * silently falls through to /usr/bin/python3 when given "python3".
   */
  const probe = spawnSync(guessPython(), ["-c", "import numpy"], { timeout: 30000 });
  return probe.status === 0;
};

const describeDynamics = pythonWithNumpy() ? describe : describe.skip;

describeDynamics("dynamics lab via lab-runner", () => {
  it("reports canDynamics from probeLabs", async () => {
    const caps = await probeLabs();
    expect(caps.canDynamics).toBe(true);
  });

  it("matches closed-form drag-free fall from 20 m with no default limit", async () => {
    const result = await runDynamics({
      kind: "motion",
      mass_kg: 1,
      initial_height_m: 20,
      initial_speed_m_s: 0,
      launch_angle_deg: 0,
      drag_coefficient: 0,
      area_m2: 0.01,
      fluid_density_kg_m3: 1.225,
      duration_s: 10,
    });
    const expectedTime = Math.sqrt((2 * 20) / G);
    expect(result.kind).toBe("motion");
    expect(result.figures.flight_time_s).toBeCloseTo(expectedTime, 3);
    expect(result.figures.impact_speed_m_s).toBeCloseTo(Math.sqrt(2 * G * 20), 2);
    expect(result.figures.max_height_m).toBeCloseTo(20, 3);
    expect(result.verdict).toBeNull();
    expect(result.limit).toBeUndefined();
    expect(result.series.t_s.length).toBeLessThanOrEqual(200);
    expect(result.convergence_pct).toBeLessThan(0.1);
  });

  it("converges to quadratic-drag terminal velocity", async () => {
    const m = 1;
    const cd = 1.0;
    const area = 0.1;
    const rho = 1.225;
    const vTerminal = Math.sqrt((2 * m * G) / (rho * cd * area));
    const result = await runDynamics({
      kind: "motion",
      mass_kg: m,
      initial_height_m: 2000,
      initial_speed_m_s: 0,
      launch_angle_deg: 0,
      drag_coefficient: cd,
      area_m2: area,
      fluid_density_kg_m3: rho,
      duration_s: 300,
    });
    expect(result.figures.impact_speed_m_s).not.toBeNull();
    expect(Math.abs(result.figures.impact_speed_m_s! - vTerminal) / vTerminal).toBeLessThan(0.01);
  });

  it("computes undamped spring-mass natural frequency and reports null settling time", async () => {
    const k = (2 * Math.PI * 3) ** 2; // 3 Hz for m = 1 kg
    const result = await runDynamics({
      kind: "spring_mass_damper",
      mass_kg: 1,
      stiffness_N_per_m: k,
      damping_N_s_per_m: 0,
      force_N: 0,
      initial_displacement_m: 0.25,
      duration_s: 1,
    });
    expect(result.figures.natural_frequency_hz).toBeCloseTo(3, 4);
    expect(result.figures.damping_ratio).toBeCloseTo(0, 6);
    expect(result.figures.settling_time_s).toBeNull();
  });

  it("matches RC-style lumped thermal rise at one time constant and evaluates limits", async () => {
    const c = 200;
    const g = 4;
    const p = 80;
    const tau = c / g; // 50 s
    const expected = 20 + (p / g) * (1 - Math.exp(-1));
    const meets = await runDynamics({
      kind: "lumped_thermal",
      heat_capacity_J_per_K: c,
      power_W: p,
      conductance_W_per_K: g,
      ambient_C: 20,
      initial_C: 20,
      duration_s: tau,
      limit: { figure: "peak_temperature_C", op: "<=", value: 40 },
    });
    expect(meets.figures.time_constant_s).toBeCloseTo(tau, 5);
    expect(meets.figures.final_temperature_C).toBeCloseTo(expected, 3);
    expect(meets.verdict).toBe("meets");

    const fails = await runDynamics({
      kind: "lumped_thermal",
      heat_capacity_J_per_K: c,
      power_W: p,
      conductance_W_per_K: g,
      ambient_C: 20,
      initial_C: 20,
      duration_s: tau,
      limit: { figure: "peak_temperature_C", op: "<=", value: 30 },
    });
    expect(fails.verdict).toBe("fails");
  });

  it("returns null figure and null verdict when an event is not reached within duration_s", async () => {
    const result = await runDynamics({
      kind: "battery_discharge",
      capacity_Ah: 5,
      nominal_voltage_V: 12,
      internal_resistance_ohm: 0.05,
      load_W: 10,
      cutoff_voltage_V: 10.5,
      duration_s: 5,
      limit: { figure: "runtime_s", op: ">=", value: 1800 },
    });
    expect(result.figures.runtime_s).toBeNull();
    expect(result.verdict).toBeNull();
    expect(result.stopped_because.toLowerCase()).toContain("not reached");
  });

  it("rejects invalid inputs by throwing an Error", async () => {
    await expect(
      runDynamics({
        kind: "motion",
        mass_kg: -1,
        initial_height_m: 10,
        initial_speed_m_s: 0,
        launch_angle_deg: 0,
        drag_coefficient: 0,
        area_m2: 0.01,
        fluid_density_kg_m3: 1.225,
        duration_s: 10,
      })
    ).rejects.toThrow();
  });
});
