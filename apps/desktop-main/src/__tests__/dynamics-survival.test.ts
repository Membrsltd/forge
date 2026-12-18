import {
  runVariations,
  realVariationLabs,
  describeVariation,
  labRulingFor,
  conditionRulingFor,
  stillOpenAfter,
  wentUnjudgedAfter,
  type VariationLabs,
  type VariationOutcome,
  type VariationReport,
  type Delta,
} from "../labs/variation.js";
import { runMargin, axesFor, verdictReaderFor, dynamicsNoLine, type MarginAxis } from "../labs/margin.js";
import { runStressMix } from "../labs/stress-mix.js";
import { runHarden, describeHarden } from "../labs/harden.js";
import { leversFor, runRedesign, describeRedesign, dynamicsNoLeverWhyFor } from "../labs/redesign.js";
import { runRedesignPath, describeRedesignPath, chainSaved } from "../labs/redesign-path.js";
import { describeMargin } from "../labs/margin.js";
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

/** A beam lab with the real closed form, shared by the multi-subsystem tests. */
const beamLab = () =>
  (async (values: Record<string, number>) => {
    const I = (values.width_m * values.height_m ** 3) / 12;
    const sigma = (((values.load_N_per_m * values.span_m ** 2) / 8) * (values.height_m / 2)) / I;
    const sf = values.yield_strength_Pa / sigma;
    return { safety_factor: sf, safety_verdict: sf >= 2 ? "safe" : sf >= 1.3 ? "marginal" : "fails" };
  }) as unknown as VariationLabs["runBeamBending"];

/**
 * A spring lab that reports a settling time only when the band is reached
 * inside the window, and gives no verdict when there is no figure -- the real
 * lab's behaviour, and the case that hid two rounds of defects.
 */
const windowLab = () =>
  (async (args: Record<string, unknown>) => {
    const m = Number(args.mass_kg);
    const k = Number(args.stiffness_N_per_m);
    const c = Number(args.damping_N_s_per_m);
    const duration = Number(args.duration_s);
    const wn = Math.sqrt(k / m);
    const zeta = c / (2 * Math.sqrt(k * m));
    const settle = Math.log(50) / (zeta * wn);
    const reached = settle <= duration;
    return {
      figures: {
        peak_displacement_m: (Number(args.force_N) / k) * (1 + Math.exp((-Math.PI * zeta) / Math.sqrt(1 - zeta ** 2))),
        final_displacement_m: Number(args.force_N) / k,
        settling_time_s: reached ? settle : null,
        natural_frequency_hz: wn / (2 * Math.PI),
        damping_ratio: zeta,
      },
      verdict: reached ? (settle <= 4.5 ? "meets" : "fails") : null,
      verdict_reason: reached
        ? `settling time ${settle.toFixed(3)} s against 4.5 s`
        : `Limit target 'settling_time_s' was not reached within ${duration} s, so no verdict can be determined.`,
    };
  }) as unknown as NonNullable<VariationLabs["runDynamics"]>;

const ENG_MOTION = { id: "em-1", title: "Instrument pod on a bracket", domain: "engineering" as const };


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

