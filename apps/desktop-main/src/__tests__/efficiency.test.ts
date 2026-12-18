import type { ChemblBioactivity } from "../labs/biomed.js";
import type { CheminfoResult } from "../labs/lab-runner.js";
import { PREDICTED_NEVER_MADE } from "../simlab/types.js";
import {
  LE_BENCHMARK,
  LOGP_REFERENCE,
  efficiencyMeasurements,
  ligandEfficiency,
  lipophilicEfficiency,
  pActivityFromChembl,
} from "../labs/efficiency.js";
import { SimLabHonestyError, scoreMeasurements, validateMeasurement } from "../labs/simlab-honesty.js";

/*
 * Ligand efficiency and lipophilic efficiency, from the descriptors RDKit
 * already returns (heavy_atoms, logp_crippen) and the ChEMBL activity rows
 * Forge already fetches. A compound with no measured potency -- every
 * invented compound, and any compound ChEMBL has no row for -- gets
 * "not measured: <reason>", never a zero and never a guess.
 */

const cheminfo = (overrides: Partial<CheminfoResult> = {}): CheminfoResult => ({
  smilesCanonical: "CC(=O)OC1=CC=CC=C1C(=O)O",
  molecularWeight: 180.16,
  logP: 1.31,
  hBondDonors: 1,
  hBondAcceptors: 3,
  polarSurfaceArea: 63.6,
  rotatableBonds: 2,
  heavyAtoms: 20,
  qedDrugLikeness: 0.55,
  lipinskiBreaks: [],
  veberBreaks: [],
  structuralAlerts: [],
  predictedLogBb: -0.4,
  likelyCrossesBloodBrainBarrier: false,
  ...overrides,
});

/** A ChEMBL reply whose strongest row is an IC50 of 100 nM, i.e. pIC50 7. */
const chembl = (overrides: Partial<ChemblBioactivity> = {}): ChemblBioactivity => ({
  chemblId: "CHEMBL25",
  compoundName: "aspirin",
  activityCount: 3,
  topTargets: [{ target: "Cyclooxygenase-1", measurement: "IC50", value: 100, units: "nM", chemblActivityId: "31863" }],
  url: "https://www.ebi.ac.uk/chembl/compound_report_card/CHEMBL25/",
  ...overrides,
});

const errorOf = (fn: () => unknown): SimLabHonestyError => {
  try {
    fn();
  } catch (error) {
    if (error instanceof SimLabHonestyError) return error;
    throw error;
  }
  throw new Error("expected a SimLabHonestyError, but nothing was thrown");
};

// ---------------------------------------------------------------------------
// pActivity from the ChEMBL rows Forge already fetches
// ---------------------------------------------------------------------------

