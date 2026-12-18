// Re-running the winning candidate under varied real-world conditions.
//
// Every figure the labs produce is measured at exactly one operating point:
// the beam carries the load the proposal named, the circuit runs at the
// nominal supply, the resistors are their nominal values, the material is
// whatever the materials table returned. Nothing in the pipeline asks the
// question an engineer asks next, which is what happens when the load is 25%
// over, the resistors are 5% off, the supplier substitutes a different alloy,
// or the thing runs hot. A candidate scoring 85 at one operating point and a
// candidate scoring 85 across a realistic spread are not the same candidate,
// and until now the report could not tell them apart.
//
// So each condition is applied by changing the real tool's real inputs and
// running it again. The comparison is between two measurements, not between a
// measurement and an estimate.
//
// Two rules decide what this module will and will not do.
//
// It only varies what the tool actually models. AutoDock Vina has no
// temperature term and RDKit has no load term, so "this compound at 80 °C" is
// not a number this software can produce. Those conditions are reported as not
// modelled, by name, with the reason. Deriving them from a coefficient nobody
// measured would be the most convincing kind of fiction: a plausible number in
// the right units next to figures that are real.
//
// It takes its pass/fail line from the tool, not from itself. The engineering
// lab already decides that a safety factor under 1.3 fails and under 2 is
// marginal, so a varied run that flips that verdict has broken something by
// the lab's own standard. Where a tool defines no threshold, the change is
// reported as a percentage and explicitly marked as having no pass/fail line,
// rather than being measured against a cutoff invented here.

import {
  runBeamBending,
  runColumnBuckling,
  runHeatConduction,
  runMaterialLookup,
  runCircuit,
  runDock,
  runUnitEconomics,
  runDynamics,
  type CircuitComponent,
  type DynamicsArgs,
  type DynamicsKind,
} from "./lab-runner.js";
import { materialUnresolvedReason } from "./engineering-inputs.js";
import type { LabResults } from "../db.js";
import { num } from "./util.js";

/**
 * The lab tools this module needs, injectable the same way the explorer's are,
 * so the whole thing can be driven offline with no Python and no network.
 */
export type VariationLabs = {
  runBeamBending: typeof runBeamBending;
  runColumnBuckling: typeof runColumnBuckling;
  runHeatConduction: typeof runHeatConduction;
  runMaterialLookup: typeof runMaterialLookup;
  runCircuit: typeof runCircuit;
  runDock: typeof runDock;
  runUnitEconomics: typeof runUnitEconomics;
  /*
   * Optional, so that every fake built before the dynamics lab existed still
   * compiles. A candidate that asks for a dynamics block and finds this absent
   * is reported as an error, never as a subsystem that passed -- see the
   * dynamics branch in runVariations.
   */
  runDynamics?: typeof runDynamics;
};

export const realVariationLabs: VariationLabs = {
  runBeamBending,
  runColumnBuckling,
  runHeatConduction,
  runMaterialLookup,
  runCircuit,
  runDock,
  runUnitEconomics,
  runDynamics,
};

/** One operating point to measure at, and where its numbers come from. */
export type Condition = {
  key: string;
  /** How it reads in the report. */
  label: string;
  /** The kind of real-world change this is. */
  kind: "load" | "tolerance" | "temperature" | "material" | "supply" | "repeat";
  /** Why this is the figure to try, rather than some other figure. */
  basis: string;
};

/** One watched figure, before and after. */
export type Delta = {
  key: string;
  label: string;
  baseline: number;
  varied: number;
  changePct: number;
  /**
   * Whether this figure broke, by the lab's own standard. Null where the tool
   * defines no pass/fail line, which is not the same as passing.
   */
  broke: boolean | null;
  /** The standard applied, quoted, or why there is none. */
  standard: string;
};

/**
 * What the labs ruled about one CONDITION, as opposed to one figure.
 *
 * `labRulingFor` answers the question about a label, and five review rounds
 * found the same defect in five places because the keep decision rests on a
 * count of conditions, which that helper cannot see. A condition whose
 * pass/fail line could not be applied is not a condition that held, and
 * counting it as one let a change that silenced the lab be KEPT as a repair.
 *
 *   broke     - the lab called this operating point a failure.
 *   unjudged  - the lab ran, and drew no verdict on the figure under test.
 *               Not settled, and never a pass.
 *   no-line   - measured, and the lab draws no pass/fail line here at all, so
 *               there was never anything to judge. Distinct from unjudged:
 *               nothing was withheld, there is simply no line. A condition in
 *               this state is stable -- it counts like a held one -- but it
 *               must not be PRINTED as "holds", because the lab did not say so.
 *   not-run   - the tool refused or failed; no figures at all.
 *   degraded  - judged, held, and something moved materially.
 *   held      - judged, and it held.
 */
export type ConditionRuling = "broke" | "unjudged" | "no-line" | "not-run" | "degraded" | "held";

export type VariationOutcome = {
  condition: Condition;
  /** Which subsystem this was measured on, when more than one was. */
  subsystem?: string;
  /** What the tool returned at this operating point. */
  measured: Record<string, number | string>;
  deltas: Delta[];
  /**
   * What the labs ruled about this one condition.
   *
   * First-class, and set by `measureAt` from the lab's own answer, because the
   * narrowed `verdict` below has no word for "nobody judged this" and a
   * condition that fell through to "holds" was counted as a condition that
   * stopped breaking. Read it through `conditionRulingFor`, never directly.
   *
   * Optional only so that reports built by hand -- fixtures, and the stored
   * records that come back without it -- still satisfy the type; the helper
   * falls back to reading the fields below for those.
   */
  ruling?: ConditionRuling;
  /**
   * The narrowed word for the stored record, projected from `ruling`.
   *
   * holds    — nothing the lab calls a failure, and nothing moved much.
   * degrades — moved materially but did not cross a line the lab draws.
   * breaks   — crossed a line the lab draws.
   * not-run  — no verdict either way: the tool refused or failed, or it ran and
   *            the lab drew no verdict on the figure under test. An unjudged
   *            condition projects here rather than onto "holds", because
   *            "holds" is a claim the lab did not make.
   *
   * The database's own type (`StoredVariationReport`) admits these four words
   * and no more, so the fifth state lives in `ruling` and reaches a reader of
   * the record through this projection and the outcome's note.
   */
  verdict: "holds" | "degrades" | "breaks" | "not-run";
  note?: string;
  /**
   * Figures the lab measured at nominal but could not measure here, so they
   * are neither held nor broken at this condition.
   */
  unjudged?: string[];
  /**
   * Figures the lab called a failure where no comparison was possible, so the
   * break is real but carries no percentage.
   */
  brokeWithoutFigure?: string[];
  /**
   * Figures the lab passed where no comparison was possible. Recorded so a
   * reader can tell a figure the lab met from one nobody judged.
   */
  heldWithoutFigure?: string[];
};

/** A condition this domain's tools cannot represent at all. */
export type NotModelled = {
  key: string;
  label: string;
  why: string;
};

export type VariationReport = {
  candidateId: string;
  candidateTitle: string;
  domain: LabResults["domain"];
  /** Re-measured here rather than copied from the candidate record. */
  baseline: Record<string, number | string>;
  outcomes: VariationOutcome[];
  notModelled: NotModelled[];
  /** The figures that came through every condition without breaking. */
  survived: string[];
  /** The figures that broke under at least one condition, and which. */
  broke: { label: string; underConditions: string[]; subsystem?: string }[];
  /**
   * Every subsystem of the candidate that was measured, not just the first.
   *
   * A candidate can describe a beam and a heat path and a supply at once. Each
   * is a separate thing to measure, and each either got measured or did not,
   * so the report says which rather than leaving the reader to infer it from
   * whichever figures happen to appear.
   */
  subsystems?: { key: string; label: string; measured: number; error?: string }[];
  /**
   * Parts of the candidate nothing measured, and why.
   *
   * Written by the analysis path onto this same report (a secondary discipline
   * whose winner carried no inputs to vary), so the type has to admit it.
   */
  untested?: { subsystem: string; why: string }[];
  error?: string;
};


const changePct = (baseline: number, varied: number): number => {
  if (baseline === 0) return varied === 0 ? 0 : Infinity;
  return Number((((varied - baseline) / Math.abs(baseline)) * 100).toFixed(1));
};

/**
 * The engineering lab's own verdict words. A varied run that moves the beam
 * from "safe" to "marginal" or "fails" has broken something by the standard
 * the lab itself applies, which is a far better test than a percentage cutoff
 * chosen here.
 */
const SAFETY_RANK: Record<string, number> = { safe: 2, marginal: 1, fails: 0 };

