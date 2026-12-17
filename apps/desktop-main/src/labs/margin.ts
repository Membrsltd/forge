import type { LabResults } from "../db.js";
import {
  realVariationLabs,
  dynamicsBlock,
  dynamicsLimit,
  type VariationLabs,
} from "./variation.js";
import type { CircuitComponent, DynamicsArgs } from "./lab-runner.js";

/**
 * How much room a design has before it breaks, and what breaks it together.
 *
 * The variation engine asks "does this hold at 125% load?" and answers yes or
 * no. That is a sample, not a margin: a design that holds at 125% and one that
 * holds at 400% both come back "holds", and nothing distinguishes the design
 * with room to spare from the one about to tip over.
 *
 * This sweeps the one input each lab really takes until the lab's own verdict
 * flips, and reports where that happened. Two things make it honest:
 *
 * The verdict is the lab's, never this module's. A beam flips when the beam
 * lab stops calling it safe; a business flips when the economics lab stops
 * calling it healthy; a circuit flips when it leaves the window the proposal
 * itself stated. Where a lab draws no line and the design states no
 * requirement, there is no margin to find and this says so rather than
 * inventing a threshold to measure against.
 *
 * The sweep is bounded, and a sweep that ran out of room says so. A design
 * that still holds at the end of its range is reported as "no flip inside the
 * range searched" -- not as having infinite margin, which would be a claim
 * about ground this never covered.
 *
 * Then the combined cases. Faults do not queue up politely: a supply 8% high
 * and resistors 4% high can each be survivable alone and fail together. Each
 * combined case loads two axes at a fraction of the room each was measured to
 * have on its own, so a case that fails is one where things safe apart were
 * not safe together. The fractions are stated in the result; nothing is
 * extrapolated, every case is measured.
 */

export const DEFAULT_MARGIN_BUDGET_MS = 3 * 60_000;
/** Coarse steps before bisecting, so one axis cannot spend the whole budget. */
export const DEFAULT_MAX_STEPS = 12;
/** Stop bisecting once the bracket is this tight, as a fraction. */
export const BISECTION_TOLERANCE = 0.01;

/** How far an axis is pushed before the search gives up on finding a flip. */
/** The widest an axis is pushed: the stated range every sweep works inside. */
export const MAX_FACTOR = 4;
export const MIN_FACTOR = 0.1;

const SAFETY_RANK: Record<string, number> = { safe: 2, marginal: 1, fails: 0 };
const ECONOMICS_RANK: Record<string, number> = { healthy: 2, risky: 1, underwater: 0 };

