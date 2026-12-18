import type { ChemblBioactivity } from "../labs/biomed.js";
import type { CheminfoResult } from "../labs/lab-runner.js";
import { efficiencyMeasurements } from "../labs/efficiency.js";
import { checkEfficiencyInflation, type SeriesMember } from "../labs/efficiency-inflation.js";
import { SimLabHonestyError, validateMeasurement } from "../labs/simlab-honesty.js";

/*
 * An attempt that makes a molecule bigger or greasier has to pay for it in
 * both efficiencies at once. LE and LLE are tracked together against the
 * attempt's parent in the same matched series; a gain in one alone is not a
 * gain, and an efficiency nobody measured is never read as one.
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

/** A ChEMBL reply whose strongest row is an IC50 of `nM`, i.e. pIC50 9 - log10(nM). */
const chembl = (nM: number): ChemblBioactivity => ({
  chemblId: "CHEMBL25",
  compoundName: "test compound",
  activityCount: 1,
  topTargets: [{ target: "Cyclooxygenase-1", measurement: "IC50", value: nM, units: "nM", chemblActivityId: "31863" }],
  url: "https://www.ebi.ac.uk/chembl/compound_report_card/CHEMBL25/",
});

/** A member of one matched series: its descriptors and the efficiencies measured for it. */
const member = (
  id: string,
  descriptors: Partial<CheminfoResult>,
  potencyNanomolar: number | null,
  invented?: { name: string; smiles?: string }
): SeriesMember => {
  const info = cheminfo(descriptors);
  return {
    id,
    series: "cox1-acid",
    heavyAtoms: info.heavyAtoms,
    crippenLogP: info.logP,
    efficiency: efficiencyMeasurements({
      cheminfo: info,
      chembl: potencyNanomolar === null ? null : chembl(potencyNanomolar),
      invented,
    }),
  };
};

/** pIC50 7, 20 heavy atoms, logP 1.31: LE 0.4795, LLE 5.69. */
const parent = () => member("a0", {}, 100);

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
// Inflation: bigger or greasier without a measured gain in both
// ---------------------------------------------------------------------------

describe("checkEfficiencyInflation: inflated", () => {
  it("rejects an attempt that adds heavy atoms with no gain in either efficiency, naming the numbers", () => {
    // 20 -> 25 heavy atoms at the same potency: LE falls, LLE is unchanged.
    const verdict = checkEfficiencyInflation(member("a1", { heavyAtoms: 25 }, 100), parent());
    expect(verdict.verdict).toBe("rejected");
    expect(verdict.kind).toBe("inflated");
    expect(verdict.decision).toBe("reject");
    expect(verdict.inflatedBy).toEqual(["heavy atoms"]);
    expect(verdict.reason).toContain("heavy atoms rose from 20 to 25");
    expect(verdict.reason).toContain("ligand efficiency");
    expect(verdict.reason).toContain("0.4795");
    expect(verdict.reason).toContain("0.3836");
    expect(verdict.reason).toContain("matched series");
  });

  it("rejects an attempt that raises Crippen logP with no gain in both, naming logP and the numbers", () => {
    // logP 1.31 -> 3.31 at the same potency: LLE falls, LE is unchanged.
    const verdict = checkEfficiencyInflation(member("a2", { logP: 3.31 }, 100), parent());
    expect(verdict.verdict).toBe("rejected");
    expect(verdict.kind).toBe("inflated");
    expect(verdict.inflatedBy).toEqual(["Crippen logP"]);
    expect(verdict.reason).toContain("Crippen logP rose from 1.31 to 3.31");
    expect(verdict.reason).toContain("lipophilic efficiency");
    expect(verdict.reason).toContain("5.69");
    expect(verdict.reason).toContain("3.69");
  });

  it("names both when the attempt raises heavy atoms and logP together", () => {
    const verdict = checkEfficiencyInflation(member("a3", { heavyAtoms: 25, logP: 3.31 }, 100), parent());
    expect(verdict.inflatedBy).toEqual(["heavy atoms", "Crippen logP"]);
    expect(verdict.reason).toContain("heavy atoms rose from 20 to 25");
    expect(verdict.reason).toContain("Crippen logP rose from 1.31 to 3.31");
  });

  it("rejects a gain in only one of the two: one is not enough", () => {
    // 20 -> 21 heavy atoms with potency 100 -> 63.1 nM: LLE gains, LE does not.
    const child = member("a4", { heavyAtoms: 21 }, 63.1);
    const verdict = checkEfficiencyInflation(child, parent());
    expect(verdict.verdict).toBe("rejected");
    expect(verdict.kind).toBe("partial-gain");
    expect(verdict.gained).toEqual({ ligandEfficiency: false, lipophilicEfficiency: true });
    expect(verdict.reason).toContain("lipophilic efficiency improved");
    expect(verdict.reason).toContain("ligand efficiency did not");
    expect(verdict.reason).toMatch(/a gain in one efficiency alone is not a gain/i);
  });
});

// ---------------------------------------------------------------------------
// Paid for: a measured gain in both
// ---------------------------------------------------------------------------