/**
 * The business lab's own verdict words, from the same rule it applies itself
 * (tools/lab-runner/business_calc.py:82): healthy when lifetime value is at
 * least three times acquisition cost and payback is within 18 months, risky
 * while it is at least 1.5 times, underwater below that.
 */
const ECONOMICS_RANK: Record<string, number> = { healthy: 2, risky: 1, underwater: 0 };

type Watched = {
  key: string;
  label: string;
  /** How to read the figure out of what the tool returned. */
  read: (reply: Record<string, unknown>) => number | undefined;
  /** The lab's own pass/fail line, if it has one. */
  standard: string;
  broke?: (baseline: number, varied: number, reply: Record<string, unknown>, baseReply: Record<string, unknown>) => boolean;
};

const BEAM_WATCHED: Watched[] = [
  {
    key: "safetyFactor",
    label: "safety factor",
    read: (reply) => num(reply.safety_factor),
    standard: 'the lab calls a safety factor under 2 "marginal" and under 1.3 "fails"',
    broke: (_baseline, _varied, reply, baseReply) => {
      const after = SAFETY_RANK[String(reply.safety_verdict)] ?? 2;
      const before = SAFETY_RANK[String(baseReply.safety_verdict)] ?? 2;
      return after < before || after === 0;
    },
  },
  {
    key: "stressMPa",
    label: "maximum bending stress",
    read: (reply) => num(reply.max_bending_stress_MPa),
    standard: "no pass/fail line of its own; it is the safety factor that carries the verdict",
  },
  {
    key: "deflectionMm",
    label: "maximum deflection",
    read: (reply) => num(reply.max_deflection_mm),
    standard: "no pass/fail line: a deflection limit depends on what the beam carries, which the lab is not told",
  },
];

/**
 * The column's figures, given what the design says it carries.
 *
 * The lab returns the Euler critical load and nothing to compare it with, so
 * this figure had no pass/fail line -- its own standard text said exactly why.
 * A proposal that states the axial load supplies the missing half: a column
 * whose critical load has fallen to or below what it actually carries has
 * buckled, which is physics and not a threshold chosen here. Without a stated
 * load there is still no line.
 */
const columnWatched = (axialLoadKN: number | undefined): Watched[] => [
  {
    key: "eulerCriticalLoadKN",
    label: "Euler critical buckling load",
    read: (reply) => num(reply.euler_critical_load_kN),
    standard:
      axialLoadKN !== undefined
        ? `the design states the column carries ${axialLoadKN} kN`
        : "no pass/fail line: the lab is not told the actual axial load to compare it with",
    ...(axialLoadKN !== undefined ? { broke: (_baseline: number, varied: number) => varied <= axialLoadKN } : {}),
  },
];

const HEAT_WATCHED: Watched[] = [
  {
    key: "heatFlowW",
    label: "conductive heat flow",
    read: (reply) => num(reply.heat_flow_W),
    standard: "no pass/fail line: Fourier's law returns a rate, not a limit",
  },
];

/**
 * Conditions that no tool in this software can represent for a given domain.
 *
 * Named explicitly rather than quietly omitted. A reader who asks "what about
 * temperature?" deserves the answer "nothing here models that", not silence
 * that looks like the question was considered and found unimportant.
 */
const NOT_MODELLED: Record<string, NotModelled[]> = {
  business: [
    {
      key: "temperature",
      label: "temperature",
      why: "a subscription has no operating temperature, and no tool here models weather, seasonality or anything else that temperature could stand in for.",
    },
    {
      key: "load",
      label: "mechanical load",
      why: "nothing mechanical is being loaded. The nearest real question -- what happens when retention gets worse -- is measured below as churn.",
    },
  ],
  drug: [
    {
      key: "temperature",
      label: "temperature",
      why: "AutoDock Vina scores a rigid-receptor pose with an empirical function that has no temperature term, and RDKit's descriptors are computed from the graph. Neither can produce a figure at a stated temperature.",
    },
    {
      key: "load",
      label: "mechanical load",
      why: "no mechanical load applies to a compound in solution, and no tool here models one.",
    },
    {
      key: "material",
      label: "material or supply substitution",
      why: "the substance is the candidate. Substituting it makes a different candidate, which is what exploration already does.",
    },
  ],
  engineering: [
    {
      key: "temperature",
      label: "temperature",
      why: "the materials table carries one Young's modulus and one yield strength per material, both at room temperature, with no temperature coefficient. Deriving a hot-weather figure would mean inventing a derating curve nobody measured.",
    },
  ],
  circuit: [
    {
      key: "temperature",
      label: "temperature",
      why: "the solver takes fixed component values with no temperature coefficients, so a resistor's drift with temperature cannot be applied.",
    },
    {
      key: "material",
      label: "material or supply substitution",
      why: "component tolerance below covers a substituted part of the same value; a different part number is a different circuit.",
    },
  ],
};

/**
 * The dynamics lab's figures, per kind, exactly as docs/dynamics-lab.md names
 * them. Watched so a reader can see what moved; only the figure the proposal
 * set a limit against carries a verdict, which is the lab's rule, not ours.
 */
export const DYNAMICS_FIGURES: Record<DynamicsKind, { key: string; label: string }[]> = {
  motion: [
    { key: "flight_time_s", label: "flight time" },
    { key: "range_m", label: "range" },
    { key: "max_height_m", label: "maximum height" },
    { key: "impact_speed_m_s", label: "impact speed" },
  ],
  spring_mass_damper: [
    { key: "peak_displacement_m", label: "peak displacement" },
    { key: "final_displacement_m", label: "final displacement" },
    { key: "settling_time_s", label: "settling time" },
    { key: "natural_frequency_hz", label: "natural frequency" },
    { key: "damping_ratio", label: "damping ratio" },
  ],
  lumped_thermal: [
    { key: "peak_temperature_C", label: "peak temperature" },
    { key: "final_temperature_C", label: "final temperature" },
    { key: "time_constant_s", label: "thermal time constant" },
  ],
  battery_discharge: [
    { key: "runtime_s", label: "runtime" },
    { key: "energy_delivered_Wh", label: "energy delivered" },
    { key: "final_voltage_V", label: "final voltage" },
  ],
};

/** The dynamics block of a proposal, as the labs take it. */
export const dynamicsBlock = (inputs: Record<string, unknown>): Record<string, unknown> | undefined => {
  const block = inputs.dynamics;
  if (!block || typeof block !== "object" || Array.isArray(block)) return undefined;
  const kind = (block as Record<string, unknown>).kind;
  return typeof kind === "string" && kind in DYNAMICS_FIGURES ? (block as Record<string, unknown>) : undefined;
};

export const dynamicsLimit = (
  block: Record<string, unknown>
): { figure: string; op: "<=" | ">="; value: number } | undefined => {
  const limit = block.limit as Record<string, unknown> | undefined;
  if (!limit || typeof limit !== "object") return undefined;
  const figure = typeof limit.figure === "string" ? limit.figure : undefined;
  const op = limit.op === "<=" || limit.op === ">=" ? limit.op : undefined;
  const value = num(limit.value);
  return figure && op && value !== undefined ? { figure, op, value } : undefined;
};

/**
 * What to watch for a dynamics run.
 *
 * The limit's own figure is the only one with a pass/fail line, and it breaks
 * when the lab's verdict reads "fails" -- not when the number merely moves, and
 * not when the verdict is null. A null verdict means the lab could not judge
 * this run at all (no limit, or a figure the run never reached), which is
 * unjudged rather than passed, so `broke` stays null there too.
 */
const dynamicsWatched = (block: Record<string, unknown>): Watched[] => {
  const kind = String(block.kind) as DynamicsKind;
  const limit = dynamicsLimit(block);
  return (DYNAMICS_FIGURES[kind] ?? []).map((figure) => {
    const read = (reply: Record<string, unknown>) =>
      num((reply.figures as Record<string, unknown> | undefined)?.[figure.key]);
    if (limit?.figure !== figure.key) {
      return {
        key: figure.key,
        label: figure.label,
        read,
        standard: `no pass/fail line: the proposal states no limit on ${figure.label}, and the dynamics lab draws none of its own`,
      };
    }
    return {
      key: figure.key,
      label: figure.label,
      read,
      standard: `the proposal's own limit: ${figure.key} ${limit.op} ${limit.value}`,
      broke: (_baseline, _varied, reply) => String(reply.verdict) === "fails",
    };
  });
};

/**
 * The conditions to measure a dynamics block at, per kind.
 *
 * Every one is a change to an input the lab genuinely takes, in the direction a
 * real build is likely to drift. Ambient temperature is the one case that is
 * shifted by addition rather than multiplied, because 1.25 times 20 °C is not a
 * physical statement -- a Celsius value is an offset scale, so only a
 * difference in kelvin means anything.
 */
