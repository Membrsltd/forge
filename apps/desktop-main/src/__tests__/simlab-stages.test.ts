import { describe, expect, it } from "@jest/globals";

import { runScreeningCascade } from "../simlab/cascade.js";
import { createStageRun, type SimLabStageEngines } from "../simlab/stages.js";
import type { SimLabArchiveCellKey, SimLabTarget } from "../simlab/types.js";

const cell: SimLabArchiveCellKey = {
  blocker: "Binding affinity",
  mechanism: "added a hydrogen bond donor",
  costBand: "medium",
};

const affinity: SimLabTarget = {
  id: "blocker-1",
  metric: "Binding affinity",
  comparator: "<=",
  value: -9,
  unit: "kcal/mol",
  seededFrom: "the numerical model's blocking requirement",
};

const context = { change: "added a hydrogen bond donor", cell, targets: [affinity] };

/** No labs on this machine, nothing injected: the honest default. */
const bareEngines: SimLabStageEngines = {
  labs: { canCheminfo: false, canDock: false },
  candidate: { change: "added a hydrogen bond donor" },
};

const cheminfoResult = {
  smilesCanonical: "CCO",
  molecularWeight: 46,
  logP: -0.1,
  hBondDonors: 1,
  hBondAcceptors: 1,
  polarSurfaceArea: 20,
  rotatableBonds: 0,
  heavyAtoms: 3,
  qedDrugLikeness: 0.4,
  lipinskiBreaks: [],
  veberBreaks: [],
  structuralAlerts: [],
  predictedLogBb: 0,
  likelyCrossesBloodBrainBarrier: false,
};

