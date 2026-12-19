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
    run: async (stage) => {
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
    it("runs the stages cheapest first, and the surrogate before the expensive stage", async () => {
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

    it("runs in its own order, which differs from the types.ts listing in two places", () => {
      // types.ts lists the stages without ordering them and points here for
      // the order that governs. The two differ in two places, so both are
      // pinned: changing either has to be a decision, not an accident.
      const asTypesLists: SimLabCascadeStage[] = [
        "hard-constraints",
        "rdkit",
        "monte-carlo",
        "cached-online-db",
        "docking",
        "surrogate",
      ];
      expect([...SCREENING_ORDER]).not.toEqual(asTypesLists);
      expect([...SCREENING_ORDER]).toEqual([
        "hard-constraints",
        "rdkit",
        "cached-online-db",
        "monte-carlo",
        "surrogate",
        "docking",
      ]);
      // The same six stages, differently ordered: nothing added or dropped.
      expect([...SCREENING_ORDER].sort()).toEqual([...asTypesLists].sort());
    });

    it("asks the stages to run in that order when none of them rejects", async () => {
      const { ran, run } = recorder();
      const result = await runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });
      expect(ran).toEqual([...SCREENING_ORDER]);
      expect(result.verdict).toBe("ready");
    });
  });

  describe("stopping as soon as something rejects", () => {
    it("does not run any later stage once a stage rejects", async () => {
      const { ran, run } = recorder({
        "hard-constraints": rejects("hard-constraints", "needs a wet lab the inventor stated they lack"),
      });
      const result = await runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });

      expect(ran).toEqual(["hard-constraints"]);
      expect(result.verdict).toBe("rejected");
      if (result.verdict !== "rejected") throw new Error("expected a rejection");
      expect(result.rejection.reason).toContain("wet lab");
      expect(result.stagesRun).toEqual(["hard-constraints"]);
    });

    it("counts the expensive evaluations the rejection saved, not every stage it skipped", async () => {
      // Skipping rdkit saves milliseconds and is not worth claiming. The claim
      // is about the expensive stages that never ran.
      const { run } = recorder({ rdkit: rejects("rdkit", "breaks two oral-dosing rules") });
      const result = await runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });
      if (result.verdict !== "rejected") throw new Error("expected a rejection");
      expect(result.expensiveEvaluationsSaved).toBe(1);
    });

    it("claims nothing saved when the expensive stage had already run", async () => {
      const { run } = recorder({ docking: rejects("docking", "does not sit in the pocket") });
      const result = await runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });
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

    it("rejects a predicted miss that is larger than its own uncertainty", async () => {
      const { run } = recorder({ surrogate: surrogateSays(-30, 4) });
      const result = await runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });

      if (result.verdict !== "rejected") throw new Error("expected a rejection");
      expect(result.rejection.predictedMargin).toBe(-30);
      expect(result.rejection.surrogateUncertainty).toBe(4);
      expect(result.rejection.unit).toBe("h");
      expect(result.rejection.targetId).toBe("blocker-1");
      expect(result.rejection.surrogate).toContain("ridge regression");
      expect(result.expensiveEvaluationsSaved).toBe(1);
    });

    it("refuses to reject a predicted miss that is inside its own uncertainty", async () => {
      // -3 ± 9 does not say the change misses: throwing it away here would
      // discard a candidate on noise, and the expensive stage is what settles
      // it. The prediction is still recorded as a measurement.
      const { ran, run } = recorder({ surrogate: surrogateSays(-3, 9) });
      const result = await runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });

      expect(result.verdict).toBe("ready");
      expect(ran).toContain("docking");
    });

    it("does not reject on a prediction whose uncertainty is unknown", async () => {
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
      const result = await runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });
      expect(result.verdict).toBe("ready");
    });
  });

  describe("what it reports back", () => {
    it("names every stage that ran as a tool, and keeps their measurements", async () => {
      const { run } = recorder({
        "monte-carlo": {
          stage: "monte-carlo",
          verdict: "pass",
          measurements: [{ measured: true, name: "Hold time", value: 61, unit: "h", provenance: "monte-carlo" }],
        },
        rdkit: {
          stage: "rdkit",
          verdict: "pass",
          measurements: [{ measured: false, name: "logP", value: null, unit: "", provenance: "not measured: rdkit could not parse the structure" }],
        },
      });
      const result = await runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });

      expect(result.tools).toEqual([...SCREENING_ORDER]);
      expect(result.measurements).toEqual([
        { measured: false, name: "logP", value: null, unit: "", provenance: "not measured: rdkit could not parse the structure" },
        { measured: true, name: "Hold time", value: 61, unit: "h", provenance: "monte-carlo" },
      ]);
    });

    it("keeps the measurements a stage took before it rejected", async () => {
      const { run } = recorder({
        "monte-carlo": {
          stage: "monte-carlo",
          verdict: "reject",
          reason: "best case 61 h against a 90 h target",
          measurements: [{ measured: true, name: "Hold time", value: 61, unit: "h", provenance: "monte-carlo" }],
        },
      });
      const result = await runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });
      if (result.verdict !== "rejected") throw new Error("expected a rejection");
      expect(result.measurements).toEqual([{ measured: true, name: "Hold time", value: 61, unit: "h", provenance: "monte-carlo" }]);
    });

    it("files the rejection in the cell the attempt was aimed at", async () => {
      const { run } = recorder({ rdkit: rejects("rdkit", "breaks two oral-dosing rules") });
      const result = await runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });
      if (result.verdict !== "rejected") throw new Error("expected a rejection");
      expect(result.rejection.cell).toEqual(cell);
      expect(result.rejection.change).toBe("thicker buffer");
    });
  });

  describe("a stage the run cannot use", () => {
    it("carries on past a stage that is not available, and says it was skipped", async () => {
      // A missing lab is not a rejection: it is a stage that could not speak.
      const { ran, run } = recorder({
        docking: { stage: "docking", verdict: "unavailable", reason: "no docking lab on this machine", measurements: [] },
      });
      const result = await runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });

      expect(result.verdict).toBe("ready");
      expect(ran).toEqual([...SCREENING_ORDER]);
      expect(result.tools).not.toContain("docking");
      expect(result.skipped).toEqual([{ stage: "docking", reason: "no docking lab on this machine" }]);
    });
  });

  describe("spending one stage at a time", () => {
    it("never has two stages in flight at once", async () => {
      // Running them together would defeat the cascade: docking would already
      // be paid for by the time a cheap stage said no.
      let inFlight = 0;
      let overlapped = false;
      const run: SimLabCascadeStageRun = async () => {
        inFlight += 1;
        if (inFlight > 1) overlapped = true;
        await new Promise((resolve) => setTimeout(resolve, 1));
        inFlight -= 1;
        return { stage: "rdkit", verdict: "pass", measurements: [] };
      };
      await runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });
      expect(overlapped).toBe(false);
    });

    it("never starts the expensive stage once a cheap one has rejected", async () => {
      const started: SimLabCascadeStage[] = [];
      const run: SimLabCascadeStageRun = async (stage) => {
        started.push(stage);
        await new Promise((resolve) => setTimeout(resolve, 1));
        return stage === "hard-constraints"
          ? { stage, verdict: "reject", reason: "needs a wet lab the inventor stated they lack", measurements: [] }
          : { stage, verdict: "pass", measurements: [] };
      };
      const result = await runScreeningCascade({ change: "thicker buffer", cell, targets: [holdTime], run });

      expect(result.verdict).toBe("rejected");
      expect(started).toEqual(["hard-constraints"]);
      expect(started).not.toContain("docking");
    });
  });

  describe("purity", () => {
    it("does not mutate what it is given", async () => {
      const targets = [holdTime];
      const before = JSON.stringify({ targets, cell });
      const { run } = recorder({ rdkit: rejects("rdkit", "breaks two oral-dosing rules") });
      await runScreeningCascade({ change: "thicker buffer", cell, targets, run });
      expect(JSON.stringify({ targets, cell })).toBe(before);
    });
  });

  /*
   * A number that is not a number must never arrive as a measurement.
   *
   * ln of a non-positive draw and nought over nought both happen in the
   * Monte-Carlo formulas, which a language model writes. Before this, NaN gave
   * a distance of NaN beside met: false, negative infinity was reported as
   * meeting a "<=" target, and over IPC NaN serialised to null, so the panel
   * received a lab's name beside no value and no reason.
   */
  describe("a value that is not a finite number", () => {
    const measuring = (value: number): SimLabCascadeStageRun => async (stage) =>
      stage === "monte-carlo"
        ? {
            stage,
            verdict: "pass",
            measurements: [
              { measured: true, name: "Hold time", value, unit: "h", provenance: "monte-carlo" },
            ],
          }
        : passes(stage);

    const run = (value: number) =>
      runScreeningCascade({ change: "c", cell, targets: [holdTime], run: measuring(value) });

    it.each([
      ["NaN", Number.NaN, "no number (NaN)"],
      ["infinity", Number.POSITIVE_INFINITY, "an infinite value"],
      ["negative infinity", Number.NEGATIVE_INFINITY, "an infinite value"],
    ])("becomes an absence with its reason: %s", async (_label, value, words) => {
      const result = await run(value);
      const [m] = result.measurements;
      expect(m).toMatchObject({ measured: false, name: "Hold time", value: null });
      expect(m && !m.measured ? m.provenance : "").toContain(words);
    });

    it("leaves a real figure alone, zero included", async () => {
      for (const value of [0, 95, -3.5]) {
        const [m] = (await run(value)).measurements;
        expect(m).toMatchObject({ measured: true, value });
      }
    });
  });
});