describe("pActivityFromChembl", () => {
  it("turns an IC50 in nM into pActivity: 9 - log10(nM)", () => {
    const p = pActivityFromChembl(chembl());
    expect(p?.pActivity).toBeCloseTo(7, 10);
    expect(p?.measurement).toBe("IC50");
    expect(p?.chemblActivityId).toBe("31863");
    expect(p?.target).toBe("Cyclooxygenase-1");
  });

  it("converts µM, M and pM to nM before taking the logarithm", () => {
    const micro = pActivityFromChembl(chembl({ topTargets: [{ target: "T", measurement: "Ki", value: 0.1, units: "uM", chemblActivityId: "1" }] }));
    expect(micro?.pActivity).toBeCloseTo(7, 10);
    const molar = pActivityFromChembl(chembl({ topTargets: [{ target: "T", measurement: "Kd", value: 1e-7, units: "M", chemblActivityId: "2" }] }));
    expect(molar?.pActivity).toBeCloseTo(7, 10);
    const pico = pActivityFromChembl(chembl({ topTargets: [{ target: "T", measurement: "IC50", value: 100000, units: "pM", chemblActivityId: "3" }] }));
    expect(pico?.pActivity).toBeCloseTo(7, 10);
  });

  it("takes the most potent IC50/Ki/Kd row when there are several", () => {
    const p = pActivityFromChembl(
      chembl({
        topTargets: [
          { target: "weak", measurement: "IC50", value: 10000, units: "nM", chemblActivityId: "a" },
          { target: "strong", measurement: "Ki", value: 100, units: "nM", chemblActivityId: "b" },
        ],
      })
    );
    expect(p?.pActivity).toBeCloseTo(7, 10);
    expect(p?.target).toBe("strong");
  });

  it("returns null when ChEMBL has no usable potency row, saying which case it is", () => {
    expect(pActivityFromChembl(null)).toBeNull();
    expect(pActivityFromChembl(chembl({ topTargets: [] }))).toBeNull();
    // EC50 is an effect concentration, not a binding potency: not used for LE.
    expect(pActivityFromChembl(chembl({ topTargets: [{ target: "T", measurement: "EC50", value: 100, units: "nM", chemblActivityId: "4" }] }))).toBeNull();
    // A unit the row does not state, or one that is not a concentration.
    expect(pActivityFromChembl(chembl({ topTargets: [{ target: "T", measurement: "IC50", value: 100, units: "", chemblActivityId: "5" }] }))).toBeNull();
    expect(pActivityFromChembl(chembl({ topTargets: [{ target: "T", measurement: "IC50", value: 0, units: "nM", chemblActivityId: "6" }] }))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Ligand efficiency
// ---------------------------------------------------------------------------

describe("ligandEfficiency", () => {
  it("is 1.37 x pActivity / heavy atoms: pIC50 7 over 20 heavy atoms is 0.4795", () => {
    const le = ligandEfficiency(7, 20);
    expect(le).toBeCloseTo(0.4795, 4);
    expect(le).toBeCloseTo((1.37 * 7) / 20, 10);
  });

  it("flags the 0.3 benchmark: at or above it passes, below it does not", () => {
    expect(LE_BENCHMARK).toBe(0.3);
    const m = efficiencyMeasurements({ cheminfo: cheminfo(), chembl: chembl() }).measured.find((x) => x.name === "ligand efficiency");
    expect(m?.measured).toBe(true);
    const low = efficiencyMeasurements({ cheminfo: cheminfo({ heavyAtoms: 40 }), chembl: chembl() });
    expect(low.measured.find((x) => x.name === "ligand efficiency")?.value).toBeCloseTo(0.23975, 5);
    expect(low.benchmarks).toContainEqual({
      name: "ligand efficiency",
      benchmark: 0.3,
      value: expect.closeTo(0.23975, 5),
      met: false,
    });
    expect(
      efficiencyMeasurements({ cheminfo: cheminfo(), chembl: chembl() }).benchmarks.find((b) => b.name === "ligand efficiency")?.met
    ).toBe(true);
  });

  it("refuses zero (or fewer) heavy atoms instead of dividing by zero", () => {
    expect(errorOf(() => ligandEfficiency(7, 0)).code).toBe("invalid-measurement");
    expect(errorOf(() => ligandEfficiency(7, -3)).code).toBe("invalid-measurement");
    const zero = efficiencyMeasurements({ cheminfo: cheminfo({ heavyAtoms: 0 }), chembl: chembl() });
    expect(zero.measured.map((m) => m.name)).not.toContain("ligand efficiency");
    const unmeasured = zero.unmeasured.find((m) => m.name === "ligand efficiency");
    expect(unmeasured?.provenance).toBe("not measured: RDKit reported 0 heavy atoms, so ligand efficiency has no denominator");
  });
});

// ---------------------------------------------------------------------------
// Lipophilic efficiency
// ---------------------------------------------------------------------------

describe("lipophilicEfficiency", () => {
  it("is pActivity minus the Crippen logP RDKit reported", () => {
    expect(lipophilicEfficiency(7, 1.31)).toBeCloseTo(5.69, 10);
    const m = efficiencyMeasurements({ cheminfo: cheminfo(), chembl: chembl() }).measured.find((x) => x.name === "lipophilic efficiency");
    expect(m?.measured).toBe(true);
    expect(m?.value).toBeCloseTo(5.69, 10);
    expect(m?.unit).toBe("log units");
  });

  it("states the logP reference the codebase already uses, and sets no pass/fail of its own", () => {
    expect(LOGP_REFERENCE).toBe(5);
    const { benchmarks } = efficiencyMeasurements({ cheminfo: cheminfo(), chembl: chembl() });
    expect(benchmarks.map((b) => b.name)).not.toContain("lipophilic efficiency");
  });
});

// ---------------------------------------------------------------------------
// No measured potency: a named reason, never zero
// ---------------------------------------------------------------------------

describe("no measured potency", () => {
  it("ChEMBL has no row for the compound: both are not measured, with the reason in words", () => {
    const { measured, unmeasured } = efficiencyMeasurements({ cheminfo: cheminfo(), chembl: null });
    expect(measured).toEqual([]);
    expect(unmeasured.map((m) => m.name)).toEqual(["ligand efficiency", "lipophilic efficiency"]);
    for (const m of unmeasured) {
      expect(m.measured).toBe(false);
      expect(m.provenance).toBe("not measured: ChEMBL has no measured potency for this compound, so there is no pActivity to divide");
      expect("value" in m).toBe(false);
    }
  });

  it("ChEMBL answered but with no IC50, Ki or Kd row: the reason says so", () => {
    const { unmeasured } = efficiencyMeasurements({
      cheminfo: cheminfo(),
      chembl: chembl({ topTargets: [{ target: "T", measurement: "EC50", value: 100, units: "nM", chemblActivityId: "4" }] }),
    });
    expect(unmeasured[0]?.provenance).toBe(
      "not measured: ChEMBL returned no IC50, Ki or Kd row for this compound (CHEMBL25), so there is no pActivity to divide"
    );
  });

  it("an invented compound has never been measured by anyone: that is the reason, and the label is kept", () => {
    const result = efficiencyMeasurements({ cheminfo: cheminfo(), chembl: chembl(), invented: { name: "fluoro-analogue", smiles: "FC1=CC=CC=C1" } });
    expect(result.measured).toEqual([]);
    expect(result.unmeasured.map((m) => m.provenance)).toEqual([
      'not measured: the compound "fluoro-analogue" is predicted, never made, so no laboratory has measured its potency',
      'not measured: the compound "fluoro-analogue" is predicted, never made, so no laboratory has measured its potency',
    ]);
    // A's SimLabNotMeasured requires the reason to start with a letter or
    // digit, so the reason cannot open with the quoted compound name.
    expect(result.inventedCompound).toEqual({ name: "fluoro-analogue", smiles: "FC1=CC=CC=C1", label: PREDICTED_NEVER_MADE });
    expect(result.inventedCompound?.label).toBe("predicted, never made");
  });

  it("never reports a zero or a guessed value in place of a missing potency", () => {
    for (const result of [
      efficiencyMeasurements({ cheminfo: cheminfo(), chembl: null }),
      efficiencyMeasurements({ cheminfo: cheminfo(), chembl: chembl(), invented: { name: "x" } }),
    ]) {
      for (const m of [...result.measured, ...result.unmeasured]) {
        expect(m.measured === true ? m.value : undefined).not.toBe(0);
      }
      expect(result.benchmarks).toEqual([]);
    }
  });
});

// ---------------------------------------------------------------------------
// The results work with item 3's validator and scorer
// ---------------------------------------------------------------------------

describe("the results obey the honesty rules", () => {
  it("every result passes validateMeasurement, measured and unmeasured alike", () => {
    const cases = [
      efficiencyMeasurements({ cheminfo: cheminfo(), chembl: chembl() }),
      efficiencyMeasurements({ cheminfo: cheminfo(), chembl: null }),
      efficiencyMeasurements({ cheminfo: cheminfo({ heavyAtoms: 0 }), chembl: chembl() }),
      efficiencyMeasurements({ cheminfo: cheminfo(), chembl: chembl(), invented: { name: "x" } }),
    ];
    for (const { measured, unmeasured } of cases) {
      for (const m of [...measured, ...unmeasured]) expect(validateMeasurement(m)).toEqual(m);
    }
  });

  it("names RDKit and ChEMBL in the provenance, with the ChEMBL activity id and target", () => {
    const { measured, sources } = efficiencyMeasurements({ cheminfo: cheminfo(), chembl: chembl() });
    for (const m of measured) expect(m.measured && m.provenance).toBe("cheminfo");
    expect(sources).toEqual({
      rdkit: "RDKit descriptors via the cheminfo lab: heavy_atoms 20, logp_crippen 1.31",
      chembl: "ChEMBL activity 31863 (IC50 100 nM against Cyclooxygenase-1, CHEMBL25)",
    });
  });

  it("the measured results are scorable, and the unmeasured ones are kept out of scoring", () => {
    const { measured, unmeasured } = efficiencyMeasurements({ cheminfo: cheminfo(), chembl: chembl() });
    const target = { id: "t-le", metric: "ligand efficiency", comparator: ">=" as const, value: LE_BENCHMARK, unit: "kcal/mol per heavy atom", seededFrom: "poor efficiency" };
    expect(scoreMeasurements(measured, [target])).toEqual([{ targetId: "t-le", distance: 0, unit: "kcal/mol per heavy atom", met: true }]);
    expect(unmeasured).toEqual([]);
  });

  it("the no-docking Windows path still yields measured LE and LLE, and its unmeasured entries are never scored by accident", () => {
    // Docking is unavailable, so a binding affinity is unmeasured, but LE and
    // LLE come from RDKit and ChEMBL and are measured as usual.
    const { measured, unmeasured } = efficiencyMeasurements({ cheminfo: cheminfo(), chembl: chembl() });
    const docking = { measured: false as const, name: "binding affinity", provenance: "not measured: docking not installed" as const };
    expect(measured.map((m) => m.name)).toEqual(["ligand efficiency", "lipophilic efficiency"]);
    const target = { id: "t-le", metric: "ligand efficiency", comparator: ">=" as const, value: LE_BENCHMARK, unit: "kcal/mol per heavy atom", seededFrom: "poor efficiency" };
    expect(scoreMeasurements(measured, [target])[0].met).toBe(true);
    // Handing the unmeasured one in is refused, not quietly ignored.
    expect(errorOf(() => scoreMeasurements([...measured, ...unmeasured, docking], [target])).code).toBe("unmeasured-in-score");
  });
});