describe("wiring the cascade stages to the real engines", () => {
  describe("a lab this machine does not have", () => {
    it("reports rdkit and docking unavailable rather than passing or rejecting them", async () => {
      // A missing lab says nothing about the change. Treating it as a pass
      // would launder an unchecked change as checked; as a rejection it would
      // throw away a change for the machine's shortcoming.
      const run = createStageRun(bareEngines);

      const rdkit = await run("rdkit", context);
      const docking = await run("docking", context);

      expect(rdkit.verdict).toBe("unavailable");
      expect(docking.verdict).toBe("unavailable");
      if (rdkit.verdict !== "unavailable") throw new Error("expected unavailable");
      expect(rdkit.reason).toMatch(/rdkit/i);
    });

    it("lets the cascade finish, and does not count a missing lab as a tool", async () => {
      const result = await runScreeningCascade({ ...context, run: createStageRun(bareEngines) });

      expect(result.verdict).toBe("ready");
      expect(result.tools).not.toContain("rdkit");
      expect(result.tools).not.toContain("docking");
      expect(result.skipped.map((entry) => entry.stage)).toEqual(
        expect.arrayContaining(["rdkit", "docking"])
      );
    });
  });

  describe("an engine that fails while running", () => {
    it("does not let a crash rule the change out", async () => {
      // runCheminfo throws when the lab runner is missing or Python fails.
      // A crash is not evidence against the change.
      const run = createStageRun({
        ...bareEngines,
        labs: { canCheminfo: true, canDock: false },
        candidate: { change: "x", smiles: "CCO" },
        cheminfo: async () => {
          throw new Error("The lab runner is not bundled with this build.");
        },
      });

      const outcome = await run("rdkit", context);
      expect(outcome.verdict).toBe("unavailable");
      if (outcome.verdict !== "unavailable") throw new Error("expected unavailable");
      expect(outcome.reason).toContain("lab runner");
    });

    it("does not let a crash in the expensive stage reject either", async () => {
      const run = createStageRun({
        ...bareEngines,
        labs: { canCheminfo: false, canDock: true },
        candidate: { change: "x", smiles: "CCO", receptorKey: "5HT2A" },
        dock: async () => {
          throw new Error("vina exited with code 1");
        },
      });
      const outcome = await run("docking", context);
      expect(outcome.verdict).toBe("unavailable");
    });
  });

  describe("a stage that has nothing to work on", () => {
    it("reports rdkit unavailable when the change carries no structure", async () => {
      // The lab is installed but the candidate is not a molecule: no SMILES,
      // nothing to measure. That is not a pass.
      const run = createStageRun({
        ...bareEngines,
        labs: { canCheminfo: true, canDock: false },
        candidate: { change: "thicker phase-change buffer" },
        cheminfo: async () => cheminfoResult,
      });
      const outcome = await run("rdkit", context);
      expect(outcome.verdict).toBe("unavailable");
      if (outcome.verdict !== "unavailable") throw new Error("expected unavailable");
      expect(outcome.reason).toMatch(/structure|smiles/i);
    });
  });

  describe("what rdkit decides", () => {
    it("rejects a structure that breaks the oral-dosing rules, and says which", async () => {
      const run = createStageRun({
        ...bareEngines,
        labs: { canCheminfo: true, canDock: false },
        candidate: { change: "x", smiles: "CCO" },
        cheminfo: async () => ({
          ...cheminfoResult,
          lipinskiBreaks: ["molecular weight 712 is over 500"],
          veberBreaks: ["12 rotatable bonds is over 10"],
        }),
      });
      const outcome = await run("rdkit", context);

      expect(outcome.verdict).toBe("reject");
      if (outcome.verdict !== "reject") throw new Error("expected a rejection");
      expect(outcome.reason).toContain("molecular weight 712");
      expect(outcome.reason).toContain("12 rotatable bonds");
    });

    it("measures what it read, with rdkit as the provenance", async () => {
      const run = createStageRun({
        ...bareEngines,
        labs: { canCheminfo: true, canDock: false },
        candidate: { change: "x", smiles: "CCO" },
        cheminfo: async () => cheminfoResult,
      });
      const outcome = await run("rdkit", context);

      expect(outcome.verdict).toBe("pass");
      expect(outcome.measurements).toEqual(
        expect.arrayContaining([
          { measured: true, name: "molecular weight", value: 46, unit: "g/mol", provenance: "rdkit" },
          { measured: true, name: "logP", value: -0.1, unit: "", provenance: "rdkit" },
        ])
      );
    });
  });

  describe("what docking decides", () => {
    it("measures the affinity it found and does not reject a hit", async () => {
      const run = createStageRun({
        ...bareEngines,
        labs: { canCheminfo: false, canDock: true },
        candidate: { change: "x", smiles: "CCO", receptorKey: "5HT2A" },
        dock: async () => ({
          target: { key: "5HT2A", label: "5-HT2A" },
          smiles: "CCO",
          bestAffinity: -10.2,
          poses: [{ affinityKcalPerMol: -10.2 }],
          exhaustiveness: 8,
          seconds: 12,
        }),
      });
      const outcome = await run("docking", context);

      expect(outcome.verdict).toBe("pass");
      expect(outcome.measurements).toEqual([
        { measured: true, name: "Binding affinity", value: -10.2, unit: "kcal/mol", provenance: "docking" },
      ]);
    });

    it("rejects an affinity that misses the target it was aimed at", async () => {
      const run = createStageRun({
        ...bareEngines,
        labs: { canCheminfo: false, canDock: true },
        candidate: { change: "x", smiles: "CCO", receptorKey: "5HT2A" },
        dock: async () => ({
          target: { key: "5HT2A", label: "5-HT2A" },
          smiles: "CCO",
          bestAffinity: -5.1,
          poses: [{ affinityKcalPerMol: -5.1 }],
          exhaustiveness: 8,
          seconds: 12,
        }),
      });
      const outcome = await run("docking", context);

      expect(outcome.verdict).toBe("reject");
      if (outcome.verdict !== "reject") throw new Error("expected a rejection");
      expect(outcome.reason).toContain("-5.1");
      expect(outcome.reason).toContain("-9");
      // The figure is still kept, so the archive knows what was measured.
      expect(outcome.measurements).toHaveLength(1);
    });
  });

  describe("monte-carlo, when the attempt brought no model", () => {
    it("records that nothing was measured, rather than staying silent", async () => {
      // The stage stays injected: the stored report carries a model's content
      // but nothing says how a change alters it, so building one is the
      // proposer's decision. What it must not do is pass quietly, leaving no
      // trace that the numbers were never run.
      const run = createStageRun(bareEngines);
      const outcome = await run("monte-carlo", context);

      expect(outcome.verdict).toBe("unavailable");
      expect(outcome.measurements).toEqual([
        {
          measured: false,
          name: "Binding affinity",
          value: null,
          unit: "kcal/mol",
          provenance: "not measured: no simulation model for this change",
        },
      ]);
    });

    it("carries that reading through the cascade", async () => {
      const result = await runScreeningCascade({ ...context, run: createStageRun(bareEngines) });

      expect(result.verdict).toBe("ready");
      expect(result.measurements).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ value: null, provenance: "not measured: no simulation model for this change" }),
        ])
      );
    });
  });

  describe("the surrogate, when there is no surrogate", () => {
    it("reports it unavailable instead of inventing a margin", async () => {
      // Nothing in this repo predicts a margin yet. A stage that made one up
      // would be the worst possible failure here: it would skip the expensive
      // stage on a number with no basis.
      const run = createStageRun(bareEngines);
      const outcome = await run("surrogate", context);

      expect(outcome.verdict).toBe("unavailable");
      if (outcome.verdict !== "unavailable") throw new Error("expected unavailable");
      expect(outcome.reason).toMatch(/no surrogate/i);
    });

    it("passes a supplied surrogate's prediction through with its uncertainty", async () => {
      const run = createStageRun({
        ...bareEngines,
        surrogate: () => ({
          targetId: affinity.id,
          predictedMargin: -30,
          surrogateUncertainty: 4,
          unit: affinity.unit,
          surrogate: "ridge regression on 41 prior attempts",
        }),
      });
      const outcome = await run("surrogate", context);

      expect(outcome.verdict).toBe("predicted-miss");
      if (outcome.verdict !== "predicted-miss") throw new Error("expected a prediction");
      expect(outcome.predictedMargin).toBe(-30);
      expect(outcome.surrogateUncertainty).toBe(4);
    });
  });

  describe("the stages that need no Python", () => {
    it("rejects on a hard constraint the inventor already stated", async () => {
      const run = createStageRun({
        ...bareEngines,
        constraintCheck: () => ({
          violations: [
            { kind: "equipment", reason: 'Step 1 requires "wet lab", which is stated as unavailable', severity: "blocking" },
          ],
          gaps: [],
        }),
      });
      const outcome = await run("hard-constraints", context);

      expect(outcome.verdict).toBe("reject");
      if (outcome.verdict !== "reject") throw new Error("expected a rejection");
      expect(outcome.reason).toContain("equipment:");
      expect(outcome.reason).toContain("wet lab");
    });

    it("does not reject on a gap, which the evaluator does not call a blocker", async () => {
      // The evaluator puts gap-severity entries in violations, not only in
      // gaps, so filtering on severity is what keeps them from stopping a run.
      const run = createStageRun({
        ...bareEngines,
        constraintCheck: () => ({
          violations: [
            { kind: "time", reason: "timeline is unstated, so step 1 cannot be verified", severity: "gap" },
          ],
          gaps: ["timeline is unstated, so step 1 cannot be verified"],
        }),
      });
      const outcome = await run("hard-constraints", context);
      expect(outcome.verdict).toBe("pass");
    });

    it("still rejects when a blocker and a gap arrive together", async () => {
      const run = createStageRun({
        ...bareEngines,
        constraintCheck: () => ({
          violations: [
            { kind: "time", reason: "timeline is unstated", severity: "gap" },
            { kind: "money", reason: "Step 2 ($2,600) exceeds stated budget ($2,000)", severity: "blocking" },
          ],
          gaps: ["timeline is unstated"],
        }),
      });
      const outcome = await run("hard-constraints", context);

      expect(outcome.verdict).toBe("reject");
      if (outcome.verdict !== "reject") throw new Error("expected a rejection");
      expect(outcome.reason).toContain("money:");
      expect(outcome.reason).not.toContain("timeline");
    });
  });
});
