import { describeMolecule, measureMolecule, proposeMolecules } from "../simlab/molecule-search.js";
import type { ChemblCandidate } from "../labs/biomed.js";
import type { CheminfoResult } from "../labs/lab-runner.js";

const candidate = (over: Partial<ChemblCandidate> = {}): ChemblCandidate => ({
  chemblId: "CHEMBL525247",
  smiles: "Cc1ccc2[nH]c(-c3ccc(S(N)(=O)=O)cc3)c(-c3ccccc3)c2c1",
  potencyNm: 0.02,
  measurement: "IC50",
  pchembl: 10.7,
  ligandEfficiency: 0.56,
  assay: "In vitro inhibitory activity against human COX-2",
  paper: { journal: "Eur J Med Chem", year: 2008, chemblId: "CHEMBL1234567" },
  url: "https://www.ebi.ac.uk/chembl/compound_report_card/CHEMBL525247/",
  ...over,
});

const chem = (over: Partial<CheminfoResult> = {}): CheminfoResult => ({
  smilesCanonical: "Cc1ccc2[nH]c(-c3ccc(S(N)(=O)=O)cc3)c(-c3ccccc3)c2c1",
  molecularWeight: 362.4,
  logP: 4.46,
  hBondDonors: 2,
  hBondAcceptors: 4,
  polarSurfaceArea: 76,
  rotatableBonds: 3,
  heavyAtoms: 25,
  qedDrugLikeness: 0.564,
  lipinskiBreaks: [],
  veberBreaks: [],
  structuralAlerts: [],
  predictedLogBb: -0.31,
  likelyCrossesBloodBrainBarrier: true,
  ...over,
});

describe("searching real chemistry for a target", () => {
  describe("what a molecule is proposed as", () => {
    it("names the molecule, the measurement and where it was published", () => {
      const [proposal] = proposeMolecules([candidate()], "COX-2");
      expect(proposal?.change).toBe("Use CHEMBL525247, measured at 0.02 nM against COX-2");
      // "Use CHEMBL525247" alone asks a reader to take it on trust.
      expect(proposal?.why).toContain("Eur J Med Chem");
      expect(proposal?.why).toContain("2008");
      expect(proposal?.why).toContain("0.56");
    });

    it("says nothing about efficiency when ChEMBL did not report one", () => {
      const [proposal] = proposeMolecules([candidate({ ligandEfficiency: null })], "COX-2");
      expect(proposal?.why).not.toContain("ligand efficiency");
      expect(proposal?.why.endsWith(".")).toBe(true);
    });
  });

  describe("what is measured, and by whom", () => {
    it("marks potency as ChEMBL's and every computed figure as RDKit's", () => {
      const out = measureMolecule(candidate(), chem(), "COX-2");
      const potency = out.find((m) => m.name === "IC50 against COX-2");
      expect(potency).toEqual({ name: "IC50 against COX-2", value: 0.02, unit: "nM", provenance: "chembl" });
      // Everything else follows from the structure, and must not claim to be
      // an observation: molecular weight is arithmetic, logBB is a prediction.
      for (const m of out.filter((x) => x !== potency)) expect(m.provenance).toBe("rdkit");
    });

    it("counts oral rule breaks across both rule sets, so neither hides the other", () => {
      const out = measureMolecule(
        candidate(),
        chem({ lipinskiBreaks: ["logP 5.4 is above 5"], veberBreaks: ["12 rotatable bonds is above 10"] }),
        "COX-2"
      );
      expect(out.find((m) => m.name === "Oral absorption rule breaks")?.value).toBe(2);
    });
  });

  describe("how a candidate reads", () => {
    it("says plainly that nothing is wrong when nothing is", () => {
      expect(describeMolecule(chem())).toBe(
        "Breaks no oral absorption rule, predicted to cross the blood-brain barrier (logBB -0.31)."
      );
    });

    it("names the rule it broke, not just how many", () => {
      const words = describeMolecule(chem({ lipinskiBreaks: ["logP 5.4 is above 5"] }));
      expect(words).toContain("logP 5.4 is above 5");
    });

    it("names a structural alert and the catalog it came from", () => {
      const words = describeMolecule(
        chem({ structuralAlerts: [{ catalog: "PAINS", name: "catechol_A" }] })
      );
      expect(words).toContain("catechol_A (PAINS)");
    });

    it("words the barrier figure as the prediction it is, either way", () => {
      expect(describeMolecule(chem({ likelyCrossesBloodBrainBarrier: false, predictedLogBb: -1.4 }))).toContain(
        "not predicted to cross the blood-brain barrier (logBB -1.40)"
      );
    });
  });
});