describe("the gaps a review found", () => {
  /*
   * Each of these failed before the fix it names. They are written against the
   * candidate shape the milestone is actually about -- a physics proposal whose
   * only block is a dynamics run -- because the beam-plus-dynamics shape the
   * earlier tests used hid every one of them.
   */

  const repairable = {
    ...THERMAL,
    limit: { figure: "peak_temperature_C", op: "<=", value: 81 },
  };

  it("F1: attributes a dynamics-only candidate's breaks to the dynamics subsystem", async () => {
    const report = await runVariations({ candidate, inputs: { dynamics: repairable }, labs: dynLabs() });
    expect(report.broke.length).toBeGreaterThan(0);
    for (const entry of report.broke) expect(entry.subsystem).toBe("dynamics");
  });

  it("F1: tries a lever for a dynamics-only candidate, rather than reporting no lever", async () => {
    /*
     * Untagged breaks sent runRedesign to the domain lever table, where
     * LEVERS["physics"] does not exist, so it answered "nothing in this
     * software changes a physical design variable" while runHarden, on the
     * same inputs and the same labs, kept a cooling change. One run, two
     * contradictory claims.
     */
    const labs = dynLabs();
    const baseline = await runVariations({ candidate, inputs: { dynamics: repairable }, labs });
    const redesign = await runRedesign({ candidate, inputs: { dynamics: repairable }, baseline, labs });
    expect(redesign.noLever).toBeUndefined();
    expect(redesign.attempted).toBe(true);
    expect(redesign.kept?.variable).toMatch(/^dynamics\./);

    const path = await runRedesignPath({
      candidate,
      inputs: { dynamics: repairable },
      baseline,
      labs,
    });
    expect(path.noLever).toBeUndefined();
    expect(path.stoppedBecause).not.toBe("stalled");
    expect(path.steps.length).toBeGreaterThan(0);
    expect(path.steps[0].variable).toMatch(/^dynamics\./);
  });

  it("F1: leaves a single-subsystem beam candidate's output exactly as it was", async () => {
    /*
     * The other half of the fix: attribution must not start renaming figures.
     * A beam-only candidate's labels and condition keys are unqualified, and
     * they stay that way.
     */
    const beamLabs = dynLabs({
      runBeamBending: (async (values: Record<string, number>) => {
        const I = (values.width_m * values.height_m ** 3) / 12;
        const sigma = ((values.load_N_per_m * values.span_m ** 2) / 8) * (values.height_m / 2) / I;
        const sf = values.yield_strength_Pa / sigma;
        return { safety_factor: sf, safety_verdict: sf >= 2 ? "safe" : sf >= 1.3 ? "marginal" : "fails" };
      }) as unknown as VariationLabs["runBeamBending"],
    });
    const report = await runVariations({
      candidate: { id: "beam-only", title: "Shelf bracket", domain: "engineering" },
      inputs: { beam: { span_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 17000, yield_strength_Pa: 250e6 } },
      labs: beamLabs,
    });
    expect(report.broke.map((entry) => entry.label)).toEqual(["safety factor"]);
    expect(report.outcomes.map((outcome) => outcome.condition.key)).toEqual(
      expect.arrayContaining(["load-125", "load-150"])
    );
    for (const outcome of report.outcomes) {
      expect(outcome.condition.key).not.toMatch(/^beam:/);
      for (const delta of outcome.deltas) expect(delta.label).not.toMatch(/\(beam bending\)/);
    }
  });

  it("F2: keeps an unreached figure null rather than reporting it as zero", async () => {
    /*
     * Number(null) is 0, so every figure the run never reached entered the
     * report as a measured zero with broke: false -- "the event was not
     * reached" became "0 -> 0 (0%), survived".
     */
    const undamped = {
      ...SPRING,
      damping_N_s_per_m: 0,
      limit: { figure: "settling_time_s", op: "<=", value: 5 },
    };
    const report = await runVariations({
      candidate: { ...candidate, title: "Undamped mount" },
      inputs: { dynamics: undamped },
      labs: dynLabs(),
    });

    // Never recorded as a measurement of zero.
    expect(report.baseline.settling_time_s).toBeUndefined();
    for (const outcome of report.outcomes) {
      expect(outcome.measured.settling_time_s).toBeUndefined();
      for (const delta of outcome.deltas) expect(delta.key).not.toBe("settling_time_s");
    }
    // And never claimed to have survived.
    expect(report.survived).not.toContain("settling time");
    expect(report.broke.map((entry) => entry.label)).not.toContain("settling time");
    /*
     * Absent is not good enough either: a figure the lab could not produce has
     * to be visible as such, or the reader cannot tell it from one nobody
     * asked for.
     */
    expect(report.notModelled.map((entry) => entry.key)).toContain("unreached-settling_time_s");
  });

  it("F2: leaves the other subsystems' figures exactly as they were", async () => {
    // The circuit solver reports real zeros -- a grounded node is 0 V, not a
    // figure the lab declined to produce -- and those must stay.
    const report = await runVariations({
      candidate: { id: "c-1", title: "Divider", domain: "circuit" },
      inputs: {
        netlist: [
          { kind: "vsource", name: "V1", nodes: ["in", "gnd"], value: 5 },
          { kind: "resistor", name: "R1", nodes: ["in", "mid"], value: 100 },
          { kind: "resistor", name: "R2", nodes: ["mid", "gnd"], value: 1000 },
        ],
        circuitRequirements: { node: "mid", minVolts: 4.3, maxVolts: 4.7 },
      },
      labs: dynLabs({
        runCircuit: (async (netlist: { name: string; value: number }[]) => {
          const value = (name: string) => Number(netlist.find((part) => part.name === name)?.value ?? 0);
          const vout = (value("V1") * value("R2")) / (value("R1") + value("R2"));
          return { node_voltages: { in: value("V1"), mid: vout, gnd: 0 }, figures: [] };
        }) as unknown as VariationLabs["runCircuit"],
      }),
    });
    expect(report.error ?? "").not.toMatch(/rejected/);
  });

  it("F4: offers no axis for a figure the real model does not move one way only", () => {
    /*
     * The real lab returns final_displacement_m as x(duration_s), not the
     * equilibrium F/k, so on a run that has not settled it rises and falls
     * with stiffness. The fake returned x_eq, which is why this was invisible.
     */
    const axes = axesFor("physics", {
      dynamics: { ...SPRING, limit: { figure: "final_displacement_m", op: "<=", value: 0.06 } },
    });
    for (const axis of axes as MarginAxis[]) {
      expect(axis.variable).not.toBe("dynamics.stiffness_N_per_m");
    }
    // Force is exactly proportional for a run started at rest, so it stays.
    expect((axes as MarginAxis[]).map((axis) => axis.variable)).toContain("dynamics.force_N");
  });

  it("F3: says a sweep lost the lab's verdict, not that the axis does not apply", async () => {
    /*
     * A sweep that walks the limit figure past its stopping event gets a null
     * verdict back. That was reported with the message for a declined axis --
     * "this axis does not apply to the candidate's own inputs" -- printed
     * beside the nominal value it had just read off those very inputs.
     */
    const margin = await runMargin({
      candidate: { ...candidate, title: "Short battery window" },
      inputs: {
        dynamics: {
          ...BATTERY,
          duration_s: 16000,
          limit: { figure: "runtime_s", op: "<=", value: 20000 },
        },
      },
      labs: dynLabs(),
    });
    const lost = margin.margins.filter((entry) => entry.noLine);
    expect(lost.length).toBeGreaterThan(0);
    for (const entry of lost) {
      expect(entry.noLine).not.toMatch(/does not apply to the candidate's own inputs/);
    }
  });

  it("F7: reads a downward axis as room underneath, not as room over", async () => {
    const margin = await runMargin({
      candidate,
      inputs: {
        dynamics: { ...THERMAL, limit: { figure: "peak_temperature_C", op: "<=", value: 81 } },
      },
      labs: dynLabs(),
    });
    const down = margin.margins.find((entry) => entry.direction === "down" && entry.flipFactor !== undefined);
    expect(down).toBeDefined();
    const text = describeMargin(margin);
    expect(text).toContain(`${Math.abs(down!.headroomPct ?? 0)}% under`);
    expect(text).not.toMatch(/-\d+(\.\d+)?% over/);
  });
});

describe("the gaps the second review found", () => {
  const MOTION_BREAKABLE = {
    kind: "motion",
    mass_kg: 2,
    initial_height_m: 20,
    initial_speed_m_s: 0,
    launch_angle_deg: 0,
    drag_coefficient: 0,
    area_m2: 0.01,
    fluid_density_kg_m3: 0,
    duration_s: 10,
    limit: { figure: "impact_speed_m_s", op: "<=", value: 20.5 },
  };

  it("R2-a: gives a motion candidate an honest no-lever reason instead of silence", async () => {
    /*
     * Attributing a dynamics-only break (the F1 fix) sent this case down the
     * attributed-subsystem path, where the five dynamics levers all belong to
     * other kinds. runRedesign answered with `error`, and analysis-agents only
     * prints a line when there are attempts or a noLever -- so the user was
     * told nothing at all. Before F1 they at least got a true sentence.
     */
    const labs = dynLabs();
    const baseline = await runVariations({
      candidate: { id: "m-1", title: "Dropped sensor pod", domain: "physics" },
      inputs: { dynamics: MOTION_BREAKABLE },
      labs,
    });
    expect(baseline.broke.length).toBeGreaterThan(0);

    const redesign = await runRedesign({
      candidate: { id: "m-1", title: "Dropped sensor pod", domain: "physics" },
      inputs: { dynamics: MOTION_BREAKABLE },
      baseline,
      labs,
    });
    expect(redesign.noLever).toBeDefined();
    expect(redesign.error).toBeUndefined();
    expect(redesign.attempts).toHaveLength(0);
    // Plain words about THIS kind, not a generic line about physics.
    expect(redesign.noLever?.why).toMatch(/motion|drop|release|demand/i);
    expect(describeRedesign(redesign)).toContain(redesign.noLever!.why);
  });

  it("R2-a: does not call a chain stalled when no step was ever tried", async () => {
    const labs = dynLabs();
    const baseline = await runVariations({
      candidate: { id: "m-2", title: "Dropped sensor pod", domain: "physics" },
      inputs: { dynamics: MOTION_BREAKABLE },
      labs,
    });
    const path = await runRedesignPath({
      candidate: { id: "m-2", title: "Dropped sensor pod", domain: "physics" },
      inputs: { dynamics: MOTION_BREAKABLE },
      baseline,
      labs,
    });
    expect(path.steps).toHaveLength(0);
    expect(path.noLever).toBeDefined();
    /*
     * "stalled" means tried and got nowhere, and nothing was tried here. The
     * field itself still reads "stalled" because its six-value replacement
     * would have to land in db.ts and analysis-agents.ts, which this change may
     * not touch; what is pinned here is everything a reader actually sees.
     */
    expect(path.attempted).toBe(false);
    expect(path.stalledAttempts ?? []).toHaveLength(0);
    expect(describeRedesignPath(path)).toMatch(/no chain of changes was attempted/i);
    expect(describeRedesignPath(path)).not.toMatch(/stalled/i);
    expect(describeRedesignPath(path)).toContain(path.noLever!.why);
  });

  it("R2-a: offers a motion proposal no thermal, spring or battery lever", async () => {
    /*
     * harden.ts already has the right mechanism for a part with no lever; it
     * was bypassed because leversFor(domain, "dynamics") returned all five
     * levers regardless of kind, so a projectile was offered more cooling, a
     * stiffer spring and a bigger cell, each recorded as a not-run attempt,
     * and the run concluded "no change was shown to help".
     */
    const leversForKind = leversFor as (
      domain?: string,
      subsystem?: string,
      inputs?: Record<string, unknown>
    ) => unknown[];
    expect(leversForKind("physics", "dynamics", { dynamics: MOTION_BREAKABLE })).toHaveLength(0);

    const labs = dynLabs();
    const baseline = await runVariations({
      candidate: { id: "m-3", title: "Dropped sensor pod", domain: "physics" },
      inputs: { dynamics: MOTION_BREAKABLE },
      labs,
    });
    expect(baseline.broke.length).toBeGreaterThan(0);
    const margin = await runMargin({
      candidate: { id: "m-3", title: "Dropped sensor pod", domain: "physics" },
      inputs: { dynamics: MOTION_BREAKABLE },
      labs,
    });
    const stressMix = await runStressMix({
      candidate: { id: "m-3", title: "Dropped sensor pod", domain: "physics" },
      inputs: { dynamics: MOTION_BREAKABLE },
      margin,
      labs,
    });
    const hardening = await runHarden({
      candidate: { id: "m-3", title: "Dropped sensor pod", domain: "physics" },
      inputs: { dynamics: MOTION_BREAKABLE },
      stressMix,
      margin,
      labs,
    });

    const named = hardening.subsystems.flatMap((entry) => entry.attempts.map((attempt) => attempt.variable));
    for (const variable of named) {
      expect(variable).not.toMatch(/conductance_W_per_K|heat_capacity_J_per_K|stiffness_N_per_m|damping_N_s_per_m|capacity_Ah/);
    }
    for (const entry of hardening.subsystems) {
      if (entry.attempts.length === 0) expect(entry.noLever).toBeDefined();
    }
    expect(describeHarden(hardening)).not.toMatch(/no change was shown to help/i);
  });

  it("R2-b: treats a figure the lab could not judge at a varied condition as unjudged", async () => {
    /*
     * The F2 fix read only the nominal reply. When a figure is reached at
     * nominal but a varied condition pushes it past its stopping event, the
     * delta was dropped and nothing took its place -- so the condition read as
     * holding and the figure appeared under "survived every condition tried".
     * Loud and wrong became quiet and wrong.
     */
    const windowed = {
      kind: "spring_mass_damper",
      mass_kg: 2,
      stiffness_N_per_m: 200,
      damping_N_s_per_m: 4,
      force_N: 10,
      initial_displacement_m: 0,
      duration_s: 5,
      limit: { figure: "settling_time_s", op: "<=", value: 4.5 },
    };
    /*
     * A lab that answers like the real one: settling time is reported only if
     * the band is reached inside the window, and with no settling time there
     * is nothing to judge the limit against.
     */
    const localWindowLab = (async (args: Record<string, unknown>) => {
      const m = Number(args.mass_kg);
      const k = Number(args.stiffness_N_per_m);
      const c = Number(args.damping_N_s_per_m);
      const duration = Number(args.duration_s);
      const wn = Math.sqrt(k / m);
      const zeta = c / (2 * Math.sqrt(k * m));
      const settle = Math.log(50) / (zeta * wn);
      const reached = settle <= duration;
      return {
        figures: {
          peak_displacement_m: (Number(args.force_N) / k) * (1 + Math.exp(-Math.PI * zeta / Math.sqrt(1 - zeta ** 2))),
          final_displacement_m: Number(args.force_N) / k,
          settling_time_s: reached ? settle : null,
          natural_frequency_hz: wn / (2 * Math.PI),
          damping_ratio: zeta,
        },
        verdict: reached ? (settle <= 4.5 ? "meets" : "fails") : null,
        verdict_reason: reached
          ? `settling time ${settle.toFixed(3)} s against 4.5 s`
          : `Limit target 'settling_time_s' was not reached within ${duration} s, so no verdict can be determined.`,
      };
    }) as unknown as NonNullable<VariationLabs["runDynamics"]>;

    const report = await runVariations({
      candidate: { id: "s-1", title: "Instrument mount", domain: "physics" },
      inputs: { dynamics: windowed },
      labs: dynLabs({ runDynamics: localWindowLab }),
    });

    // Nominal settles inside the window, so there is a real figure to lose.
    expect(report.baseline.settling_time_s).toBeDefined();

    const lighterDamping = report.outcomes.find((outcome) => outcome.condition.key === "dynamics-damping-70");
    expect(lighterDamping).toBeDefined();
    // Never a pass: not in survived, and the outcome says what happened.
    expect(report.survived).not.toContain("settling time");
    expect(lighterDamping!.note ?? "").toMatch(/settling time/i);
    expect(lighterDamping!.note ?? "").toMatch(/no verdict|not reached|could not/i);
    // And never silently a number.
    for (const delta of lighterDamping!.deltas) expect(delta.key).not.toBe("settling_time_s");
    expect(lighterDamping!.measured.settling_time_s).toBeUndefined();
    expect(describeVariation(report)).not.toMatch(/Survived every condition tried:[^\n]*settling time/);
  });

  it("R2-c: offers no axis and no condition for an input that is zero", async () => {
    /*
     * A multiplier cannot move zero. The lab accepts internal_resistance_ohm
     * 0, initial_speed_m_s 0 and damping 0, so the sweep spent real lab calls
     * re-measuring an unchanged design and reported "still meets at 4x", and
     * the variation engine reported a cold-resistance condition as held on a
     * pack that has no internal resistance to raise.
     */
    const zeroR = { ...BATTERY, internal_resistance_ohm: 0 };
    expect(Number(BATTERY.internal_resistance_ohm)).toBe(0); // the repo's own fixture

    const axes = axesFor("physics", { dynamics: zeroR }) as MarginAxis[];
    expect(axes.map((axis) => axis.variable)).not.toContain("dynamics.internal_resistance_ohm");
    // The axes that can move are still offered.
    expect(axes.length).toBeGreaterThan(0);

    const report = await runVariations({
      candidate: { id: "b-0", title: "Pack with ideal cells", domain: "physics" },
      inputs: { dynamics: zeroR },
      labs: dynLabs(),
    });
    expect(report.outcomes.map((outcome) => outcome.condition.key)).not.toContain("dynamics-resistance-cold");
  });
});

describe("the lab's verdict decides, whichever end of the comparison is missing", () => {
  /*
   * An exhaustive table rather than another instance.
   *
   * Two rounds of review found the same defect twice, in mirror image: a
   * figure the lab could not produce at one end of the comparison had its
   * delta dropped, and whatever the lab actually said about that condition was
   * lost with it. I fixed the half in front of me each time. The rule the code
   * needs is not "handle the varied-side null" but:
   *
   *   a comparison needs two numbers; a VERDICT needs neither.
   *
   * So the limit figure is judged by the lab at every condition where the lab
   * gave a verdict, whether or not a percentage can be worked out, and only a
   * genuinely absent verdict is unjudged. This table walks nominal
   * {reached, unreached} x varied {holds, fails, no verdict} for all four
   * kinds and both operators, and asserts the report's headline, its `broke`
   * list and its `survived` list against the lab's own answer every time.
   */

  type Shape = "reached" | "unreached";
  type Varied = "meets" | "fails" | "null";

  /*
   * A lab that reports a figure only when the run reaches it, like the real
   * one, and whose verdict follows the figure: no figure, no verdict.
   */
  const tableLab = (nominalShape: Shape, variedState: Varied) => {
    let call = 0;
    return (async (args: Record<string, unknown>) => {
      const first = call === 0;
      call += 1;
      const shape: Shape | Varied = first ? nominalShape : variedState;
      const reached = first ? nominalShape === "reached" : variedState !== "null";
      const kind = String(args.kind);
      const limit = args.limit as { figure: string } | undefined;
      const figures: Record<string, number | null> = {};
      for (const figure of FIGURES_BY_KIND[kind]) figures[figure] = reached ? 1 : null;
      if (limit) figures[limit.figure] = reached ? 1 : null;
      const verdict = !reached ? null : first ? "meets" : shape === "fails" ? "fails" : "meets";
      return {
        figures,
        verdict,
        verdict_reason: reached
          ? `the lab judged this run: ${verdict}`
          : `Limit target was not reached within ${String(args.duration_s)} s, so no verdict can be determined.`,
      };
    }) as unknown as NonNullable<VariationLabs["runDynamics"]>;
  };

  const FIGURES_BY_KIND: Record<string, string[]> = {
    motion: ["flight_time_s", "range_m", "max_height_m", "impact_speed_m_s"],
    spring_mass_damper: [
      "peak_displacement_m",
      "final_displacement_m",
      "settling_time_s",
      "natural_frequency_hz",
      "damping_ratio",
    ],
    lumped_thermal: ["peak_temperature_C", "final_temperature_C", "time_constant_s"],
    battery_discharge: ["runtime_s", "energy_delivered_Wh", "final_voltage_V"],
  };

  const BLOCKS: Record<string, Record<string, unknown>> = {
    motion: { ...MOTION },
    spring_mass_damper: { ...SPRING },
    lumped_thermal: { ...THERMAL },
    battery_discharge: { ...BATTERY },
  };

  const LIMIT_FIGURE: Record<string, string> = {
    motion: "impact_speed_m_s",
    spring_mass_damper: "peak_displacement_m",
    lumped_thermal: "peak_temperature_C",
    battery_discharge: "runtime_s",
  };

  const LIMIT_LABEL: Record<string, string> = {
    motion: "impact speed",
    spring_mass_damper: "peak displacement",
    lumped_thermal: "peak temperature",
    battery_discharge: "runtime",
  };

  const kinds = Object.keys(BLOCKS);
  const shapes: Shape[] = ["reached", "unreached"];
  const varieds: Varied[] = ["meets", "fails", "null"];
  const ops: ("<=" | ">=")[] = ["<=", ">="];

  for (const kind of kinds) {
    for (const op of ops) {
      for (const nominal of shapes) {
        for (const varied of varieds) {
          const title = `${kind} ${op} — nominal ${nominal}, varied ${varied}`;
          it(title, async () => {
            const block = {
              ...BLOCKS[kind],
              limit: { figure: LIMIT_FIGURE[kind], op, value: 1 },
            };
            const report = await runVariations({
              candidate: { id: `t-${kind}`, title: `Table ${kind}`, domain: "physics" },
              inputs: { dynamics: block },
              labs: dynLabs({ runDynamics: tableLab(nominal, varied) }),
            });
            const label = LIMIT_LABEL[kind];
            expect(report.outcomes.length).toBeGreaterThan(0);

            const brokeLabels = report.broke.map((entry) => entry.label);
            const text = describeVariation(report);

            if (varied === "fails") {
              /*
               * The lab said fails. That is a break whether or not the nominal
               * run produced a figure to compare it against -- and it has to
               * reach `broke`, because that list is the only thing that makes
               * the repair engine run at all.
               */
              expect(brokeLabels).toContain(label);
              for (const entry of report.broke) {
                if (entry.label === label) expect(entry.subsystem).toBe("dynamics");
              }
              expect(report.survived).not.toContain(label);
              expect(report.outcomes.some((outcome) => outcome.verdict === "breaks")).toBe(true);
              expect(text).not.toMatch(new RegExp(`Survived every condition tried:[^\\n]*${label}`));
            } else if (varied === "null") {
              // No verdict at the varied point: unjudged, never a break, never a pass.
              expect(brokeLabels).not.toContain(label);
              expect(report.survived).not.toContain(label);
              const unjudgedSomewhere = report.outcomes.some((outcome) =>
                (outcome.unjudged ?? []).some((entry) => entry.startsWith(label))
              );
              expect(unjudgedSomewhere).toBe(true);
              expect(text).not.toMatch(new RegExp(`Survived every condition tried:[^\\n]*${label}`));
            } else {
              // The lab judged every condition and called them all meets.
              expect(brokeLabels).not.toContain(label);
              expect(report.outcomes.some((outcome) => outcome.verdict === "breaks")).toBe(false);
            }

            // Whatever happened, no figure is ever invented as a zero.
            for (const outcome of report.outcomes) {
              for (const delta of outcome.deltas) {
                expect(Number.isFinite(delta.baseline)).toBe(true);
                expect(Number.isFinite(delta.varied)).toBe(true);
              }
            }
            // And a run the lab never judged is never described as surviving.
            if (nominal === "unreached" && varied === "null") {
              expect(report.survived).not.toContain(label);
            }
          });
        }
      }
    }
  }

  it("names an unreached nominal figure without claiming nothing judges it", async () => {
    /*
     * The notModelled line said "Nothing below judges it either way", which is
     * false as soon as a varied condition reaches the figure and the lab rules
     * on it.
     */
    const report = await runVariations({
      candidate: { id: "t-note", title: "Short window", domain: "physics" },
      inputs: { dynamics: { ...BATTERY, limit: { figure: "runtime_s", op: ">=", value: 1 } } },
      labs: dynLabs({ runDynamics: tableLab("unreached", "fails") }),
    });
    const entry = report.notModelled.find((item) => item.key === "unreached-runtime_s");
    expect(entry).toBeDefined();
    expect(entry!.why).not.toMatch(/nothing below judges it either way/i);
    expect(report.broke.map((item) => item.label)).toContain("runtime");
  });
});

describe("the gaps the third review found", () => {
  it("F-B: gives a dynamics reason when every axis for the limit is zero in the proposal", async () => {
    /*
     * The zero-drop is right -- a multiplier cannot move zero -- but emptying
     * the axis list dropped the report into the domain's generic sentence,
     * which is the very line this milestone was written to stop printing at a
     * candidate that ran a trajectory integration.
     */
    const grounded = {
      ...MOTION,
      initial_height_m: 0,
      initial_speed_m_s: 0,
      limit: { figure: "flight_time_s", op: "<=", value: 2.5 },
    };
    expect(axesFor("physics", { dynamics: grounded })).toHaveLength(0);

    const margin = await runMargin({
      candidate: { id: "g-1", title: "Ball released at ground level", domain: "physics" },
      inputs: { dynamics: grounded },
      labs: dynLabs(),
    });
    expect(margin.noAxes?.why).toBeDefined();
    expect(margin.noAxes!.why).not.toMatch(/units check/i);
    expect(margin.noAxes!.why).toMatch(/zero|motion|nothing to multiply/i);
    expect(describeMargin(margin)).not.toMatch(/units check/i);

    const stressMix = await runStressMix({
      candidate: { id: "g-1", title: "Ball released at ground level", domain: "physics" },
      inputs: { dynamics: grounded },
      margin,
      labs: dynLabs(),
    });
    expect(stressMix.noAxes?.why ?? "").not.toMatch(/units check/i);
  });

  it("F-C: does not tell an engineering candidate with beam levers that the domain has none", async () => {
    /*
     * The beam is deliberately strong enough to hold under every condition, so
     * the only corner that breaks is the dynamics one and harden's
     * whole-report no-lever branch is the one that fires. Before the kind
     * filter it could not fire for dynamics at all, because the lever list was
     * never empty; afterwards it fires and claims the engineering domain has
     * no design variable, which the beam's four levers disprove.
     */
    const inputs = {
      // Nominal must MEET its limit, or no corner can break: a design the lab
      // already calls a failure has no flip left to find.
      beam: { span_m: 2, width_m: 0.08, height_m: 0.25, load_N_per_m: 17000, yield_strength_Pa: 250e6 },
      dynamics: { ...MOTION, limit: { figure: "impact_speed_m_s", op: "<=", value: 20.5 } },
    };
    const labs = dynLabs({ runBeamBending: beamLab() });
    const baseline = await runVariations({
      candidate: ENG_MOTION,
      inputs,
      labs,
    });
    const margin = await runMargin({ candidate: ENG_MOTION, inputs, labs });
    const stressMix = await runStressMix({ candidate: ENG_MOTION, inputs, margin, labs });
    const hardening = await runHarden({ candidate: ENG_MOTION, inputs, stressMix, margin, labs });

    // The beam has four levers, so "this domain has none" is false.
    expect(leversFor("engineering", "beam", inputs).length).toBeGreaterThan(0);
    /*
     * "no-lever" is the right state -- nothing can be tried for the part that
     * broke -- so what matters is the sentence, which claimed the whole domain
     * had no design variable while the beam beside it had four.
     */
    expect(hardening.stoppedBecause).toBe("no-lever");
    expect(hardening.noLever?.why ?? "").not.toMatch(/domain has no design variable/i);
    expect(hardening.noLever!.why).toMatch(/other parts of this candidate do have levers/i);
    expect(describeHarden(hardening)).not.toMatch(/this domain has no design variable/i);
    // What it must say instead: which part had nothing to move.
    expect(describeHarden(hardening)).toMatch(/dropped|release|demand|time-domain/i);
    const dynamicsEntry = hardening.subsystems.find((entry) => entry.subsystem === "dynamics");
    if (dynamicsEntry) expect(dynamicsEntry.noLever?.why ?? "").toMatch(/dropped|motion|release|demand|time-domain/i);
    void baseline;
  });

  it("F-D: keeps the motion no-lever reason alongside a kept beam repair", async () => {
    const inputs = {
      beam: { span_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 17000, yield_strength_Pa: 250e6 },
      dynamics: { ...MOTION, limit: { figure: "impact_speed_m_s", op: "<=", value: 19 } },
    };
    const labs = dynLabs({ runBeamBending: beamLab() });
    const baseline = await runVariations({ candidate: ENG_MOTION, inputs, labs });
    expect(baseline.broke.map((entry) => entry.subsystem).sort()).toEqual(["beam", "dynamics"]);

    const redesign = await runRedesign({ candidate: ENG_MOTION, inputs, baseline, labs });
    // The beam is repairable, so a repair is kept ...
    expect(redesign.kept?.subsystem).toBe("beam");
    // ... and the part that cannot be repaired is still named, with its reason.
    expect(redesign.unrepairable ?? []).not.toHaveLength(0);
    expect(redesign.unrepairable!.map((entry: { subsystem?: string }) => entry.subsystem)).toContain("dynamics");
    expect(redesign.unrepairable!.map((entry: { why: string }) => entry.why).join(" ")).toMatch(/dropped|release|demand/i);
    expect(describeRedesign(redesign)).toMatch(/dropped|release|demand/i);
  });

  it("F-E: keeps an unjudged figure out of survived when another subsystem qualifies the labels", async () => {
    /*
     * The qualification branch the previous commit called load-bearing had no
     * test: R2-b used a dynamics-only candidate, where `qualify` is false and
     * the branch never runs.
     */
    const windowed = {
      kind: "spring_mass_damper",
      mass_kg: 2,
      stiffness_N_per_m: 200,
      damping_N_s_per_m: 4,
      force_N: 10,
      initial_displacement_m: 0,
      duration_s: 5,
      limit: { figure: "settling_time_s", op: "<=", value: 4.5 },
    };
    const inputs = {
      beam: { span_m: 2, width_m: 0.05, height_m: 0.13, load_N_per_m: 17000, yield_strength_Pa: 250e6 },
      dynamics: windowed,
    };
    const report = await runVariations({
      candidate: { id: "q-1", title: "Instrumented bracket", domain: "engineering" },
      inputs,
      labs: dynLabs({ runBeamBending: beamLab(), runDynamics: windowLab() }),
    });
    // Two subsystems, so every label is qualified.
    expect(report.outcomes.some((outcome) => outcome.deltas.some((delta) => /\(/.test(delta.label)))).toBe(true);
    const settling = report.survived.filter((label) => label.startsWith("settling time"));
    expect(settling).toEqual([]);
    expect(describeVariation(report)).not.toMatch(/Survived every condition tried:[^\n]*settling time/);
  });

  it("F-F: states the dynamics reason when the proposal sets no limit", () => {
    const noLimit = { ...THERMAL };
    delete (noLimit as Record<string, unknown>).limit;
    const why = dynamicsNoLine({ dynamics: noLimit });
    expect(why).toBeDefined();
    expect(why!).toMatch(/no limit/i);
    expect(why!).not.toMatch(/units check/i);
  });
});

describe("one answer to 'did the lab rule on this?', shared by every caller", () => {
  /*
   * Four review rounds found the same defect four times: a figure nobody
   * judged read as a pass. Each round I fixed the site in front of me --
   * variation's nominal side, then its varied side, then its unreached-nominal
   * case -- and the round after found the identical comparison somewhere else.
   * Round four found it in the one place that decides whether a repair worked:
   * a bigger cell pushed the runtime past the simulated window, the lab
   * stopped ruling on it, and `fixed` is computed as "broken minus still
   * broken", so nobody-judged-it counted as fixed and the repair was KEPT.
   *
   * The rule belongs in one function, and every caller asks it rather than
   * comparing verdicts itself.
   */

  const windowedPack = (capacityAh: number, durationS: number) => ({
    kind: "battery_discharge",
    capacity_Ah: capacityAh,
    nominal_voltage_V: 12,
    internal_resistance_ohm: 0.01,
    load_W: 24,
    cutoff_voltage_V: 10.8,
    duration_s: durationS,
    limit: { figure: "runtime_s", op: ">=", value: 14400 },
  });

  /** A pack lab with the real closed form, so the window really does bite. */
  const packLab = () =>
    (async (args: Record<string, unknown>) => {
      const capacity = Number(args.capacity_Ah);
      const voltage = Number(args.nominal_voltage_V);
      const load = Number(args.load_W);
      const duration = Number(args.duration_s);
      const runtime = (capacity * voltage * 0.9 * 3600) / load;
      const reached = runtime <= duration;
      const limit = args.limit as { value: number } | undefined;
      return {
        figures: {
          runtime_s: reached ? runtime : null,
          energy_delivered_Wh: (Math.min(runtime, duration) * load) / 3600,
          final_voltage_V: reached ? 10.8 : 11.4,
        },
        verdict: reached ? (runtime >= (limit?.value ?? 0) ? "meets" : "fails") : null,
        verdict_reason: reached
          ? `runtime_s = ${runtime.toFixed(2)} against the stated limit`
          : `Limit target 'runtime_s' was not reached within ${duration} s, so no verdict can be determined.`,
      };
    }) as unknown as NonNullable<VariationLabs["runDynamics"]>;

  it("G1: does not keep a repair whose figure stopped being judged", async () => {
    /*
     * 10 Ah at 24 W runs 13500 s, inside a 13800 s window, and fails a 14400 s
     * floor -- a real break. 20% more capacity runs 16200 s, outside the
     * window, so the lab rules on nothing. That is the break still open, not
     * the break repaired.
     */
    const inputs = { dynamics: windowedPack(10, 13800) };
    const labs = dynLabs({ runDynamics: packLab() });
    const candidateP = { id: "p-1", title: "Sensor pack", domain: "physics" as const };

    const baseline = await runVariations({ candidate: candidateP, inputs, labs });
    expect(baseline.broke.map((entry) => entry.label)).toContain("runtime");

    const redesign = await runRedesign({ candidate: candidateP, inputs, baseline, labs });
    const bigger = redesign.attempts.find((attempt) => attempt.lever === "bigger-cell");
    expect(bigger).toBeDefined();
    expect(bigger!.fixed).not.toContain("runtime");
    expect(bigger!.verdict).toBe("rejected");
    expect(bigger!.note ?? "").toMatch(/no verdict|unjudged|could not judge|stopped ruling/i);
    expect(redesign.kept).toBeUndefined();
    expect(describeRedesign(redesign)).not.toMatch(/fixing runtime/);
    expect(describeRedesign(redesign)).not.toMatch(/breaking conditions 1 → 0/);
  });

  it("G1: does not call a chain saved when the figure went unjudged", async () => {
    const inputs = { dynamics: windowedPack(10, 13800) };
    const labs = dynLabs({ runDynamics: packLab() });
    const candidateP = { id: "p-2", title: "Sensor pack", domain: "physics" as const };
    const baseline = await runVariations({ candidate: candidateP, inputs, labs });
    const path = await runRedesignPath({ candidate: candidateP, inputs, baseline, labs });
    expect(path.saved ?? false).toBe(false);
    expect(describeRedesignPath(path)).not.toMatch(/to none/i);
  });

  /*
   * The helper's own table: every state a label can be in, named once.
   */
  const outcome = (over: Partial<VariationOutcome>): VariationOutcome => ({
    condition: { key: "c", label: "a condition", kind: "load", basis: "because" },
    measured: {},
    deltas: [],
    verdict: "holds",
    ...over,
  });
  const reportWith = (outcomes: VariationOutcome[]): VariationReport => ({
    candidateId: "r",
    candidateTitle: "r",
    domain: "physics",
    baseline: {},
    outcomes,
    notModelled: [],
    survived: [],
    broke: [],
  });
  const delta = (over: Partial<Delta> = {}): Delta => ({
    key: "runtime_s",
    label: "runtime",
    baseline: 1,
    varied: 1,
    changePct: 0,
    broke: false,
    standard: "the lab's own line",
    ...over,
  });

  const cases: { name: string; outcomes: VariationOutcome[]; expected: string }[] = [
    { name: "never mentioned at all", outcomes: [outcome({})], expected: "not-measured" },
    { name: "compared and held", outcomes: [outcome({ deltas: [delta()] })], expected: "held" },
    { name: "compared and broke", outcomes: [outcome({ deltas: [delta({ broke: true })] })], expected: "broke" },
    {
      name: "no pass/fail line at all",
      outcomes: [outcome({ deltas: [delta({ broke: null })] })],
      expected: "no-line",
    },
    { name: "failed without a figure", outcomes: [outcome({ brokeWithoutFigure: ["runtime"] })], expected: "broke" },
    { name: "held without a figure", outcomes: [outcome({ heldWithoutFigure: ["runtime"] })], expected: "held" },
    { name: "unjudged", outcomes: [outcome({ unjudged: ["runtime"] })], expected: "unjudged" },
    {
      name: "held at one condition, unjudged at another",
      outcomes: [outcome({ deltas: [delta()] }), outcome({ unjudged: ["runtime"] })],
      expected: "unjudged",
    },
    {
      name: "broke at one condition, unjudged at another",
      outcomes: [outcome({ deltas: [delta({ broke: true })] }), outcome({ unjudged: ["runtime"] })],
      expected: "broke",
    },
    {
      name: "held without a figure at one, broke without one at another",
      outcomes: [outcome({ heldWithoutFigure: ["runtime"] }), outcome({ brokeWithoutFigure: ["runtime"] })],
      expected: "broke",
    },
  ];

  for (const entry of cases) {
    it(`helper: ${entry.name} -> ${entry.expected}`, () => {
      expect(labRulingFor(reportWith(entry.outcomes), "runtime")).toBe(entry.expected);
    });
  }

  it("helper: a break outranks silence, and silence is never a pass", () => {
    // The ordering that matters: nothing may be reported as settled while any
    // condition left it unjudged.
    expect(labRulingFor(reportWith([outcome({ unjudged: ["runtime"] })]), "runtime")).not.toBe("held");
    expect(labRulingFor(reportWith([outcome({})]), "runtime")).not.toBe("held");
  });
});

describe("the gaps the fourth review found", () => {
  const draggyDrop = (limitValue: number) => ({
    kind: "motion",
    mass_kg: 0.02,
    initial_height_m: 100,
    initial_speed_m_s: 0,
    launch_angle_deg: 0,
    drag_coefficient: 1.1,
    area_m2: 0.03,
    fluid_density_kg_m3: 1.225,
    /*
     * 31.5 s is between the two landing times the real lab gives for this
     * body: 32.32 s at 0.02 kg and 30.84 s at 10% heavier. So the nominal run
     * is still in the air when the window closes and the heavier one is
     * already down, which is the asymmetry this pair of tests needs.
     */
    duration_s: 31.5,
    limit: { figure: "impact_speed_m_s", op: "<=", value: limitValue },
  });

  /*
   * A lab that lands only when the body is heavy enough to reach the ground
   * inside the window, like the real one.
   */
  const dropLab = () =>
    (async (args: Record<string, unknown>) => {
      const mass = Number(args.mass_kg);
      const height = Number(args.initial_height_m);
      const duration = Number(args.duration_s);
      const terminal = Math.sqrt((2 * mass * 9.81) / (Number(args.fluid_density_kg_m3) * Number(args.drag_coefficient) * Number(args.area_m2)));
      const fall = height / terminal + terminal / 9.81;
      const landed = fall <= duration;
      const limit = args.limit as { value: number } | undefined;
      return {
        figures: {
          flight_time_s: landed ? fall : null,
          range_m: landed ? 0 : null,
          max_height_m: height,
          impact_speed_m_s: landed ? terminal : null,
        },
        verdict: landed ? (terminal <= (limit?.value ?? 0) ? "meets" : "fails") : null,
        verdict_reason: landed
          ? `impact_speed_m_s = ${terminal.toFixed(3)} against the stated limit`
          : `Limit target 'impact_speed_m_s' was not reached within ${duration} s, so no verdict can be determined.`,
      };
    }) as unknown as NonNullable<VariationLabs["runDynamics"]>;

  /*
   * These two drive the real Python lab: the case only exists because the real
   * integrator lands a slightly heavier body inside a window the nominal one
   * overshoots, and a closed form of my own would be a different model.
   */
  it("G2: does not say the lab gave no value for figures it printed at that very condition", async () => {
    const report = await runVariations({
      candidate: { id: "d-1", title: "Dropped float", domain: "physics" },
      inputs: { dynamics: draggyDrop(3.4) },
      labs: realVariationLabs,
    });
    const landed = report.outcomes.find((entry) => entry.measured.impact_speed_m_s !== undefined);
    expect(landed).toBeDefined();
    const note = landed!.note ?? "";
    // The figures are right there in `measured` for this outcome.
    expect(landed!.measured.flight_time_s).toBeDefined();
    expect(note).not.toMatch(/gave no value[^.]*flight time/i);
    // And the limit figure's verdict is not evidence about other figures.
    expect(note).not.toMatch(/meets limit|fails limit/);
    if (note) expect(note).toMatch(/nominal run|no baseline|nothing to compare/i);
  });

  it("G2: never carries two contradictory sentences about the same run", async () => {
    const report = await runVariations({
      candidate: { id: "d-2", title: "Dropped float", domain: "physics" },
      inputs: { dynamics: draggyDrop(3.2) },
      labs: realVariationLabs,
    });
    for (const entry of report.outcomes) {
      const note = entry.note ?? "";
      if (note.includes("called this run a failure")) {
        expect(note).not.toMatch(/gave no value, and so no verdict/i);
      }
    }
  });

  it("G3: says a figure was judged and held even when nothing could be compared", async () => {
    /*
     * The nominal run never reached runtime, the lab said "meets" at every
     * varied condition, and the report mentioned it nowhere -- so a reader
     * could not tell "judged and met" from "never judged", which is exactly
     * what the notModelled line promises it can.
     */
    const report = await runVariations({
      candidate: { id: "g3", title: "Long-lived pack", domain: "physics" },
      inputs: {
        dynamics: {
          kind: "battery_discharge",
          capacity_Ah: 10,
          nominal_voltage_V: 12,
          internal_resistance_ohm: 0.01,
          load_W: 24,
          cutoff_voltage_V: 10.8,
          duration_s: 13000,
          limit: { figure: "runtime_s", op: "<=", value: 20000 },
        },
      },
      labs: dynLabs({
        runDynamics: (async (args: Record<string, unknown>) => {
          const runtime = (Number(args.capacity_Ah) * 12 * 0.9 * 3600) / Number(args.load_W);
          const reached = runtime <= Number(args.duration_s);
          return {
            figures: {
              runtime_s: reached ? runtime : null,
              energy_delivered_Wh: 100,
              final_voltage_V: 11.4,
            },
            verdict: reached ? "meets" : runtime <= 20000 ? "meets" : "fails",
            verdict_reason: "the lab ruled on this run",
          };
        }) as unknown as NonNullable<VariationLabs["runDynamics"]>,
      }),
    });
    const heldSomewhere = report.outcomes.some((entry) => (entry.heldWithoutFigure ?? []).includes("runtime"));
    expect(heldSomewhere).toBe(true);
    const text = describeVariation(report);
    expect(text).toMatch(/runtime/);
    expect(text).toMatch(/judged|held|met/i);
    expect(report.broke.map((entry) => entry.label)).not.toContain("runtime");
  });

  it("G4: gives the dynamics reason when an axis field is absent, not only when it is zero", () => {
    /*
     * axesFor drops a field that is absent as well as one that is zero, but
     * the reason only counted zeros, so a mix of the two fell through to the
     * domain's units-check sentence.
     */
    const partial = {
      kind: "motion",
      mass_kg: 1,
      initial_height_m: 0, // zero: a multiplier cannot move it
      launch_angle_deg: 0,
      drag_coefficient: 0,
      area_m2: 0.01,
      fluid_density_kg_m3: 0,
      duration_s: 10,
      // initial_speed_m_s is absent entirely: the other axis for this figure.
      limit: { figure: "impact_speed_m_s", op: "<=", value: 20.5 },
    };
    expect(axesFor("physics", { dynamics: partial })).toHaveLength(0);
    const why = dynamicsNoLine({ dynamics: partial });
    expect(why).toBeDefined();
    expect(why!).not.toMatch(/units check/i);
    expect(why!).toMatch(/zero|absent|not stated|nothing to multiply/i);
  });

  it("G5: qualifies a figure-less break with its subsystem when another part is measured", async () => {
    /*
     * The unjudged labels are qualified alongside the deltas; its
     * brokeWithoutFigure twin was not, and nothing caught that.
     */
    const inputs = {
      beam: { span_m: 2, width_m: 0.05, height_m: 0.13, load_N_per_m: 17000, yield_strength_Pa: 250e6 },
      dynamics: {
        kind: "battery_discharge",
        capacity_Ah: 10,
        nominal_voltage_V: 12,
        internal_resistance_ohm: 0.01,
        load_W: 24,
        cutoff_voltage_V: 10.8,
        duration_s: 13800,
        limit: { figure: "runtime_s", op: ">=", value: 14400 },
      },
    };
    const report = await runVariations({
      candidate: { id: "q-2", title: "Instrumented pack", domain: "engineering" },
      inputs,
      labs: dynLabs({
        runBeamBending: beamLab(),
        runDynamics: (async (args: Record<string, unknown>) => {
          const runtime = (Number(args.capacity_Ah) * 12 * 0.9 * 3600) / Number(args.load_W);
          const reached = runtime <= Number(args.duration_s);
          return {
            figures: { runtime_s: reached ? runtime : null, energy_delivered_Wh: 90, final_voltage_V: 11 },
            verdict: reached ? (runtime >= 14400 ? "meets" : "fails") : null,
            verdict_reason: "the lab ruled on this run",
          };
        }) as unknown as NonNullable<VariationLabs["runDynamics"]>,
      }),
    });
    const figureLess = report.outcomes.flatMap((entry) => entry.brokeWithoutFigure ?? []);
    expect(figureLess.length).toBeGreaterThan(0);
    for (const label of figureLess) expect(label).toMatch(/\(dynamics \(battery_discharge\)\)$/);
    for (const entry of report.broke) {
      if (entry.label.startsWith("runtime")) expect(entry.subsystem).toBe("dynamics");
    }
  });

  it("G1: a corner the lab could not judge is skipped, never counted as held", async () => {
    /*
     * harden holds no variation report, so it has no figure comparison of its
     * own: its equivalent decision -- what an unreadable verdict at a corner
     * means -- already routes through verdictReaderFor's noLine, and
     * stress-mix reports such a corner as skipped. Pinned here rather than
     * asserted, because "held" is the default a rank comparison would give.
     */
    const inputs = {
      dynamics: {
        kind: "battery_discharge",
        capacity_Ah: 10,
        nominal_voltage_V: 12,
        internal_resistance_ohm: 0.01,
        load_W: 24,
        cutoff_voltage_V: 10.8,
        duration_s: 13800,
        limit: { figure: "runtime_s", op: ">=", value: 14400 },
      },
    };
    /** Judged at nominal, silent as soon as anything moves. */
    const fickle = (async (args: Record<string, unknown>) => {
      const moved =
        Number(args.capacity_Ah) !== 10 ||
        Number(args.load_W) !== 24 ||
        Number(args.internal_resistance_ohm) !== 0.01 ||
        Number(args.nominal_voltage_V) !== 12 ||
        Number(args.cutoff_voltage_V) !== 10.8;
      const runtime = (Number(args.capacity_Ah) * 12 * 0.9 * 3600) / Number(args.load_W);
      return {
        figures: { runtime_s: moved ? null : runtime, energy_delivered_Wh: 90, final_voltage_V: 11 },
        verdict: moved ? null : "meets",
        verdict_reason: moved ? "the stopping event was not reached in the window" : "judged at nominal",
      };
    }) as unknown as NonNullable<VariationLabs["runDynamics"]>;
    const labs = dynLabs({ runDynamics: fickle });
    const candidateP = { id: "fk", title: "Fickle pack", domain: "physics" as const };

    const margin = await runMargin({ candidate: candidateP, inputs, labs });
    const stressMix = await runStressMix({ candidate: candidateP, inputs, margin, labs });
    for (const entry of stressMix.subsystems) {
      // Not judged is not held: it is either absent or explicitly skipped.
      if (entry.corner) expect(entry.corner.held).not.toBe(true);
    }
    const hardening = await runHarden({ candidate: candidateP, inputs, stressMix, margin, labs });
    for (const entry of hardening.subsystems) {
      for (const attempt of entry.attempts) expect(attempt.verdict).not.toBe("kept");
    }
  });

  it("G5: prefers the dynamics reason over the domain's when both exist", () => {
    /*
     * The fallback order was unobservable through the pipeline, so it is
     * pinned directly: the kind in front of us beats a standing domain line.
     */
    const why = dynamicsNoLeverWhyFor({
      dynamics: { kind: "motion", mass_kg: 1, initial_height_m: 10, duration_s: 5 },
    });
    expect(why).toBeDefined();
    expect(why!).toMatch(/dropped|release|demand/i);
  });
});

describe("the gaps the fifth review found", () => {
  /*
   * Round five found the same defect a fifth time, in the one place the
   * label-level helper cannot see: a CONDITION nobody judged.
   *
   * `labRulingFor` answers a question about a label. The keep decision rests on
   * a count of conditions, and `measureAt` had no word for "this condition was
   * not judged" -- the outcome verdict fell through to "holds" -- so a bigger
   * cell that pushed one condition's runtime past the simulated window was
   * counted as a condition that stopped breaking, and the change was KEPT.
   *
   * The round-four test passed for the wrong reason: its fake manufactures
   * TOTAL silence, where the label's own ruling becomes `unjudged` and the gate
   * fires. The real lab with realistic numbers produces PARTIAL silence -- the
   * load condition stays judged, because a lever's x1.2 cannot outrun the load
   * condition's x1.25 -- so the label still reads `broke` and only the count
   * decides. These tests use the real lab's own numbers.
   */

  /*
   * A pack whose window is tighter than its own runtime, measured on the real
   * Python lab (verified by hand before this test was written):
   *
   *   capacity 9 Ah  (the "10% less capacity" condition)  -> 13725.5 s, fails
   *   capacity 10 Ah (nominal)                            -> no value, no verdict
   *   capacity 12 Ah (after the bigger-cell lever)         -> no value, no verdict
   *   capacity 10.8 Ah (10% less, after the lever)         -> no value, NO VERDICT
   *   load 30 W at 12 Ah (25% heavier, after the lever)    -> 14610.7 s, fails
   *
   * So after the lever one broken condition is still judged and still fails,
   * and the other has gone silent. That is the shape the fake cannot make.
   */
  const PACK = {
    kind: "battery_discharge",
    capacity_Ah: 10,
    nominal_voltage_V: 12,
    internal_resistance_ohm: 0.01,
    load_W: 24,
    cutoff_voltage_V: 10.8,
    duration_s: 15000,
    limit: { figure: "runtime_s", op: ">=", value: 16000 },
  };
  const pack = { id: "pack-5", title: "Field pack", domain: "physics" as const };

  it("G-A: a condition whose limit figure got no verdict is not recorded as holding", async () => {
    const inputs = { dynamics: { ...PACK, capacity_Ah: 12 } };
    const report = await runVariations({ candidate: pack, inputs, labs: realVariationLabs });
    const silent = report.outcomes.filter((outcome) => (outcome.unjudged ?? []).includes("runtime"));
    expect(silent.length).toBeGreaterThan(0);
    for (const outcome of silent) {
      expect(conditionRulingFor(outcome)).toBe("unjudged");
      expect(outcome.verdict).not.toBe("holds");
    }
    const text = describeVariation(report);
    for (const outcome of silent) {
      expect(text).not.toContain(`${outcome.condition.label} — holds.`);
    }
  }, 300_000);

  it("G-A: a bigger cell that silences one breaking condition is not KEPT, on the real lab", async () => {
    const inputs = { dynamics: PACK };
    const baseline = await runVariations({ candidate: pack, inputs, labs: realVariationLabs });
    // Two conditions break before the lever, both by the lab's own verdict.
    const brokeBefore = baseline.outcomes.filter((outcome) => conditionRulingFor(outcome) === "broke");
    expect(brokeBefore.length).toBe(2);

    const redesign = await runRedesign({ candidate: pack, inputs, baseline, labs: realVariationLabs });
    const attempt = redesign.attempts.find((entry) => entry.lever === "bigger-cell");
    expect(attempt).toBeDefined();
    // The count must not improve by silencing a condition.
    expect(attempt!.breaksAfter).toBeGreaterThanOrEqual(attempt!.breaksBefore);
    expect(attempt!.fixed).toEqual([]);
    expect(attempt!.verdict).toBe("rejected");
    expect(redesign.kept).toBeUndefined();
    const text = describeRedesign(redesign);
    expect(text).not.toContain("breaking conditions 2 → 1");
    expect(text).not.toMatch(/KEPT/);
  }, 300_000);

  it("G-A: a genuine repair at one condition does not excuse a silence at another", async () => {
    /*
     * The case that isolates the condition-level gate from the count itself.
     * Real lab, 17000 s window, runtime >= 16000 s, nominal 15250.6 s (fails):
     *
     *   before, 10 Ah:  10% less capacity 13725.5 fails | 25% heavier load 12175.6 fails
     *                   colder cell       15188.4 fails
     *   after,  12 Ah:  10% less capacity 16470.6 MEETS | 25% heavier load 14610.7 fails
     *                   colder cell       no value at all -- the window ran out
     *
     * So of the conditions judged at both ends the count really does fall, 2 to
     * 1, and one of them really was repaired. The third went quiet, and the
     * figure's own ruling is still "broke" because the load condition still
     * fails it, so the label-level gate says nothing. Only the condition-level
     * gate refuses this, and nothing else in the suite reaches it.
     */
    const inputs = {
      dynamics: { ...PACK, duration_s: 17000, limit: { figure: "runtime_s", op: ">=", value: 16000 } },
    };
    const baseline = await runVariations({ candidate: pack, inputs, labs: realVariationLabs });
    expect(baseline.outcomes.filter((outcome) => conditionRulingFor(outcome) === "broke").length).toBe(3);

    const redesign = await runRedesign({ candidate: pack, inputs, baseline, labs: realVariationLabs });
    const attempt = redesign.attempts.find((entry) => entry.lever === "bigger-cell");
    expect(attempt).toBeDefined();
    const after = attempt!.report!;
    // The shape the gate exists for: one repaired, one still breaking, one silent.
    const ruling = (key: string) =>
      conditionRulingFor(after.outcomes.find((outcome) => outcome.condition.key === key)!);
    expect(ruling("dynamics-capacity-90")).toBe("held");
    expect(ruling("dynamics-load-125")).toBe("broke");
    expect(ruling("dynamics-resistance-cold")).toBe("unjudged");
    // The count over conditions judged at both ends really does fall.
    expect(attempt!.breaksAfter).toBeLessThan(attempt!.breaksBefore);
    // And it is refused anyway, naming the condition nobody judged.
    expect(attempt!.verdict).toBe("rejected");
    expect(attempt!.note).toMatch(/no verdict at/);
    expect(redesign.kept).toBeUndefined();
  }, 300_000);

  it("G-A: the condition-level ruling answers every combination the same way", () => {
    const outcome = (over: Partial<VariationOutcome>): VariationOutcome =>
      ({ condition: { key: "k", label: "l", kind: "load", basis: "b" }, measured: {}, deltas: [], verdict: "holds", ...over }) as VariationOutcome;
    const delta = (broke: boolean | null): Delta =>
      ({ key: "f", label: "figure", baseline: 1, varied: 1, changePct: 0, broke, standard: "s" }) as Delta;

    // A break outranks everything, whichever way it was recorded.
    expect(conditionRulingFor(outcome({ ruling: "broke" }))).toBe("broke");
    expect(conditionRulingFor(outcome({ deltas: [delta(true)], unjudged: ["figure"] }))).toBe("broke");
    expect(conditionRulingFor(outcome({ brokeWithoutFigure: ["figure"], unjudged: ["other"] }))).toBe("broke");
    // Silence outranks anything that would read as settled.
    expect(conditionRulingFor(outcome({ ruling: "unjudged" }))).toBe("unjudged");
    expect(conditionRulingFor(outcome({ unjudged: ["figure"], verdict: "holds" }))).toBe("unjudged");
    // A tool that never ran is its own answer, not a silence about a figure.
    expect(conditionRulingFor(outcome({ verdict: "not-run", deltas: [] }))).toBe("not-run");
    // Settled answers.
    expect(conditionRulingFor(outcome({ deltas: [delta(false)], verdict: "degrades" }))).toBe("degraded");
    expect(conditionRulingFor(outcome({ deltas: [delta(false)], verdict: "holds" }))).toBe("held");
    expect(conditionRulingFor(outcome({ deltas: [delta(null)], verdict: "holds" }))).toBe("held");
  });

  it("G-C/M4: a figure is only closed by the labs holding it", () => {
    const reportWith = (over: Partial<VariationOutcome>): VariationReport =>
      ({
        candidateId: "c", candidateTitle: "t", domain: "physics" as const, baseline: {}, notModelled: [], survived: [], broke: [],
        outcomes: [{ condition: { key: "k", label: "l", kind: "load", basis: "b" }, measured: {}, deltas: [], verdict: "holds", ...over }],
      }) as VariationReport;
    const d = (broke: boolean | null) => ({ key: "f", label: "figure", baseline: 1, varied: 1, changePct: 0, broke, standard: "s" });

    // held closes it; nothing else does.
    expect(stillOpenAfter(reportWith({ deltas: [d(false)] }), ["figure"])).toEqual([]);
    expect(stillOpenAfter(reportWith({ deltas: [d(true)] }), ["figure"])).toEqual(["figure"]);
    expect(stillOpenAfter(reportWith({ unjudged: ["figure"] }), ["figure"])).toEqual(["figure"]);
    expect(stillOpenAfter(reportWith({ deltas: [d(null)] }), ["figure"])).toEqual(["figure"]);
    // Never mentioned at all is open, not closed.
    expect(stillOpenAfter(reportWith({}), ["figure"])).toEqual(["figure"]);
  });

  it("G-C/M9: a figure the run never mentions counts as unresolved, not as judged", () => {
    const silent: VariationReport = {
      candidateId: "c", candidateTitle: "t", domain: "physics" as const, baseline: {}, notModelled: [], survived: [], broke: [],
      outcomes: [
        { condition: { key: "k", label: "l", kind: "load", basis: "b" }, measured: {}, deltas: [], verdict: "holds" } as VariationOutcome,
      ],
    } as VariationReport;
    expect(labRulingFor(silent, "figure")).toBe("not-measured");
    expect(wentUnjudgedAfter(silent, ["figure"])).toEqual(["figure"]);
  });
});

describe("the fifth review's remaining gaps", () => {
  it("G-B: a motion candidate with nothing broken still gets its own no-lever reason", async () => {
    const inputs = { dynamics: MOTION };
    const labs = dynLabs();
    const baseline = await runVariations({ candidate, inputs, labs });
    expect(baseline.broke).toEqual([]);

    const own = dynamicsNoLeverWhyFor(inputs);
    expect(own).toBeDefined();

    const redesign = await runRedesign({ candidate, inputs, baseline, labs });
    expect(redesign.noLever).toBeDefined();
    expect(redesign.noLever!.why).toBe(own);
    expect(redesign.noLever!.why).not.toBe("Nothing here changes a variable in the dynamics.");
    expect(describeRedesign(redesign)).toContain(own!);

    const path = await runRedesignPath({ candidate, inputs, baseline, labs });
    expect(path.noLever?.why).toBe(own);
  });

  it("G-C/M10: a chain is saved only when every figure that broke is held by the labs", () => {
    const held: VariationReport = {
      candidateId: "c", candidateTitle: "t", domain: "physics" as const, baseline: {}, notModelled: [], survived: [], broke: [],
      outcomes: [
        { condition: { key: "k", label: "l", kind: "load", basis: "b" }, measured: {}, deltas: [{ key: "f", label: "figure", baseline: 1, varied: 1, changePct: 0, broke: false, standard: "s" }], verdict: "holds" } as VariationOutcome,
      ],
    } as VariationReport;
    const silenced: VariationReport = { ...held, outcomes: [{ ...held.outcomes[0], deltas: [], unjudged: ["figure"] } as VariationOutcome] };

    expect(chainSaved(held, ["figure"])).toBe(true);
    // The break list is empty in both, so the list alone cannot tell them apart.
    expect(silenced.broke).toEqual([]);
    expect(chainSaved(silenced, ["figure"])).toBe(false);
  });

  it("G-C: a chain that ends with a figure unjudged does not claim no lever exists", () => {
    const stalled = {
      candidateId: "c",
      candidateTitle: "Field pack",
      attempted: true,
      steps: [{ order: 1, lever: "bigger-cell", label: "20% more cell capacity", variable: "dynamics.capacity_Ah", from: 10, to: 12, breaksBefore: 2, breaksAfter: 1, fixed: [] }],
      breaksAtStart: 2,
      breaksAtEnd: 0,
      stillBreaking: [],
      saved: false,
      stoppedBecause: "stalled",
      noLever: {
        domain: "physics",
        why: "The chain stopped with no verdict at all on runtime, which broke at the start, so nothing here shows it was repaired.",
      },
    } as unknown as Parameters<typeof describeRedesignPath>[0];
    const text = describeRedesignPath(stalled);
    expect(text).not.toContain("no further controllable lever exists");
    expect(text).toContain("no verdict at all on runtime");
  });

  it("G-D: a change that is worse where it started is refused even when the lab says 'meets'", async () => {
    /*
     * The keep rule's third refusal reads the lab's own nominal verdict through
     * VERDICT_RANK, which had no entry for "meets" -- the only word a dynamics
     * baseline can carry when it passes -- so the refusal never applied to a
     * dynamics candidate at all.
     *
     * This lab is deliberately contrived: it is the keep RULE under test, not
     * the physics. It answers "fails" at the proposal's own power and "meets"
     * at every other, so the condition count improves while the design is worse
     * exactly where it started. Nothing in the real thermal model behaves this
     * way, which is why the hole could not be shown with a real run.
     */
    const inputs = { dynamics: THERMAL };
    const flipped = (async (args: Record<string, unknown>) => {
      const reply = (await fakeDynamics(args as unknown as DynamicsArgs)) as unknown as Record<string, unknown>;
      const cooled = Number(args.conductance_W_per_K) > 0.4;
      const atNominalPower = Number(args.power_W) === 20;
      if (!cooled) return reply;
      return { ...reply, verdict: atNominalPower ? "fails" : "meets", verdict_reason: "contrived for the keep rule" };
    }) as unknown as NonNullable<VariationLabs["runDynamics"]>;

    const baseline = await runVariations({ candidate, inputs, labs: dynLabs() });
    expect(baseline.baseline.verdict).toBe("meets");
    const redesign = await runRedesign({ candidate, inputs, baseline, labs: dynLabs({ runDynamics: flipped }) });
    const attempt = redesign.attempts.find((entry) => entry.variable === "dynamics.conductance_W_per_K");
    expect(attempt).toBeDefined();
    expect(attempt!.report?.baseline.verdict).toBe("fails");
    expect(attempt!.verdict).toBe("rejected");
    expect(attempt!.note).toMatch(/worse where it started/);
  });

  it("the double measurement: a beam that refuses the new section does not measure the dynamics twice", async () => {
    const inputs = {
      beam: { span_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 60000, yield_strength_Pa: 250e6 },
      dynamics: THERMAL,
    };
    // A beam lab that answers for the original section and refuses a deeper one.
    const picky = (async (values: Record<string, number>) => {
      if (values.height_m > 0.1001) return { error: "The beam lab rejected this section." };
      const I = (values.width_m * values.height_m ** 3) / 12;
      const sigma = (((values.load_N_per_m * values.span_m ** 2) / 8) * (values.height_m / 2)) / I;
      const sf = values.yield_strength_Pa / sigma;
      return { safety_factor: sf, safety_verdict: sf >= 2 ? "safe" : sf >= 1.3 ? "marginal" : "fails" };
    }) as unknown as VariationLabs["runBeamBending"];
    const labs = dynLabs({ runBeamBending: picky });

    const baseline = await runVariations({ candidate: ENG_MOTION, inputs, labs });
    expect(baseline.broke.length).toBeGreaterThan(0);

    const redesign = await runRedesign({ candidate: ENG_MOTION, inputs, baseline, labs });
    for (const attempt of redesign.attempts) {
      const after = attempt.report;
      if (!after) continue;
      const labels = after.broke.map((entry) => entry.label);
      expect(labels.length).toBe(new Set(labels).size);
      const dynamicsConditionKeys = after.outcomes
        .filter((outcome) => outcome.subsystem === "dynamics")
        .map((outcome) => outcome.condition.key);
      expect(dynamicsConditionKeys.length).toBe(new Set(dynamicsConditionKeys).size);
    }
  });

  it("M11: a figure the lab met without a comparison is named for its subsystem", async () => {
    /*
     * V_oc = 12(0.85 + 0.30 SoC) reaches the 10.8 V cutoff at SoC 1/6, leaving
     * 369 kJ, so 24 W runs for 15375 s -- past a 15000 s window, which leaves
     * the NOMINAL runtime with no value at all. The "10% less capacity"
     * condition has a tenth less charge and reaches the cutoff at 13837 s; the
     * "25% heavier load" condition reaches it at 12300 s. Both meet a 12000 s
     * floor, so the lab judged that figure and it held, with no nominal value
     * to compare it against.
     */
    const windowed = {
      ...BATTERY,
      duration_s: 15000,
      limit: { figure: "runtime_s", op: ">=", value: 12000 },
    };
    const inputs = {
      beam: { span_m: 2, width_m: 0.05, height_m: 0.13, load_N_per_m: 17000, yield_strength_Pa: 250e6 },
      dynamics: windowed,
    };
    const report = await runVariations({
      candidate: ENG_MOTION,
      inputs,
      labs: dynLabs({ runBeamBending: beamLab() }),
    });
    const held = report.outcomes.flatMap((outcome) => outcome.heldWithoutFigure ?? []);
    expect(held.length).toBeGreaterThan(0);
    for (const label of held) {
      expect(label).toContain("(dynamics (battery_discharge))");
    }
    // And the qualified name is the one the shared helper answers for.
    expect(labRulingFor(report, held[0])).toBe("held");
    expect(labRulingFor(report, "runtime")).toBe("not-measured");
  });
});

describe("the gaps the sixth review found", () => {
  it("requirement 2: a candidate with other axes still gets the dynamics reason", async () => {
    /*
     * `dynamicsNoLine` was computed and thrown away. It is consulted only when
     * the whole candidate has no axes at all, so a bracket on a damped mount --
     * beam axes present, settling_time_s deliberately absent from the monotonic
     * table -- got a beam margin and total silence about the mount. The
     * identical physics-only candidate got the sentence.
     */
    const mount = {
      kind: "spring_mass_damper",
      mass_kg: 2,
      stiffness_N_per_m: 200,
      damping_N_s_per_m: 4,
      force_N: 10,
      initial_displacement_m: 0,
      duration_s: 20,
      limit: { figure: "settling_time_s", op: "<=", value: 4.5 },
    };
    const inputs = {
      beam: { span_m: 2, width_m: 0.05, height_m: 0.13, load_N_per_m: 17000, yield_strength_Pa: 250e6 },
      dynamics: mount,
    };
    const labs = dynLabs({ runBeamBending: beamLab(), runDynamics: windowLab() });

    const why = dynamicsNoLine(inputs);
    expect(why).toBeDefined();

    const margin = await runMargin({ candidate: ENG_MOTION, inputs, labs });
    // Beam axes were swept, so the report is not a whole-report "no axes".
    expect(margin.margins.some((entry) => entry.subsystem === "beam")).toBe(true);
    // And the dynamics block is named, with the lab's own plain-words reason.
    const dyn = margin.margins.find((entry) => entry.subsystem === "dynamics");
    expect(dyn).toBeDefined();
    expect(dyn!.noLine).toBe(why);
    expect(describeMargin(margin)).toContain(why!);

    const mix = await runStressMix({ candidate: ENG_MOTION, inputs, margin, labs });
    expect(mix.subsystems.some((entry) => entry.subsystem === "dynamics")).toBe(true);
  });

  it("M-SIL-2: a condition that broke before and the tool refused after is not a repair", async () => {
    /*
     * The untested arm of the condition-level gate. A tool that refuses one
     * operating point after a change leaves no verdict there either, and a
     * breaking count that falls because the tool stopped answering is the same
     * false repair as one that falls because the lab stopped judging.
     */
    const inputs = { dynamics: THERMAL };
    const refusesWhenCooled = (async (args: Record<string, unknown>) => {
      const cooled = Number(args.conductance_W_per_K) > 0.4;
      // The hot-ambient condition is the one the tool stops answering.
      if (cooled && Number(args.ambient_C) > 20) return { error: "The dynamics lab refused this operating point." };
      return (await fakeDynamics(args as unknown as DynamicsArgs)) as unknown as Record<string, unknown>;
    }) as unknown as NonNullable<VariationLabs["runDynamics"]>;

    const baseline = await runVariations({ candidate, inputs, labs: dynLabs() });
    const hot = baseline.outcomes.find((outcome) => outcome.condition.key === "dynamics-ambient-hot");
    expect(hot).toBeDefined();
    expect(conditionRulingFor(hot!)).toBe("broke");

    const redesign = await runRedesign({
      candidate,
      inputs,
      baseline,
      labs: dynLabs({ runDynamics: refusesWhenCooled }),
    });
    const attempt = redesign.attempts.find((entry) => entry.variable === "dynamics.conductance_W_per_K");
    expect(attempt).toBeDefined();
    const after = attempt!.report!;
    expect(conditionRulingFor(after.outcomes.find((o) => o.condition.key === "dynamics-ambient-hot")!)).toBe("not-run");
    expect(attempt!.verdict).toBe("rejected");
    expect(attempt!.note).toMatch(/no verdict at/);
    expect(redesign.kept).toBeUndefined();
  });

  it("M-VR-2: a nominal run that loses its verdict is not an improvement", async () => {
    /*
     * The other half of G-D. `VERDICT_RANK` gained `meets: 2` and
     * `unjudged: 0`; only the first half was pinned, so ranking "nobody could
     * judge it" alongside a pass went unnoticed.
     *
     * The lab below is contrived in the same way the G-D one is -- it is the
     * keep RULE under test, not the physics. It answers at every varied
     * condition and gives no verdict at the proposal's own operating point, so
     * every condition is judged, the count improves, and the only thing wrong
     * with the change is that the design it produces can no longer be judged
     * where it started.
     */
    const inputs = { dynamics: THERMAL };
    const blindAtNominal = (async (args: Record<string, unknown>) => {
      const reply = (await fakeDynamics(args as unknown as DynamicsArgs)) as unknown as Record<string, unknown>;
      const cooled = Number(args.conductance_W_per_K) > 0.4;
      const atNominal = Number(args.power_W) === 20 && Number(args.ambient_C) === 20;
      if (!cooled) return reply;
      if (atNominal) return { ...reply, verdict: null, verdict_reason: "contrived: no verdict at the nominal point" };
      return { ...reply, verdict: "meets", verdict_reason: "contrived for the keep rule" };
    }) as unknown as NonNullable<VariationLabs["runDynamics"]>;

    const baseline = await runVariations({ candidate, inputs, labs: dynLabs() });
    expect(baseline.baseline.verdict).toBe("meets");

    const redesign = await runRedesign({
      candidate,
      inputs,
      baseline,
      labs: dynLabs({ runDynamics: blindAtNominal }),
    });
    const attempt = redesign.attempts.find((entry) => entry.variable === "dynamics.conductance_W_per_K");
    expect(attempt).toBeDefined();
    expect(attempt!.report?.baseline.verdict).toBe("unjudged");
    // Every varied condition was judged, so neither unjudged gate speaks.
    for (const outcome of attempt!.report!.outcomes) {
      expect(conditionRulingFor(outcome)).not.toBe("unjudged");
      expect(conditionRulingFor(outcome)).not.toBe("not-run");
    }
    expect(attempt!.verdict).toBe("rejected");
    expect(attempt!.note).toMatch(/worse where it started/);
  });

  it("a run with no limit says so at every condition, rather than 'holds'", () => {
    /*
     * With no limit the lab draws no line at all, so no condition is judged --
     * yet each printed "10% higher drop — holds." directly above "Measured,
     * but not judged: the proposal states no limit for this run."
     */
    const noLimit = { ...MOTION } as Record<string, unknown>;
    delete noLimit.limit;
    return runVariations({ candidate, inputs: { dynamics: noLimit }, labs: dynLabs() }).then((report) => {
      expect(report.outcomes.length).toBeGreaterThan(0);
      for (const outcome of report.outcomes) {
        expect(outcome.deltas.every((d) => d.broke === null)).toBe(true);
        expect(conditionRulingFor(outcome)).toBe("no-line");
      }
      const text = describeVariation(report);
      expect(text).not.toMatch(/— holds\./);
      expect(text).toContain("no line drawn");
      // And the figure-level answer is unchanged: no line, not unjudged.
      expect(labRulingFor(report, "impact speed")).toBe("no-line");
    });
  });
});