const num = (value: unknown): number | undefined => {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const materialUnresolvedReason = (block: Record<string, unknown>): string | undefined =>
  typeof block.materialUnresolved === "string" && block.materialUnresolved.trim()
    ? block.materialUnresolved.trim()
    : undefined;

const tidy = (value: number): number => Number(value.toFixed(6));

/**
 * One thing that can go wrong, and how to make it worse.
 *
 * `direction` is which way the axis has to move for the design to get worse,
 * so a sweep knows whether raising or lowering the value is the fault. Keeping
 * it explicit avoids a search that walks confidently in the safe direction and
 * reports no flip.
 */
export type MarginAxis = {
  key: string;
  label: string;
  /** The subsystem this axis belongs to, when the candidate has several. */
  subsystem: string;
  /** What is being changed, named for the reader. */
  variable: string;
  /** "up" when a larger value is the fault; "down" when a smaller one is. */
  direction: "up" | "down";
  /** The real-world reason this axis moves at all. */
  basis: string;
  /** Applies a multiplier to the proposal, or undefined if it does not apply. */
  apply: (inputs: Record<string, unknown>, factor: number) => Record<string, unknown> | undefined;
};

/** Where an axis stopped holding. */
export type MarginResult = {
  axis: string;
  label: string;
  subsystem: string;
  variable: string;
  direction: "up" | "down";
  basis: string;
  /** The verdict the lab gave the design as proposed. */
  nominalVerdict: string;
  /** The value the proposal states for this variable. */
  nominalValue?: number;
  /**
   * The multiplier at which the lab's verdict first changed, and the value
   * there. Absent when nothing flipped inside the range searched.
   */
  flipFactor?: number;
  flipValue?: number;
  flipVerdict?: string;
  /** flipFactor as a percentage of headroom, for reading: 1.4 -> "40% over". */
  headroomPct?: number;
  /** How far the search went when nothing flipped. */
  searchedTo?: number;
  /** Lab calls spent, so the cost of a sweep is visible. */
  labCalls: number;
  /** Set when there is no line to find a margin against. */
  noLine?: string;
  error?: string;
};

/** Two things going wrong at once. */
export type CombinedFault = {
  axes: string[];
  label: string;
  /** The fraction of each axis's own measured room that was applied. */
  fractionOfEachMargin: number;
  factors: number[];
  verdict: string;
  /** True when the pair failed although each part alone was survivable there. */
  failedTogether: boolean;
  note: string;
  error?: string;
};

export type MarginReport = {
  candidateId: string;
  candidateTitle: string;
  domain: LabResults["domain"];
  attempted: boolean;
  margins: MarginResult[];
  combined: CombinedFault[];
  stoppedBecause: "complete" | "budget" | "cancelled" | "no-axes";
  /** Axes never reached because the budget ran out; absent when all ran. */
  notReached?: string[];
  noAxes?: { domain: string; why: string };
  error?: string;
};

/** Replaces one numeric field of a nested block, leaving everything else. */
const scaleField = (
  inputs: Record<string, unknown>,
  group: string,
  field: string,
  factor: number
): Record<string, unknown> | undefined => {
  const block = inputs[group] as Record<string, unknown> | undefined;
  if (!block || typeof block !== "object") return undefined;
  const current = num(block[field]);
  if (current === undefined) return undefined;
  return { ...inputs, [group]: { ...block, [field]: tidy(current * factor) } };
};

const readField = (inputs: Record<string, unknown>, group: string, field: string): number | undefined =>
  num((inputs[group] as Record<string, unknown> | undefined)?.[field]);

const GROUND = new Set(["0", "gnd", "GND"]);

/** Scales every component of one kind in a netlist. */
const scaleNetlist = (
  inputs: Record<string, unknown>,
  kind: "V" | "R",
  factor: number
): Record<string, unknown> | undefined => {
  const netlist = inputs.netlist;
  if (!Array.isArray(netlist)) return undefined;
  const parts = netlist as CircuitComponent[];
  if (!parts.some((part) => part.kind === kind)) return undefined;
  return {
    ...inputs,
    netlist: parts.map((part) => (part.kind === kind ? { ...part, value: tidy(part.value * factor) } : part)),
  };
};

/**
 * The axes, per domain.
 *
 * Each is an input one of the real labs genuinely takes, moved in the
 * direction that makes the design worse. Nothing here is a new physical
 * quantity: these are the same fields the variation engine samples, swept
 * rather than spot-checked.
 */
export const AXES: Record<string, MarginAxis[]> = {
  engineering: [
    {
      key: "beam-load",
      label: "load on the beam",
      subsystem: "beam",
      variable: "beam.load_N_per_m",
      direction: "up",
      basis: "the distributed load is what the beam is sized for, and the one number most likely to be underestimated.",
      apply: (inputs, factor) => scaleField(inputs, "beam", "load_N_per_m", factor),
    },
    {
      key: "column-load",
      label: "axial load on the column",
      subsystem: "column",
      variable: "column.axial_load_kN",
      direction: "up",
      basis: "the stated axial load is what the Euler critical load has to beat.",
      apply: (inputs, factor) => scaleField(inputs, "column", "axial_load_kN", factor),
    },
    {
      key: "heat-delta",
      label: "temperature difference across the wall",
      subsystem: "conduction",
      variable: "conduction.delta_T_K",
      direction: "up",
      basis: "Fourier's law takes the temperature difference directly, so this is a real input rather than a proxy.",
      apply: (inputs, factor) => scaleField(inputs, "conduction", "delta_T_K", factor),
    },
  ],
  business: [
    {
      key: "cac",
      label: "cost of acquiring a customer",
      subsystem: "unitEconomics",
      variable: "unitEconomics.cac",
      direction: "up",
      basis: "acquisition cost is the figure that moves most between a plan and a real channel.",
      apply: (inputs, factor) => scaleField(inputs, "unitEconomics", "cac", factor),
    },
    {
      key: "churn",
      label: "monthly churn",
      subsystem: "unitEconomics",
      variable: "unitEconomics.churnPerMonth",
      direction: "up",
      basis: "churn sets lifetime value, and early estimates of it are usually optimistic.",
      apply: (inputs, factor) => scaleField(inputs, "unitEconomics", "churnPerMonth", factor),
    },
  ],
  circuit: [
    {
      key: "supply",
      label: "supply voltage",
      subsystem: "circuit",
      variable: "netlist (every source)",
      direction: "up",
      basis: "a mains-derived or battery rail is not held at its nominal value.",
      apply: (inputs, factor) => scaleNetlist(inputs, "V", factor),
    },
    {
      key: "resistor-tolerance",
      label: "resistor values",
      subsystem: "circuit",
      variable: "netlist (every resistor)",
      direction: "up",
      basis: "ordinary carbon-film and thick-film parts sit anywhere inside their tolerance band.",
      apply: (inputs, factor) => scaleNetlist(inputs, "R", factor),
    },
  ],
};

/**
 * Which dynamics inputs a figure moves with, and which way is worse.
 *
 * Keyed by kind, then figure, then the operator the proposal used, because the
 * direction is a property of the limit and not of the field: a peak temperature
 * held UNDER a limit gets worse as power rises, while the same temperature held
 * OVER one (a part that has to reach a working temperature) gets worse as power
 * falls. Reading the direction off the field name alone would sweep confidently
 * in the safe direction and report no flip.
 *
 * Only relationships that are monotonic in the lab's own model appear here.
 * Settling time is the clear omission: it falls as damping rises up to critical
 * damping and climbs again beyond it, so no single direction is honest, and
 * anything absent from this table is reported as a plain-words noLine rather
 * than swept in a direction nobody can defend.
 */
type DynamicsAxisSpec = { field: string; worse: "up" | "down"; label: string; basis: string };

const DEMAND = "what the design is asked to do, which is rarely the figure it was sized for.";
const CAPACITY = "a real part's value drifts from its drawing with tolerance, temperature and age.";

const DYNAMICS_AXES: Record<string, Record<string, Record<string, DynamicsAxisSpec[]>>> = {
  lumped_thermal: {
    peak_temperature_C: {
      "<=": [
        { field: "power_W", worse: "up", label: "dissipated power", basis: DEMAND },
        { field: "conductance_W_per_K", worse: "down", label: "cooling conductance", basis: CAPACITY },
      ],
      ">=": [
        { field: "power_W", worse: "down", label: "dissipated power", basis: DEMAND },
        { field: "conductance_W_per_K", worse: "up", label: "cooling conductance", basis: CAPACITY },
      ],
    },
    final_temperature_C: {
      "<=": [
        { field: "power_W", worse: "up", label: "dissipated power", basis: DEMAND },
        { field: "conductance_W_per_K", worse: "down", label: "cooling conductance", basis: CAPACITY },
      ],
      ">=": [
        { field: "power_W", worse: "down", label: "dissipated power", basis: DEMAND },
        { field: "conductance_W_per_K", worse: "up", label: "cooling conductance", basis: CAPACITY },
      ],
    },
    // tau = C / G exactly, so both directions are monotonic and exact.
    time_constant_s: {
      "<=": [
        { field: "heat_capacity_J_per_K", worse: "up", label: "thermal mass", basis: CAPACITY },
        { field: "conductance_W_per_K", worse: "down", label: "cooling conductance", basis: CAPACITY },
      ],
      ">=": [
        { field: "heat_capacity_J_per_K", worse: "down", label: "thermal mass", basis: CAPACITY },
        { field: "conductance_W_per_K", worse: "up", label: "cooling conductance", basis: CAPACITY },
      ],
    },
  },
  spring_mass_damper: {
    // x_eq = F/k, and the overshoot factor falls monotonically with the damping
    // ratio, so force up, stiffness down and damping down all raise the peak.
    peak_displacement_m: {
      "<=": [
        { field: "force_N", worse: "up", label: "step force", basis: DEMAND },
        { field: "stiffness_N_per_m", worse: "down", label: "spring rate", basis: CAPACITY },
        { field: "damping_N_s_per_m", worse: "down", label: "damping", basis: CAPACITY },
      ],
      ">=": [
        { field: "force_N", worse: "down", label: "step force", basis: DEMAND },
        { field: "stiffness_N_per_m", worse: "up", label: "spring rate", basis: CAPACITY },
      ],
    },
    /*
     * Force only, and deliberately.
     *
     * The lab returns final_displacement_m as x(duration_s), not the
     * equilibrium F/k (tools/lab-runner/dynamics.py). On a run that has not
     * settled, raising the stiffness moves the figure up and down as the phase
     * of the remaining oscillation shifts -- measured on the real lab at
     * 0.0208, 0.0608, 0.0693 then 0.0208 m across factors 1 to 1.25 -- so
     * there is no direction to sweep it in. A step force applied to a system
     * started at rest scales the whole solution linearly, so x(T) is exactly
     * proportional to it at any time, settled or not.
     */
    final_displacement_m: {
      "<=": [{ field: "force_N", worse: "up", label: "step force", basis: DEMAND }],
      ">=": [{ field: "force_N", worse: "down", label: "step force", basis: DEMAND }],
    },
    natural_frequency_hz: {
      "<=": [
        { field: "stiffness_N_per_m", worse: "up", label: "spring rate", basis: CAPACITY },
        { field: "mass_kg", worse: "down", label: "moving mass", basis: CAPACITY },
      ],
      ">=": [
        { field: "stiffness_N_per_m", worse: "down", label: "spring rate", basis: CAPACITY },
        { field: "mass_kg", worse: "up", label: "moving mass", basis: CAPACITY },
      ],
    },
    damping_ratio: {
      "<=": [{ field: "damping_N_s_per_m", worse: "up", label: "damping", basis: CAPACITY }],
      ">=": [{ field: "damping_N_s_per_m", worse: "down", label: "damping", basis: CAPACITY }],
    },
  },
  battery_discharge: {
    runtime_s: {
      ">=": [
        { field: "load_W", worse: "up", label: "electrical load", basis: DEMAND },
        { field: "capacity_Ah", worse: "down", label: "cell capacity", basis: CAPACITY },
        { field: "internal_resistance_ohm", worse: "up", label: "internal resistance", basis: CAPACITY },
      ],
      "<=": [
        { field: "load_W", worse: "down", label: "electrical load", basis: DEMAND },
        { field: "capacity_Ah", worse: "up", label: "cell capacity", basis: CAPACITY },
      ],
    },
    energy_delivered_Wh: {
      ">=": [
        { field: "capacity_Ah", worse: "down", label: "cell capacity", basis: CAPACITY },
        { field: "internal_resistance_ohm", worse: "up", label: "internal resistance", basis: CAPACITY },
      ],
      "<=": [{ field: "capacity_Ah", worse: "up", label: "cell capacity", basis: CAPACITY }],
    },
  },
  motion: {
    impact_speed_m_s: {
      "<=": [
        { field: "initial_height_m", worse: "up", label: "drop height", basis: DEMAND },
        { field: "initial_speed_m_s", worse: "up", label: "release speed", basis: DEMAND },
      ],
      ">=": [
        { field: "initial_height_m", worse: "down", label: "drop height", basis: DEMAND },
        { field: "initial_speed_m_s", worse: "down", label: "release speed", basis: DEMAND },
      ],
    },
    range_m: {
      "<=": [{ field: "initial_speed_m_s", worse: "up", label: "release speed", basis: DEMAND }],
      ">=": [{ field: "initial_speed_m_s", worse: "down", label: "release speed", basis: DEMAND }],
    },
    max_height_m: {
      "<=": [{ field: "initial_speed_m_s", worse: "up", label: "release speed", basis: DEMAND }],
      ">=": [{ field: "initial_speed_m_s", worse: "down", label: "release speed", basis: DEMAND }],
    },
    flight_time_s: {
      "<=": [{ field: "initial_height_m", worse: "up", label: "drop height", basis: DEMAND }],
      ">=": [{ field: "initial_height_m", worse: "down", label: "drop height", basis: DEMAND }],
    },
  },
};

/** Why a dynamics block has nothing to sweep, in plain words. */
export const dynamicsNoLine = (inputs: Record<string, unknown>): string | undefined => {
  const block = dynamicsBlock(inputs);
  if (!block) return undefined;
  const kind = String(block.kind);
  const limit = dynamicsLimit(block);
  if (!limit) {
    return `The ${kind} run states no limit, and the dynamics lab draws no pass/fail line of its own, so there is no verdict to flip and nothing to measure a margin against.`;
  }
  const byFigure = DYNAMICS_AXES[kind]?.[limit.figure];
  if (!byFigure) {
    return `The ${kind} model has no input that moves ${limit.figure} in one direction only, so sweeping any of them would report a flip that depends on where the sweep started rather than on the design.`;
  }
  if (!byFigure[limit.op]?.length) {
    return `Nothing in the ${kind} model moves ${limit.figure} monotonically for a "${limit.op}" limit, so there is no honest direction to sweep.`;
  }
  /*
   * The axes exist for this limit, but every one of them is zero in this
   * proposal -- a cell with no internal resistance, a body released from rest
   * at ground level -- and a multiplier cannot move zero.
   *
   * Without this the empty list fell through to the domain's own sentence,
   * which told the reader of a trajectory integration that "the units check
   * either balances or it does not". A true reason exists and this is it.
   */
  /*
   * axesFor drops a field that is absent as well as one that is zero, and this
   * reason counted only the zeros -- so one of each left the axis list empty
   * with no reason to give, and the report fell back to the domain's own
   * sentence about a units check. Both silences are counted here.
   */
  const unusable = byFigure[limit.op]!.filter((spec) => {
    const value = num(block[spec.field]);
    return value === undefined || value === 0;
  });
  if (unusable.length === byFigure[limit.op]!.length) {
    const zeroed = unusable.filter((spec) => num(block[spec.field]) === 0).map((spec) => spec.label);
    const absent = unusable.filter((spec) => num(block[spec.field]) === undefined).map((spec) => spec.label);
    const parts = [
      zeroed.length ? `${zeroed.join(", ")} ${zeroed.length === 1 ? "is" : "are"} zero` : undefined,
      absent.length ? `${absent.join(", ")} ${absent.length === 1 ? "is" : "are"} not stated` : undefined,
    ].filter(Boolean);
    return `Every input that moves ${limit.figure} in this ${kind} run is out of reach of a multiplier (${parts.join("; ")}), so there is nothing to sweep towards a flip.`;
  }
  return undefined;
};

/**
 * The axes for a candidate: the domain's own, plus any its dynamics block adds.
 *
 * AXES is static per domain, which cannot answer for a dynamics block: the
 * fields, and the direction that makes the design worse, both depend on the
 * kind and on the limit the proposal states. A candidate with no dynamics block
 * gets exactly the list it got before.
 */
export const axesFor = (domain: string | undefined, inputs: Record<string, unknown>): MarginAxis[] => {
  const base = AXES[String(domain)] ?? [];
  if (domain !== "physics" && domain !== "engineering") return base;
  const block = dynamicsBlock(inputs);
  if (!block) return base;
  const limit = dynamicsLimit(block);
  if (!limit) return base;
  const specs = DYNAMICS_AXES[String(block.kind)]?.[limit.figure]?.[limit.op] ?? [];
  const dynamic = specs
    /*
     * A multiplier cannot move zero, and the dynamics lab accepts zero for
     * several of these: an ideal cell with no internal resistance, a body
     * released from rest, an undamped mount. Sweeping one spent a dozen real
     * lab calls re-measuring the identical design and then reported that it
     * "still meets at 4x", which is a claim about a measurement nobody made.
     * The other domains' axes never needed this, because their labs require a
     * positive value for every field they expose.
     */
    .filter((spec) => {
      const value = num(block[spec.field]);
      return value !== undefined && value !== 0;
    })
    .map<MarginAxis>((spec) => ({
      key: `dynamics-${spec.field.replace(/_/g, "-")}`,
      label: spec.label,
      subsystem: "dynamics",
      variable: `dynamics.${spec.field}`,
      direction: spec.worse,
      basis: `${spec.basis} It is swept because the proposal asks for ${limit.figure} ${limit.op} ${limit.value}, and this input moves that figure one way only.`,
      apply: (candidateInputs, factor) => scaleField(candidateInputs, "dynamics", spec.field, factor),
    }));
  return [...base, ...dynamic];
};

export const NO_AXES: Record<string, string> = {
  drug: "A docking score has no operating parameter to sweep: changing the compound is a different compound, and the lab pins its seed, so there is nothing that moves by degrees.",
  biology: "Nothing here varies a biological assay by degrees; the docking lab answers for one compound against one receptor.",
  chemistry: "The cheminformatics tools describe a molecule rather than operate it, so there is no parameter with room to run out.",
  math: "A proof or a solved equation does not have an operating margin.",
  physics: "The units check either balances or it does not; there is no quantity to sweep.",
  software: "Nothing in this software measures a program's operating limits.",
  general: "No lab here takes an operating parameter for this domain, so there is nothing to sweep.",
};

/** The lab's own verdict for a set of inputs, or why there is not one. */
export type VerdictReader = (inputs: Record<string, unknown>) => Promise<{ verdict: string; rank: number } | { noLine: string }>;

export const marginAxesFor = (domain: string | undefined, inputs: Record<string, unknown> = {}): string[] =>
  axesFor(domain, inputs).map((axis) => axis.key);

/**
 * Builds the reader that turns a set of inputs into the lab's verdict.
 *
 * Each domain's reader calls the same lab the variation engine calls, and
 * reports the verdict that lab returns. The circuit reader is the one that can
 * answer "there is no line", because a circuit's standard comes from the
 * proposal rather than from the solver.
 */
export const verdictReaderFor = (
  domain: string | undefined,
  subsystem: string,
  labs: VariationLabs,
  options: { pythonPath?: string; signal?: AbortSignal }
): VerdictReader | undefined => {
  /*
   * The dynamics block, judged by the dynamics lab itself.
   *
   * The limit comes from the proposal and nowhere else, so a run with no limit
   * has no verdict to flip, and a run whose target figure was never reached
   * (an undamped spring that never settles, a cell that outlasts the window)
   * returns null. Both are reported as "no line", quoting the lab's own reason,
   * rather than being counted as a pass.
   */
  if (subsystem === "dynamics") {
    return async (inputs) => {
      const block = dynamicsBlock(inputs);
      if (!block) return { noLine: "This proposal has no dynamics block for the dynamics lab to judge." };
      const runner = labs.runDynamics;
      if (!runner) {
        return { noLine: "The dynamics lab was not available to this run, so nothing here was measured." };
      }
      const limit = dynamicsLimit(block);
      if (!limit) {
        return {
          noLine: `The ${String(block.kind)} run states no limit, and the dynamics lab draws no pass/fail line of its own, so there is no verdict to flip.`,
        };
      }
      const reply = (await runner(block as unknown as DynamicsArgs, options)) as unknown as Record<string, unknown>;
      if (reply.error) throw new Error(String(reply.error));
      const verdict = reply.verdict;
      if (verdict !== "meets" && verdict !== "fails") {
        return {
          noLine:
            typeof reply.verdict_reason === "string"
              ? String(reply.verdict_reason)
              : `The dynamics lab returned no verdict for ${limit.figure}, so there is no line to find a margin against.`,
        };
      }
      // "meets" above "fails", so a sweep that turns the verdict over is a fall.
      return { verdict, rank: verdict === "meets" ? 2 : 0 };
    };
  }

  if (domain === "engineering") {
    return async (inputs) => {
      if (subsystem === "beam" && inputs.beam) {
        const beam = inputs.beam as Record<string, unknown>;
        const unresolved = materialUnresolvedReason(beam);
        if (unresolved) return { noLine: unresolved };
        const reply = (await labs.runBeamBending(beam as Record<string, number>, options)) as Record<string, unknown>;
        if (reply.error) throw new Error(String(reply.error));
        const verdict = String(reply.safety_verdict ?? "unknown");
        return { verdict, rank: SAFETY_RANK[verdict] ?? 2 };
      }
      if (subsystem === "column" && inputs.column) {
        const column = inputs.column as Record<string, unknown>;
        const unresolved = materialUnresolvedReason(column);
        if (unresolved) return { noLine: unresolved };
        const stated = num(column.axial_load_kN ?? column.axialLoadKN);
        if (stated === undefined) {
          return {
            noLine:
              "The column lab returns a critical load and is told no axial load to compare it with, so there is no verdict to flip.",
          };
        }
        const reply = (await labs.runColumnBuckling(column, options)) as Record<string, unknown>;
        if (reply.error) throw new Error(String(reply.error));
        const critical = num(reply.euler_critical_load_kN) ?? 0;
        return critical <= stated ? { verdict: "buckles", rank: 0 } : { verdict: "stands", rank: 2 };
      }
      if (subsystem === "conduction" && inputs.conduction) {
        const conduction = inputs.conduction as Record<string, unknown>;
        const unresolved = materialUnresolvedReason(conduction);
        if (unresolved) return { noLine: unresolved };
        return {
          noLine:
            "The heat lab reports a heat flow and is told no limit to judge it against, so there is no verdict to flip.",
        };
      }
      return { noLine: `This proposal has no ${subsystem} for the engineering labs to judge.` };
    };
  }

  if (domain === "business") {
    return async (inputs) => {
      const economics = inputs.unitEconomics as
        | { arpuPerMonth: number; grossMarginPct: number; churnPerMonth: number; cac: number }
        | undefined;
      if (!economics) return { noLine: "No unit economics were recorded for this candidate." };
      const reply = (await labs.runUnitEconomics(economics, options)) as Record<string, unknown>;
      if (reply.error) throw new Error(String(reply.error));
      const verdict = String(reply.verdict ?? "unknown");
      return { verdict, rank: ECONOMICS_RANK[verdict] ?? 2 };
    };
  }

  if (domain === "circuit") {
    return async (inputs) => {
      if (!Array.isArray(inputs.netlist)) return { noLine: "No netlist was recorded for this candidate." };
      const requirements = (inputs.circuitRequirements ?? inputs.requirements) as
        | { outputVoltsMin?: number; outputVoltsMax?: number; resistorPowerRatingW?: number }
        | undefined;
      const target = num(inputs.target_voltage ?? inputs.targetVoltage);
      const tolerancePct = num(inputs.output_tolerance_pct ?? inputs.outputTolerancePct);
      const band = target !== undefined && tolerancePct !== undefined ? Math.abs(target * (tolerancePct / 100)) : undefined;
      const min = num(requirements?.outputVoltsMin) ?? (band !== undefined ? target! - band : undefined);
      const max = num(requirements?.outputVoltsMax) ?? (band !== undefined ? target! + band : undefined);
      const rating =
        num(requirements?.resistorPowerRatingW) ??
        num(inputs.resistor_power_rating_W ?? inputs.resistorPowerRatingW);

      if (min === undefined && max === undefined && rating === undefined) {
        return {
          noLine:
            "The solver reports voltages and currents and draws no line of its own, and this proposal states no output window and no resistor rating, so there is no verdict to flip.",
        };
      }

      const reply = await labs.runCircuit(inputs.netlist as CircuitComponent[], options);
      const names = Object.keys(reply.nodeVoltages).filter((name) => name !== "0" && name.toLowerCase() !== "gnd");
      const watchNode = names.sort()[names.length - 1] ?? names[0];
      const outputVolts = reply.nodeVoltages[watchNode] ?? 0;
      const resistors = reply.elements.filter((element) => element.kind === "R" && typeof element.power === "number");
      const hottest = resistors.reduce((worst, element) => ((element.power ?? 0) > (worst?.power ?? 0) ? element : worst), resistors[0]);

      const outOfWindow = (min !== undefined && outputVolts < min) || (max !== undefined && outputVolts > max);
      const overRating = rating !== undefined && (hottest?.power ?? 0) > rating;
      if (outOfWindow || overRating) {
        return { verdict: outOfWindow && overRating ? "out of window and over rating" : outOfWindow ? "out of window" : "over rating", rank: 0 };
      }
      return { verdict: "within requirement", rank: 2 };
    };
  }

  return undefined;
};

/**
 * Sweeps one axis until the lab's verdict drops, then narrows the bracket.
 *
 * Coarse steps first, because the flip could be anywhere and bisecting a range
 * that never flips wastes the whole budget on a question with no answer. Once
 * a step has flipped, the answer is between it and the step before, and
 * bisection closes that gap to the stated tolerance.
 */
const sweepAxis = async (args: {
  axis: MarginAxis;
  inputs: Record<string, unknown>;
  nominalRank: number;
  nominalVerdict: string;
  read: VerdictReader;
  maxSteps: number;
  overBudget: () => boolean;
  signal?: AbortSignal;
}): Promise<MarginResult> => {
  const { axis, inputs, nominalRank, nominalVerdict, read } = args;
  let labCalls = 0;
  const countCall = () => {
    labCalls += 1;
  };

  const base: MarginResult = {
    axis: axis.key,
    label: axis.label,
    subsystem: axis.subsystem,
    variable: axis.variable,
    direction: axis.direction,
    basis: axis.basis,
    nominalVerdict,
    labCalls: 0,
  };

  const [group, field] = axis.variable.split(".");
  base.nominalValue = field ? readField(inputs, group, field) : undefined;

  /*
   * Three outcomes, not two: the axis declined to apply, the lab gave no
   * verdict, or a verdict came back. The first two both used to return
   * undefined and were reported with the message for a declined axis -- so a
   * sweep that walked the limit figure past its stopping event announced that
   * "this axis does not apply to the candidate's own inputs", printed beside
   * the nominal value it had just read off those very inputs.
   */
  const at = async (
    factor: number
  ): Promise<{ rank: number; verdict: string } | { declined: true } | { lostLine: string }> => {
    const moved = axis.apply(inputs, factor);
    if (!moved) return { declined: true };
    countCall();
    const reply = await read(moved);
    if ("noLine" in reply) return { lostLine: reply.noLine };
    return reply;
  };

  // The multiplier walks away from 1 in the direction that makes things worse.
  const factorAt = (step: number): number =>
    axis.direction === "up" ? 1 + step * 0.25 : Math.max(MIN_FACTOR, 1 - step * 0.1);
  const limit = axis.direction === "up" ? MAX_FACTOR : MIN_FACTOR;

  let lastGood = 1;
  let firstBad: number | undefined;
  let firstBadVerdict: string | undefined;

  for (let step = 1; step <= args.maxSteps; step += 1) {
    if (args.signal?.aborted) {
      return { ...base, labCalls, error: "Cancelled before the sweep finished." };
    }
    if (args.overBudget()) {
      return { ...base, labCalls, searchedTo: lastGood, error: "The margin budget ran out during this sweep." };
    }
    const factor = factorAt(step);
    const measured = await at(factor);
    if ("declined" in measured) {
      return {
        ...base,
        labCalls,
        noLine: `This axis does not apply to the candidate's own inputs, so there is nothing to sweep.`,
      };
    }
    if ("lostLine" in measured) {
      /*
       * How far it did hold is kept: the sweep measured something before the
       * lab ran out of verdict, and discarding that would throw away the only
       * part of the answer there is.
       */
      return {
        ...base,
        labCalls,
        searchedTo: lastGood,
        noLine: `The lab stopped giving a verdict once this axis reached ${tidy(factor)} times its stated value, so the margin could only be measured that far: ${measured.lostLine}`,
      };
    }
    if (measured.rank < nominalRank) {
      firstBad = factor;
      firstBadVerdict = measured.verdict;
      break;
    }
    lastGood = factor;
    const reachedLimit = axis.direction === "up" ? factor >= limit : factor <= limit;
    if (reachedLimit) break;
  }

  if (firstBad === undefined) {
    return { ...base, labCalls, searchedTo: tidy(lastGood) };
  }

  // Narrow between the last factor that held and the first that did not.
  let low = lastGood;
  let high = firstBad;
  let highVerdict = firstBadVerdict!;
  while (Math.abs(high - low) > BISECTION_TOLERANCE && !args.overBudget() && !args.signal?.aborted) {
    const mid = (low + high) / 2;
    const measured = await at(mid);
    // Either way the bisection stops here and keeps the bracket it has: the
    // flip is known to lie between `low` and `high` from the walk above.
    if ("declined" in measured || "lostLine" in measured) break;
    if (measured.rank < nominalRank) {
      high = mid;
      highVerdict = measured.verdict;
    } else {
      low = mid;
    }
  }

  const flipFactor = tidy(high);
  return {
    ...base,
    labCalls,
    flipFactor,
    flipValue: base.nominalValue !== undefined ? tidy(base.nominalValue * flipFactor) : undefined,
    flipVerdict: highVerdict,
    headroomPct: tidy((flipFactor - 1) * 100),
  };
};

export const runMargin = async (args: {
  candidate: { id: string; title: string; domain?: LabResults["domain"] };
  inputs: Record<string, unknown>;
  labs?: VariationLabs;
  maxSteps?: number;
  budgetMs?: number;
  /** Injectable clock, so a budget can be tested without waiting. */
  now?: () => number;
  /** Fraction of each axis's own room applied in the combined cases. */
  combinedFraction?: number;
  pythonPath?: string;
  signal?: AbortSignal;
}): Promise<MarginReport> => {
  const labs = args.labs ?? realVariationLabs;
  const now = args.now ?? Date.now;
  const startedAt = now();
  const budgetMs = args.budgetMs ?? DEFAULT_MARGIN_BUDGET_MS;
  const maxSteps = args.maxSteps ?? DEFAULT_MAX_STEPS;
  const combinedFraction = args.combinedFraction ?? 0.5;
  const options = { pythonPath: args.pythonPath, signal: args.signal };
  const domain = args.candidate.domain;

  const report: MarginReport = {
    candidateId: args.candidate.id,
    candidateTitle: args.candidate.title,
    domain,
    attempted: false,
    margins: [],
    combined: [],
    stoppedBecause: "complete",
  };

  const overBudget = () => now() - startedAt >= budgetMs;

  const axes = axesFor(String(domain), args.inputs);
  if (axes.length === 0) {
    /*
     * A candidate that asked for a dynamics run gets the dynamics reason, not
     * the domain's. "The units check either balances or it does not" is true of
     * a physics candidate with no dynamics block and misleading about one that
     * simulated a battery and simply stated no limit.
     */
    const why = dynamicsNoLine(args.inputs) ?? NO_AXES[String(domain)] ?? NO_AXES.general;
    return { ...report, stoppedBecause: "no-axes", noAxes: { domain: String(domain ?? "unknown"), why } };
  }

  /*
   * A dynamics block with no sweepable axis, on a candidate that has other
   * axes.
   *
   * `noAxes` is a whole-report field, so the reason was computed and then
   * thrown away whenever anything else could be swept: a bracket on a damped
   * mount got a beam margin and total silence about the mount, while the
   * identical physics-only candidate got the sentence. It goes in as a margin
   * entry of its own, which is the channel the record already has for "there
   * is no line to measure a margin against" and which `describeMargin` and the
   * margin panel already print.
   */
  if (dynamicsBlock(args.inputs) && !axes.some((axis) => axis.subsystem === "dynamics")) {
    const why = dynamicsNoLine(args.inputs);
    if (why) {
      report.margins.push({
        axis: "dynamics",
        label: `the ${String(dynamicsBlock(args.inputs)!.kind)} run`,
        subsystem: "dynamics",
        variable: "dynamics",
        direction: "up",
        basis: "the proposal's own dynamics block",
        nominalVerdict: "unknown",
        labCalls: 0,
        noLine: why,
      });
    }
  }

  try {
    /*
     * Each axis is judged by its own subsystem's verdict.
     *
     * A column's axial load has nothing to do with whether a beam is safe, so
     * reading one verdict for the whole candidate would sweep the column and
     * report that nothing ever flipped. Each axis asks the lab that owns it.
     */
    const readerFor = (subsystem: string) => verdictReaderFor(domain, subsystem, labs, options);
    const nominalFor = new Map<string, { verdict: string; rank: number }>();
    const noLineFor = new Map<string, string>();
    for (const subsystem of new Set(axes.map((axis) => axis.subsystem))) {
      const read = readerFor(subsystem);
      if (!read) {
        noLineFor.set(subsystem, NO_AXES.general);
        continue;
      }
      const nominal = await read(args.inputs);
      if ("noLine" in nominal) noLineFor.set(subsystem, nominal.noLine);
      else nominalFor.set(subsystem, nominal);
    }

    if (nominalFor.size === 0) {
      const why = [...new Set(noLineFor.values())].join(" ") || NO_AXES.general;
      return { ...report, stoppedBecause: "no-axes", noAxes: { domain: String(domain ?? "unknown"), why } };
    }
    report.attempted = true;

    const notReached: string[] = [];
    for (const axis of axes) {
      if (args.signal?.aborted) {
        report.stoppedBecause = "cancelled";
        notReached.push(axis.key);
        continue;
      }
      if (overBudget()) {
        report.stoppedBecause = "budget";
        notReached.push(axis.key);
        continue;
      }
      const nominal = nominalFor.get(axis.subsystem);
      const read = readerFor(axis.subsystem);
      if (!nominal || !read) {
        report.margins.push({
          axis: axis.key,
          label: axis.label,
          subsystem: axis.subsystem,
          variable: axis.variable,
          direction: axis.direction,
          basis: axis.basis,
          nominalVerdict: "unknown",
          labCalls: 0,
          noLine: noLineFor.get(axis.subsystem) ?? NO_AXES.general,
        });
        continue;
      }
      report.margins.push(
        await sweepAxis({
          axis,
          inputs: args.inputs,
          nominalRank: nominal.rank,
          nominalVerdict: nominal.verdict,
          read,
          maxSteps,
          overBudget,
          signal: args.signal,
        })
      );
    }
    if (notReached.length > 0) report.notReached = notReached;

    /*
     * Combined faults, measured rather than reasoned about.
     *
     * Only axes that were measured to have room are worth combining: an axis
     * that already failed has no fraction of its room to take. Each pair is
     * loaded to the same fraction of its own margin and run through the lab,
     * so a failure here is a real measurement of two survivable faults being
     * unsurvivable together.
     */
    const withRoom = report.margins.filter((margin) => margin.flipFactor !== undefined && !margin.noLine && !margin.error);
    for (let i = 0; i < withRoom.length; i += 1) {
      for (let j = i + 1; j < withRoom.length; j += 1) {
        if (args.signal?.aborted || overBudget()) {
          if (report.stoppedBecause === "complete") report.stoppedBecause = args.signal?.aborted ? "cancelled" : "budget";
          break;
        }
        const first = withRoom[i];
        const second = withRoom[j];
        // Only within a subsystem: two subsystems do not share a verdict, so
        // "they failed together" would not mean anything across them.
        if (first.subsystem !== second.subsystem) continue;
        const firstAxis = axes.find((axis) => axis.key === first.axis)!;
        const secondAxis = axes.find((axis) => axis.key === second.axis)!;

        const partOf = (margin: MarginResult) => 1 + (margin.flipFactor! - 1) * combinedFraction;
        const firstFactor = tidy(partOf(first));
        const secondFactor = tidy(partOf(second));

        const once = firstAxis.apply(args.inputs, firstFactor);
        const both = once ? secondAxis.apply(once, secondFactor) : undefined;
        if (!both) continue;

        try {
          const read = readerFor(first.subsystem)!;
          const measured = await read(both);
          if ("noLine" in measured) continue;
          const failedTogether = measured.rank < nominalFor.get(first.subsystem)!.rank;
          report.combined.push({
            axes: [first.axis, second.axis],
            label: `${first.label} and ${second.label} together`,
            fractionOfEachMargin: combinedFraction,
            factors: [firstFactor, secondFactor],
            verdict: measured.verdict,
            failedTogether,
            note: failedTogether
              ? `Each is inside its own measured room at this point, and together they are not: the lab calls this "${measured.verdict}".`
              : `Still "${measured.verdict}" with both loaded to ${Math.round(combinedFraction * 100)}% of their own room.`,
          });
        } catch (error) {
          report.combined.push({
            axes: [first.axis, second.axis],
            label: `${first.label} and ${second.label} together`,
            fractionOfEachMargin: combinedFraction,
            factors: [firstFactor, secondFactor],
            verdict: "not-run",
            failedTogether: false,
            note: "The lab refused this combination, so nothing is claimed about it.",
            error: error instanceof Error ? error.message.slice(0, 140) : "failed",
          });
        }
      }
    }

    return report;
  } catch (error) {
    return {
      ...report,
      error: `Measuring the margins failed: ${error instanceof Error ? error.message.slice(0, 140) : "unknown error"}.`,
    };
  }
};

/** The report as text, for the stages that read it and for the record. */
export const describeMargin = (report: MarginReport): string => {
  if (report.error) return `Margins: ${report.error}`;
  if (report.noAxes) return `Margins: not run — ${report.noAxes.why}`;
  if (!report.attempted) return "Margins: not run.";

  const lines: string[] = [`How much room "${report.candidateTitle}" has before it breaks:`];
  for (const margin of report.margins) {
    if (margin.noLine) {
      lines.push(`  ${margin.label}: no margin to measure — ${margin.noLine}`);
      continue;
    }
    if (margin.error) {
      lines.push(`  ${margin.label}: not measured — ${margin.error}`);
      continue;
    }
    if (margin.flipFactor === undefined) {
      lines.push(
        `  ${margin.label}: still "${margin.nominalVerdict}" at ${margin.searchedTo}x, the end of the range searched — no flip found, which is not the same as no limit.`
      );
      continue;
    }
    lines.push(
      `  ${margin.label}: holds to ${Math.abs(margin.headroomPct ?? 0)}% ${margin.direction === "down" ? "under" : "over"}, then the lab calls it "${margin.flipVerdict}"` +
        (margin.flipValue !== undefined ? ` (at ${margin.flipValue}).` : ".")
    );
  }

  if (report.combined.length > 0) {
    lines.push(`  Several things going wrong at once:`);
    for (const combined of report.combined) {
      lines.push(`    ${combined.label} — ${combined.failedTogether ? "FAILS" : "holds"}. ${combined.note}`);
    }
  }

  if (report.notReached && report.notReached.length > 0) {
    lines.push(`  Not reached (${report.stoppedBecause}): ${report.notReached.join(", ")}.`);
  }
  return lines.join("\n");
};
