import type { LabResults } from "../db.js";
import { runMaterialList } from "./lab-runner.js";
import {
  runVariations,
  realVariationLabs,
  labRulingFor,
  conditionRulingFor,
  wentUnjudgedAfter,
  type VariationLabs,
  type VariationReport,
} from "./variation.js";
import { num, tidy } from "./util.js";

/**
 * One design change, tried against the real tools.
 *
 * The variation engine reports which of a winning candidate's numbers break
 * when the world is not the single operating point its proposal named. That
 * tells an inventor what is wrong and nothing about what to do. This module
 * takes the next step: change ONE design variable, put the changed design back
 * through the same real labs under the same conditions, and keep the change
 * only if it survives more of them.
 *
 * Three rules keep this honest.
 *
 * One variable at a time. A change that moves four things at once cannot be
 * attributed, and the report would be a guess dressed as a measurement. Each
 * attempt differs from the original in exactly one input field (or one named
 * material choice, substituting that listed material's real datasheet pair of
 * Young's modulus and yield strength together from the curated materials table
 * while leaving geometry and load untouched), and the field is named in the
 * result.
 *
 * The same conditions, re-measured, never extrapolated. A redesigned beam is
 * not the old beam with a correction factor: its baseline is measured again and
 * every condition is run again through the real lab. Nothing here scales an
 * earlier answer.
 *
 * Fewer breaks or it is not kept. "Survives more conditions" is counted on the
 * conditions both runs share, and a change that fixes one figure by breaking
 * another — including materially worsening a held baseline figure such as
 * maximum deflection growing by 10% or more, the same degradation line the
 * variation engine states — is rejected even when the breaking count drops.
 * Where no change helps, this says so rather than presenting the least bad one
 * as a fix.
 *
 * What this cannot do: it will not invent a design variable that the lab does
 * not take as an input, will not invent materials or properties not in the
 * curated materials table (and says by name when no stronger material is
 * listed), will not jump past the next-stronger listed material by yield
 * strength or mix properties from two different materials, and will not
 * redesign a molecule, because changing one number in a structure is not a
 * design change a docking run can score. The domains without levers say so by
 * name.
 */

/** A single-variable change to a candidate's proposal. */
export type DesignLever = {
  key: string;
  /** How it reads in the report. */
  label: string;
  /** The input field it changes, so the one variable is named, not implied. */
  variable: string;
  /** Why this is the variable to reach for, given what broke. */
  rationale: string;
  /**
   * The figures this lever is meant to rescue. A lever is only tried when the
   * baseline run actually broke one of them, so a redesign is never attempted
   * against a problem it cannot address.
   */
  targets: string[];
  /** Produces the changed proposal. Must differ in exactly one field. */
  apply: (inputs: Record<string, unknown>) => Record<string, unknown> | undefined;
  /**
   * For a lever that has to read a lab before it knows what to change, such as
   * the materials table for a stronger material. When present it is the only
   * way to apply the lever: `apply` declines, because the change is not a
   * function of the inputs alone.
   *
   * It used to be stripped from this type, so harden was handed a lever it
   * could only decline and recorded "material is not in this proposal, so
   * there is nothing to move" about proposals that named one.
   */
  resolve?: (args: {
    inputs: Record<string, unknown>;
    labs: VariationLabs;
    pythonPath?: string;
    signal?: AbortSignal;
  }) => Promise<
    | { ok: true; revised: Record<string, unknown>; from: number | string; to: number | string }
    | { ok: false; from?: number | string; note: string }
  >;
};

/** A broken figure from a variation run, optionally attributed to its subsystem. */
export type BrokenFigure = {
  label: string;
  underConditions: string[];
  subsystem?: string;
};

type AttributedOutcome = VariationReport["outcomes"][number] & {
  subsystem?: string;
};

/**
 * Variation report accepted as a redesign baseline. Compatible with both
 * single-domain VariationReport and multi-subsystem reports whose outcomes
 * and broken figures carry a `subsystem` key.
 */
export type RedesignBaseline = Omit<VariationReport, "broke" | "outcomes"> & {
  outcomes: AttributedOutcome[];
  broke: BrokenFigure[];
};

/** One design change and how it fared. */
export type RedesignAttempt = {
  lever: DesignLever["key"];
  label: string;
  /** The part of the candidate this attempt moved, when known. */
  subsystem?: string;
  variable: string;
  /** The value before and after, for the record. */
  from: number | string;
  to: number | string;
  /** Breaking conditions before and after, counted on shared conditions only. */
  breaksBefore: number;
  breaksAfter: number;
  /** Figures that broke before and no longer do. */
  fixed: string[];
  /** Figures that held before and break now. This alone rejects an attempt. */
  regressed: string[];
  verdict: "kept" | "rejected" | "not-run";
  /** Why it was rejected, or why it could not run. */
  note?: string;
  /** The full re-measurement, so a reader can check the claim. */
  report?: RedesignBaseline;
};

/** A design variable this domain's or part's tools cannot be asked to change. */
export type NoLever = {
  domain: string;
  /** The specific part of the candidate that has no lever, when attributed. */
  subsystem?: string;
  why: string;
};

export type RedesignReport = {
  /**
   * Parts that broke and have no lever, kept even when another part was
   * repaired.
   *
   * `noLever` speaks for a whole run that found nothing to try. A candidate
   * with a repairable beam and an unrepairable dropped body has both answers
   * at once, and reporting only the first told the reader the beam got deeper
   * and left the other half of their proposal unexplained.
   */
  unrepairable?: NoLever[];
  candidateId: string;
  candidateTitle: string;
  domain: LabResults["domain"];
  /** False when nothing broke, so there was nothing to redesign for. */
  attempted: boolean;
  /** Every change tried, kept or not. */
  attempts: RedesignAttempt[];
  /** The change that was kept, if any. */
  kept?: RedesignAttempt;
  /** The proposal with the kept change applied, ready to be measured again. */
  revisedInputs?: Record<string, unknown>;
  noLever?: NoLever;
  error?: string;
};



/**
 * Bounds on how far one variable may move.
 *
 * A redesign that is allowed to make the beam arbitrarily deep will always
 * "survive more conditions", and the finding would be worthless: of course a
 * girder holds. These are deliberately modest, the kind of change that does not
 * by itself invalidate the rest of the design, and the limit is stated in the
 * report so nobody mistakes a bounded tweak for a redesign from scratch.
 */
const MAX_DIMENSION_CHANGE_PCT = 15;
const MAX_PRICE_CHANGE_PCT = 10;
/**
 * Resistors come in preferred series, so a 20% step is roughly one E12 value --
 * a change somebody can actually buy, rather than an arbitrary fraction.
 */
const MAX_RESISTOR_CHANGE_PCT = 20;

/*
 * The bound on a dynamics lever. About a fifth: enough to matter, small enough
 * that a kept change is one somebody could really make to a built design
 * without it becoming a different product.
 */
const MAX_DYNAMICS_CHANGE_PCT = 20;

const GROUND = new Set(["0", "gnd", "GND"]);

type NetlistPart = { kind?: string; name?: string; nodes?: string[]; value?: number };

/**
 * Finds the resistor a lever names.
 *
 * "shunt" is the resistor that touches ground, "series" the one that does not.
 * The reader and the mutator must agree on which part that is, or the report
 * would quote one resistor's value while another resistor moved.
 */
const findResistor = (netlist: unknown, leg: string): NetlistPart | undefined => {
  if (!Array.isArray(netlist)) return undefined;
  const parts = netlist as NetlistPart[];
  const touchesGround = (part: NetlistPart) => (part.nodes ?? []).some((node) => GROUND.has(node));
  if (leg === "shunt") return parts.find((part) => part.kind === "R" && touchesGround(part));
  if (leg === "series") return parts.find((part) => part.kind === "R" && !touchesGround(part));
  return parts.find((part) => part.name === leg);
};

/**
 * Changes one resistor's value, picked from the netlist's own topology.
 *
 * "shunt" is the resistor that touches ground, "series" the one that does not.
 * Returns undefined when the netlist has no such part, so the attempt is
 * reported as not-run rather than silently skipped.
 */
