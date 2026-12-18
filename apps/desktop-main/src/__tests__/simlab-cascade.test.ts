import { describe, expect, it } from "@jest/globals";

import {
  SCREENING_ORDER,
  runScreeningCascade,
  type SimLabCascadeStageRun,
  type SimLabStageOutcome,
} from "../simlab/cascade.js";
import type { SimLabArchiveCellKey, SimLabCascadeStage, SimLabTarget } from "../simlab/types.js";

const cell: SimLabArchiveCellKey = {
  blocker: "Hold time",
  mechanism: "phase-change buffer",
  costBand: "medium",
};

const holdTime: SimLabTarget = {
  id: "blocker-1",
  metric: "Hold time",
  comparator: ">=",
  value: 90,
  unit: "h",
  seededFrom: "the numerical model's blocking requirement",
};

/** A stage that passes and measures nothing of its own. */
const passes = (stage: SimLabCascadeStage): SimLabStageOutcome => ({
  stage,
  verdict: "pass",
  measurements: [],
});

/** Records which stages were asked to run, in order. */
const recorder = (
  outcomes: Partial<Record<SimLabCascadeStage, SimLabStageOutcome>> = {}
): { ran: SimLabCascadeStage[]; run: SimLabCascadeStageRun } => {
  const ran: SimLabCascadeStage[] = [];
  return {
    ran,
    run: (stage) => {
      ran.push(stage);
      return outcomes[stage] ?? passes(stage);
    },
  };
};

const rejects = (stage: SimLabCascadeStage, reason: string): SimLabStageOutcome => ({
  stage,
  verdict: "reject",
  reason,
  measurements: [],
});