describe("checkEfficiencyInflation: accepted", () => {
  it("accepts added heavy atoms when BOTH efficiencies improved", () => {
    // 20 -> 25 heavy atoms with potency 100 -> 1 nM: LE 0.4932, LLE 7.69.
    const verdict = checkEfficiencyInflation(member("a5", { heavyAtoms: 25 }, 1), parent());
    expect(verdict.verdict).toBe("accepted");
    expect(verdict.kind).toBe("gain-in-both");
    expect(verdict.decision).toBe("keep");
    expect(verdict.gained).toEqual({ ligandEfficiency: true, lipophilicEfficiency: true });
    expect(verdict.reason).toContain("ligand efficiency 0.4795 to 0.4932");
    expect(verdict.reason).toContain("lipophilic efficiency 5.69 to 7.69");
  });

  it("does not flag an attempt that keeps or lowers heavy atoms and logP", () => {
    const smaller = checkEfficiencyInflation(member("a6", { heavyAtoms: 18, logP: 1 }, 100), parent());
    expect(smaller.verdict).toBe("accepted");
    expect(smaller.kind).toBe("no-inflation");
    expect(smaller.inflatedBy).toEqual([]);
    expect(smaller.reason).toMatch(/neither heavy atoms nor Crippen logP rose/i);

    // Unchanged on both counts is not inflation either, even with no gain.
    const same = checkEfficiencyInflation(member("a7", {}, 100), parent());
    expect(same.kind).toBe("no-inflation");
    expect(same.verdict).toBe("accepted");
  });
});

// ---------------------------------------------------------------------------
// Nothing measured: never read as a gain, never as zero
// ---------------------------------------------------------------------------

describe("checkEfficiencyInflation: an efficiency nobody measured", () => {
  it("holds an invented compound: it cannot claim a gain, and the reason is the not-measured one", () => {
    const invented = member("a8", { heavyAtoms: 25 }, 100, { name: "fluoro-analogue", smiles: "FC1=CC=CC=C1" });
    const verdict = checkEfficiencyInflation(invented, parent());
    expect(verdict.verdict).toBe("rejected");
    expect(verdict.kind).toBe("not-measured");
    expect(verdict.decision).toBe("reject");
    expect(verdict.gained).toEqual({ ligandEfficiency: false, lipophilicEfficiency: false });
    expect(verdict.notMeasured).toEqual([
      'not measured: the compound "fluoro-analogue" is predicted, never made, so no laboratory has measured its potency',
      'not measured: the compound "fluoro-analogue" is predicted, never made, so no laboratory has measured its potency',
    ]);
    expect(verdict.reason).toContain("predicted, never made");
    expect(verdict.reason).toMatch(/cannot claim a gain/i);
    expect(verdict.reason).not.toMatch(/\b0\b(?!\.)/);
  });

  it("holds an attempt whose compound ChEMBL has no potency for", () => {
    const verdict = checkEfficiencyInflation(member("a9", { heavyAtoms: 25 }, null), parent());
    expect(verdict.kind).toBe("not-measured");
    expect(verdict.verdict).toBe("rejected");
    expect(verdict.notMeasured[0]).toBe(
      "not measured: ChEMBL has no measured potency for this compound, so there is no pActivity to divide"
    );
    expect(verdict.reason).toContain("ChEMBL has no measured potency");
  });

  it("holds it even when the parent is the one with nothing measured", () => {
    const verdict = checkEfficiencyInflation(member("a10", { heavyAtoms: 25 }, 100), member("p0", {}, null));
    expect(verdict.kind).toBe("not-measured");
    expect(verdict.reason).toContain("parent");
  });

  it("never treats an unmeasured efficiency as zero: an unmeasured parent is not a baseline of zero to beat", () => {
    const verdict = checkEfficiencyInflation(member("a11", { heavyAtoms: 25 }, 1), member("p1", {}, null));
    // Against a zero baseline this would have looked like a gain in both.
    expect(verdict.verdict).toBe("rejected");
    expect(verdict.gained).toEqual({ ligandEfficiency: false, lipophilicEfficiency: false });
  });
});

// ---------------------------------------------------------------------------
// The matched series, and the shared types
// ---------------------------------------------------------------------------

describe("checkEfficiencyInflation: matched series and types", () => {
  it("refuses to compare across two different matched series", () => {
    const other = { ...member("b1", {}, 100), series: "pyrazole-amide" };
    const error = errorOf(() => checkEfficiencyInflation(member("a12", { heavyAtoms: 25 }, 100), other));
    expect(error.code).toBe("invalid-attempt");
    expect(error.message).toMatch(/matched series/i);
    expect(error.message).toContain("cox1-acid");
    expect(error.message).toContain("pyrazole-amide");
  });

  it("reports the pair it compared as shared measurements that pass validateMeasurement", () => {
    const verdict = checkEfficiencyInflation(member("a13", { heavyAtoms: 25 }, 1), parent());
    for (const m of [...verdict.measurements.parent, ...verdict.measurements.attempt]) {
      expect(validateMeasurement(m)).toEqual(m);
      expect(m.measured).toBe(true);
    }
    expect(verdict.measurements.attempt.map((m) => m.name)).toEqual(["ligand efficiency", "lipophilic efficiency"]);
  });
});