const changeResistor = (
  inputs: Record<string, unknown>,
  leg: "shunt" | "series",
  change: (value: number) => number
): Record<string, unknown> | undefined => {
  const netlist = inputs.netlist;
  if (!Array.isArray(netlist)) return undefined;
  const parts = netlist as NetlistPart[];
  const target = findResistor(netlist, leg);
  if (!target || typeof target.value !== "number") return undefined;
  const next = tidy(change(target.value));
  if (!Number.isFinite(next) || next <= 0 || next === target.value) return undefined;
  return {
    ...inputs,
    netlist: parts.map((part) => (part === target ? { ...part, value: next } : part)),
  };
};
/** Mirrors variation.ts's 10% degradation line for held baseline figures without a lab pass/fail line. */
const MAX_HELD_DEGRADATION_PCT = 10;

type MaterialEntry = {
  key: string;
  youngsModulusPa: number;
  yieldStrengthPa: number;
};

type LeverResolution =
  | { ok: true; revised: Record<string, unknown>; from: number | string; to: number | string }
  | { ok: false; from?: number | string; note: string };

type InternalLever = DesignLever & {
  /**
   * For a dynamics lever: the one kind of run it belongs to.
   *
   * `apply` already declines a kind it does not match, but a declined lever
   * still reaches the caller as a lever that exists, and harden recorded each
   * one as a not-run attempt -- so a dropped sensor pod was offered more
   * cooling, a stiffer spring and a bigger cell before concluding that no
   * change was shown to help. A lever for another kind is not a lever this
   * proposal has.
   */
  forKind?: string;
  resolve?: (args: {
    inputs: Record<string, unknown>;
    labs: VariationLabs;
    pythonPath?: string;
    signal?: AbortSignal;
  }) => Promise<LeverResolution>;
};

const materialKeysCache = new Map<string, string[]>();
const materialCatalogCache = new Map<string, MaterialEntry[]>();

const loadMaterialKeys = async (options: { pythonPath?: string; signal?: AbortSignal }): Promise<string[]> => {
  const cacheKey = options.pythonPath ?? "";
  const cached = materialKeysCache.get(cacheKey);
  if (cached) return cached;
  const list = await runMaterialList({}, options);
  const keys = list.materials.map((entry) => entry.key).filter((key) => typeof key === "string" && key.length > 0);
  if (!options.signal?.aborted) {
    materialKeysCache.set(cacheKey, keys);
  }
  return keys;
};

const loadMaterialCatalog = async (
  labs: VariationLabs,
  options: { pythonPath?: string; signal?: AbortSignal }
): Promise<MaterialEntry[]> => {
  const isReal = labs.runMaterialLookup === realVariationLabs.runMaterialLookup;
  const cacheKey = options.pythonPath ?? "";
  if (isReal) {
    const cached = materialCatalogCache.get(cacheKey);
    if (cached) return cached;
  }

  const keys = await loadMaterialKeys(options);
  const byKey = new Map<string, MaterialEntry>();
  let index = 0;
  let succeeded = 0;
  let lookupError: unknown;

  const worker = async () => {
    while (index < keys.length && !options.signal?.aborted) {
      const key = keys[index++];
      try {
        const record = await labs.runMaterialLookup({ name: key }, options);
        succeeded++;
        if (
          record.source === "curated" &&
          typeof record.key === "string" &&
          record.key.length > 0 &&
          record.yieldStrengthPa != null &&
          record.yieldStrengthPa > 0 &&
          record.youngsModulusPa != null &&
          record.youngsModulusPa > 0 &&
          !byKey.has(record.key)
        ) {
          byKey.set(record.key, {
            key: record.key,
            youngsModulusPa: record.youngsModulusPa,
            yieldStrengthPa: record.yieldStrengthPa,
          });
        }
      } catch (error) {
        if (lookupError === undefined) lookupError = error;
      }
    }
  };

  const concurrency = Math.min(8, Math.max(1, keys.length));
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  if (succeeded === 0 && lookupError !== undefined) {
    throw lookupError;
  }

  const sorted = [...byKey.values()].sort(
    (a, b) => a.yieldStrengthPa - b.yieldStrengthPa || b.youngsModulusPa - a.youngsModulusPa || a.key.localeCompare(b.key)
  );
  if (isReal && !options.signal?.aborted) {
    materialCatalogCache.set(cacheKey, sorted);
  }
  return sorted;
};

const approxMatch = (a: number, b: number): boolean => Math.abs(a - b) / Math.max(Math.abs(b), 1) <= 0.001;

const resolveStrongerMaterial = async (args: {
  inputs: Record<string, unknown>;
  labs: VariationLabs;
  pythonPath?: string;
  signal?: AbortSignal;
}): Promise<LeverResolution> => {
  const beam = nested(args.inputs, "beam");
  if (!beam) {
    return { ok: false, note: "The candidate's proposal has no usable beam, so a stronger material cannot be applied." };
  }

  const rawMaterialName =
    typeof args.inputs.material === "string"
      ? args.inputs.material.trim()
      : typeof beam.material === "string"
        ? beam.material.trim()
        : "";
  const beamYield = num(beam.yield_strength_Pa);
  const beamModulus = num(beam.youngs_modulus_Pa);
  const options = { pythonPath: args.pythonPath, signal: args.signal };

  let catalog: MaterialEntry[];
  try {
    catalog = await loadMaterialCatalog(args.labs, options);
  } catch (error) {
    return {
      ok: false,
      from: rawMaterialName || undefined,
      note: `The materials table could not be read: ${error instanceof Error ? error.message : String(error)}.`,
    };
  }

  let currentName: string;
  let currentYield: number;

  if (rawMaterialName) {
    let found: Awaited<ReturnType<VariationLabs["runMaterialLookup"]>>;
    try {
      found = await args.labs.runMaterialLookup({ name: rawMaterialName }, options);
    } catch (error) {
      return {
        ok: false,
        from: rawMaterialName,
        note: `The materials table could not be read: ${error instanceof Error ? error.message : String(error)}.`,
      };
    }

    if (found.source === "curated" && found.key && found.yieldStrengthPa != null && found.yieldStrengthPa > 0) {
      currentName = found.key;
      currentYield = beamYield !== undefined && beamYield > 0 ? beamYield : found.yieldStrengthPa;
    } else if (beamYield !== undefined && beamYield > 0) {
      currentName = rawMaterialName;
      currentYield = beamYield;
    } else {
      return {
        ok: false,
        from: rawMaterialName,
        note: `The materials table has no yield strength for ${rawMaterialName}, so no stronger material can be chosen.`,
      };
    }
  } else if (beamYield !== undefined && beamYield > 0) {
    const yieldMatches = catalog.filter((entry) => approxMatch(entry.yieldStrengthPa, beamYield));
    const exactPair =
      beamModulus !== undefined ? yieldMatches.find((entry) => approxMatch(entry.youngsModulusPa, beamModulus)) : undefined;
    const match = exactPair ?? yieldMatches[0];
    currentName = match ? match.key : `${tidy(beamYield / 1e6)} MPa material`;
    currentYield = beamYield;
  } else {
    return {
      ok: false,
      note: "The candidate's proposal has no usable material or beam.yield_strength_Pa, so a stronger material cannot be chosen.",
    };
  }

  const next = catalog.find((entry) => entry.yieldStrengthPa > currentYield && entry.key !== currentName);
  if (!next) {
    return {
      ok: false,
      from: currentName,
      note: `No stronger material than ${currentName} (${tidy(currentYield / 1e6)} MPa yield strength) is listed in the materials table.`,
    };
  }

  const revisedBeam: Record<string, unknown> = {
    ...beam,
    youngs_modulus_Pa: next.youngsModulusPa,
    yield_strength_Pa: next.yieldStrengthPa,
  };
  if ("material" in beam) {
    revisedBeam.material = next.key;
  }

  return {
    ok: true,
    revised: {
      ...args.inputs,
      material: next.key,
      beam: revisedBeam,
    },
    from: currentName,
    to: next.key,
  };
};

const nested = (inputs: Record<string, unknown>, key: string): Record<string, unknown> | undefined => {
  const value = inputs[key];
  return value && typeof value === "object" ? { ...(value as Record<string, unknown>) } : undefined;
};

