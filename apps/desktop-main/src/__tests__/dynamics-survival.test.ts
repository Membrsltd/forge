import { runVariations, realVariationLabs, type VariationLabs } from "../labs/variation.js";
import { runMargin, axesFor, verdictReaderFor, type MarginAxis } from "../labs/margin.js";
import { runStressMix } from "../labs/stress-mix.js";
import { runHarden } from "../labs/harden.js";
import { leversFor, runRedesign } from "../labs/redesign.js";
import type { DynamicsArgs, DynamicsResult } from "../labs/lab-runner.js";

/*
 * The dynamics block as a first-class subsystem.
 *
 * The fake lab below is not canned answers: it integrates nothing, but every
 * figure it returns is the closed-form solution of the same model
 * tools/lab-runner/dynamics.py integrates, so a verdict that flips here flips
 * for a reason that can be checked by hand. The last test in this file drives
 * the REAL Python lab over the same ground.
 *
 * The honesty rule this file exists to pin: the dynamics lab draws a pass/fail
 * line only when the proposal states a limit. No limit, or a figure the run
 * never reached, is UNJUDGED -- not a pass. A missing lab is an error, not a
 * pass either.
 */

const G = 9.80665;

/** Closed-form dynamics, for the four kinds the lab models. */
const fakeDynamics = async (args: DynamicsArgs): Promise<DynamicsResult> => {
  const n = (key: string): number => Number(args[key]);
  const figures: Record<string, number | null> = {};
  let stopped = "duration_reached";

  if (args.kind === "lumped_thermal") {
    const C = n("heat_capacity_J_per_K");
    const Gc = n("conductance_W_per_K");
    const P = n("power_W");
    const amb = n("ambient_C");
    const init = n("initial_C");
    if (!(C > 0) || !(Gc > 0)) return { ...shell(args), figures: {}, verdict: null } as DynamicsResult;
    const tau = C / Gc;
    const rise = P / Gc;
    const at = (t: number) => amb + rise + (init - amb - rise) * Math.exp(-t / tau);
    const final = at(args.duration_s);
    // Monotonic in t for a constant-power heat-up, so the peak is at the end.
    figures.peak_temperature_C = Math.max(init, final);
    figures.final_temperature_C = final;
    figures.time_constant_s = tau;
  } else if (args.kind === "spring_mass_damper") {
    const m = n("mass_kg");
    const k = n("stiffness_N_per_m");
    const c = n("damping_N_s_per_m");
    const F = n("force_N");
    if (!(m > 0) || !(k > 0)) return { ...shell(args), figures: {}, verdict: null } as DynamicsResult;
    const omega = Math.sqrt(k / m);
    const zeta = c / (2 * Math.sqrt(k * m));
    const xEq = F / k;
    figures.natural_frequency_hz = omega / (2 * Math.PI);
    figures.damping_ratio = zeta;
    figures.final_displacement_m = xEq;
    figures.peak_displacement_m =
      zeta < 1 ? xEq * (1 + Math.exp((-Math.PI * zeta) / Math.sqrt(1 - zeta * zeta))) : xEq;
    // Undamped never settles, and the lab returns null rather than guessing.
    if (zeta === 0) {
      figures.settling_time_s = null;
      stopped = "settling_not_reached";
    } else {
      const settle = -Math.log(0.02 * Math.sqrt(1 - Math.min(zeta, 0.999) ** 2)) / (zeta * omega);
      figures.settling_time_s = settle <= args.duration_s ? settle : null;
      if (settle > args.duration_s) stopped = "settling_not_reached";
    }
  } else if (args.kind === "battery_discharge") {
    const Q = n("capacity_Ah");
    const V = n("nominal_voltage_V");
    const R = n("internal_resistance_ohm");
    const load = n("load_W");
    const cutoff = n("cutoff_voltage_V");
    if (!(Q > 0) || !(V > 0) || !(load > 0)) return { ...shell(args), figures: {}, verdict: null } as DynamicsResult;
    // V_oc(s) = V(0.85 + 0.30 s); with R = 0 the cutoff is reached at the SoC
    // where V_oc equals it, and the charge above that SoC is what is delivered.
    const socAtCutoff = Math.max(0, (cutoff / V - 0.85) / 0.3);
    const coulombs = Q * 3600 * (1 - socAtCutoff);
    // Energy of the linear OCV curve between SoC 1 and socAtCutoff.
    const energyJ =
      Q * 3600 * V * (0.85 * (1 - socAtCutoff) + 0.15 * (1 - socAtCutoff * socAtCutoff)) -
      (R > 0 ? (load / V) * (load / V) * R * (coulombs / (load / V)) : 0);
    const runtime = energyJ / load;
    if (runtime <= args.duration_s) {
      figures.runtime_s = runtime;
      figures.energy_delivered_Wh = energyJ / 3600;
      figures.final_voltage_V = cutoff;
      stopped = "cutoff_voltage_reached";
    } else {
      figures.runtime_s = null;
      figures.energy_delivered_Wh = (load * args.duration_s) / 3600;
      figures.final_voltage_V = V * (0.85 + 0.3 * (1 - (load * args.duration_s) / energyJ));
      stopped = "cutoff_not_reached_within_duration_s";
    }
  } else {
    const h = n("initial_height_m");
    const v0 = n("initial_speed_m_s");
    const angle = (n("launch_angle_deg") * Math.PI) / 180;
    if (Number(args.drag_coefficient ?? 0) !== 0 && Number(args.area_m2 ?? 0) !== 0) {
      return { ...shell(args), figures: {}, verdict: null, stopped_because: "drag not modelled by this fake" } as DynamicsResult;
    }
    const vy = v0 * Math.sin(angle);
    const vx = v0 * Math.cos(angle);
    const t = (vy + Math.sqrt(vy * vy + 2 * G * h)) / G;
    figures.flight_time_s = t;
    figures.range_m = vx * t;
    figures.max_height_m = h + (vy > 0 ? (vy * vy) / (2 * G) : 0);
    figures.impact_speed_m_s = Math.sqrt(vx * vx + (vy - G * t) ** 2);
    stopped = "ground_contact";
  }

  const limit = args.limit;
  let verdict: "meets" | "fails" | null = null;
  let reason = "No pass/fail limit was supplied; figures are reported without a verdict.";
  if (limit) {
    const value = figures[limit.figure];
    if (value === undefined) {
      return { ...shell(args), figures, stopped_because: stopped, verdict: null } as DynamicsResult;
    }
    if (value === null) {
      reason = `Limit target '${limit.figure}' was not reached within ${args.duration_s} s, so no verdict can be determined.`;
    } else {
      const ok = limit.op === "<=" ? value <= limit.value : value >= limit.value;
      verdict = ok ? "meets" : "fails";
      reason = `${limit.figure} = ${value} ${ok ? "meets" : "fails"} limit ${limit.op} ${limit.value}.`;
    }
  }

  return {
    kind: args.kind,
    figures,
    series: { t_s: [0, args.duration_s] },
    convergence_pct: 0,
    verdict,
    verdict_reason: reason,
    ...(limit ? { limit } : {}),
    stopped_because: stopped,
    assumptions: ["closed-form stand-in for the integrated model"],
  };
};