/**
 * Conditions whose inputs are the block itself are dropped before anyone runs
 * them: a multiplier cannot move a field that is zero or absent, and the lab
 * accepts zero for an ideal cell's internal resistance, a body released from
 * rest and an undamped mount. Running one re-measures the identical design and
 * reports it as having held a condition it was never put under.
 *
 * A shift still counts, because adding ten kelvin to an ambient of zero does
 * move it.
 */
const dynamicsConditions = (
  block: Record<string, unknown>
): { condition: Condition; inputs: Record<string, unknown> }[] =>
  dynamicsConditionsFor(block).filter(
    (entry) => JSON.stringify(entry.inputs) !== JSON.stringify(block)
  );

const dynamicsConditionsFor = (
  block: Record<string, unknown>
): { condition: Condition; inputs: Record<string, unknown> }[] => {
  const kind = String(block.kind) as DynamicsKind;
  const shift = (field: string, delta: number): Record<string, unknown> => {
    const value = num(block[field]);
    return value === undefined ? block : { ...block, [field]: value + delta };
  };

  if (kind === "lumped_thermal") {
    return [
      {
        condition: {
          key: "dynamics-power-125",
          label: "25% more dissipated power",
          kind: "load",
          basis: "the heat a part actually dissipates is rarely the figure it was sized for.",
        },
        inputs: scale(block, "power_W", 1.25),
      },
      {
        condition: {
          key: "dynamics-conductance-80",
          label: "20% worse cooling",
          kind: "tolerance",
          basis: "a heatsink's real conductance falls with mounting pressure, dust and thermal-interface ageing.",
        },
        inputs: scale(block, "conductance_W_per_K", 0.8),
      },
      {
        condition: {
          key: "dynamics-ambient-hot",
          label: "10 K hotter ambient",
          kind: "temperature",
          basis: "a summer day, or an enclosure, is a real operating ambient rather than a derating guess.",
        },
        inputs: shift("ambient_C", 10),
      },
    ];
  }

  if (kind === "spring_mass_damper") {
    return [
      {
        condition: {
          key: "dynamics-force-125",
          label: "25% larger step force",
          kind: "load",
          basis: "the disturbance a mount actually sees is rarely the one it was sized for.",
        },
        inputs: scale(block, "force_N", 1.25),
      },
      {
        condition: {
          key: "dynamics-stiffness-90",
          label: "10% softer spring",
          kind: "tolerance",
          basis: "spring rates are a manufacturing tolerance, and they soften with cycles.",
        },
        inputs: scale(block, "stiffness_N_per_m", 0.9),
      },
      {
        condition: {
          key: "dynamics-damping-70",
          label: "30% less damping",
          kind: "tolerance",
          basis: "damper fluid thins when warm and leaks as it ages, so this is the drift to expect.",
        },
        inputs: scale(block, "damping_N_s_per_m", 0.7),
      },
    ];
  }

  if (kind === "battery_discharge") {
    return [
      {
        condition: {
          key: "dynamics-load-125",
          label: "25% heavier load",
          kind: "load",
          basis: "a pack sized for an average draw meets peaks it was not sized for.",
        },
        inputs: scale(block, "load_W", 1.25),
      },
      {
        condition: {
          key: "dynamics-capacity-90",
          label: "10% less capacity",
          kind: "tolerance",
          basis: "cells ship with a capacity spread and lose more of it with cycles.",
        },
        inputs: scale(block, "capacity_Ah", 0.9),
      },
      {
        condition: {
          key: "dynamics-resistance-cold",
          label: "50% higher internal resistance, as when cold",
          kind: "temperature",
          basis: "cell resistance rises sharply near freezing, which is a real operating condition.",
        },
        inputs: scale(block, "internal_resistance_ohm", 1.5),
      },
    ];
  }

  return [
    {
      condition: {
        key: "dynamics-speed-110",
        label: "10% faster at release",
        kind: "load",
        basis: "a release speed is rarely hit exactly, and the energy goes as its square.",
      },
      inputs: scale(block, "initial_speed_m_s", 1.1),
    },
    {
      condition: {
        key: "dynamics-height-110",
        label: "10% higher drop",
        kind: "load",
        basis: "a drop height is a handling condition, not a fixed property of the design.",
      },
      inputs: scale(block, "initial_height_m", 1.1),
    },
    {
      condition: {
        key: "dynamics-mass-110",
        label: "10% heavier",
        kind: "tolerance",
        basis: "mass creeps up between a drawing and a built part.",
      },
      inputs: scale(block, "mass_kg", 1.1),
    },
  ];
};


const scale = (inputs: Record<string, unknown>, key: string, factor: number): Record<string, unknown> => {
  const value = num(inputs[key]);
  return value === undefined ? inputs : { ...inputs, [key]: value * factor };
};

/**
 * Run one condition and compare every watched figure with the baseline.
 *
 * A tool that refuses is reported as not-run rather than skipped: "the lab
 * would not run this" and "this condition is fine" must never look the same.
 */