/** Changes one numeric field inside one nested object, and nothing else. */
const tweak = (
  inputs: Record<string, unknown>,
  group: string,
  field: string,
  change: (current: number) => number
): Record<string, unknown> | undefined => {
  const block = nested(inputs, group);
  if (!block) return undefined;
  const current = num(block[field]);
  if (current === undefined) return undefined;
  const next = tidy(change(current));
  if (!Number.isFinite(next) || next <= 0 || next === current) return undefined;
  return { ...inputs, [group]: { ...block, [field]: next } };
};

/**
 * Moves one field of the dynamics block, and only for the kind that owns it.
 *
 * The kind check is what keeps a battery lever off a thermal run: the levers
 * live in one bucket because a candidate has one dynamics block, so each has to
 * decline the kinds it does not belong to rather than quietly scaling a field
 * that happens to share a name.
 */
const dynamicsTweak = (
  inputs: Record<string, unknown>,
  kind: string,
  field: string,
  change: (value: number) => number
): Record<string, unknown> | undefined => {
  const block = nested(inputs, "dynamics");
  if (!block || String(block.kind) !== kind) return undefined;
  return tweak(inputs, "dynamics", field, change);
};

/**
 * The levers, by domain.
 *
 * Each one names the real input field it moves and the figures it is meant to
 * rescue. Nothing here is a general-purpose optimiser: these are the handful of
 * changes that a person would actually reach for first, bounded, so that a kept
 * change is one somebody could really make.
 */
const LEVERS: Record<string, InternalLever[]> = {
  engineering: [
    {
      key: "deeper-section",
      label: `${MAX_DIMENSION_CHANGE_PCT}% deeper section`,
      variable: "beam.height_m",
      rationale:
        "Bending stiffness goes as the cube of depth while mass goes as the first power, so depth is the cheapest place to buy margin.",
      targets: ["safety factor", "maximum deflection", "maximum bending stress"],
      apply: (inputs) => tweak(inputs, "beam", "height_m", (h) => h * (1 + MAX_DIMENSION_CHANGE_PCT / 100)),
    },
    {
      key: "wider-section",
      label: `${MAX_DIMENSION_CHANGE_PCT}% wider section`,
      variable: "beam.width_m",
      rationale:
        "Width buys margin in proportion rather than as a cube, so it is the second choice, but it does not change the depth the design may be constrained to.",
      targets: ["safety factor", "maximum deflection", "maximum bending stress"],
      apply: (inputs) => tweak(inputs, "beam", "width_m", (w) => w * (1 + MAX_DIMENSION_CHANGE_PCT / 100)),
    },
    {
      key: "shorter-span",
      label: "10% shorter span",
      variable: "beam.length_m",
      rationale:
        "Bending stress goes as the square of span and deflection as the fourth power, so shortening it, where the mounting allows, is the strongest single change available.",
      targets: ["safety factor", "maximum deflection", "maximum bending stress"],
      apply: (inputs) => tweak(inputs, "beam", "length_m", (l) => l * 0.9),
    },
    {
      key: "stronger-material",
      label: "stronger material",
      variable: "material",
      rationale:
        "A stronger listed material from the curated materials table raises yield strength without changing section geometry, carrying its own real Young's modulus so stiffness and deflection are re-measured honestly.",
      targets: ["safety factor", "maximum deflection", "maximum bending stress"],
      apply: () => undefined,
      resolve: resolveStrongerMaterial,
    },
  ],
  /*
   * The dynamics block. Each lever moves a real design variable of the thing
   * being built and never the demand on it or the world around it: more
   * cooling, more thermal mass, a stiffer spring, a bigger cell. Turning up the
   * power a part dissipates, the force a mount sees or the ambient temperature
   * would "fix" the verdict by restating the problem, which is the one move
   * this engine must never make.
   *
   * Each lever applies only to the kind it belongs to -- `apply` returns
   * undefined for every other kind, so a battery lever is never offered to a
   * thermal run. Motion has no lever at all: mass, drop height and release
   * speed are the demand, and the shape terms (drag coefficient, area) describe
   * a body this software cannot redesign from a figure.
   */
  dynamics: [
    {
      key: "more-cooling",
      forKind: "lumped_thermal",
      label: `${MAX_DYNAMICS_CHANGE_PCT}% more cooling conductance`,
      variable: "dynamics.conductance_W_per_K",
      rationale:
        "A bigger heatsink, better mounting or a fan raises the conductance to ambient, which lowers the steady-state rise directly: the rise is power divided by conductance.",
      targets: ["peak temperature", "final temperature"],
      apply: (inputs) =>
        dynamicsTweak(inputs, "lumped_thermal", "conductance_W_per_K", (g) => g * (1 + MAX_DYNAMICS_CHANGE_PCT / 100)),
    },
    {
      key: "more-thermal-mass",
      forKind: "lumped_thermal",
      label: `${MAX_DYNAMICS_CHANGE_PCT}% more thermal mass`,
      variable: "dynamics.heat_capacity_J_per_K",
      rationale:
        "More mass does not change where a part settles, but it lengthens the time constant, so a run that only has to survive a burst reaches a lower peak within it.",
      targets: ["peak temperature", "thermal time constant"],
      apply: (inputs) =>
        dynamicsTweak(inputs, "lumped_thermal", "heat_capacity_J_per_K", (c) => c * (1 + MAX_DYNAMICS_CHANGE_PCT / 100)),
    },
    {
      key: "stiffer-spring",
      forKind: "spring_mass_damper",
      label: `${MAX_DYNAMICS_CHANGE_PCT}% stiffer spring`,
      variable: "dynamics.stiffness_N_per_m",
      rationale:
        "The equilibrium deflection under a step force is the force divided by the spring rate, so a stiffer spring lowers both the final and the peak displacement.",
      targets: ["peak displacement", "final displacement", "natural frequency"],
      apply: (inputs) =>
        dynamicsTweak(inputs, "spring_mass_damper", "stiffness_N_per_m", (k) => k * (1 + MAX_DYNAMICS_CHANGE_PCT / 100)),
    },
    {
      key: "more-damping",
      forKind: "spring_mass_damper",
      label: `${MAX_DYNAMICS_CHANGE_PCT}% more damping`,
      variable: "dynamics.damping_N_s_per_m",
      rationale:
        "Damping sets the overshoot above equilibrium, so adding it is the direct way to pull a peak displacement back without changing what the mount carries.",
      targets: ["peak displacement", "damping ratio"],
      apply: (inputs) =>
        dynamicsTweak(inputs, "spring_mass_damper", "damping_N_s_per_m", (c) => c * (1 + MAX_DYNAMICS_CHANGE_PCT / 100)),
    },
    {
      key: "bigger-cell",
      forKind: "battery_discharge",
      label: `${MAX_DYNAMICS_CHANGE_PCT}% more cell capacity`,
      variable: "dynamics.capacity_Ah",
      rationale:
        "Capacity is the charge the pack carries, and runtime at a fixed load is very nearly proportional to it, so this is the one honest design answer to a pack that runs down too soon.",
      targets: ["runtime", "energy delivered"],
      apply: (inputs) =>
        dynamicsTweak(inputs, "battery_discharge", "capacity_Ah", (q) => q * (1 + MAX_DYNAMICS_CHANGE_PCT / 100)),
    },
  ],
  /*
   * Circuits. Each lever changes the value of one named resistor and nothing
   * else, identified from the netlist's own topology rather than guessed: the
   * shunt leg is the resistor that touches ground, the series leg is the one
   * that does not. Those are the two things an inventor actually turns when a
   * divider sits outside its required window or a part runs too hot.
   */
  circuit: [
    {
      key: "raise-shunt-resistor",
      label: `${MAX_RESISTOR_CHANGE_PCT}% larger shunt resistor`,
      variable: "netlist.shunt",
      rationale:
        "In a divider the shunt leg sets the output: raising it lifts the node voltage and lowers the current through both parts.",
      targets: ["voltage at node", "power in the hottest resistor"],
      apply: (inputs) => changeResistor(inputs, "shunt", (r) => r * (1 + MAX_RESISTOR_CHANGE_PCT / 100)),
    },
    {
      key: "lower-shunt-resistor",
      label: `${MAX_RESISTOR_CHANGE_PCT}% smaller shunt resistor`,
      variable: "netlist.shunt",
      rationale: "The other direction, for a node sitting above the window rather than below it.",
      targets: ["voltage at node"],
      apply: (inputs) => changeResistor(inputs, "shunt", (r) => r * (1 - MAX_RESISTOR_CHANGE_PCT / 100)),
    },
    {
      key: "raise-series-resistor",
      label: `${MAX_RESISTOR_CHANGE_PCT}% larger series resistor`,
      variable: "netlist.series",
      rationale:
        "Raising the series leg drops the node voltage and cuts the current, which is the cheapest way to take heat out of a resistor that is over its rating.",
      targets: ["voltage at node", "power in the hottest resistor"],
      apply: (inputs) => changeResistor(inputs, "series", (r) => r * (1 + MAX_RESISTOR_CHANGE_PCT / 100)),
    },
  ],
  business: [
    {
      key: "lower-acquisition-cost",
      label: "20% lower acquisition cost",
      variable: "unitEconomics.cac",
      rationale:
        "Lifetime value over acquisition cost is the figure that breaks first, and acquisition cost is its denominator.",
      targets: ["lifetime value over acquisition cost", "payback period"],
      apply: (inputs) => tweak(inputs, "unitEconomics", "cac", (c) => c * 0.8),
    },
    {
      key: "lower-churn",
      label: "20% lower monthly churn",
      variable: "unitEconomics.churnPerMonth",
      rationale:
        "Churn sets how long a customer pays, so it moves lifetime value directly and is the other half of the ratio.",
      targets: ["lifetime value over acquisition cost", "lifetime value"],
      apply: (inputs) => tweak(inputs, "unitEconomics", "churnPerMonth", (c) => c * 0.8),
    },
    {
      key: "higher-price",
      label: `${MAX_PRICE_CHANGE_PCT}% higher price`,
      variable: "unitEconomics.arpuPerMonth",
      rationale:
        "Raising price lifts lifetime value without touching cost, within the band a subscription can usually move without re-testing demand.",
      targets: ["lifetime value over acquisition cost", "lifetime value", "payback period"],
      apply: (inputs) => tweak(inputs, "unitEconomics", "arpuPerMonth", (a) => a * (1 + MAX_PRICE_CHANGE_PCT / 100)),
    },
  ],
};

