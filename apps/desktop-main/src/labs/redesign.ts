import type { LabResults } from "../db.js";
import { runMaterialList } from "./lab-runner.js";
import {
  runVariations,
  realVariationLabs,
  type VariationLabs,
  type VariationReport,
} from "./variation.js";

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
};

/** One design change and how it fared. */
export type RedesignAttempt = {
  lever: DesignLever["key"];
  label: string;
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
  report?: VariationReport;
};

/** A design variable this domain's tools cannot be asked to change. */
export type NoLever = {
  domain: string;
  why: string;
};

export type RedesignReport = {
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

const num = (value: unknown): number | undefined => {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

/** Rounds to a sane number of places so a report does not print 0.10500000000000001. */
const tidy = (value: number): number => Number(value.toFixed(6));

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
 * Domains with no lever, and the honest reason.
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
  marginal: 1,
  risky: 1,
  safe: 2,
  healthy: 2,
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
  before: VariationReport,
  after: VariationReport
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
  before: VariationReport,
  after: VariationReport,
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
const brokenLabels = (report: VariationReport): Set<string> => new Set(report.broke.map((entry) => entry.label));

/**
 * Conditions present in both runs.
 *
 * A changed material or dimension can change which conditions the engine
 * generates, and counting breaks across different condition sets would compare
 * two different experiments. Only the shared keys are counted, and the count is
 * reported so the comparison can be checked.
 */
const sharedConditionKeys = (before: VariationReport, after: VariationReport): Set<string> => {
  const afterKeys = new Set(after.outcomes.map((outcome) => outcome.condition.key));
  return new Set(before.outcomes.map((o) => o.condition.key).filter((key) => afterKeys.has(key)));
};

const breaksWithin = (report: VariationReport, keys: Set<string>): number =>
  report.outcomes.filter((outcome) => keys.has(outcome.condition.key) && outcome.verdict === "breaks").length;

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

/** The levers a domain has, by key. Exported so a caller chaining changes can
 * see what is left to try without redefining any of them. */
export const leverKeysFor = (domain: string | undefined): string[] =>
  (LEVERS[String(domain)] ?? []).map((lever) => lever.key);

export const runRedesign = async (args: {
  candidate: { id: string; title: string; domain?: LabResults["domain"]; smiles?: string };
  /** The proposal the candidate was measured from. */
  inputs: Record<string, unknown>;
  /** The variation run that found the breaks. Re-used, never re-run. */
  baseline: VariationReport;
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

  const noLeverWhy = NO_LEVER[String(domain)];
  const levers = LEVERS[String(domain)] ?? [];
  if (levers.length === 0) {
    return { ...base, noLever: { domain: String(domain ?? "unknown"), why: noLeverWhy ?? "No design levers are defined for this domain." } };
  }

  // Nothing broke, so there is nothing to redesign for. Trying anyway would
  // produce an "improvement" with no problem behind it.
  const broken = brokenLabels(args.baseline);
  if (broken.size === 0) return base;

  // Only levers aimed at something that actually broke.
  const excluded = new Set(args.excludeLevers ?? []);
  /*
   * Matched by prefix, not equality: a circuit's figure is labelled "voltage at
   * node OUT", and the node name is not known until the solver has run. An
   * exact match would find no applicable lever and report that the domain had
   * nothing to try, which would be untrue.
   */
  const matchesSomethingBroken = (lever: DesignLever): boolean =>
    lever.targets.some((target) => [...broken].some((label) => label === target || label.startsWith(target)));
  const applicable = levers.filter((lever) => !excluded.has(lever.key) && matchesSomethingBroken(lever));
  if (applicable.length === 0) {
    return {
      ...base,
      attempted: true,
      error: `Nothing here changes a variable that would move ${[...broken].join(", ")}.`,
    };
  }

  const report: RedesignReport = { ...base, attempted: true };
  const labs = args.labs ?? realVariationLabs;
  const limit = Math.max(1, Math.min(applicable.length, args.maxAttempts ?? applicable.length));

  for (const lever of applicable.slice(0, limit)) {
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
      if (!resolution.ok) {
        report.attempts.push({
          lever: lever.key,
          label: lever.label,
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
          variable: lever.variable,
          from: "—",
          to: "—",
          breaksBefore: 0,
          breaksAfter: 0,
          fixed: [],
          regressed: [],
          verdict: "not-run",
          note: `The candidate's proposal has no usable ${lever.variable}, so this change could not be made.`,
        });
        continue;
      }

      from = readVariable(args.inputs, lever.variable) ?? "—";
      to = readVariable(revised, lever.variable) ?? "—";
    }

    let after: VariationReport;
    try {
      after = await runVariations({
        candidate: args.candidate,
        inputs: revised,
        labs,
        materialAlternatives: args.materialAlternatives,
        pythonPath: args.pythonPath,
        signal: args.signal,
      });
    } catch (error) {
      report.attempts.push({
        lever: lever.key,
        label: lever.label,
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

    const shared = sharedConditionKeys(args.baseline, after);
    const breaksBefore = breaksWithin(args.baseline, shared);
    const breaksAfter = breaksWithin(after, shared);
    const brokeAfter = brokenLabels(after);
    const fixed = [...broken].filter((label) => !brokeAfter.has(label));
    const degradations = nominalDegradations(args.baseline, after, broken);
    const regressed = [...new Set([...[...brokeAfter].filter((label) => !broken.has(label)), ...degradations.map((d) => d.label)])];

    /*
     * Kept only when it breaks under strictly fewer conditions AND breaks
     * nothing that used to hold. A change that trades one failure for another
     * is not an improvement however the totals land, and presenting it as one
     * would be the most misleading thing this module could do.
     */
    const nominal = nominalVerdictFell(args.baseline, after);
    const better = isImprovement({ breaksBefore, breaksAfter, regressed, nominalFell: nominal.fell });
    const degradationDetail = degradations
      .map((d) => `${d.label} worsened from ${tidy(d.before)} ${d.unit} to ${tidy(d.after)} ${d.unit} (+${d.increasePct}%, over this module's ${MAX_HELD_DEGRADATION_PCT}% degradation line; the beam lab draws no limit of its own)`)
      .join("; ");
    const attempt: RedesignAttempt = {
      lever: lever.key,
      label: lever.label,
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

  for (const attempt of report.attempts) {
    if (attempt.verdict === "not-run") {
      lines.push(`  ${attempt.label} (${attempt.variable}) — not run. ${attempt.note ?? ""}`.trimEnd());
      continue;
    }
    const movement = `${attempt.variable} ${attempt.from} → ${attempt.to}`;
    if (attempt.verdict === "kept") {
      lines.push(
        `  ${attempt.label} — KEPT. ${movement}; breaking conditions ${attempt.breaksBefore} → ${attempt.breaksAfter}${
          attempt.fixed.length > 0 ? `, fixing ${attempt.fixed.join(", ")}` : ""
        }.`
      );
    } else {
      lines.push(`  ${attempt.label} — rejected. ${movement}; ${attempt.note ?? ""}`.trimEnd());
    }
  }

  if (report.kept) {
    lines.push(
      `The change kept is the only one applied: ${report.kept.variable} moved to ${report.kept.to}. It is a computational prediction from the same tools, not a tested build, and the figures it did not fix are still open.`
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