const measureAt = async (args: {
  condition: Condition;
  run: () => Promise<Record<string, unknown>>;
  watched: Watched[];
  baseReply: Record<string, unknown>;
  note?: string;
  /**
   * The figure the proposal draws a line on, and how to read the lab's ruling
   * on it.
   *
   * A comparison needs two numbers; a verdict needs neither. When the lab says
   * "fails" at this operating point, that is a break whether or not a
   * percentage can be worked out -- which is the whole of the rule that two
   * rounds of review found half-implemented in mirror image.
   */
  limit?: { key: string; label: string; ruling: (reply: Record<string, unknown>) => "fails" | "meets" | null };
  /**
   * Set when this subsystem draws no pass/fail line at all at any condition.
   *
   * Without it a condition with no limit fell through to "held" and printed
   * "10% higher drop -- holds." directly above its own note saying the
   * proposal states no limit for this run. Nothing was judged, so nothing
   * held. Only a caller that knows its lab draws no line passes this; a beam
   * always draws one, so its conditions are unaffected.
   */
  noLine?: boolean;
}): Promise<VariationOutcome> => {
  let reply: Record<string, unknown>;
  try {
    reply = await args.run();
  } catch (error) {
    return {
      condition: args.condition,
      measured: {},
      deltas: [],
      verdict: "not-run",
      note: `The lab did not run at this operating point: ${error instanceof Error ? error.message.slice(0, 120) : "unknown error"}.`,
    };
  }
  if (reply.error) {
    return {
      condition: args.condition,
      measured: {},
      deltas: [],
      verdict: "not-run",
      note: `The lab rejected this operating point: ${String(reply.error).slice(0, 120)}.`,
    };
  }

  const deltas: Delta[] = [];
  const measured: Record<string, number | string> = {};
  /*
   * Figures the lab produced at nominal but could not produce here -- a
   * settling time whose band is never reached once the damping is cut, a
   * runtime that outlasts the window. Dropping the delta is right, because
   * there is no number to compare, but dropping it silently left the condition
   * reading as though everything held, and the figure went on to appear under
   * "survived every condition tried". Unjudged is its own answer and has to be
   * said out loud.
   */
  const unjudged: string[] = [];
  /** Figures this condition measured although the nominal run did not. */
  const measuredHereButNotAtNominal: string[] = [];
  /*
   * Figures the lab ruled on where no comparison was possible, so the ruling
   * is all there is. They carry no delta -- there is no percentage to state --
   * but a failure still has to reach the report's `broke` list, because that
   * list is what makes the repair engine run at all.
   */
  const brokeWithoutFigure: string[] = [];
  /** Figures the lab passed where no comparison was possible. */
  const heldWithoutFigure: string[] = [];
  const ruling = args.limit ? args.limit.ruling(reply) : null;
  for (const watch of args.watched) {
    const varied = watch.read(reply);
    const baseline = watch.read(args.baseReply);
    if (varied === undefined || baseline === undefined) {
      if (varied !== undefined) {
        measured[watch.key] = varied;
        measuredHereButNotAtNominal.push(watch.label);
      }
      /*
       * One figure, one answer, whichever end is missing:
       *   the lab failed it      -> a break, named without a number
       *   the lab passed it      -> held, and nothing to say
       *   the lab gave no ruling -> unjudged
       * Only the limit figure has a ruling; the rest have no pass/fail line at
       * all, so a missing value leaves them unjudged either way.
       */
      if (args.limit && watch.key === args.limit.key && ruling === "fails") {
        brokeWithoutFigure.push(watch.label);
      } else if (args.limit && watch.key === args.limit.key && ruling === "meets") {
        /*
         * Judged, and it held -- recorded, because saying nothing left the
         * reader unable to tell "the lab met this" from "nobody looked", which
         * is the very thing the notModelled line promises it can tell them.
         * No percentage is claimed: there was nothing to compare.
         */
        heldWithoutFigure.push(watch.label);
      } else {
        unjudged.push(watch.label);
      }
      continue;
    }
    measured[watch.key] = varied;
    deltas.push({
      key: watch.key,
      label: watch.label,
      baseline,
      varied,
      changePct: changePct(baseline, varied),
      broke: watch.broke ? watch.broke(baseline, varied, reply, args.baseReply) : null,
      standard: watch.standard,
    });
  }
  if (typeof reply.safety_verdict === "string") measured.safetyVerdict = reply.safety_verdict;
  if (typeof reply.verdict === "string") measured.verdict = reply.verdict;

  const broke = deltas.some((delta) => delta.broke === true) || brokeWithoutFigure.length > 0;
  const heldWithoutFigureNote = heldWithoutFigure.length
    ? `The lab judged ${heldWithoutFigure.join("; ")} at this operating point and it held, with no percentage to state because the nominal run produced no value to compare.`
    : undefined;
  const brokeWithoutFigureNote = brokeWithoutFigure.length
    ? `The lab called this run a failure on ${brokeWithoutFigure.join("; ")}, which the nominal run never reached, so there is a verdict but no percentage to compare${
        typeof reply.verdict_reason === "string" ? `: ${String(reply.verdict_reason).slice(0, 160)}` : "."
      }`
    : undefined;
  /*
   * Two different silences, and one sentence used to cover both.
   *
   * A figure can be missing here, or missing at nominal and present here --
   * and the old wording ("the lab gave no value") was false in the second
   * case, since the values sit in `measured` for this very outcome. It also
   * appended the LIMIT figure's verdict_reason as evidence that there was no
   * verdict, which is a ruling the lab did give, about a different figure.
   */
  const missingHere = unjudged.filter((label) => !measuredHereButNotAtNominal.includes(label));
  const noBaseline = unjudged.filter((label) => measuredHereButNotAtNominal.includes(label));
  const unjudgedNote = [
    missingHere.length
      ? `The lab produced no value, and so no verdict, for ${missingHere.join("; ")} at this operating point.`
      : undefined,
    noBaseline.length
      ? `The nominal run produced no value for ${noBaseline.join("; ")}, so there is nothing here to compare against even though this condition measured them.`
      : undefined,
  ]
    .filter(Boolean)
    .join(" ");
  // "Degrades" needs a line too, and 10% is this module's own, not a lab's, so
  // it is stated as such in the text rather than presented as a finding.
  const degrades = deltas.some((delta) => Math.abs(delta.changePct) >= 10);
  const note = [args.note, brokeWithoutFigureNote, unjudgedNote || undefined, heldWithoutFigureNote]
    .filter(Boolean)
    .join(" ") || undefined;
  /*
   * The condition's own ruling, from the lab's own answer.
   *
   * A condition is unjudged when the proposal states a pass/fail line and the
   * lab drew no verdict against it -- an event the run never reached, which is
   * exactly what a bigger cell does to a runtime. It is NOT unjudged merely
   * because some figure with no line of its own went unmeasured: those figures
   * never made the condition judgeable either way, and reading them as a
   * silence would turn every beam condition unjudged.
   *
   * Only this line decides; the narrowed `verdict` below is its projection.
   */
  const conditionRuling: ConditionRuling = broke
    ? "broke"
    : args.limit && ruling === null
      ? "unjudged"
      : args.noLine
        ? "no-line"
        : degrades
          ? "degraded"
          : "held";
  return {
    condition: args.condition,
    measured,
    deltas,
    ruling: conditionRuling,
    /*
     * `no-line` keeps the narrowed word it always had: the record's four words
     * have no better one, the condition is stable rather than silent, and
     * projecting it onto "not-run" would tell a reader the tool failed when it
     * measured everything asked of it. The prose and the panel say "no line
     * drawn", which is the honest wording, and `broke: null` on every delta
     * already carries it into the record.
     */
    verdict:
      conditionRuling === "broke"
        ? "breaks"
        : conditionRuling === "unjudged"
          ? "not-run"
          : conditionRuling === "degraded"
            ? "degrades"
            : "holds",
    ...(note ? { note } : {}),
    ...(unjudged.length ? { unjudged } : {}),
    ...(brokeWithoutFigure.length ? { brokeWithoutFigure } : {}),
    ...(heldWithoutFigure.length ? { heldWithoutFigure } : {}),
  };
};

/**
 * What the labs actually ruled about one figure across a whole run.
 *
 * This is the single answer to "did the lab rule on this label?", and every
 * caller asks it rather than comparing verdicts itself.
 *
 * Four review rounds found the same defect in four places, because four call
 * sites each decided for themselves what a missing figure meant: a figure
 * nobody judged read as a pass, in `variation`'s nominal reply, then in its
 * varied replies, then when the nominal run never reached it, and finally in
 * `redesign`'s own "did this repair fix it?" comparison -- where a bigger cell
 * pushed a runtime past the simulated window, the lab fell silent, and silence
 * was counted as the break repaired.
 *
 *   broke        - some condition failed it, by the lab's own verdict.
 *   unjudged     - some condition could not be judged, and none failed it.
 *                  Not settled, and never a pass.
 *   no-line      - measured everywhere, but the lab draws no pass/fail line.
 *   held         - judged wherever it was measured, and it held.
 *   not-measured - the run never mentions it.
 *
 * The order matters: a break outranks a silence, and a silence outranks
 * anything that would read as settled.
 */
export type LabRuling = "broke" | "unjudged" | "no-line" | "held" | "not-measured";

export const labRulingFor = (report: VariationReport, label: string): LabRuling => {
  let sawUnjudged = false;
  let sawNoLine = false;
  let sawHeld = false;
  for (const outcome of report.outcomes) {
    if ((outcome.brokeWithoutFigure ?? []).includes(label)) return "broke";
    for (const delta of outcome.deltas) {
      if (delta.label !== label) continue;
      if (delta.broke === true) return "broke";
      if (delta.broke === null) sawNoLine = true;
      else sawHeld = true;
    }
    if ((outcome.unjudged ?? []).includes(label)) sawUnjudged = true;
    if ((outcome.heldWithoutFigure ?? []).includes(label)) sawHeld = true;
  }
  if (sawUnjudged) return "unjudged";
  if (sawNoLine) return "no-line";
  if (sawHeld) return "held";
  return "not-measured";
};

/**
 * The one answer to "what did the labs rule about this condition?".
 *
 * Every caller that counts breaking conditions, decides whether a change is a
 * repair, or prints a condition's status asks this rather than comparing the
 * narrowed `verdict` itself.
 *
 * `measureAt` records `ruling` directly from the lab's own answer, so for any
 * report this module produced that field is the answer. The fallback is for
 * outcomes assembled by hand and for records read back without it: there the
 * only evidence of a silence is a non-empty `unjudged` list, so a condition
 * carrying one is read as unjudged rather than as settled. That is the
 * conservative reading, and it is the reading the fifth review asked for.
 */
export const conditionRulingFor = (outcome: VariationOutcome): ConditionRuling => {
  if (outcome.ruling) return outcome.ruling;
  if ((outcome.brokeWithoutFigure ?? []).length > 0) return "broke";
  if (outcome.deltas.some((delta) => delta.broke === true)) return "broke";
  if (outcome.verdict === "breaks") return "broke";
  if (outcome.verdict === "not-run") return "not-run";
  if ((outcome.unjudged ?? []).length > 0) return "unjudged";
  return outcome.verdict === "degrades" ? "degraded" : "held";
};

/**
 * Figures that broke before and are not demonstrably held now.
 *
 * "Not still broken" is not the same as "fixed": a figure the lab stopped
 * ruling on is a break still open. Only `held` closes one.
 */
export const stillOpenAfter = (after: VariationReport, before: Iterable<string>): string[] =>
  [...before].filter((label) => labRulingFor(after, label) !== "held");

/** Of those, the ones nobody judged rather than the ones that still fail. */
export const wentUnjudgedAfter = (after: VariationReport, before: Iterable<string>): string[] =>
  [...before].filter((label) => {
    const ruling = labRulingFor(after, label);
    return ruling === "unjudged" || ruling === "not-measured";
  });

/**
 * Re-measure the winning candidate across a realistic spread of conditions.
 *
 * `inputs` is the proposal the candidate was built from, because that is what
 * the tools take. The candidate record keeps the tools' outputs, not their
 * inputs, so a caller that wants this must hold on to the proposal; nothing
 * here can reconstruct a beam's dimensions from its safety factor.
 */