/**
 * Maps a broken figure's subsystem key to the LEVERS bucket that owns its
 * input block. Subsystems without levers (e.g. molecule, column, conduction)
 * are intentionally absent so they resolve to no levers and state why.
 */
const SUBSYSTEM_TO_LEVER_KEY: Record<string, string> = {
  beam: "engineering",
  engineering: "engineering",
  circuit: "circuit",
  netlist: "circuit",
  business: "business",
  unitEconomics: "business",
  "unit-economics": "business",
  economics: "business",
};

const DEFAULT_PART_FOR_BUCKET: Record<string, string> = {
  engineering: "beam",
  circuit: "circuit",
  business: "business",
};

const SUBSYSTEM_TO_VARIATION_DOMAIN: Record<string, LabResults["domain"]> = {
  beam: "engineering",
  /*
   * Physics rather than engineering, so a re-measurement of the dynamics block
   * alone does not also re-measure the beam that shares the proposal: the
   * beam, column and conduction branches are all gated on the engineering
   * domain, so naming physics here excludes them without any input scoping.
   *
   * This path is not currently reached. `runVariations` tags the dynamics
   * subsystem itself, so `remeasure` takes its shortcut and returns that report
   * directly -- verified by throwing here and seeing nothing thrown. The entry
   * stays because the fallback for a missing one is `continue`, which would
   * drop the dynamics subsystem silently rather than measure it wrongly, and a
   * silent skip is the failure this engine is least able to see.
   */
  dynamics: "physics",
  column: "engineering",
  conduction: "engineering",
  heat: "engineering",
  engineering: "engineering",
  circuit: "circuit",
  netlist: "circuit",
  business: "business",
  unitEconomics: "business",
  "unit-economics": "business",
  economics: "business",
  molecule: "drug",
  dock: "drug",
  drug: "drug",
  biology: "biology",
};

const leversForKey = (key: string | undefined, inputs?: Record<string, unknown>): InternalLever[] => {
  if (!key) return [];
  const bucket = SUBSYSTEM_TO_LEVER_KEY[key] ?? key;
  const levers = LEVERS[bucket] ?? [];
  if (!levers.some((lever) => lever.forKind)) return levers;
  /*
   * Without the proposal we cannot tell which kind this is, so every lever
   * stays: a caller asking "what levers exist for dynamics at all?" gets the
   * whole list, and runRedesign's `apply` still declines the wrong kind.
   */
  if (!inputs) return levers;
  const kind = dynamicsKindOf(inputs);
  if (!kind) return levers;
  return levers.filter((lever) => !lever.forKind || lever.forKind === kind);
};

/** The kind of run in a proposal's dynamics block, if it has one. */
const dynamicsKindOf = (inputs: Record<string, unknown>): string | undefined => {
  const block = inputs.dynamics;
  if (!block || typeof block !== "object" || Array.isArray(block)) return undefined;
  const kind = (block as Record<string, unknown>).kind;
  return typeof kind === "string" && kind.trim().length > 0 ? kind.trim() : undefined;
};

/**
 * Why a dynamics proposal has no lever, in plain words about the kind in
 * front of us rather than about physics in general.
 */
export const dynamicsNoLeverWhyFor = (inputs?: Record<string, unknown>): string | undefined => {
  const kind = inputs ? dynamicsKindOf(inputs) : undefined;
  if (kind === "motion") {
    return "A thrown or dropped body has no design variable here to move: the mass, the drop height and the release speed are what the proposal asks of it, not choices this software may change, and the drag terms describe a shape it cannot redesign.";
  }
  if (!kind) return undefined;
  return `Nothing in the ${kind} run is a design variable this software can change and re-measure.`;
};

/**
 * Domains with no lever, and the honest reason (used for legacy callers with
 * no subsystem attribution).
 *
 * Saying "no redesign found" where the truth is "this software cannot change
 * anything here" would be the same fiction the variation engine was built to
 * avoid.
 */
const NO_LEVER: Record<string, string> = {
  drug: "A molecule has no single numeric design variable to move: changing one atom is a different compound, not a redesigned one, and nothing here can judge that from a docking score.",
  chemistry: "Nothing in this software changes a reaction's design variables and re-measures the result.",
  biology: "Nothing in this software changes a biological design variable and re-measures the result.",
  math: "A proof or a relation has no operating conditions to survive, so there is nothing to redesign against.",
  physics: "Nothing in this software changes a physical design variable and re-measures the result.",
  software: "Nothing in this software varies a software design's operating conditions, so there is no break to chase.",
  general: "Nothing in this software changes a design variable for an unclassified idea.",
};

const MOLECULE_NO_LEVER =
  "Nothing here changes a variable in the molecule: changing one atom is a different compound, not a redesigned one, and nothing here can judge that from a docking score.";

/**
 * Subsystem parts with no lever, naming the part rather than the candidate's
 * overall domain.
 */
const SUBSYSTEM_NO_LEVER: Record<string, string> = {
  molecule: MOLECULE_NO_LEVER,
  dock: MOLECULE_NO_LEVER,
  drug: MOLECULE_NO_LEVER,
  column: "Nothing here changes a variable in the column and re-measures buckling.",
  conduction: "Nothing here changes a variable in the thermal conduction path and re-measures heat flow.",
  heat: "Nothing here changes a variable in the thermal conduction path and re-measures heat flow.",
  chemistry: "Nothing here changes a variable in the chemistry reaction and re-measures the result.",
  biology: "Nothing here changes a variable in the biological part and re-measures the result.",
  math: "Nothing here changes a variable in the mathematical relation: a proof or relation has no operating conditions to survive, so there is nothing to redesign against.",
  physics: "Nothing here changes a variable in the physical model and re-measures the result.",
  software: "Nothing here changes a variable in the software part: nothing varies a software design's operating conditions, so there is no break to chase.",
  general: "Nothing here changes a variable in an unclassified idea.",
};