describe("the screening cascade", () => {
  describe("the order it spends money in", () => {
    it("runs the stages cheapest first, and the surrogate before the expensive stage", () => {
      // The whole point of a surrogate is to decide whether the expensive
      // stage is worth running, so it cannot come after it.
      expect(SCREENING_ORDER.indexOf("surrogate")).toBeLessThan(SCREENING_ORDER.indexOf("docking"));
      expect(SCREENING_ORDER[0]).toBe("hard-constraints");
      expect(SCREENING_ORDER[SCREENING_ORDER.length - 1]).toBe("docking");
      // Every stage in the frozen contract has a place in the order, exactly once.
      expect([...SCREENING_ORDER].sort()).toEqual(
        ["cached-online-db", "docking", "hard-constraints", "monte-carlo", "rdkit", "surrogate"]
      );
    });

    it("asks the stages to run in that order when none of them rejects", () => {
      const { ran, run } = recorder();
      const result = runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });
      expect(ran).toEqual([...SCREENING_ORDER]);
      expect(result.verdict).toBe("ready");
    });
  });

  describe("stopping as soon as something rejects", () => {
    it("does not run any later stage once a stage rejects", () => {
      const { ran, run } = recorder({
        "hard-constraints": rejects("hard-constraints", "needs a wet lab the inventor stated they lack"),
      });
      const result = runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });

      expect(ran).toEqual(["hard-constraints"]);
      expect(result.verdict).toBe("rejected");
      if (result.verdict !== "rejected") throw new Error("expected a rejection");
      expect(result.rejection.reason).toContain("wet lab");
      expect(result.stagesRun).toEqual(["hard-constraints"]);
    });

    it("counts the expensive evaluations the rejection saved, not every stage it skipped", () => {
      // Skipping rdkit saves milliseconds and is not worth claiming. The claim
      // is about the expensive stages that never ran.
      const { run } = recorder({ rdkit: rejects("rdkit", "breaks two oral-dosing rules") });
      const result = runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });
      if (result.verdict !== "rejected") throw new Error("expected a rejection");
      expect(result.expensiveEvaluationsSaved).toBe(1);
    });

    it("claims nothing saved when the expensive stage had already run", () => {
      const { run } = recorder({ docking: rejects("docking", "does not sit in the pocket") });
      const result = runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });
      if (result.verdict !== "rejected") throw new Error("expected a rejection");
      expect(result.expensiveEvaluationsSaved).toBe(0);
    });
  });

  describe("what a surrogate is allowed to reject on", () => {
    const surrogateSays = (predictedMargin: number, surrogateUncertainty: number): SimLabStageOutcome => ({
      stage: "surrogate",
      verdict: "predicted-miss",
      targetId: holdTime.id,
      predictedMargin,
      surrogateUncertainty,
      unit: holdTime.unit,
      surrogate: "ridge regression on 41 prior attempts",
      measurements: [],
    });

    it("rejects a predicted miss that is larger than its own uncertainty", () => {
      const { run } = recorder({ surrogate: surrogateSays(-30, 4) });
      const result = runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });

      if (result.verdict !== "rejected") throw new Error("expected a rejection");
      expect(result.rejection.predictedMargin).toBe(-30);
      expect(result.rejection.surrogateUncertainty).toBe(4);
      expect(result.rejection.unit).toBe("h");
      expect(result.rejection.targetId).toBe("blocker-1");
      expect(result.rejection.surrogate).toContain("ridge regression");
      expect(result.expensiveEvaluationsSaved).toBe(1);
    });

    it("refuses to reject a predicted miss that is inside its own uncertainty", () => {
      // -3 ± 9 does not say the change misses: throwing it away here would
      // discard a candidate on noise, and the expensive stage is what settles
      // it. The prediction is still recorded as a measurement.
      const { ran, run } = recorder({ surrogate: surrogateSays(-3, 9) });
      const result = runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });

      expect(result.verdict).toBe("ready");
      expect(ran).toContain("docking");
    });

    it("does not reject on a prediction whose uncertainty is unknown", () => {
      // A surrogate that cannot say how sure it is cannot justify skipping the
      // stage that would settle the question.
      const { run } = recorder({
        surrogate: {
          stage: "surrogate",
          verdict: "predicted-miss",
          targetId: holdTime.id,
          predictedMargin: -30,
          surrogateUncertainty: null,
          unit: holdTime.unit,
          surrogate: "ridge regression on 41 prior attempts",
          measurements: [],
        },
      });
      const result = runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });
      expect(result.verdict).toBe("ready");
    });
  });

  describe("what it reports back", () => {
    it("names every stage that ran as a tool, and keeps their measurements", () => {
      const { run } = recorder({
        "monte-carlo": {
          stage: "monte-carlo",
          verdict: "pass",
          measurements: [{ name: "Hold time", value: 61, unit: "h", provenance: "monte-carlo" }],
        },
        rdkit: {
          stage: "rdkit",
          verdict: "pass",
          measurements: [{ name: "logP", value: null, unit: "", provenance: "not measured: rdkit could not parse the structure" }],
        },
      });
      const result = runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });

      expect(result.tools).toEqual([...SCREENING_ORDER]);
      expect(result.measurements).toEqual([
        { name: "logP", value: null, unit: "", provenance: "not measured: rdkit could not parse the structure" },
        { name: "Hold time", value: 61, unit: "h", provenance: "monte-carlo" },
      ]);
    });

    it("keeps the measurements a stage took before it rejected", () => {
      const { run } = recorder({
        "monte-carlo": {
          stage: "monte-carlo",
          verdict: "reject",
          reason: "best case 61 h against a 90 h target",
          measurements: [{ name: "Hold time", value: 61, unit: "h", provenance: "monte-carlo" }],
        },
      });
      const result = runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });
      if (result.verdict !== "rejected") throw new Error("expected a rejection");
      expect(result.measurements).toEqual([{ name: "Hold time", value: 61, unit: "h", provenance: "monte-carlo" }]);
    });

    it("files the rejection in the cell the attempt was aimed at", () => {
      const { run } = recorder({ rdkit: rejects("rdkit", "breaks two oral-dosing rules") });
      const result = runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });
      if (result.verdict !== "rejected") throw new Error("expected a rejection");
      expect(result.rejection.cell).toEqual(cell);
      expect(result.rejection.change).toBe("thicker buffer");
    });
  });

  describe("a stage the run cannot use", () => {
    it("carries on past a stage that is not available, and says it was skipped", () => {
      // A missing lab is not a rejection: it is a stage that could not speak.
      const { ran, run } = recorder({
        docking: { stage: "docking", verdict: "unavailable", reason: "no docking lab on this machine", measurements: [] },
      });
      const result = runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });

      expect(result.verdict).toBe("ready");
      expect(ran).toEqual([...SCREENING_ORDER]);
      expect(result.tools).not.toContain("docking");
      expect(result.skipped).toEqual([{ stage: "docking", reason: "no docking lab on this machine" }]);
    });
  });

  describe("purity", () => {
    it("does not mutate what it is given", () => {
      const targets = [holdTime];
      const before = JSON.stringify({ targets, cell });
      const { run } = recorder({ rdkit: rejects("rdkit", "breaks two oral-dosing rules") });
      runScreeningCascade({ change: "thicker buffer", cell, targets, run });
      expect(JSON.stringify({ targets, cell })).toBe(before);
    });
  });
});