const shell = (args: DynamicsArgs) => ({
  kind: args.kind,
  series: { t_s: [] as number[] },
  convergence_pct: 0,
  verdict_reason: "The lab could not judge these inputs.",
  stopped_because: "rejected",
  assumptions: [] as string[],
});

const refuses = (what: string) => async () => ({ error: `${what} is not available in this test.` });

/** Variation labs with a working dynamics lab, and nothing else. */
const dynLabs = (overrides: Partial<VariationLabs> = {}): VariationLabs =>
  ({
    runBeamBending: refuses("the beam lab"),
    runColumnBuckling: refuses("the column lab"),
    runHeatConduction: refuses("the heat lab"),
    runMaterialLookup: async () => ({}),
    runCircuit: refuses("the circuit solver"),
    runDock: refuses("the docking lab"),
    runUnitEconomics: refuses("the unit-economics lab"),
    runDynamics: fakeDynamics,
    ...overrides,
  }) as unknown as VariationLabs;

const THERMAL = {
  kind: "lumped_thermal",
  heat_capacity_J_per_K: 100,
  power_W: 20,
  conductance_W_per_K: 0.4,
  ambient_C: 20,
  initial_C: 20,
  duration_s: 2000,
  limit: { figure: "peak_temperature_C", op: "<=", value: 75 },
};