const subsystemNoLeverWhyFor = (part: string): string =>
  SUBSYSTEM_NO_LEVER[part] ?? `Nothing here changes a variable in the ${part}.`;

/**
 * The one writer of "this part has no lever, and here is why".
 *
 * Three sites in this file answer that question and only two of them had been
 * routed through the kind-specific reason, so a motion candidate with nothing
 * broken was told "Nothing here changes a variable in the dynamics." while the
 * same candidate with a break was told what a dropped body actually is.
 */
const noLeverWhyForPart = (part: string, inputs?: Record<string, unknown>): string =>
  (part === "dynamics" ? dynamicsNoLeverWhyFor(inputs) : undefined) ?? subsystemNoLeverWhyFor(part);

/**
 * Reads "group.field" out of a proposal.
 *
 * A netlist is an array of named components rather than an object, so
 * "netlist.R2" means the component called R2, not a property of an array. One
 * reader handles both rather than each lever reaching in differently.
 */
const readVariable = (inputs: Record<string, unknown>, path: string): number | undefined => {
  const [group, field] = path.split(".");
  const block = inputs[group];
  if (Array.isArray(block)) return num(findResistor(block, field)?.value);
  return num((block as Record<string, unknown> | undefined)?.[field]);
};

/**
 * The labs' own verdict words, worst to best.
 *
 * Mirrors the orderings the variation engine applies, so a redesign is judged
 * by the same standard the tool itself uses rather than a cutoff chosen here.
 */
const VERDICT_RANK: Record<string, number> = {
  fails: 0,
  underwater: 0,
  /*
   * A nominal run nobody could judge ranks with a failure, not above it.
   * "We do not know" is not evidence that the design is fine, and this rank is
   * read only to refuse a change, so the conservative end is the honest one.
   */
  unjudged: 0,
  marginal: 1,
  risky: 1,
  safe: 2,
  healthy: 2,
  /*
   * The dynamics lab's own word for a design that met its stated limit. It was
   * missing, so `nominalVerdictFell` skipped every dynamics report and the
   * third of the keep rule's four refusals never applied to one at all.
   */
  meets: 2,
};

/**
 * Whether the changed design is worse at its own nominal operating point.
 *
 * Condition-induced breaks are only half the question. A change can survive
 * every condition in the sweep and still leave the design failing where it
 * started, because the sweep compares each condition against the run's own
 * baseline -- and if the new baseline is already failing, nothing in the sweep
 * registers as a break at all. Without this a redesign could be "kept" for
 * surviving conditions it only survives because it is uniformly bad.
 */
const nominalVerdictFell = (
  before: RedesignBaseline,
  after: RedesignBaseline
): { fell: boolean; key?: string; from?: string; to?: string } => {
  for (const key of ["safetyVerdict", "verdict"]) {
    const from = before.baseline[key];
    const to = after.baseline[key];
    if (typeof from !== "string" || typeof to !== "string") continue;
    const fromRank = VERDICT_RANK[from];
    const toRank = VERDICT_RANK[to];
    if (fromRank === undefined || toRank === undefined) continue;
    if (toRank < fromRank) return { fell: true, key, from, to };
  }
  return { fell: false };
};

/** Figures that held before and grew materially worse at the redesigned baseline. */
const nominalDegradations = (
  before: RedesignBaseline,
  after: RedesignBaseline,
  brokenBefore: Set<string>
): { label: string; unit: string; before: number; after: number; increasePct: number }[] => {
  const watched = [
    { key: "deflectionMm", label: "maximum deflection", unit: "mm" },
    { key: "stressMPa", label: "maximum bending stress", unit: "MPa" },
  ];
  const out: { label: string; unit: string; before: number; after: number; increasePct: number }[] = [];
  for (const entry of watched) {
    if (brokenBefore.has(entry.label) || !before.survived.includes(entry.label)) continue;
    const beforeVal = num(before.baseline[entry.key]);
    const afterVal = num(after.baseline[entry.key]);
    if (beforeVal === undefined || afterVal === undefined || beforeVal <= 0 || afterVal <= beforeVal) continue;
    const increasePct = Number((((afterVal - beforeVal) / beforeVal) * 100).toFixed(1));
    if (increasePct >= MAX_HELD_DEGRADATION_PCT) {
      out.push({ label: entry.label, unit: entry.unit, before: beforeVal, after: afterVal, increasePct });
    }
  }
  return out;
};

/** The figures that broke, as a set of labels. */
const brokenLabels = (report: RedesignBaseline): Set<string> => new Set(report.broke.map((entry) => entry.label));

const outcomeConditionKey = (outcome: AttributedOutcome, useSubsystemPrefix: boolean): string => {
  const key = outcome.condition.key;
  if (!useSubsystemPrefix || !outcome.subsystem) return key;
  const prefix = `${outcome.subsystem}:`;
  return key.startsWith(prefix) ? key : `${prefix}${key}`;
};

/**
 * Conditions present in both runs.
 *
 * A changed material or dimension can change which conditions the engine
 * generates, and counting breaks across different condition sets would compare
 * two different experiments. Only the shared keys are counted, and the count is
 * reported so the comparison can be checked.
 */
const sharedConditionKeys = (before: RedesignBaseline, after: RedesignBaseline): Set<string> => {
  const prefix =
    before.outcomes.some((o) => Boolean(o.subsystem)) && after.outcomes.some((o) => Boolean(o.subsystem));
  const afterKeys = new Set(after.outcomes.map((outcome) => outcomeConditionKey(outcome, prefix)));
  return new Set(
    before.outcomes
      .map((outcome) => outcomeConditionKey(outcome, prefix))
      .filter((key) => afterKeys.has(key))
  );
};

/*
 * Counting breaking conditions, by the labs' own ruling.
 *
 * This read `outcome.verdict === "breaks"`, and a condition whose pass/fail
 * line the lab could not apply fell through to "holds" -- so silencing the lab
 * lowered the count, and the count was the whole keep decision. It goes through
 * the shared condition-level helper now, like every other caller.
 */
/**
 * Of those, the conditions the labs actually judged at BOTH ends.
 *
 * The counts either side of a change have to be taken over the same
 * experiment. A condition that broke before and went unjudged after is not a
 * condition that stopped breaking, so leaving it in the denominator let the
 * count fall -- "breaking conditions 2 → 1" -- with nothing measured at the
 * operating point that supposedly improved.
 */
const judgedAtBothEnds = (
  before: RedesignBaseline,
  after: RedesignBaseline,
  keys: Set<string>,
  useSubsystemPrefix: boolean
): Set<string> => {
  const settled = (report: RedesignBaseline): Set<string> => {
    const out = new Set<string>();
    for (const outcome of report.outcomes) {
      const ruling = conditionRulingFor(outcome);
      if (ruling !== "unjudged" && ruling !== "not-run") out.add(outcomeConditionKey(outcome, useSubsystemPrefix));
    }
    return out;
  };
  const beforeSettled = settled(before);
  const afterSettled = settled(after);
  return new Set([...keys].filter((key) => beforeSettled.has(key) && afterSettled.has(key)));
};

const breaksWithin = (report: RedesignBaseline, keys: Set<string>, useSubsystemPrefix: boolean): number =>
  report.outcomes.filter(
    (outcome) =>
      keys.has(outcomeConditionKey(outcome, useSubsystemPrefix)) && conditionRulingFor(outcome) === "broke"
  ).length;

/**
 * Conditions that broke before the change and that nobody judged after it.
 *
 * The label-level gate cannot see these: with PARTIAL silence -- one broken
 * condition still failing, another gone quiet -- the figure's own ruling is
 * still "broke", so `wentUnjudgedAfter` is empty while the count falls by one.
 * That is the shape the real lab produces and the fake could not.
 */
const silencedConditions = (
  before: RedesignBaseline,
  after: RedesignBaseline,
  keys: Set<string>,
  useSubsystemPrefix: boolean
): string[] => {
  const brokeBefore = new Map<string, string>();
  for (const outcome of before.outcomes) {
    const key = outcomeConditionKey(outcome, useSubsystemPrefix);
    if (keys.has(key) && conditionRulingFor(outcome) === "broke") brokeBefore.set(key, outcome.condition.label);
  }
  const out: string[] = [];
  for (const outcome of after.outcomes) {
    const key = outcomeConditionKey(outcome, useSubsystemPrefix);
    if (!brokeBefore.has(key)) continue;
    if (conditionRulingFor(outcome) === "unjudged" || conditionRulingFor(outcome) === "not-run") {
      out.push(brokeBefore.get(key)!);
    }
  }
  return out;
};

