import type { LabCapabilities, CheminfoResult } from "../labs/lab-runner.js";
import type { ChemblBioactivity } from "../labs/biomed.js";
import { DOCKING_NO_WINDOWS_BUILD } from "../labs/simlab-caps.js";
import { findUnbackedClaims, scoreMeasurements, validateMeasurement } from "../labs/simlab-honesty.js";
import { spinningWording } from "../labs/simlab-stop.js";
import { runWithDegradation } from "../labs/simlab-degradation.js";
import type { SimLabBudgetsUsed, SimLabCaps, SimLabTarget } from "../simlab/types.js";

/*
 * Docking unavailable, and the lab still earns its keep.
 *
 * The run reports the RDKit descriptors and the two efficiencies as measured,
 * with provenance, and reports the docking figures as not measured with the
 * reason. The two lists stay apart: scoreMeasurements still refuses an
 * unmeasured entry handed to it directly (item 3), but this pipeline
 * partitions first and scores only what was measured, so a degraded run never
 * throws.
 */

/** Linux with the docking packages absent: vina first, then openbabel. */
const noDocking: LabCapabilities = {
  python: "/usr/bin/python3",
  pythonVersion: "3.12.9",
  rdkit: "2026.09.3",
  sympy: "1.14.0",
  scipy: "1.18.1",
  numpy: "2.5.5",
  vinaError: "No module named 'vina'",
  openbabelError: "No module named 'openbabel'",
  canCheminfo: true,
  canDock: false,
  canCircuit: true,
  canPhysics: true,
  canMath: true,
  canStats: true,
  canBusiness: true,
  canEngineering: true,
  canAlphaFold: false,
  canNgspice: false,
  canBoltz2: false,
  canRfdiffusion: false,
  canDynamics: true,
  canMaterials: true,
};

/** The same machine, but Windows, where Vina has no build at all. */
const windowsNoDocking: LabCapabilities = { ...noDocking, python: "C:\\Python312\\python.exe" };

const cheminfo = (overrides: Partial<CheminfoResult> = {}): CheminfoResult => ({
  smilesCanonical: "CC(=O)OC1=CC=CC=C1C(=O)O",
  molecularWeight: 180.16,
  logP: 1.31,
  hBondDonors: 1,
  hBondAcceptors: 3,
  polarSurfaceArea: 63.6,
  rotatableBonds: 2,
  heavyAtoms: 13,
  qedDrugLikeness: 0.55,
  lipinskiBreaks: [],
  veberBreaks: [],
  structuralAlerts: [],
  predictedLogBb: -0.4,
  likelyCrossesBloodBrainBarrier: false,
  ...overrides,
});

/** ChEMBL with an IC50 of 100 nM, i.e. pIC50 7. */
const chembl = (): ChemblBioactivity => ({
  chemblId: "CHEMBL25",
  compoundName: "aspirin",
  activityCount: 3,
  topTargets: [{ target: "Cyclooxygenase-1", measurement: "IC50", value: 100, units: "nM", chemblActivityId: "31863" }],
  url: "https://www.ebi.ac.uk/chembl/compound_report_card/CHEMBL25/",
});

const caps: SimLabCaps = { wallClockMs: 3_600_000, modelCalls: 200, maxAttempts: 40, roundsWithoutImprovement: 5 };
const budgetsUsed: SimLabBudgetsUsed = { wallClockMs: 60_000, modelCalls: 10, attempts: 6, expensiveEvaluations: 4 };

const targets: SimLabTarget[] = [
  { id: "t-le", metric: "ligand efficiency", comparator: ">=", value: 0.3, unit: "kcal/mol per heavy atom", seededFrom: "poor efficiency" },
  { id: "t-affinity", metric: "binding affinity", comparator: "<=", value: -7, unit: "kcal/mol", seededFrom: "weak binding" },
];

const run = (overrides: Partial<Parameters<typeof runWithDegradation>[0]> = {}) =>
  runWithDegradation({
    probe: noDocking,
    platform: "linux",
    cheminfo: cheminfo(),
    chembl: chembl(),
    dockingMeasurements: [{ name: "binding affinity", unit: "kcal/mol" }],
    targets,
    attempts: [{ attemptId: "a1", kind: "gain-in-both" }],
    budgetsUsed,
    caps,
    ...overrides,
  });

// ---------------------------------------------------------------------------
// Useful measured output with docking gone
// ---------------------------------------------------------------------------