const SPRING = {
  kind: "spring_mass_damper",
  mass_kg: 2,
  stiffness_N_per_m: 200,
  damping_N_s_per_m: 4,
  force_N: 10,
  initial_displacement_m: 0,
  duration_s: 20,
  limit: { figure: "peak_displacement_m", op: "<=", value: 0.09 },
};

const BATTERY = {
  kind: "battery_discharge",
  capacity_Ah: 10,
  nominal_voltage_V: 12,
  internal_resistance_ohm: 0,
  load_W: 24,
  cutoff_voltage_V: 10.8,
  duration_s: 40000,
  /*
   * Four hours, which this pack only just makes: V_oc = 12(0.85 + 0.30 SoC)
   * reaches the 10.8 V cutoff at SoC 1/6, leaving 369 kJ, so 24 W runs for
   * 15375 s against a 14400 s requirement. A quarter more load, or a tenth
   * less capacity, puts it under -- which is what a >= limit breaking looks
   * like.
   */
  limit: { figure: "runtime_s", op: ">=", value: 14400 },
};

const MOTION = {
  kind: "motion",
  mass_kg: 1,
  initial_height_m: 20,
  initial_speed_m_s: 0,
  launch_angle_deg: 0,
  drag_coefficient: 0,
  area_m2: 0,
  fluid_density_kg_m3: 1.225,
  duration_s: 10,
  limit: { figure: "impact_speed_m_s", op: "<=", value: 25 },
};

const candidate = { id: "dyn-1", title: "Heated enclosure", domain: "physics" as const };