const uniqueSubsystemsFrom = (baseline: RedesignBaseline): string[] => {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of baseline.broke) {
    const sub = typeof entry.subsystem === "string" ? entry.subsystem.trim() : "";
    if (sub && !seen.has(sub)) {
      seen.add(sub);
      out.push(sub);
    }
  }
  for (const outcome of baseline.outcomes) {
    const sub = typeof outcome.subsystem === "string" ? outcome.subsystem.trim() : "";
    if (sub && !seen.has(sub)) {
      seen.add(sub);
      out.push(sub);
    }
  }
  return out;
};

const tagSubsystem = (report: RedesignBaseline, sub: string, tagOutcomes: boolean): RedesignBaseline => ({
  ...report,
  outcomes: tagOutcomes
    ? report.outcomes.map((o) => (o.subsystem ? o : { ...o, subsystem: sub }))
    : report.outcomes,
  broke: report.broke.map((b) => (b.subsystem ? b : { ...b, subsystem: sub })),
});

/**
 * The proposal cut down to the one subsystem being re-measured.
 *
 * Every other subsystem's block is removed, because `runVariations` measures
 * whatever it finds: scoping to `beam` while leaving the `dynamics` block in
 * place measured the dynamics run a SECOND time, so the merged report carried
 * the same broken figure twice and `breaksAfter` came out at 6 against a
 * `breaksBefore` of 3. The branches below used to name siblings one at a time
 * and had no entry for `beam` at all, which is how the dynamics block survived.
 */
const SUBSYSTEM_INPUT_BLOCKS: Record<string, string> = {
  beam: "beam",
  column: "column",
  conduction: "conduction",
  heat: "conduction",
  dynamics: "dynamics",
};

const scopedInputsForSubsystem = (sub: string, inputs: Record<string, unknown>): Record<string, unknown> => {
  const keep = SUBSYSTEM_INPUT_BLOCKS[sub];
  if (!keep) return inputs;
  const drop = new Set(Object.values(SUBSYSTEM_INPUT_BLOCKS).filter((block) => block !== keep));
  return Object.fromEntries(Object.entries(inputs).filter(([key]) => !drop.has(key)));
};

/**
 * Re-measures a revised proposal through `runVariations`.
 *
 * When the baseline carries no subsystem attribution, delegates straight to
 * `runVariations`. When the baseline attributes breaks or outcomes to named
 * subsystems, calls `runVariations` once first: if that report already tags
 * every attributed subsystem explicitly, returns it directly. Otherwise —
 * because single-domain `runVariations` only measures the first matching
 * subsystem of `candidate.domain` (e.g. `beam` before `column`/`conduction`,
 * ignoring `circuit`/`drug`) and emits untagged results — re-measures each
 * missing subsystem under its own domain and merges the tagged outcomes.
 */
const remeasure = async (args: {
  candidate: { id: string; title: string; domain?: LabResults["domain"]; smiles?: string };
  inputs: Record<string, unknown>;
  baseline: RedesignBaseline;
  labs: VariationLabs;
  materialAlternatives?: string[];
  pythonPath?: string;
  signal?: AbortSignal;
}): Promise<RedesignBaseline> => {
  const attributed = uniqueSubsystemsFrom(args.baseline);
  const primary = (await runVariations({
    candidate: args.candidate,
    inputs: args.inputs,
    labs: args.labs,
    materialAlternatives: args.materialAlternatives,
    pythonPath: args.pythonPath,
    signal: args.signal,
  })) as RedesignBaseline;

  if (attributed.length === 0) return primary;

  const coveredByPrimary = new Set<string>();
  for (const outcome of primary.outcomes) {
    if (outcome.subsystem) coveredByPrimary.add(outcome.subsystem);
  }
  for (const entry of primary.broke) {
    if (entry.subsystem) coveredByPrimary.add(entry.subsystem);
  }
  if (attributed.every((sub) => coveredByPrimary.has(sub))) {
    return primary;
  }

  const tagOutcomes = args.baseline.outcomes.some((o) => Boolean(o.subsystem));
  let merged: RedesignBaseline =
    !primary.error && coveredByPrimary.size > 0
      ? primary
      : {
          candidateId: args.candidate.id,
          candidateTitle: args.candidate.title,
          domain: args.candidate.domain,
          baseline: {},
          outcomes: [],
          notModelled: [],
          survived: [],
          broke: [],
        };

  const notModelledKeys = new Set(merged.notModelled.map((entry) => entry.key));
  const survivedSet = new Set(merged.survived);

  for (const sub of attributed) {
    if (coveredByPrimary.has(sub)) continue;
    if (args.signal?.aborted) break;
    const subDomain = SUBSYSTEM_TO_VARIATION_DOMAIN[sub];
    if (!subDomain) continue;

    const subReport = (await runVariations({
      candidate: { ...args.candidate, domain: subDomain },
      inputs: scopedInputsForSubsystem(sub, args.inputs),
      labs: args.labs,
      materialAlternatives: subDomain === "engineering" ? args.materialAlternatives : undefined,
      pythonPath: args.pythonPath,
      signal: args.signal,
    })) as RedesignBaseline;

    if (subReport.error) return subReport;

    const tagged = tagSubsystem(subReport, sub, tagOutcomes);
    for (const item of tagged.notModelled) {
      if (!notModelledKeys.has(item.key)) {
        notModelledKeys.add(item.key);
        merged.notModelled.push(item);
      }
    }
    for (const label of tagged.survived) {
      survivedSet.add(label);
    }
    merged = {
      ...merged,
      baseline: { ...merged.baseline, ...tagged.baseline },
      outcomes: [...merged.outcomes, ...tagged.outcomes],
      broke: [...merged.broke, ...tagged.broke],
      survived: [...survivedSet].filter((label) => !merged.broke.some((b) => b.label === label)),
    };
  }

  return merged;
};

/**
 * The rule that decides whether a change is kept.
 *
 * Exported and tested directly because it is the whole judgement of this
 * module, and because two of its four refusals cannot be produced honestly
 * through the labs: the engineering lab draws a pass/fail line under one figure
 * only, and the business lab's verdict covers all three of its figures at once,
 * so no fake short of a dishonest one makes a single-figure regression happen.
 * Testing the rule where it lives beats contorting a fixture until it fires.
 */
export const isImprovement = (args: {
  breaksBefore: number;
  breaksAfter: number;
  /** Figures that held before and break now. */
  regressed: string[];
  /** Whether the design got worse at its own nominal operating point. */
  nominalFell: boolean;
}): boolean => args.breaksAfter < args.breaksBefore && args.regressed.length === 0 && !args.nominalFell;

/**
 * The levers a domain or subsystem has, by key. Exported so a caller chaining
 * changes can see what is left to try without redefining any of them. When
 * `subsystem` is supplied and non-empty, it selects the part's levers rather
 * than `domain`.
 */
export const leverKeysFor = (
  domain: string | undefined,
  subsystem?: string,
  inputs?: Record<string, unknown>
): string[] => {
  const key = typeof subsystem === "string" && subsystem.trim().length > 0 ? subsystem.trim() : domain;
  return leversForKey(key, inputs).map((lever) => lever.key);
};

/**
 * The levers themselves, for a caller that needs to apply one.
 *
 * labs/harden.ts tries the same changes against a broken worst-case corner.
 * It takes them from here rather than keeping a second table, so a lever this
 * software cannot really make can never appear in one report and not the
 * other, and so a bound changed here changes there too.
 *
 * `resolve` is deliberately not exposed: a lever that needs the materials
 * table resolved against the labs is `runRedesign`'s business, and a caller
 * that only applies `apply` gets the bounded arithmetic levers.
 */