export const runVariations = async (args: {
  candidate: { id: string; title: string; domain?: LabResults["domain"]; smiles?: string };
  /** The proposal the candidate was measured from. */
  inputs: Record<string, unknown>;
  labs?: VariationLabs;
  /** Alternative materials to try, by name, looked up in the real table. */
  materialAlternatives?: string[];
  pythonPath?: string;
  signal?: AbortSignal;
}): Promise<VariationReport> => {
  const labs = args.labs ?? realVariationLabs;
  const domain = args.candidate.domain;
  const options = { pythonPath: args.pythonPath, signal: args.signal };
  const base: VariationReport = {
    candidateId: args.candidate.id,
    candidateTitle: args.candidate.title,
    domain,
    baseline: {},
    outcomes: [],
    notModelled: NOT_MODELLED[String(domain)] ?? [],
    survived: [],
    broke: [],
  };

  const finish = (report: VariationReport): VariationReport => {
    const everyLabel = new Map<string, Set<string>>();
    const brokeUnder = new Map<string, string[]>();
    // Which subsystem a broken figure belongs to, so a reader does not have to
    // parse it back out of the label.
    const brokeOn = new Map<string, string>();
    for (const outcome of report.outcomes) {
      for (const delta of outcome.deltas) {
        if (!everyLabel.has(delta.label)) everyLabel.set(delta.label, new Set());
        everyLabel.get(delta.label)!.add(outcome.condition.key);
        if (delta.broke === true && outcome.subsystem) brokeOn.set(delta.label, outcome.subsystem);
        if (delta.broke === true) brokeUnder.set(delta.label, [...(brokeUnder.get(delta.label) ?? []), outcome.condition.label]);
      }
      /*
       * A failure the lab stated without a comparable figure counts the same.
       * Leaving it out kept `broke` empty, so analysis-agents never called the
       * repair engine, for a run the lab had plainly called a failure.
       */
      for (const label of outcome.brokeWithoutFigure ?? []) {
        if (!everyLabel.has(label)) everyLabel.set(label, new Set());
        everyLabel.get(label)!.add(outcome.condition.key);
        if (outcome.subsystem) brokeOn.set(label, outcome.subsystem);
        brokeUnder.set(label, [...(brokeUnder.get(label) ?? []), outcome.condition.label]);
      }
    }
    report.broke = [...brokeUnder.entries()].map(([label, underConditions]) => ({
      label,
      underConditions,
      ...(brokeOn.has(label) ? { subsystem: brokeOn.get(label)! } : {}),
    }));
    /*
     * A figure that could not be judged at some condition has not survived
     * every condition tried -- nobody looked. It is left out of both lists.
     */
    const unjudgedSomewhere = new Set<string>();
    for (const outcome of report.outcomes) {
      for (const label of outcome.unjudged ?? []) unjudgedSomewhere.add(label);
    }
    report.survived = [...everyLabel.keys()].filter(
      (label) => !brokeUnder.has(label) && !unjudgedSomewhere.has(label)
    );
    return report;
  };

  /*
   * Every subsystem is measured, not just the first that matches.
   *
   * Each branch below used to end in `return finish(base)`, so a candidate
   * describing both a beam and a heat path had only its beam measured and the
   * rest silently dropped -- the report looked complete because nothing said
   * otherwise. Each branch now hands its result to this accumulator and falls
   * through to the next.
   */
  type Subsystem = {
    key: string;
    label: string;
    baseline: Record<string, number | string>;
    outcomes: VariationOutcome[];
    error?: string;
  };
  const subsystems: Subsystem[] = [];

  /** Takes what the branch just measured and clears the slate for the next. */
  const takeSubsystem = (key: string, label: string, error?: string): void => {
    subsystems.push({ key, label, baseline: base.baseline, outcomes: [...base.outcomes], error });
    base.baseline = {};
    base.outcomes = [];
  };

  /*
   * A lab that throws while one subsystem is measured fails that subsystem,
   * not the whole report.
   *
   * A lab that answered with an error was already contained to its subsystem;
   * one that threw (a timeout, a crash, a spawn failure) went straight to the
   * catch at the bottom, and every other subsystem -- measured already, or
   * not yet reached -- was thrown away with it. Now the throw becomes that
   * subsystem's error and the rest are still measured.
   *
   * Two cases keep exactly the old report. A cancelled run still ends the
   * whole run, as before. And when no subsystem measured anything, the report
   * is the one the first throw used to produce, taken as it stood at that
   * moment, so nothing changes for a candidate with nothing else to show.
   */
  let firstThrow: { report: VariationReport; message: string } | undefined;
  const guardSubsystem = async (measure: () => Promise<string | undefined>): Promise<string | undefined> => {
    try {
      return await measure();
    } catch (error) {
      if (args.signal?.aborted) throw error;
      const message = error instanceof Error ? error.message.slice(0, 140) : "unknown error";
      firstThrow ??= { report: { ...base, baseline: { ...base.baseline }, outcomes: [...base.outcomes] }, message };
      return `The lab failed while measuring this subsystem: ${message}.`;
    }
  };

  /*
   * Figures are named for their subsystem only when more than one was
   * measured. With a single subsystem there is nothing to disambiguate, so the
   * output stays exactly as it was; with two, "safety factor" alone would be
   * ambiguous and the condition keys would collide outright.
   */
  const mergeSubsystems = (): VariationReport => {
    const measured = subsystems.filter((entry) => entry.outcomes.length > 0);
    const qualify = measured.length > 1;
    const merged: VariationReport = {
      ...base,
      baseline: {},
      outcomes: [],
      subsystems: subsystems.map(({ key, label, outcomes, error }) => ({
        key,
        label,
        measured: outcomes.length,
        ...(error ? { error } : {}),
      })),
    };

    for (const entry of subsystems) {
      for (const [field, value] of Object.entries(entry.baseline)) {
        merged.baseline[qualify ? `${entry.key}.${field}` : field] = value;
      }
      for (const outcome of entry.outcomes) {
        /*
         * Attribution and naming are two different things, and only naming has
         * to wait for a second subsystem.
         *
         * A break carries its subsystem so the redesign engine can find the
         * levers that belong to it. For a beam or a circuit the domain answers
         * that on its own -- LEVERS has an "engineering" and a "circuit"
         * bucket -- but physics has no bucket at all, so an untagged dynamics
         * break resolved to no levers and `runRedesign` reported that nothing
         * in this software changes a physical design variable, while
         * `runHarden`, on the same inputs and the same labs, kept a cooling
         * change. One run, two contradictory claims.
         *
         * So a dynamics outcome is attributed even when it is the only
         * subsystem measured. The others are left exactly as they were,
         * because renaming or re-tagging a single-subsystem beam report would
         * change output that nothing asked to change.
         */
        const attributeAlone = entry.key === "dynamics";
        merged.outcomes.push(
          qualify
            ? {
                ...outcome,
                subsystem: entry.key,
                condition: {
                  ...outcome.condition,
                  key: `${entry.key}:${outcome.condition.key}`,
                  label: `${outcome.condition.label} (${entry.label})`,
                },
                deltas: outcome.deltas.map((delta) => ({ ...delta, label: `${delta.label} (${entry.label})` })),
                // Qualified alongside the deltas, or "survived" would not
                // recognise the figure it is meant to hold back.
                ...(outcome.unjudged
                  ? { unjudged: outcome.unjudged.map((label) => `${label} (${entry.label})`) }
                  : {}),
                ...(outcome.brokeWithoutFigure
                  ? { brokeWithoutFigure: outcome.brokeWithoutFigure.map((label) => `${label} (${entry.label})`) }
                  : {}),
                ...(outcome.heldWithoutFigure
                  ? { heldWithoutFigure: outcome.heldWithoutFigure.map((label) => `${label} (${entry.label})`) }
                  : {}),
              }
            : attributeAlone
              ? { ...outcome, subsystem: entry.key }
              : outcome
        );
      }
    }

    // Nothing measured anywhere: the subsystems' own reasons are the report's.
    const errors = subsystems.map((entry) => entry.error).filter((entry): entry is string => Boolean(entry));
    if (merged.outcomes.length === 0 && errors.length > 0) merged.error = errors.join(" ");
    return finish(merged);
  };

  try {
    if (domain === "engineering" && args.inputs.beam) {
      const subsystemError = await guardSubsystem(async (): Promise<string | undefined> => {
      const beam = args.inputs.beam as Record<string, unknown>;
      const unresolved = materialUnresolvedReason(beam);
      if (unresolved) return unresolved;
      const baseReply = (await labs.runBeamBending(beam as Record<string, number>, options)) as Record<string, unknown>;
      if (baseReply.error) return `The beam lab rejected the candidate's own figures: ${String(baseReply.error)}.`;
      base.baseline = {
        safetyFactor: num(baseReply.safety_factor) ?? 0,
        stressMPa: num(baseReply.max_bending_stress_MPa) ?? 0,
        deflectionMm: num(baseReply.max_deflection_mm) ?? 0,
        safetyVerdict: String(baseReply.safety_verdict ?? "unknown"),
      };

      const conditions: { condition: Condition; inputs: Record<string, unknown> }[] = [
        {
          condition: {
            key: "load-125",
            label: "25% over the stated load",
            kind: "load",
            basis: "a routine design margin: the load a structure actually sees is rarely the load it was sized for.",
          },
          inputs: scale(beam, "load_N_per_m", 1.25),
        },
        {
          condition: {
            key: "load-150",
            label: "50% over the stated load",
            kind: "load",
            basis: "an overload case, to find where the lab's own safety verdict turns over.",
          },
          inputs: scale(beam, "load_N_per_m", 1.5),
        },
        {
          condition: {
            key: "tolerance-thin",
            label: "5% under on section height",
            kind: "tolerance",
            basis: "ordinary manufacturing tolerance. Height enters the second moment of area cubed, so it is the dimension that matters most.",
          },
          inputs: scale(beam, "height_m", 0.95),
        },
        {
          condition: {
            key: "tolerance-narrow",
            label: "5% under on section width",
            kind: "tolerance",
            basis: "the same tolerance on the dimension that enters linearly, for comparison.",
          },
          inputs: scale(beam, "width_m", 0.95),
        },
      ];

      for (const entry of conditions) {
        if (args.signal?.aborted) break;
        base.outcomes.push(
          await measureAt({
            condition: entry.condition,
            run: async () => (await labs.runBeamBending(entry.inputs as Record<string, number>, options)) as Record<string, unknown>,
            watched: BEAM_WATCHED,
            baseReply,
          })
        );
      }

      // A supply substitution, with the substitute's real properties read out
      // of the materials table rather than assumed.
      for (const name of args.materialAlternatives ?? []) {
        if (args.signal?.aborted) break;
        let material: Awaited<ReturnType<typeof runMaterialLookup>>;
        try {
          material = await labs.runMaterialLookup({ name }, options);
        } catch (error) {
          base.outcomes.push({
            condition: { key: `material-${name}`, label: `built from ${name}`, kind: "material", basis: "a substitution the supplier might make." },
            measured: {},
            deltas: [],
            verdict: "not-run",
            note: `The materials table could not be read: ${error instanceof Error ? error.message.slice(0, 100) : "unknown error"}.`,
          });
          continue;
        }
        const condition: Condition = {
          key: `material-${name}`,
          label: `built from ${material.query}`,
          kind: "material",
          basis: `modulus and yield strength read from the ${material.source} materials table, not assumed.`,
        };
        if (material.youngsModulusPa == null || material.yieldStrengthPa == null) {
          base.outcomes.push({
            condition,
            measured: {},
            deltas: [],
            verdict: "not-run",
            note: `The table has no ${material.youngsModulusPa == null ? "Young's modulus" : "yield strength"} for ${material.query}, so this substitution cannot be measured. Filling it in with a typical value would be a guess presented as a measurement.`,
          });
          continue;
        }
        base.outcomes.push(
          await measureAt({
            condition,
            run: async () =>
              (await labs.runBeamBending(
                { ...(beam as Record<string, number>), youngs_modulus_Pa: material.youngsModulusPa!, yield_strength_Pa: material.yieldStrengthPa! },
                options
              )) as Record<string, unknown>,
            watched: BEAM_WATCHED,
            baseReply,
          })
        );
      }
        return undefined;
      });
      takeSubsystem("beam", "beam bending", subsystemError);
    }

    if (domain === "engineering" && args.inputs.column) {
      const subsystemError = await guardSubsystem(async (): Promise<string | undefined> => {
      const column = args.inputs.column as Record<string, unknown>;
      const unresolved = materialUnresolvedReason(column);
      if (unresolved) return unresolved;
      const axialLoadKN = num(column.axial_load_kN ?? column.axialLoadKN);
      const COLUMN_WATCHED = columnWatched(axialLoadKN);
      const baseReply = (await labs.runColumnBuckling(column, options)) as Record<string, unknown>;
      if (baseReply.error) return `The column lab rejected the candidate's own figures: ${String(baseReply.error)}.`;
      base.baseline = { eulerCriticalLoadKN: num(baseReply.euler_critical_load_kN) ?? 0 };
      base.outcomes.push(
        await measureAt({
          condition: {
            key: "tolerance-thin",
            label: "5% under on section height",
            kind: "tolerance",
            basis: "ordinary manufacturing tolerance on the dimension that sets the minimum second moment of area.",
          },
          run: async () => (await labs.runColumnBuckling(scale(column, "height_m", 0.95), options)) as Record<string, unknown>,
          watched: COLUMN_WATCHED,
          baseReply,
        })
      );
        return undefined;
      });
      takeSubsystem("column", "column buckling", subsystemError);
    }

    if (domain === "engineering" && args.inputs.conduction) {
      const subsystemError = await guardSubsystem(async (): Promise<string | undefined> => {
      // Temperature is genuinely an input here -- Fourier's law takes the
      // temperature difference across the wall -- so unlike every other
      // domain, this one can really be measured hot.
      const conduction = args.inputs.conduction as Record<string, unknown>;
      const unresolved = materialUnresolvedReason(conduction);
      if (unresolved) return unresolved;
      const baseReply = (await labs.runHeatConduction(conduction as Record<string, number>, options)) as Record<string, unknown>;
      if (baseReply.error) return `The heat lab rejected the candidate's own figures: ${String(baseReply.error)}.`;
      base.baseline = { heatFlowW: num(baseReply.heat_flow_W) ?? 0 };
      base.notModelled = [];
      for (const [key, factor, label] of [
        ["temperature-hot", 1.5, "50% larger temperature difference across the wall"],
        ["temperature-cold", 0.5, "half the temperature difference across the wall"],
      ] as const) {
        if (args.signal?.aborted) break;
        base.outcomes.push(
          await measureAt({
            condition: {
              key,
              label,
              kind: "temperature",
              basis: "Fourier's law takes the temperature difference directly, so this is a real input to the tool rather than a derating guess.",
            },
            run: async () => (await labs.runHeatConduction(scale(conduction, "delta_T_K", factor) as Record<string, number>, options)) as Record<string, unknown>,
            watched: HEAT_WATCHED,
            baseReply,
          })
        );
      }
        return undefined;
      });
      takeSubsystem("conduction", "heat path", subsystemError);
    }

    /*
     * The dynamics block, for the two domains whose candidate schemas offer
     * one. It is a subsystem in its own right: an engineering candidate can
     * describe a beam AND a thermal run, and each is judged by its own lab.
     */
    if ((domain === "physics" || domain === "engineering") && dynamicsBlock(args.inputs)) {
      const subsystemError = await (async (): Promise<string | undefined> => {
        const block = dynamicsBlock(args.inputs)!;
        const runner = labs.runDynamics;
        /*
         * No lab, no measurement, and nothing that could be mistaken for one.
         * This is the case a caller hits with an older fake or a build without
         * Python, and reporting it as a quiet pass would be the exact fiction
         * this module exists to avoid.
         */
        if (!runner) {
          return "The dynamics lab was not available to this run, so the candidate's dynamics block was not measured at all.";
        }
        const call = async (next: Record<string, unknown>) =>
          (await runner(next as unknown as DynamicsArgs, options)) as unknown as Record<string, unknown>;

        const baseReply = await call(block);
        if (baseReply.error) return `The dynamics lab rejected the candidate's own figures: ${String(baseReply.error)}.`;

        const limit = dynamicsLimit(block);
        const watched = dynamicsWatched(block);
        const figures = (baseReply.figures as Record<string, unknown> | undefined) ?? {};
        base.baseline = {};
        for (const figure of watched) {
          const value = num(figures[figure.key]);
          if (value !== undefined) base.baseline[figure.key] = value;
        }
        base.baseline.kind = String(block.kind);
        base.baseline.verdict = String(baseReply.verdict ?? "unjudged");
        /*
         * Figures the run never reached, named. Leaving them out entirely
         * would be honest about the number and silent about the gap, and a
         * reader cannot tell a figure the lab could not produce from one
         * nobody asked for.
         */
        const unreached = watched
          .filter((figure) => figures[figure.key] === null)
          .map((figure) => ({
            key: `unreached-${figure.key}`,
            label: figure.label,
            why: `the ${String(block.kind)} run did not reach it within the ${num(block.duration_s) ?? "stated"} s simulated, so the lab returns no value for it rather than extrapolating one. Where a condition below does reach it, the lab's own verdict stands; where none does, it is unjudged rather than passed.`,
          }));
        base.notModelled = limit
          ? unreached
          : [
              ...unreached,
              {
                key: "pass-fail",
                label: "a pass or fail on these figures",
                why: `the proposal states no limit for the ${String(block.kind)} run, and the dynamics lab never supplies one of its own, so every figure below is reported without a verdict.`,
              },
            ];

        for (const { condition, inputs } of dynamicsConditions(block)) {
          if (args.signal?.aborted) break;
          base.outcomes.push(
            await measureAt({
              condition,
              run: () => call(inputs),
              watched,
              baseReply,
              ...(limit
                ? {
                    limit: {
                      key: String(limit.figure),
                      label:
                        (DYNAMICS_FIGURES[String(block.kind) as DynamicsKind] ?? []).find(
                          (figure) => figure.key === String(limit.figure)
                        )?.label ?? String(limit.figure),
                      /*
                       * The lab's own word, and nothing inferred from it: any
                       * value that is not "fails" or "meets" is no ruling at
                       * all, which is what an unreached event returns.
                       */
                      ruling: (reply) =>
                        reply.verdict === "fails" ? "fails" : reply.verdict === "meets" ? "meets" : null,
                    },
                  }
                : {
                    noLine: true,
                    note: "Measured, but not judged: the proposal states no limit for this run.",
                  }),
            })
          );
        }
        return undefined;
      })();
      takeSubsystem("dynamics", `dynamics (${String(dynamicsBlock(args.inputs)!.kind)})`, subsystemError);
    }

    if (domain === "business" && args.inputs.unitEconomics) {
      const subsystemError = await guardSubsystem(async (): Promise<string | undefined> => {
      /*
       * The physical axes do not all exist for a business model, and pretending
       * otherwise would be the fiction this module is built to avoid. There is
       * no temperature and no mechanical load. What a subscription actually
       * lives or dies by is the cost of acquiring a customer, how long they
       * stay, and what they pay -- so those are varied, each by changing a real
       * input to the real unit-economics lab, and the verdict comes from the
       * rule that lab applies itself.
       */
      const economics = args.inputs.unitEconomics as { arpuPerMonth: number; grossMarginPct: number; churnPerMonth: number; cac: number };
      const baseReply = (await labs.runUnitEconomics(economics, options)) as Record<string, unknown>;
      if (baseReply.error) return `The unit-economics lab rejected the candidate's own figures: ${String(baseReply.error)}.`;
      base.baseline = {
        ltv: num(baseReply.ltv) ?? 0,
        ltvToCac: num(baseReply.ltv_to_cac) ?? 0,
        paybackMonths: num(baseReply.payback_months) ?? 0,
        verdict: String(baseReply.verdict ?? "unknown"),
      };

      const watched: Watched[] = [
        {
          key: "ltvToCac",
          label: "lifetime value over acquisition cost",
          read: (reply) => num(reply.ltv_to_cac),
          standard: 'the lab calls it healthy at 3x or better with payback inside 18 months, risky at 1.5x, underwater below that',
          broke: (_baseline, _varied, reply, baseRef) => {
            const after = ECONOMICS_RANK[String(reply.verdict)] ?? 2;
            const before = ECONOMICS_RANK[String(baseRef.verdict)] ?? 2;
            return after < before || after === 0;
          },
        },
        {
          key: "ltv",
          label: "lifetime value",
          read: (reply) => num(reply.ltv),
          standard: "no pass/fail line of its own; it is the ratio to acquisition cost that carries the verdict",
        },
        {
          key: "paybackMonths",
          label: "payback period",
          read: (reply) => num(reply.payback_months),
          standard: "the lab requires payback inside 18 months for a healthy verdict",
        },
      ];

      const sweeps: { condition: Condition; inputs: typeof economics }[] = [
        {
          condition: {
            key: "cac-150",
            label: "acquisition cost 50% higher",
            kind: "supply",
            basis: "paid acquisition prices move with auction competition, and a 50% rise within a year is unremarkable.",
          },
          inputs: { ...economics, cac: economics.cac * 1.5 },
        },
        {
          condition: {
            key: "cac-200",
            label: "acquisition cost doubled",
            kind: "supply",
            basis: "the case that finds where the lab's own verdict turns over.",
          },
          inputs: { ...economics, cac: economics.cac * 2 },
        },
        {
          condition: {
            key: "churn-150",
            label: "churn 50% worse",
            kind: "load",
            basis: "the real load on a subscription. Expected lifetime is 1/churn, so this shortens it by a third.",
          },
          inputs: { ...economics, churnPerMonth: economics.churnPerMonth * 1.5 },
        },
        {
          condition: {
            key: "churn-200",
            label: "churn doubled",
            kind: "load",
            basis: "the same load, pushed until something gives.",
          },
          inputs: { ...economics, churnPerMonth: economics.churnPerMonth * 2 },
        },
        {
          condition: {
            key: "price-down",
            label: "10% price cut",
            kind: "tolerance",
            basis: "the ordinary spread between list price and what customers actually pay after discounts and promotions.",
          },
          inputs: { ...economics, arpuPerMonth: economics.arpuPerMonth * 0.9 },
        },
        {
          condition: {
            key: "margin-down",
            label: "gross margin 5 points lower",
            kind: "material",
            basis: "the cost-of-goods equivalent of a supply substitution: a worse rate from the manufacturer or fulfilment partner.",
          },
          inputs: { ...economics, grossMarginPct: economics.grossMarginPct - 5 },
        },
      ];

      for (const sweep of sweeps) {
        if (args.signal?.aborted) break;
        base.outcomes.push(
          await measureAt({
            condition: sweep.condition,
            run: async () => (await labs.runUnitEconomics(sweep.inputs, options)) as Record<string, unknown>,
            watched,
            baseReply,
          })
        );
      }
        return undefined;
      });
      takeSubsystem("unitEconomics", "unit economics", subsystemError);
    }

    if (domain === "circuit" && Array.isArray(args.inputs.netlist)) {
      const subsystemError = await guardSubsystem(async (): Promise<string | undefined> => {
      const netlist = args.inputs.netlist as CircuitComponent[];
      /*
       * The solver reports voltages and currents and draws no line of its own,
       * which is why every circuit figure used to come back with broke: null --
       * truthful, but it meant a circuit could never fail a varied condition.
       *
       * The line has to come from the design, not from here. A proposal that
       * states what the circuit must deliver, or what its parts are rated for,
       * gives a standard the inventor themselves set; absent that, there is
       * still no line and the figures keep saying so. Nothing below invents a
       * threshold.
       */
      const requirements = (args.inputs.circuitRequirements ?? args.inputs.requirements) as
        | { outputVoltsMin?: number; outputVoltsMax?: number; resistorPowerRatingW?: number }
        | undefined;
      /*
       * A proposal states its requirement in the explorer's own schema, so the
       * window is read from target_voltage and output_tolerance_pct when no
       * explicit block was supplied. A target with no tolerance is still not a
       * line -- "about 5 V" does not say how far off is too far -- so a missing
       * tolerance leaves the figure with no standard rather than a guessed one.
       */
      const target = num(args.inputs.target_voltage ?? args.inputs.targetVoltage);
      const tolerancePct = num(args.inputs.output_tolerance_pct ?? args.inputs.outputTolerancePct);
      const band = target !== undefined && tolerancePct !== undefined ? Math.abs(target * (tolerancePct / 100)) : undefined;
      const outputMin = num(requirements?.outputVoltsMin) ?? (band !== undefined ? target! - band : undefined);
      const outputMax = num(requirements?.outputVoltsMax) ?? (band !== undefined ? target! + band : undefined);
      const powerRating =
        num(requirements?.resistorPowerRatingW) ??
        num(args.inputs.resistor_power_rating_W ?? args.inputs.resistorPowerRatingW);
      const baseReply = await labs.runCircuit(netlist, options);
      const nodeOf = (reply: { nodeVoltages: Record<string, number> }) => {
        const names = Object.keys(reply.nodeVoltages).filter((name) => name !== "0" && name.toLowerCase() !== "gnd");
        return names.sort()[names.length - 1] ?? names[0];
      };
      const watchNode = nodeOf(baseReply);
      /*
       * The worst single resistor, not the total. A resistor burns out on its
       * own dissipation; summing the board tells you nothing about whether any
       * one part is over its rating.
       */
      const worstResistor = (reply: Awaited<ReturnType<typeof runCircuit>>) => {
        const resistors = reply.elements.filter((element) => element.kind === "R" && typeof element.power === "number");
        if (resistors.length === 0) return undefined;
        return resistors.reduce((worst, element) => ((element.power ?? 0) > (worst.power ?? 0) ? element : worst));
      };
      const baseWorst = worstResistor(baseReply);
      base.baseline = {
        outputNode: watchNode,
        outputVolts: baseReply.nodeVoltages[watchNode] ?? 0,
        totalPowerW: baseReply.totalResistorPowerW,
        ...(baseWorst ? { worstResistorPowerW: baseWorst.power ?? 0, worstResistorName: baseWorst.name } : {}),
      };

      const asReply = (reply: Awaited<ReturnType<typeof runCircuit>>): Record<string, unknown> => {
        const worst = worstResistor(reply);
        return {
          outputVolts: reply.nodeVoltages[watchNode],
          totalPowerW: reply.totalResistorPowerW,
          ...(worst ? { worstResistorPowerW: worst.power, worstResistorName: worst.name } : {}),
        };
      };
      const watched: Watched[] = [
        {
          key: "outputVolts",
          label: `voltage at node ${watchNode}`,
          read: (reply) => num(reply.outputVolts),
          standard:
            outputMin !== undefined || outputMax !== undefined
              ? `the design requires ${watchNode} between ${outputMin ?? "any"} V and ${outputMax ?? "any"} V`
              : "no pass/fail line: the solver is not told what the circuit is required to deliver",
          ...(outputMin !== undefined || outputMax !== undefined
            ? {
                broke: (_baseline: number, varied: number) =>
                  (outputMin !== undefined && varied < outputMin) || (outputMax !== undefined && varied > outputMax),
              }
            : {}),
        },
        {
          key: "worstResistorPowerW",
          label: "power in the hottest resistor",
          read: (reply) => num(reply.worstResistorPowerW),
          standard:
            powerRating !== undefined
              ? `the design rates its resistors at ${powerRating} W`
              : "no pass/fail line: the design does not state what its resistors are rated for",
          ...(powerRating !== undefined
            ? { broke: (_baseline: number, varied: number) => varied > powerRating }
            : {}),
        },
        {
          key: "totalPowerW",
          label: "total resistor power",
          read: (reply) => num(reply.totalPowerW),
          standard: "no pass/fail line: a board total is not a rating; it is the hottest single part that fails",
        },
      ];
      const baseAs = asReply(baseReply);

      for (const [key, factor, label, basis] of [
        ["tolerance-high", 1.05, "every resistor 5% high", "the tolerance band of ordinary carbon-film and thick-film parts."],
        ["tolerance-low", 0.95, "every resistor 5% low", "the other end of the same tolerance band."],
      ] as const) {
        if (args.signal?.aborted) break;
        base.outcomes.push(
          await measureAt({
            condition: { key, label, kind: "tolerance", basis },
            run: async () =>
              asReply(await labs.runCircuit(netlist.map((part) => (part.kind === "R" ? { ...part, value: part.value * factor } : part)), options)),
            watched,
            baseReply: baseAs,
          })
        );
      }
      for (const [key, factor, label] of [
        ["supply-high", 1.1, "supply 10% high"],
        ["supply-low", 0.9, "supply 10% low"],
      ] as const) {
        if (args.signal?.aborted) break;
        base.outcomes.push(
          await measureAt({
            condition: {
              key,
              label,
              kind: "supply",
              basis: "a mains-derived or battery supply is not held to its nominal value, and ±10% is the usual allowance.",
            },
            run: async () =>
              asReply(await labs.runCircuit(netlist.map((part) => (part.kind === "V" ? { ...part, value: part.value * factor } : part)), options)),
            watched,
            baseReply: baseAs,
          })
        );
      }
        return undefined;
      });
      takeSubsystem("circuit", "circuit", subsystemError);
    }

    if ((domain === "drug" || domain === "biology") && args.candidate.smiles) {
      // Captured at the guard: the closure below cannot carry the narrowing.
      const smiles = args.candidate.smiles;
      const subsystemError = await guardSubsystem(async (): Promise<string | undefined> => {
      const receptor = String(args.inputs.receptor_key ?? args.inputs.receptorKey ?? "");
      if (!receptor) return "No receptor was recorded for this candidate, so there is nothing to re-dock against.";
      const baseDock = await labs.runDock(smiles, receptor, options);
      base.baseline = { bestAffinityKcalPerMol: baseDock.bestAffinity, exhaustiveness: baseDock.exhaustiveness };
      /*
       * Not a bare repeat. The lab pins Vina's seed at 42
       * (tools/lab-runner/runner.py:208), so docking the same input twice
       * returns the same number every time: a condition that cannot fail,
       * reporting a robustness it never tested. Cutting the search budget is a
       * real input the tool takes, and it asks the question that matters --
       * whether the reported affinity is a property of the compound or an
       * artefact of how hard the search looked for it.
       */
      base.outcomes.push(
        await measureAt({
          condition: {
            key: "search-budget",
            label: "search budget cut to a quarter",
            kind: "repeat",
            basis:
              "Vina's seed is fixed at 42, so re-running the same input measures nothing. Exhaustiveness is a real input: if the affinity moves when the search is cut, the figure is partly an artefact of search effort rather than of the compound.",
          },
          run: async () => {
            const again = await labs.runDock(args.candidate.smiles!, receptor, { ...options, exhaustiveness: 2 });
            return { bestAffinity: again.bestAffinity };
          },
          watched: [
            {
              key: "bestAffinityKcalPerMol",
              label: "best docked binding affinity",
              read: (reply) => num(reply.bestAffinity),
              standard:
                "no pass/fail line; but Vina's own stated error is around 2 kcal/mol, so a repeat moving by more than that means the ranking rests on noise",
              broke: (baseline, varied) => Math.abs(varied - baseline) > 2,
            },
          ],
          baseReply: { bestAffinity: baseDock.bestAffinity },
        })
      );
        return undefined;
      });
      takeSubsystem("docking", "docking", subsystemError);
    }

    // At least one subsystem matched, whether or not its lab answered.
    if (firstThrow && subsystems.every((entry) => entry.outcomes.length === 0)) {
      return { ...firstThrow.report, error: `Varying the conditions failed: ${firstThrow.message}.` };
    }
    if (subsystems.length > 0) return mergeSubsystems();

    return {
      ...base,
      error: `Nothing in this software varies operating conditions for the ${domain ?? "unknown"} domain, and the candidate's own inputs were not recorded in a form these tools take.`,
    };
  } catch (error) {
    return { ...base, error: `Varying the conditions failed: ${error instanceof Error ? error.message.slice(0, 140) : "unknown error"}.` };
  }
};