describe("the dynamics block as a measured subsystem", () => {
  it("measures every kind the lab models, judged by the proposal's own limit", async () => {
    for (const block of [THERMAL, SPRING, BATTERY, MOTION]) {
      const report = await runVariations({
        candidate,
        inputs: { dynamics: block },
        labs: dynLabs(),
      });
      const entry = (report.subsystems ?? []).find((part) => part.key === "dynamics");
      expect(entry).toBeDefined();
      expect(entry?.error).toBeUndefined();
      expect(entry!.measured).toBeGreaterThan(0);
      expect(report.outcomes.length).toBeGreaterThan(0);
    }
  });

  it("breaks only when the lab's own verdict goes to fails", async () => {
    /*
     * This needs a design where a condition moves the figure a long way and
     * STILL meets the limit, or the rule cannot be told apart from "the number
     * moved". With tau = 250 s and 2000 s simulated the run is at steady state,
     * so peak = ambient + power/conductance:
     *
     *   nominal                  20 + 20/0.40 = 69.98 C   meets 81
     *   10 K hotter ambient      30 + 20/0.40 = 79.98 C   meets 81  <- +14%, still fine
     *   25% more power           20 + 25/0.40 = 82.48 C   FAILS 81
     *   20% worse cooling        20 + 20/0.32 = 82.40 C   FAILS 81
     *
     * The hot-ambient case is the one that matters: a fifth of the way to the
     * limit is a real move, and it is not a break, because the lab still says
     * the design meets what the proposal asked for.
     */
    const report = await runVariations({
      candidate,
      inputs: { dynamics: { ...THERMAL, limit: { figure: "peak_temperature_C", op: "<=", value: 81 } } },
      labs: dynLabs(),
    });

    const byKey = new Map(report.outcomes.map((outcome) => [outcome.condition.key, outcome]));
    const hotter = byKey.get("dynamics-ambient-hot");
    const morePower = byKey.get("dynamics-power-125");
    const worseCooling = byKey.get("dynamics-conductance-80");
    expect(hotter).toBeDefined();
    expect(morePower).toBeDefined();
    expect(worseCooling).toBeDefined();

    // Moved materially, judged, and not broken.
    expect(hotter!.measured.verdict).toBe("meets");
    expect(hotter!.verdict).not.toBe("breaks");
    const hotterDelta = hotter!.deltas.find((delta) => delta.key === "peak_temperature_C")!;
    expect(hotterDelta.broke).toBe(false);
    expect(Math.abs(hotterDelta.changePct)).toBeGreaterThan(10);

    // Crossed the proposal's own line, so broken.
    for (const outcome of [morePower!, worseCooling!]) {
      expect(outcome.measured.verdict).toBe("fails");
      expect(outcome.verdict).toBe("breaks");
      expect(outcome.deltas.find((delta) => delta.key === "peak_temperature_C")!.broke).toBe(true);
    }

    expect(report.broke.map((entry) => entry.label)).toEqual(["peak temperature"]);
    expect(report.broke[0].underConditions).toEqual(["25% more dissipated power", "20% worse cooling"]);
  });

  it("honours a >= limit as well as a <=", async () => {
    // Runtime has to stay ABOVE an hour, so a heavier load is the fault.
    const report = await runVariations({
      candidate: { ...candidate, title: "Battery pack" },
      inputs: { dynamics: BATTERY },
      labs: dynLabs(),
    });
    const judged = report.outcomes.filter((outcome) => outcome.deltas.some((delta) => delta.broke !== null));
    expect(judged.length).toBeGreaterThan(0);
    expect(report.outcomes.some((outcome) => outcome.verdict === "breaks")).toBe(true);
  });

  it("reports changes with broke: null when the proposal states no limit", async () => {
    const { limit, ...noLimit } = THERMAL;
    expect(limit).toBeDefined();
    const report = await runVariations({
      candidate,
      inputs: { dynamics: noLimit },
      labs: dynLabs(),
    });
    expect(report.outcomes.length).toBeGreaterThan(0);
    for (const outcome of report.outcomes) {
      for (const delta of outcome.deltas) {
        expect(delta.broke).toBeNull();
      }
      // Unjudged is not a pass: nothing may be recorded as breaking.
      expect(outcome.verdict).not.toBe("breaks");
    }
    expect(report.broke).toEqual([]);
  });

  it("treats a null verdict as unjudged, neither a break nor a pass", async () => {
    /*
     * An undamped spring never settles, so settling_time_s comes back null and
     * a limit against it cannot be judged. That must not read as "meets".
     */
    const report = await runVariations({
      candidate: { ...candidate, title: "Undamped mount" },
      inputs: {
        dynamics: {
          ...SPRING,
          damping_N_s_per_m: 0,
          limit: { figure: "settling_time_s", op: "<=", value: 5 },
        },
      },
      labs: dynLabs(),
    });
    /*
     * The premise: the run really was measured. Without this the loops below
     * are satisfied by a report with no outcomes at all, which is the failure
     * they exist to catch.
     */
    expect(report.outcomes.length).toBeGreaterThan(0);
    expect(report.baseline.verdict).toBe("unjudged");
    for (const outcome of report.outcomes) {
      expect(outcome.verdict).not.toBe("breaks");
      for (const delta of outcome.deltas) {
        expect(delta.broke).not.toBe(true);
      }
    }
    expect(report.broke).toEqual([]);
  });

  it("reports a missing dynamics lab as an error, never as a pass", async () => {
    const labs = dynLabs();
    delete (labs as Record<string, unknown>).runDynamics;
    const report = await runVariations({ candidate, inputs: { dynamics: THERMAL }, labs });
    const entry = (report.subsystems ?? []).find((part) => part.key === "dynamics");
    expect(entry).toBeDefined();
    expect(entry?.error ?? "").toMatch(/dynamics/i);
    expect(entry?.measured).toBe(0);
    expect(report.broke).toEqual([]);
    expect(report.survived).toEqual([]);
  });

  it("measures a beam and a dynamics block separately, each by its own lab", async () => {
    const beamCalls: unknown[] = [];
    const dynCalls: unknown[] = [];
    const labs = dynLabs({
      runBeamBending: (async (inputs: Record<string, number>) => {
        beamCalls.push(inputs);
        const I = (inputs.width_m * inputs.height_m ** 3) / 12;
        const sigma = ((inputs.load_N_per_m * inputs.span_m ** 2) / 8) * (inputs.height_m / 2) / I;
        const sf = inputs.yield_strength_Pa / sigma;
        return { safety_factor: sf, safety_verdict: sf >= 2 ? "safe" : sf >= 1.3 ? "marginal" : "fails" };
      }) as unknown as VariationLabs["runBeamBending"],
      runDynamics: (async (args: DynamicsArgs) => {
        dynCalls.push(args);
        return fakeDynamics(args);
      }) as unknown as VariationLabs["runDynamics"],
    });

    const report = await runVariations({
      candidate: { id: "both-1", title: "Heated bracket", domain: "engineering" },
      inputs: {
        beam: { span_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 17000, yield_strength_Pa: 250e6 },
        dynamics: THERMAL,
      },
      labs,
    });

    const keys = (report.subsystems ?? []).map((part) => part.key);
    expect(keys).toContain("beam");
    expect(keys).toContain("dynamics");
    expect(beamCalls.length).toBeGreaterThan(0);
    expect(dynCalls.length).toBeGreaterThan(0);
    // Neither lab was handed the other's inputs.
    for (const call of beamCalls) expect(call).not.toHaveProperty("kind");
    for (const call of dynCalls) expect(call).toHaveProperty("kind", "lumped_thermal");
    // With two subsystems measured, figures are named for the one they came from.
    expect(report.outcomes.some((outcome) => outcome.subsystem === "dynamics")).toBe(true);
    expect(report.outcomes.some((outcome) => outcome.subsystem === "beam")).toBe(true);
  });

  it("leaves a physics candidate with no dynamics block exactly as it was", async () => {
    const report = await runVariations({
      candidate: { id: "p-1", title: "A units question", domain: "physics" },
      inputs: { expression: "10 N * 2 m" },
      labs: dynLabs(),
    });
    expect(report.subsystems).toBeUndefined();
    expect(report.outcomes).toEqual([]);
    expect(report.broke).toEqual([]);
    expect(report.error).toBeDefined();
  });

  it("stops on the budget and on cancellation without inventing a verdict", async () => {
    let clock = 0;
    const slow = dynLabs({
      runDynamics: (async (args: DynamicsArgs) => {
        clock += 60_000;
        return fakeDynamics(args);
      }) as unknown as VariationLabs["runDynamics"],
    });
    const margin = await runMargin({
      candidate,
      inputs: { dynamics: THERMAL },
      labs: slow,
      budgetMs: 1000,
      now: () => clock,
    });
    expect(margin.stoppedBecause).toBe("budget");
    for (const entry of margin.margins) expect(entry.flipVerdict).not.toBe("meets");

    const aborted = new AbortController();
    aborted.abort();
    const cancelled = await runMargin({
      candidate,
      inputs: { dynamics: THERMAL },
      labs: dynLabs(),
      signal: aborted.signal,
    });
    expect(cancelled.stoppedBecause).toBe("cancelled");
  });
});

