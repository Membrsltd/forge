import { describeGenerated, describeReach, rankGenerated, rediscoveryRate } from "../simlab/generated.js";
import type { AssessedMolecule } from "../simlab/generated.js";
import type { GeneratedMolecule, SimilarityRanking } from "../labs/lab-runner.js";

const molecule = (over: Partial<GeneratedMolecule> = {}): GeneratedMolecule => ({
  smiles: "NS(=O)(=O)c1ccc(-c2[nH]c3ccccc3c2-c2ccc(F)cc2)cc1",
  molecularWeight: 366.4,
  logP: 3.9,
  qedDrugLikeness: 0.567,
  similarityToNearestSeed: 0.76,
  activity: "not measured: this molecule was assembled here and has never been tested",
  ...over,
});

const rediscovered = (over: Partial<GeneratedMolecule> = {}): AssessedMolecule => ({
  molecule: molecule(over),
  verdict: {
    kind: "rediscovered",
    chemblId: "CHEMBL499347",
    url: "https://www.ebi.ac.uk/chembl/compound_report_card/CHEMBL499347/",
    maxPhase: null,
  },
});

const untested = (over: Partial<GeneratedMolecule> = {}): AssessedMolecule => ({
  molecule: molecule({ smiles: "Cc1ccc2[nH]c(-c3ccc(S(N)(=O)=O)cc3)c(-c3ccc(F)cc3)c2c1", ...over }),
  verdict: { kind: "untested" },
});