export const leversFor = (
  domain: string | undefined,
  subsystem?: string,
  inputs?: Record<string, unknown>
): DesignLever[] => {
  const key = typeof subsystem === "string" && subsystem.trim().length > 0 ? subsystem.trim() : domain;
  return leversForKey(key, inputs).map(({ key: leverKey, label, variable, rationale, targets, apply, resolve }) => ({
    key: leverKey,
    label,
    variable,
    rationale,
    targets,
    apply,
    ...(resolve ? { resolve } : {}),
  }));
};

export const runRedesign = async (args: {
  candidate: { id: string; title: string; domain?: LabResults["domain"]; smiles?: string };
  /** The proposal the candidate was measured from. */
  inputs: Record<string, unknown>;
  /** The variation run that found the breaks. Re-used, never re-run. */
  baseline: RedesignBaseline;
  labs?: VariationLabs;
  /**
   * The material substitutions the baseline run was measured against. Passed
   * straight through, because "the same conditions" is one of this module's
   * rules and dropping them would quietly narrow the comparison to whichever
   * conditions both runs happened to share.
   */
  materialAlternatives?: string[];
  /**
   * Lever keys to leave alone, by key. Used when a caller is chaining changes
   * and has already moved a variable: each lever is bounded, and applying one
   * twice would compound past the bound that makes a kept change realistic.
   */
  excludeLevers?: string[];
  /** How many changes to try. Each one is a full re-measurement. */
  maxAttempts?: number;
  pythonPath?: string;
  signal?: AbortSignal;
}): Promise<RedesignReport> => {
  const domain = args.candidate.domain;
  const base: RedesignReport = {
    candidateId: args.candidate.id,
    candidateTitle: args.candidate.title,
    domain,
    attempted: false,
    attempts: [],
  };

  const hasAttributedBreak = args.baseline.broke.some(
    (entry) => typeof entry.subsystem === "string" && entry.subsystem.trim().length > 0
  );
  const attributedOutcomes = uniqueSubsystemsFrom({ ...args.baseline, broke: [] });

  // Preserve original ordering: when no subsystem attribution is present,
  // refuse lever-less domains before checking whether anything broke.
  if (!hasAttributedBreak && attributedOutcomes.length === 0) {
    const domainLevers = LEVERS[String(domain)] ?? [];
    if (domainLevers.length === 0) {
      const noLeverWhy = NO_LEVER[String(domain)];
      return {
        ...base,
        noLever: {
          domain: String(domain ?? "unknown"),
          why: noLeverWhy ?? "No design levers are defined for this domain.",
        },
      };
    }
  }

  // Nothing broke, so there is nothing to redesign for. Trying anyway would
  // produce an "improvement" with no problem behind it.
  const broken = brokenLabels(args.baseline);
  if (broken.size === 0) {
    if (attributedOutcomes.length > 0 && attributedOutcomes.every((sub) => leversForKey(sub, args.inputs).length === 0)) {
      const joined = attributedOutcomes.join(", ");
      return {
        ...base,
        noLever: {
          domain: joined,
          subsystem: joined,
          why: attributedOutcomes.map((part) => noLeverWhyForPart(part, args.inputs)).join(" "),
        },
      };
    }
    return base;
  }

  const excluded = new Set(args.excludeLevers ?? []);
  /*
   * Select applicable levers from each broken figure's `subsystem` key rather
   * than the candidate's domain, falling back to `domain` when a break carries
   * no subsystem so single-domain callers behave identically to before.
   * Matched by prefix, not equality: a circuit's figure is labelled "voltage at
   * node OUT", and the node name is not known until the solver has run.
   */
  const unrepairableParts: string[] = [];
  const seenUnrepairable = new Set<string>();
  const seenLeverKeys = new Set<string>();
  const applicable: { lever: InternalLever; subsystem: string }[] = [];
  let hadAnyRepairablePart = false;

  for (const entry of args.baseline.broke) {
    const rawSubsystem =
      typeof entry.subsystem === "string" && entry.subsystem.trim().length > 0 ? entry.subsystem.trim() : undefined;
    const lookupKey = rawSubsystem ?? (domain ? String(domain) : undefined);
    const partLevers = leversForKey(lookupKey, args.inputs);
    if (partLevers.length === 0) {
      const partName = lookupKey ?? "unknown";
      if (!seenUnrepairable.has(partName)) {
        seenUnrepairable.add(partName);
        unrepairableParts.push(partName);
      }
      continue;
    }

    hadAnyRepairablePart = true;
    const bucket = SUBSYSTEM_TO_LEVER_KEY[lookupKey!] ?? lookupKey!;
    const partName = rawSubsystem ?? DEFAULT_PART_FOR_BUCKET[bucket] ?? lookupKey!;
    for (const lever of partLevers) {
      if (excluded.has(lever.key) || seenLeverKeys.has(lever.key)) continue;
      if (lever.targets.some((target) => entry.label === target || entry.label.startsWith(target))) {
        seenLeverKeys.add(lever.key);
        applicable.push({ lever, subsystem: partName });
      }
    }
  }

  if (!hadAnyRepairablePart) {
    const parts = unrepairableParts.length > 0 ? unrepairableParts : [String(domain ?? "unknown")];
    const joined = parts.join(", ");
    const why = hasAttributedBreak
      ? parts.map((part) => noLeverWhyForPart(part, args.inputs)).join(" ")
      : NO_LEVER[joined] ?? "No design levers are defined for this domain.";
    return {
      ...base,
      noLever: {
        domain: joined,
        ...(hasAttributedBreak ? { subsystem: joined } : {}),
        why,
      },
    };
  }

  if (applicable.length === 0) {
    return {
      ...base,
      attempted: true,
      error: `Nothing here changes a variable that would move ${[...broken].join(", ")}.`,
    };
  }

  /*
   * The parts that broke and have no lever, named even though another part is
   * repairable. `unrepairableParts` was collected and then read only in the
   * nothing-is-repairable branch, so a candidate with a repairable beam and an
   * unrepairable dropped body was told about the beam and nothing else -- and
   * runRedesignPath, which does say it, never runs once a repair is kept.
   */
  const unrepairable: NoLever[] = unrepairableParts.map((part) => ({
    domain: String(domain ?? "unknown"),
    subsystem: part,
    why: noLeverWhyForPart(part, args.inputs),
  }));

  const report: RedesignReport = {
    ...base,
    attempted: true,
    ...(unrepairable.length ? { unrepairable } : {}),
  };
  const labs = args.labs ?? realVariationLabs;
  const limit = Math.max(1, Math.min(applicable.length, args.maxAttempts ?? applicable.length));

  for (const { lever, subsystem } of applicable.slice(0, limit)) {
    if (args.signal?.aborted) break;

    let revised: Record<string, unknown> | undefined;
    let from: number | string = "—";
    let to: number | string = "—";

    if (lever.resolve) {
      const resolution = await lever.resolve({
        inputs: args.inputs,
        labs,
        pythonPath: args.pythonPath,
        signal: args.signal,
      });
      if (resolution.ok === false) {
        report.attempts.push({
          lever: lever.key,
          label: lever.label,
          subsystem,
          variable: lever.variable,
          from: resolution.from ?? "—",
          to: "—",
          breaksBefore: 0,
          breaksAfter: 0,
          fixed: [],
          regressed: [],
          verdict: "not-run",
          note: resolution.note,
        });
        continue;
      }
      revised = resolution.revised;
      from = resolution.from;
      to = resolution.to;
    } else {
      revised = lever.apply(args.inputs);
      if (!revised) {
        report.attempts.push({
          lever: lever.key,
          label: lever.label,
          subsystem,
          variable: lever.variable,
          from: "—",
          to: "—",
          breaksBefore: 0,
          breaksAfter: 0,
          fixed: [],
          regressed: [],
          verdict: "not-run",
          note: `The candidate's proposal has no usable ${lever.variable} in ${subsystem}, so this change could not be made.`,
        });
        continue;
      }

      from = readVariable(args.inputs, lever.variable) ?? "—";
      to = readVariable(revised, lever.variable) ?? "—";
    }

    let after: RedesignBaseline;
    try {
      after = await remeasure({
        candidate: args.candidate,
        inputs: revised,
        baseline: args.baseline,
        labs,
        materialAlternatives: args.materialAlternatives,
        pythonPath: args.pythonPath,
        signal: args.signal,
      });
    } catch (error) {
      report.attempts.push({
        lever: lever.key,
        label: lever.label,
        subsystem,
        variable: lever.variable,
        from,
        to,
        breaksBefore: 0,
        breaksAfter: 0,
        fixed: [],
        regressed: [],
        verdict: "not-run",
        note: `Re-measuring the changed design failed: ${error instanceof Error ? error.message : String(error)}.`,
      });
      continue;
    }

    if (after.error) {
      report.attempts.push({
        lever: lever.key,
        label: lever.label,
        subsystem,
        variable: lever.variable,
        from,
        to,
        breaksBefore: 0,
        breaksAfter: 0,
        fixed: [],
        regressed: [],
        verdict: "not-run",
        note: `The lab rejected the changed design: ${after.error}`,
        report: after,
      });
      continue;
    }

    const useSubsystemPrefix =
      args.baseline.outcomes.some((o) => Boolean(o.subsystem)) &&
      after.outcomes.some((o) => Boolean(o.subsystem));
    const sharedAll = sharedConditionKeys(args.baseline, after);
    // Counted over the conditions both runs judged; the ones that went quiet
    // are held back for the gate below, which is what refuses the change.
    const shared = judgedAtBothEnds(args.baseline, after, sharedAll, useSubsystemPrefix);
    const breaksBefore = breaksWithin(args.baseline, shared, useSubsystemPrefix);
    const breaksAfter = breaksWithin(after, shared, useSubsystemPrefix);
    const brokeAfter = brokenLabels(after);
    /*
     * Only a figure the labs actually ruled on, and held, counts as fixed.
     *
     * This was `broken minus still broken`, so a figure the lab stopped ruling
     * on -- a runtime pushed past the simulated window by the very change
     * under test -- counted as repaired, and the attempt was KEPT with
     * "breaking conditions 1 to 0, fixing runtime" written into the record.
     * Nothing had been re-measured. `labRulingFor` is the one place that
     * decides what the labs said, so this site no longer decides for itself.
     */
    const fixed = [...broken].filter((label) => labRulingFor(after, label) === "held");
    const unresolved = wentUnjudgedAfter(after, broken);
    const degradations = nominalDegradations(args.baseline, after, broken);
    const regressed = [...new Set([...[...brokeAfter].filter((label) => !broken.has(label)), ...degradations.map((d) => d.label)])];

    /*
     * Kept only when it breaks under strictly fewer conditions AND breaks
     * nothing that used to hold. A change that trades one failure for another
     * is not an improvement however the totals land, and presenting it as one
     * would be the most misleading thing this module could do.
     */
    const nominal = nominalVerdictFell(args.baseline, after);
    /*
     * A change that silences the lab is not an improvement. The breaking-count
     * falls either way -- an unjudged condition is not a breaking condition --
     * so the count alone cannot tell a repair from a blind spot.
     */
    /*
     * And the same question asked of the conditions, not only of the figures.
     * A count that fell because one condition went quiet is not a measurement
     * anybody made, and "breaking conditions 2 → 1" would be written into the
     * record with nothing behind it.
     */
    const silenced = silencedConditions(args.baseline, after, sharedAll, useSubsystemPrefix);
    const better =
      unresolved.length === 0 &&
      silenced.length === 0 &&
      isImprovement({ breaksBefore, breaksAfter, regressed, nominalFell: nominal.fell });
    const degradationDetail = degradations
      .map((d) => `${d.label} worsened from ${tidy(d.before)} ${d.unit} to ${tidy(d.after)} ${d.unit} (+${d.increasePct}%, over this module's ${MAX_HELD_DEGRADATION_PCT}% degradation line; the beam lab draws no limit of its own)`)
      .join("; ");
    const attempt: RedesignAttempt = {
      lever: lever.key,
      label: lever.label,
      subsystem,
      variable: lever.variable,
      from,
      to,
      breaksBefore,
      breaksAfter,
      fixed,
      regressed,
      verdict: better ? "kept" : "rejected",
      note: better
        ? undefined
        : unresolved.length > 0
          ? `Rejected: after the change the labs gave no verdict at all on ${unresolved.join(", ")}, which broke before, so there is nothing to show it was repaired. A figure nobody judged is a break still open.`
          : silenced.length > 0
          ? `Rejected: after the change the lab drew no verdict at ${silenced.join(", ")}, ${silenced.length === 1 ? "a condition that broke" : "conditions that broke"} before, so the breaking count fell without anything being re-measured there. A condition nobody judged is a break still open.`
          : nominal.fell
          ? `Rejected: the changed design is worse where it started -- the lab's own verdict fell from "${nominal.from}" to "${nominal.to}" at the nominal operating point, so surviving the sweep means nothing.`
          : regressed.length > 0
            ? degradations.length > 0
              ? `Rejected: it fixed ${fixed.length === 0 ? "nothing" : fixed.join(", ")} but worsened ${regressed.join(", ")}, which held before (${degradationDetail}).`
              : `Rejected: it fixed ${fixed.length === 0 ? "nothing" : fixed.join(", ")} but broke ${regressed.join(", ")}, which held before.`
            : breaksAfter === breaksBefore
              ? `Rejected: the same ${breaksBefore} condition${breaksBefore === 1 ? "" : "s"} still break.`
              : `Rejected: it broke under more conditions than the original (${breaksAfter} against ${breaksBefore}).`,
      report: after,
    };
    report.attempts.push(attempt);

    if (better) {
      report.kept = attempt;
      report.revisedInputs = revised;
      // One change, kept. Stacking a second would stop this being a
      // single-variable result, which is the only thing that makes it readable.
      break;
    }
  }

  return report;
};