describe("a run with no docking", () => {
  it("still measures the RDKit descriptors, each with its provenance", () => {
    const { measured } = run();
    const byName = Object.fromEntries(measured.map((m) => [m.name, m]));
    expect(byName["heavy atoms"]).toEqual({ measured: true, name: "heavy atoms", value: 13, unit: "atoms", provenance: "cheminfo" });
    expect(byName["Crippen logP"]).toEqual({ measured: true, name: "Crippen logP", value: 1.31, unit: "log units", provenance: "cheminfo" });
  });

  it("still measures LE and LLE from the ChEMBL potency", () => {
    const { measured } = run();
    const le = measured.find((m) => m.name === "ligand efficiency");
    const lle = measured.find((m) => m.name === "lipophilic efficiency");
    expect(le?.measured && le.value).toBeCloseTo((1.37 * 7) / 13, 10);
    expect(lle?.measured && lle.value).toBeCloseTo(5.69, 10);
    expect(le?.measured && le.provenance).toBe("cheminfo");
  });

  it("every measured entry passes validateMeasurement", () => {
    for (const m of run().measured) expect(validateMeasurement(m)).toEqual(m);
  });

  it("names what the figures rest on: the RDKit descriptors and the ChEMBL activity row", () => {
    const { sources } = run();
    expect(sources.rdkit).toContain("heavy_atoms 13");
    expect(sources.rdkit).toContain("logp_crippen 1.31");
    expect(sources.chembl).toContain("ChEMBL activity 31863");
  });
});

// ---------------------------------------------------------------------------
// The docking figures: not measured, kept apart, never scored
// ---------------------------------------------------------------------------

