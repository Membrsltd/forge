/**
 * Ligand efficiency (LE) and lipophilic efficiency (LLE), computed from what
 * Forge already measures: the RDKit descriptors the cheminfo lab returns
 * (heavy_atoms, logp_crippen, in lab-runner.ts) and the ChEMBL activity rows
 * fetchChemblBioactivity already pulls (biomed.ts). Nothing here fetches or
 * runs a lab of its own, and no IPC is added.
 *
 *   LE  = 1.37 x pActivity / heavy atoms      (benchmark: >= 0.3)
 *   LLE = pActivity - Crippen logP
 *
 * pActivity comes from a measured IC50, Ki or Kd: 9 - log10(nM).
 *
 * Both need a potency somebody measured. When there is none -- an invented
 * compound, or a compound ChEMBL has no usable row for -- the result is
 * "not measured: <reason>" with the reason in words. It is never zero and
 * never a guess, and such entries come back in `unmeasured`, apart from the
 * measured ones, so scoreMeasurements (simlab-honesty.ts) is never handed one
 * by accident. A run with docking unavailable still gets measured LE and LLE,
 * because neither depends on docking.
 *
 * Results use A's shared SimLabMeasurement from simlab/types.ts unchanged,
 * and every one of them passes validateMeasurement.
 */
import type { ChemblBioactivity } from "./biomed.js";
import type { CheminfoResult } from "./lab-runner.js";
import { SimLabHonestyError, labelInventedCompound, validateMeasurement } from "./simlab-honesty.js";
import type { SimLabInventedCompound, SimLabMeasurement } from "../simlab/types.js";

/**
 * The coefficient that turns pActivity into free energy per heavy atom:
 * 1.37 kcal/mol per log unit at room temperature.
 */
export const LE_COEFFICIENT = 1.37;

/** The usual cutoff for a fragment or lead worth pursuing: LE >= 0.3. */
export const LE_BENCHMARK = 0.3;

/**
 * The logP limit the codebase already states (compound-check.ts: "Too
 * fat-soluble (logP ..., limit 5)"). Reported beside LLE as the reference it
 * is; LLE itself gets no pass or fail here, because this codebase has no
 * cutoff for one and inventing a threshold would be a claim nothing measured.
 */
export const LOGP_REFERENCE = 5;

/** The ChEMBL measurement types that are a binding potency. */
const POTENCY_TYPES = new Set(["IC50", "Ki", "Kd"]);

/** Concentration units ChEMBL reports, as a multiplier into nanomolar. */
const TO_NANOMOLAR: Record<string, number> = { M: 1e9, mM: 1e6, uM: 1e3, "µM": 1e3, nM: 1, pM: 1e-3, fM: 1e-6 };

/** A measured potency taken from one ChEMBL activity row. */
export type ChemblPotency = {
  /** 9 - log10(nM), from the row's own value and unit. */
  pActivity: number;
  /** The row's standard_type: IC50, Ki or Kd. */
  measurement: string;
  /** The row's value in nanomolar, after converting its unit. */
  nanomolar: number;
  /** ChEMBL's activity_id for the row, so the figure can be looked up. */
  chemblActivityId: string;
  /** The target the row was measured against. */
  target: string;
  /** The compound's ChEMBL id. */
  chemblId: string;
};

/**
 * The most potent IC50/Ki/Kd row of a ChEMBL reply as a pActivity, or null
 * when the reply has none. Null means "nobody measured this", which the
 * caller turns into a named reason; it never becomes a zero.
 */
export const pActivityFromChembl = (chembl: ChemblBioactivity | null | undefined): ChemblPotency | null => {
  if (!chembl) return null;
  let best: ChemblPotency | null = null;
  for (const row of chembl.topTargets) {
    if (!POTENCY_TYPES.has(row.measurement)) continue;
    const factor = TO_NANOMOLAR[row.units];
    if (factor === undefined) continue;
    const nanomolar = row.value * factor;
    if (!Number.isFinite(nanomolar) || nanomolar <= 0) continue;
    const pActivity = 9 - Math.log10(nanomolar);
    if (!best || pActivity > best.pActivity) {
      best = {
        pActivity,
        measurement: row.measurement,
        nanomolar,
        chemblActivityId: row.chemblActivityId,
        target: row.target,
        chemblId: chembl.chemblId,
      };
    }
  }
  return best;
};

/** LE = 1.37 x pActivity / heavy atoms. Refuses a denominator of zero or less. */
export const ligandEfficiency = (pActivity: number, heavyAtoms: number): number => {
  if (!Number.isFinite(heavyAtoms) || heavyAtoms <= 0) {
    throw new SimLabHonestyError(
      "invalid-measurement",
      `Cannot compute ligand efficiency: heavy atoms is ${heavyAtoms}, so there is no denominator. A count of zero is not an efficiency of zero.`
    );
  }
  if (!Number.isFinite(pActivity)) {
    throw new SimLabHonestyError("invalid-measurement", `Cannot compute ligand efficiency: pActivity is ${pActivity}.`);
  }
  return (LE_COEFFICIENT * pActivity) / heavyAtoms;
};