describe("the dynamics axes and levers", () => {
  it("takes its sweep direction from the limit's operator, not from the field", async () => {
    const up = axesFor("physics", { dynamics: THERMAL }).find((axis: MarginAxis) => axis.variable === "dynamics.power_W");
    expect(up?.direction).toBe("up");

    const down = axesFor("physics", {
      dynamics: { ...THERMAL, limit: { figure: "peak_temperature_C", op: ">=", value: 40 } },
    }).find((axis: MarginAxis) => axis.variable === "dynamics.power_W");
    expect(down?.direction).toBe("down");
  });

  it("never multiplies a Celsius temperature", () => {
    const axes = axesFor("physics", { dynamics: THERMAL });
    expect(axes.length).toBeGreaterThan(0);
    for (const axis of axes as MarginAxis[]) {
      expect(axis.variable).not.toMatch(/ambient_C|initial_C/);
    }
  });

  it("gives a plain-words reason where the model is not monotonic", async () => {
    const reader = verdictReaderFor(
      "physics",
      "dynamics",
      dynLabs(),
      {}
    )!;
    const reply = await reader({ dynamics: { ...SPRING, limit: undefined } });
    expect("noLine" in reply).toBe(true);
    if ("noLine" in reply) expect(reply.noLine).toMatch(/limit/i);
  });

  it("leaves physics candidates without a dynamics block with no axes, as before", () => {
    expect(axesFor("physics", { expression: "10 N * 2 m" })).toEqual([]);
    expect(axesFor("engineering", { beam: { load_N_per_m: 1 } }).map((a: MarginAxis) => a.key)).toEqual(
      axesFor("engineering", {}).map((a: MarginAxis) => a.key)
    );
  });

  it("offers bounded levers on design variables only, never on the demand", () => {
    const thermal = leversFor("physics", "dynamics");
    expect(thermal.length).toBeGreaterThan(0);
    for (const lever of thermal) {
      expect(lever.variable).not.toMatch(/power_W|load_W|force_N|ambient_C|initial_C|duration_s/);
    }
    // A thermal design really can be given more cooling or more mass.
    const applied = thermal
      .map((lever) => lever.apply({ dynamics: THERMAL }))
      .filter((result): result is Record<string, unknown> => result !== undefined);
    expect(applied.length).toBeGreaterThan(0);
    for (const next of applied) {
      const block = next.dynamics as Record<string, number>;
      expect(block.power_W).toBe(THERMAL.power_W);
      const changed =
        block.conductance_W_per_K !== THERMAL.conductance_W_per_K ||
        block.heat_capacity_J_per_K !== THERMAL.heat_capacity_J_per_K;
      expect(changed).toBe(true);
      // Bounded: about 20%, not an unbounded optimiser.
      const ratio = block.conductance_W_per_K / THERMAL.conductance_W_per_K;
      expect(ratio).toBeLessThanOrEqual(1.25);
    }
  });

  it("says plainly that motion has no design lever", () => {
    const levers = leversFor("physics", "dynamics");
    // The premise: there are levers to decline. An empty table would pass the
    // assertion below while meaning something entirely different.
    expect(levers.length).toBeGreaterThan(0);
    const applied = levers.map((lever) => lever.apply({ dynamics: MOTION })).filter(Boolean);
    expect(applied).toEqual([]);
    // And they are declined because of the kind, not because nothing applies:
    // the same levers do fire on the kinds they belong to.
    expect(levers.map((lever) => lever.apply({ dynamics: THERMAL })).filter(Boolean).length).toBeGreaterThan(0);
    expect(levers.map((lever) => lever.apply({ dynamics: SPRING })).filter(Boolean).length).toBeGreaterThan(0);
    expect(levers.map((lever) => lever.apply({ dynamics: BATTERY })).filter(Boolean).length).toBeGreaterThan(0);
  });
});