/** The report as text, for the stages that read it and for the record. */
export const describeVariation = (report: VariationReport): string => {
  if (report.error) return `Varied conditions: ${report.error}`;
  const lines: string[] = [
    `Varied conditions for "${report.candidateTitle}" — the same tools run again at ${report.outcomes.length} other operating point${report.outcomes.length === 1 ? "" : "s"}:`,
  ];
  for (const outcome of report.outcomes) {
    /*
     * The same helper the counting does, so a line can never say "holds" above
     * its own note saying nothing was judged there.
     */
    const ruling = conditionRulingFor(outcome);
    const mark =
      ruling === "broke"
        ? "BREAKS"
        : ruling === "degraded"
          ? "degrades"
          : ruling === "unjudged"
            ? "unjudged"
            : ruling === "no-line"
              ? "no line drawn"
              : ruling === "not-run"
                ? "not run"
                : "holds";
    lines.push(`  ${outcome.condition.label} — ${mark}.`);
    for (const delta of outcome.deltas) {
      lines.push(
        `     ${delta.label}: ${delta.baseline} → ${delta.varied} (${delta.changePct > 0 ? "+" : ""}${delta.changePct}%)${delta.broke === true ? " — past the line the lab draws" : delta.broke === null ? " — no pass/fail line here" : ""}.`
      );
    }
    if (outcome.note) lines.push(`     ${outcome.note}`);
  }
  if (report.broke.length) {
    lines.push(
      `  Did not survive: ${report.broke.map((item) => `${item.label} (under ${item.underConditions.join(", ")})`).join("; ")}.`
    );
  }
  if (report.survived.length) {
    lines.push(`  Survived every condition tried: ${report.survived.join("; ")}.`);
  }
  if (report.notModelled.length) {
    lines.push(
      `  Not modelled by anything here, so untested rather than fine: ${report.notModelled.map((item) => `${item.label} (${item.why})`).join(" ")}`
    );
  }
  lines.push(
    `  "Degrades" means a figure moved by 10% or more without crossing a line any lab draws. That 10% is this tool's own threshold, not a standard from the lab.`
  );
  return lines.join("\n");
};