/** LLE = pActivity - Crippen logP, both in log units. */
export const lipophilicEfficiency = (pActivity: number, crippenLogP: number): number => {
  if (!Number.isFinite(pActivity) || !Number.isFinite(crippenLogP)) {
    throw new SimLabHonestyError("invalid-measurement", `Cannot compute lipophilic efficiency: pActivity ${pActivity}, logP ${crippenLogP}.`);
  }
  return pActivity - crippenLogP;
};

/** A benchmark this run could check, and whether the measured value met it. */
export type EfficiencyBenchmark = { name: string; benchmark: number; value: number; met: boolean };

/** What the two efficiencies came out at, and what they rest on. */
export type EfficiencyResult = {
  /** Efficiencies a lab and a database between them measured. Safe to score. */
  measured: SimLabMeasurement[];
  /**
   * Efficiencies nothing measured, each with its reason. Kept apart from
   * `measured` so they are never scored by accident; scoreMeasurements
   * refuses them if they are handed in anyway.
   */
  unmeasured: SimLabMeasurement[];
  /** Benchmark checks, only for efficiencies that were measured. */
  benchmarks: EfficiencyBenchmark[];
  /**
   * What the figures rest on, in words: the RDKit descriptors and the ChEMBL
   * activity row, with its id and target. Empty when nothing was measured.
   */
  sources: { rdkit: string; chembl: string } | Record<string, never>;
  /** Present when the compound was invented here: labelled "predicted, never made". */
  inventedCompound?: SimLabInventedCompound;
};

const LE_UNIT = "kcal/mol per heavy atom";
const LLE_UNIT = "log units";

/** Both efficiencies as unmeasured, for one reason that applies to each. */
const bothUnmeasured = (reason: string): SimLabMeasurement[] =>
  ["ligand efficiency", "lipophilic efficiency"].map((name) =>
    validateMeasurement({ measured: false, name, provenance: `not measured: ${reason}` }, name)
  );

/**
 * LE and LLE for one compound, from the cheminfo lab's RDKit descriptors and
 * the ChEMBL rows already fetched for it.
 *
 * `invented` marks a compound this run designed: nobody has measured its
 * potency, whatever ChEMBL says about anything else, so both efficiencies
 * come back unmeasured and the compound keeps its "predicted, never made"
 * label.
 */
export const efficiencyMeasurements = (input: {
  cheminfo: CheminfoResult;
  chembl: ChemblBioactivity | null | undefined;
  invented?: { name: string; smiles?: string };
}): EfficiencyResult => {
  const { cheminfo, chembl, invented } = input;
  const inventedCompound = invented ? labelInventedCompound(invented) : undefined;

  if (invented) {
    return {
      measured: [],
      unmeasured: bothUnmeasured(`the compound "${invented.name}" is ${inventedCompound!.label}, so no laboratory has measured its potency`),
      benchmarks: [],
      sources: {},
      inventedCompound,
    };
  }

  const potency = pActivityFromChembl(chembl);
  if (!potency) {
    const reason = !chembl
      ? "ChEMBL has no measured potency for this compound, so there is no pActivity to divide"
      : `ChEMBL returned no IC50, Ki or Kd row for this compound (${chembl.chemblId}), so there is no pActivity to divide`;
    return { measured: [], unmeasured: bothUnmeasured(reason), benchmarks: [], sources: {} };
  }

  const sources = {
    rdkit: `RDKit descriptors via the cheminfo lab: heavy_atoms ${cheminfo.heavyAtoms}, logp_crippen ${cheminfo.logP}`,
    chembl:
      `ChEMBL activity ${potency.chemblActivityId} (${potency.measurement} ${potency.nanomolar} nM` +
      `${potency.target ? ` against ${potency.target}` : ""}, ${potency.chemblId})`,
  };

  const measured: SimLabMeasurement[] = [];
  const unmeasured: SimLabMeasurement[] = [];
  const benchmarks: EfficiencyBenchmark[] = [];

  try {
    const le = ligandEfficiency(potency.pActivity, cheminfo.heavyAtoms);
    measured.push(
      validateMeasurement({ measured: true, name: "ligand efficiency", value: le, unit: LE_UNIT, provenance: "cheminfo" }, "ligand efficiency")
    );
    benchmarks.push({ name: "ligand efficiency", benchmark: LE_BENCHMARK, value: le, met: le >= LE_BENCHMARK });
  } catch (error) {
    if (!(error instanceof SimLabHonestyError)) throw error;
    unmeasured.push(
      validateMeasurement(
        {
          measured: false,
          name: "ligand efficiency",
          provenance: `not measured: RDKit reported ${cheminfo.heavyAtoms} heavy atoms, so ligand efficiency has no denominator`,
        },
        "ligand efficiency"
      )
    );
  }

  try {
    const lle = lipophilicEfficiency(potency.pActivity, cheminfo.logP);
    measured.push(
      validateMeasurement({ measured: true, name: "lipophilic efficiency", value: lle, unit: LLE_UNIT, provenance: "cheminfo" }, "lipophilic efficiency")
    );
  } catch (error) {
    if (!(error instanceof SimLabHonestyError)) throw error;
    unmeasured.push(
      validateMeasurement(
        { measured: false, name: "lipophilic efficiency", provenance: `not measured: RDKit reported logp_crippen ${cheminfo.logP}` },
        "lipophilic efficiency"
      )
    );
  }

  return { measured, unmeasured, benchmarks, sources };
};