describe("redesigning a candidate that has both a beam and a dynamics run", () => {
  const beamOf = (inputs: Record<string, number>) => {
    const I = (inputs.width_m * inputs.height_m ** 3) / 12;
    const sigma = ((inputs.load_N_per_m * inputs.span_m ** 2) / 8) * (inputs.height_m / 2) / I;
    const sf = inputs.yield_strength_Pa / sigma;
    return { safety_factor: sf, safety_verdict: sf >= 2 ? "safe" : sf >= 1.3 ? "marginal" : "fails" };
  };

  it("repairs the dynamics run without re-attributing the beam's figures to it", async () => {
    /*
     * A beam with room to spare and a thermal run that breaks under load:
     * 20 W through 0.4 W/K settles at 70 C against a stated 81 C, so the
     * design as proposed meets its limit and a quarter more power (82.5 C) or
     * a fifth worse cooling (82.4 C) breaks it. A fifth more cooling takes the
     * worst of those to 72 C, so the repair is a real one. Only the thermal half
     * needs repairing, and the remeasure has to scope the beam out of the
     * dynamics subsystem or the beam's safety factor is reported as something
     * the dynamics lab measured.
     *
     * The 130 mm section is deliberate: I = b h^3/12 = 9.15e-6 m^4 gives
     * SF 4.14 nominal and still 2.76 at 50% over the stated load, so the beam
     * survives every condition the sweep applies and the only break in the
     * report belongs to the dynamics block. A 100 mm section does not -- it
     * drops to SF 1.96 under a quarter more load, which is a real break and
     * would make this test about two repairs rather than one.
     */
    const beam = { span_m: 2, width_m: 0.05, height_m: 0.13, load_N_per_m: 17000, yield_strength_Pa: 250e6 };
    const hot = { ...THERMAL, limit: { figure: "peak_temperature_C", op: "<=", value: 81 } };
    const inputs = { beam, dynamics: hot };
    const labs = dynLabs({
      runBeamBending: (async (values: Record<string, number>) => beamOf(values)) as unknown as VariationLabs["runBeamBending"],
    });

    const baseline = await runVariations({
      candidate: { id: "mix-1", title: "Heated bracket", domain: "engineering" },
      inputs,
      labs,
    });
    // The premise: the thermal half broke and the beam did not.
    expect(baseline.broke.map((entry) => entry.subsystem)).toEqual(["dynamics"]);

    const redesign = await runRedesign({
      candidate: { id: "mix-1", title: "Heated bracket", domain: "engineering" },
      inputs,
      baseline,
      labs,
    });

    expect(redesign.kept).toBeDefined();
    // A dynamics variable, not a beam one, and not the power it dissipates.
    expect(redesign.kept?.variable).toMatch(/^dynamics\./);
    expect(redesign.kept?.variable).not.toMatch(/power_W/);
    expect(redesign.kept?.subsystem).toBe("dynamics");
    /*
     * And the beam is still there in the re-measurement, still measured, still
     * unbroken -- the repair did not quietly drop the half of the candidate it
     * was not repairing.
     */
    const after = redesign.kept?.report;
    expect((after?.subsystems ?? []).find((part) => part.key === "beam")?.measured).toBeGreaterThan(0);
    expect((after?.broke ?? []).map((entry) => entry.subsystem)).not.toContain("beam");
  });
});