describe("a molecule the lab assembled itself", () => {
  describe("how it is described", () => {
    it("leads with the fact that it is already known, not with a score", () => {
      const words = describeGenerated(rediscovered());
      expect(words.startsWith("Assembled here, and already known: CHEMBL499347")).toBe(true);
    });

    it("says plainly that nobody has tested an untested one", () => {
      const words = describeGenerated(untested());
      // A reader who meets "QED 0.81" first has formed a view before reaching
      // the part that matters.
      expect(words.startsWith("Assembled here and not in ChEMBL")).toBe(true);
      expect(words).toContain("nobody has made or tested it");
      expect(words).toContain("its activity is unknown");
    });

    it("mentions a clinical phase only when there was one", () => {
      expect(
        describeGenerated({
          ...rediscovered(),
          verdict: { kind: "rediscovered", chemblId: "CHEMBL25", url: "u", maxPhase: 4 },
        })
      ).toContain("reached phase 4");
      expect(describeGenerated(rediscovered())).not.toContain("phase");
    });

    it("calls the similarity a comparison with something measured, not an activity", () => {
      expect(describeGenerated(untested())).toContain("similarity 0.76 to the nearest measured molecule");
    });
  });

  describe("how well the generator did", () => {
    it("reports the share of its proposals that turned out to be real molecules", () => {
      expect(rediscoveryRate([rediscovered(), untested(), untested(), untested()])).toEqual({
        rediscovered: 1,
        proposed: 4,
        unchecked: 0,
        share: 25,
      });
    });

    it("gives no share at all when it proposed nothing, rather than reporting nought", () => {
      // Nothing was proposed, so nothing was missed; 0% would read as a
      // failure that never happened.
      expect(rediscoveryRate([])).toEqual({ rediscovered: 0, proposed: 0, unchecked: 0, share: null });
    });
  });

  describe("the order they are shown in", () => {
    it("puts a rediscovered molecule above an untested one that computes better", () => {
      const ranked = rankGenerated([
        untested({ qedDrugLikeness: 0.95, similarityToNearestSeed: 0.9 }),
        rediscovered({ qedDrugLikeness: 0.4, similarityToNearestSeed: 0.5 }),
      ]);
      expect(ranked[0]?.verdict.kind).toBe("rediscovered");
    });

    it("orders the untested by closeness to something that was measured", () => {
      const ranked = rankGenerated([
        untested({ similarityToNearestSeed: 0.4 }),
        untested({ similarityToNearestSeed: 0.8 }),
      ]);
      expect(ranked.map((a) => a.molecule.similarityToNearestSeed)).toEqual([0.8, 0.4]);
    });

    it("leaves the list it was given alone", () => {
      const input = [untested({ similarityToNearestSeed: 0.1 }), rediscovered()];
      const before = input.map((a) => a.verdict.kind);
      rankGenerated(input);
      expect(input.map((a) => a.verdict.kind)).toEqual(before);
    });
  });

  describe("the case that reads as novel and is not", () => {
    it("names a shape score of 1.00 on an unknown structure as a likely isomer", () => {
      // Morgan at radius 2 cannot tell a positional swap from the original,
      // while flexmatch correctly says the structure is not in ChEMBL. Both
      // are true and together they read as new matter.
      const words = describeGenerated(untested({ similarityToNearestSeed: 1 }));
      expect(words).toContain("most likely means it is a positional isomer");
    });

    it("says nothing of the sort when the molecule is genuinely distinct", () => {
      expect(describeGenerated(untested({ similarityToNearestSeed: 0.8 }))).not.toContain("positional isomer");
    });
  });

  describe("what the similarity figure is worth", () => {
    const ranking = (over: Partial<SimilarityRanking> = {}): SimilarityRanking => ({
      spearmanRho: 0.42,
      molecules: 120,
      potencyRange: [5.99, 10.7],
      referencePchembl: 10.7,
      method: "Tanimoto on Morgan fingerprints, radius 2",
      strength: "weak",
      ...over,
    });

    it("states how well it ranks potency, measured, beside the figure", () => {
      const words = describeGenerated(untested(), ranking());
      expect(words).toContain("a weak guide to potency for this target");
      expect(words).toContain("120 measured molecules at rho 0.42");
    });

    it("says nothing when it has not been measured, rather than implying it is good", () => {
      expect(describeGenerated(untested())).not.toContain("guide to potency");
      expect(describeGenerated(untested(), ranking({ spearmanRho: null }))).not.toContain("guide to potency");
    });

    it("carries the worth onto a rediscovered molecule too", () => {
      expect(describeGenerated(rediscovered(), ranking())).toContain("rho 0.42");
    });
  });

  /*
   * How far the search was allowed to roam. Effort buys reach and reach costs
   * confidence, and a reader cannot tell which they got from the molecules.
   */
  describe("how far the search reached", () => {
    const core = (shareOfSmallestSeed: number, atoms = 24) => ({
      atoms,
      bonds: atoms + 3,
      smarts: "[#6]1:[#6]:[#6]:[#6]:[#6]:[#6]:1",
      shareOfSmallestSeed,
    });

    it("calls a core that is nearly the whole seed what it is: close analogues", () => {
      // Three seeds on COX-2 share 24 atoms, 92% of the smallest.
      const words = describeReach(core(0.92), 3);
      expect(words).toContain("Built from 3 measured molecules");
      expect(words).toContain("24 atoms all of them share — 92% of the smallest");
      expect(words).toContain("close analogues and little else was possible");
    });

    it("says substituents could move when the core loosens", () => {
      // Seven seeds share 11 atoms, 46%.
      expect(describeReach(core(0.46, 11), 7)).toContain("substituents could move");
    });

    it("warns that a small core is the least certain, not the best", () => {
      const words = describeReach(core(0.2, 9), 12);
      expect(words).toContain("scaffold itself was open to change");
      expect(words).toContain("least certain");
    });

    it("says plainly when the seeds shared too little to constrain anything", () => {
      expect(describeReach(null, 4)).toContain("shared too little to constrain a search");
    });
  });

  describe("which generator the reach came from", () => {
    const core = { atoms: 11, bonds: 14, smarts: "c1ccccc1", shareOfSmallestSeed: 0.46 };

    it("does not claim a shared core was kept when CReM did not keep one", () => {
      // The core is computed either way, which is how the wrong sentence came
      // to be printed on a CReM product in the first place.
      const words = describeReach(core, 8, "crem", 2);
      expect(words).not.toContain("all of them share");
      expect(words).toContain("same chemical context across ChEMBL");
    });

    it("says the widest radius is the least certain", () => {
      expect(describeReach(core, 8, "crem", 3)).toContain("least certain");
    });

    it("says the narrowest stays close to the seeds", () => {
      expect(describeReach(core, 8, "crem", 1)).toContain("staying close to what the seeds already are");
    });

    it("still describes the shared core when BRICS ran", () => {
      expect(describeReach(core, 8, "brics")).toContain("11 atoms all of them share");
    });
  });

  /*
   * A failed lookup returns the same nothing as a lookup that found no record,
   * so a timeout used to be written up as "not in ChEMBL: nobody has made or
   * tested it". That is a claim about the world made on the strength of a
   * service being slow.
   */
  describe("a molecule ChEMBL could not be asked about", () => {
    const unchecked = (over: Partial<GeneratedMolecule> = {}): AssessedMolecule => ({
      molecule: molecule(over),
      verdict: { kind: "unchecked", reason: "ChEMBL did not answer in time." },
    });

    it("does not say that nobody has made it", () => {
      const words = describeGenerated(unchecked());
      expect(words).not.toContain("not in ChEMBL");
      expect(words).not.toContain("nobody has made or tested it");
      expect(words).toContain("Whether anyone has made it is not known");
      expect(words).toContain("ChEMBL did not answer in time.");
    });

    it("still says its activity is unknown", () => {
      expect(describeGenerated(unchecked())).toContain("Its activity is unknown either way");
    });

    it("is left out of the rediscovery rate, not counted as a miss", () => {
      // Counting it as a miss would make a slow afternoon look like a
      // generator that had stopped finding real chemistry.
      const out = rediscoveryRate([rediscovered(), untested(), unchecked(), unchecked(), unchecked()]);
      expect(out).toEqual({ rediscovered: 1, proposed: 2, unchecked: 3, share: 50 });
    });

    it("gives no rate at all when every lookup failed", () => {
      expect(rediscoveryRate([unchecked(), unchecked()])).toEqual({
        rediscovered: 0,
        proposed: 0,
        unchecked: 2,
        share: null,
      });
    });

    it("ranks below a rediscovered molecule, like any untested one", () => {
      const ranked = rankGenerated([unchecked({ similarityToNearestSeed: 0.99 }), rediscovered()]);
      expect(ranked[0]?.verdict.kind).toBe("rediscovered");
    });
  });
});