describe("the docking figures", () => {
  it("come back as exactly 'not measured: AutoDock Vina not installed', naming the tool a reader would go and get", () => {
    const { unmeasured } = run();
    const affinity = unmeasured.find((m) => m.name === "binding affinity");
    expect(affinity).toEqual({
      measured: false,
      name: "binding affinity",
      provenance: "not measured: AutoDock Vina not installed",
    });
    expect(affinity?.measured).toBe(false);
    expect("value" in affinity!).toBe(false);
  });

  it("are absent from the score, and the score covers only what was measured", () => {
    const { distances, scoredTargets, unscoredTargets } = run();
    expect(scoredTargets).toEqual(["t-le"]);
    expect(distances).toEqual([{ targetId: "t-le", distance: 0, unit: "kcal/mol per heavy atom", met: true }]);
    expect(unscoredTargets).toEqual([
      { targetId: "t-affinity", reason: "not measured: AutoDock Vina not installed" },
    ]);
    expect(distances.map((d) => d.targetId)).not.toContain("t-affinity");
  });

  it("are never zero and never dropped: the unmeasured list keeps them with the reason", () => {
    const { measured, unmeasured } = run();
    expect(measured.map((m) => m.name)).not.toContain("binding affinity");
    expect(unmeasured.map((m) => m.name)).toContain("binding affinity");
    for (const m of unmeasured) expect(m.measured === true ? m.value : undefined).not.toBe(0);
  });

  it("reads the same on the Windows shape, where the reason is the missing build rather than a missing package", () => {
    const { unmeasured } = run({ probe: windowsNoDocking, platform: "win32" });
    const affinity = unmeasured.find((m) => m.name === "binding affinity");
    expect(affinity?.measured === false && affinity.provenance).toBe("not measured: AutoDock Vina not installed");
  });

  it("says it of every docking-dependent figure, not just the first", () => {
    const { measured, unmeasured } = run({
      dockingMeasurements: [
        { name: "binding affinity", unit: "kcal/mol" },
        { name: "docking pose RMSD", unit: "angstrom" },
        { name: "buried surface area", unit: "angstrom^2" },
      ],
    });
    const docking = unmeasured.filter((m) =>
      ["binding affinity", "docking pose RMSD", "buried surface area"].includes(m.name)
    );
    expect(docking).toHaveLength(3);
    for (const m of docking) {
      expect(m.measured).toBe(false);
      expect(m.measured === false && m.provenance).toBe("not measured: AutoDock Vina not installed");
      expect("value" in m).toBe(false);
    }
    // None of the three reached the measured list, so none can reach the scorer.
    for (const name of ["binding affinity", "docking pose RMSD", "buried surface area"]) {
      expect(measured.map((x) => x.name)).not.toContain(name);
    }
  });

  it("would still be refused by the scorer if handed in directly: degradation partitions, it does not soften the rule", () => {
    const { measured, unmeasured } = run();
    expect(() => scoreMeasurements([...measured, ...unmeasured], targets)).toThrow(/never scored as zero/);
    // And the pipeline itself does not throw.
    expect(() => run()).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// The capability report
// ---------------------------------------------------------------------------

describe("the capability report", () => {
  it("says docking is Linux/macOS only when the machine is Windows", () => {
    const { labs } = run({ probe: windowsNoDocking, platform: "win32" });
    const docking = labs.labsMissing.find((m) => m.lab === "docking");
    expect(docking?.reason).toBe(DOCKING_NO_WINDOWS_BUILD);
    expect(docking?.reason).toMatch(/AutoDock Vina has no Windows build/);
    expect(labs.labsAvailable).toContain("cheminfo");
  });

  it("names the missing package on a machine that simply lacks it", () => {
    const { labs } = run();
    expect(labs.labsMissing.find((m) => m.lab === "docking")?.reason).toContain("vina not installed");
    expect(labs.labsAvailable).toContain("cheminfo");
  });
});

// ---------------------------------------------------------------------------
// Invented compounds
// ---------------------------------------------------------------------------

describe("an invented compound", () => {
  const invented = () => run({ invented: { name: "fluoro-analogue", smiles: "FC1=CC=CC=C1" } });

  it("keeps its 'predicted, never made' label", () => {
    expect(invented().invented).toEqual({ name: "fluoro-analogue", smiles: "FC1=CC=CC=C1", label: "predicted, never made" });
  });

  it("has LE and LLE not measured, because nobody has measured its potency", () => {
    const { measured, unmeasured } = invented();
    expect(measured.map((m) => m.name)).not.toContain("ligand efficiency");
    expect(unmeasured.find((m) => m.name === "ligand efficiency")?.provenance).toBe(
      'not measured: the compound "fluoro-analogue" is predicted, never made, so no laboratory has measured its potency'
    );
  });

  it("still measures the descriptors RDKit can compute from its structure", () => {
    expect(invented().measured.map((m) => m.name)).toEqual(["heavy atoms", "Crippen logP"]);
  });
});

// ---------------------------------------------------------------------------
// Nothing measured at all
// ---------------------------------------------------------------------------

describe("a run where everything is unmeasured", () => {
  const nothing = () =>
    run({
      probe: { ...noDocking, rdkit: undefined, rdkitError: "No module named 'rdkit'", canCheminfo: false },
      chembl: null,
      attempts: [
        { attemptId: "a1", kind: "not-measured" },
        { attemptId: "a2", kind: "not-measured" },
        { attemptId: "a3", kind: "not-measured" },
      ],
    });

  it("stops through the honest stuck-stop instead of returning a score", () => {
    const result = nothing();
    expect(result.measured).toEqual([]);
    expect(result.distances).toEqual([]);
    expect(result.scoredTargets).toEqual([]);
    expect(result.stop).not.toBeUndefined();
    expect(result.stop!.stopReason).toEqual({ kind: "no-measurable-progress", rounds: 3 });
    expect(result.stop!.spinning).toBe(spinningWording(3));
  });

  it("says what would have to change, naming the tool and the data", () => {
    const stop = nothing().stop!;
    expect(stop.reason).toContain("would have to");
    expect(stop.blockers.map((b) => b.kind)).toContain("tool");
    expect(stop.blockers.map((b) => b.kind)).toContain("data");
    expect(stop.blockers.find((b) => b.kind === "tool" && b.what === "cheminfo")?.reason).toContain("rdkit not installed");
  });

  it("keeps every unmeasured figure with its reason rather than reporting nothing", () => {
    const { unmeasured } = nothing();
    // Every figure the attempt wanted is listed, descriptors included: with
    // RDKit gone the efficiencies cannot be computed either.
    expect(unmeasured.map((m) => m.name).sort()).toEqual([
      "Crippen logP",
      "binding affinity",
      "heavy atoms",
      "ligand efficiency",
      "lipophilic efficiency",
    ]);
    expect(unmeasured.find((m) => m.name === "ligand efficiency")?.provenance).toContain("rdkit not installed");
  });

  it("does not stop a run that still measured something", () => {
    expect(run().stop).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Nothing overclaimed
// ---------------------------------------------------------------------------

describe("the degraded run's own words", () => {
  it("claims no validation and no discovery, anywhere it writes prose", () => {
    const texts = [
      ...Object.values(run().sources),
      ...run().unmeasured.map((m) => (m.measured ? "" : m.provenance)),
      ...run().labs.labsMissing.map((m) => m.reason),
      run({ probe: windowsNoDocking, platform: "win32" }).labs.labsMissing.map((m) => m.reason).join(" "),
      nothingReason(),
    ];
    for (const text of texts) expect(findUnbackedClaims(text)).toEqual([]);
  });
});

const nothingReason = (): string =>
  run({
    probe: { ...noDocking, rdkit: undefined, canCheminfo: false },
    chembl: null,
    attempts: [
      { attemptId: "a1", kind: "not-measured" },
      { attemptId: "a2", kind: "not-measured" },
      { attemptId: "a3", kind: "not-measured" },
    ],
  }).stop!.reason;