/** The redesign, in plain words, for the analysis message. */
export const describeRedesign = (report: RedesignReport): string => {
  if (report.noLever) {
    return `No redesign was attempted for "${report.candidateTitle}": ${report.noLever.why}`;
  }
  if (!report.attempted) {
    return `No redesign was needed for "${report.candidateTitle}": nothing broke under the conditions tried.`;
  }
  if (report.error) return `No redesign was attempted for "${report.candidateTitle}": ${report.error}`;

  const lines: string[] = [];
  lines.push(
    `Redesign for "${report.candidateTitle}" — one design variable changed at a time, each version put back through the same real tools under the same conditions:`
  );

  for (const entry of report.unrepairable ?? []) {
    lines.push(`  ${entry.subsystem ?? entry.domain} — no lever. ${entry.why}`);
  }

  for (const attempt of report.attempts) {
    if (attempt.verdict === "not-run") {
      lines.push(
        `  ${attempt.label} (${attempt.variable}${attempt.subsystem ? ` in ${attempt.subsystem}` : ""}) — not run. ${attempt.note ?? ""}`.trimEnd()
      );
      continue;
    }
    const movement = `${attempt.variable} ${attempt.from} → ${attempt.to}`;
    const partTag = attempt.subsystem ? ` [${attempt.subsystem}]` : "";
    if (attempt.verdict === "kept") {
      lines.push(
        `  ${attempt.label}${partTag} — KEPT. ${movement}; breaking conditions ${attempt.breaksBefore} → ${attempt.breaksAfter}${
          attempt.fixed.length > 0 ? `, fixing ${attempt.fixed.join(", ")}` : ""
        }.`
      );
    } else {
      lines.push(`  ${attempt.label}${partTag} — rejected. ${movement}; ${attempt.note ?? ""}`.trimEnd());
    }
  }

  if (report.kept) {
    lines.push(
      `The change kept is the only one applied: ${report.kept.variable}${report.kept.subsystem ? ` (${report.kept.subsystem})` : ""} moved to ${report.kept.to}. It is a computational prediction from the same tools, not a tested build, and the figures it did not fix are still open.`
    );
  } else {
    lines.push(
      `No single change survived more conditions than the original, so none was kept. The breaks stand, and fixing them needs more than one variable.`
    );
  }
  lines.push(
    `Each change is bounded (dimensions within ${MAX_DIMENSION_CHANGE_PCT}%, material to the next-stronger entry in the curated table, price within ${MAX_PRICE_CHANGE_PCT}%) so that a kept change is one somebody could actually make; a redesign allowed to move a variable without limit would always "survive" and would mean nothing.`
  );
  return lines.join("\n");
};