describe("the dynamics subsystem against the real Python lab", () => {
  /*
   * The same thermal design, measured by tools/lab-runner/dynamics.py itself.
   *
   * C = 100 J/K and G = 0.4 W/K give tau = 250 s, and 2000 s is eight time
   * constants, so the run is at steady state: T = 20 + 20/0.4 = 70 C against a
   * stated 75 C. Raising power by a tenth puts the steady state at 20 + 22/0.4
   * = 75 C, so the flip sits just above factor 1.1 -- which is what the margin
   * sweep has to find, and it is arithmetic, not a fixture.
   */
  const real = { ...realVariationLabs };
  const realInputs = { dynamics: THERMAL };
  const realCandidate = { id: "real-1", title: "Heated enclosure (real lab)", domain: "physics" as const };

  it("finds the power flip, breaks the corner, and tries a lever", async () => {
    const margin = await runMargin({
      candidate: realCandidate,
      inputs: realInputs,
      labs: real,
      budgetMs: 180_000,
    });
    const power = margin.margins.find((entry) => entry.variable === "dynamics.power_W");
    expect(power).toBeDefined();
    expect(power?.noLine).toBeUndefined();
    expect(power?.nominalVerdict).toBe("meets");
    expect(power?.flipVerdict).toBe("fails");
    expect(power?.flipFactor).toBeGreaterThan(1.05);
    expect(power?.flipFactor).toBeLessThan(1.25);

    const mix = await runStressMix({
      candidate: realCandidate,
      inputs: realInputs,
      labs: real,
      margin,
      trials: 12,
      budgetMs: 180_000,
    });
    const part = mix.subsystems.find((entry) => entry.subsystem === "dynamics");
    expect(part).toBeDefined();
    expect(part?.corner?.error).toBeUndefined();
    expect(part?.corner?.verdict).toBe("fails");
    expect(part?.corner?.held).toBe(false);

    const hardened = await runHarden({
      candidate: realCandidate,
      inputs: realInputs,
      stressMix: mix,
      margin,
      labs: real,
      trials: 12,
      budgetMs: 180_000,
    });
    const tried = hardened.subsystems.find((entry) => entry.subsystem === "dynamics");
    expect(tried).toBeDefined();
    expect(tried?.noLever).toBeUndefined();
    expect((tried?.attempts ?? []).length).toBeGreaterThan(0);
  }, 300_000);
});
