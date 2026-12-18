import { describe, expect, it } from "@jest/globals";

import { nextStopReason } from "../simlab/stop.js";
import type { SimLabBudgetsUsed, SimLabCaps } from "../simlab/types.js";

const caps: SimLabCaps = {
  wallClockMs: 8 * 60 * 60 * 1000,
  modelCalls: 400,
  maxAttempts: 250,
  roundsWithoutImprovement: 6,
};

const spent = (over: Partial<SimLabBudgetsUsed> = {}): SimLabBudgetsUsed => ({
  wallClockMs: 60_000,
  modelCalls: 12,
  attempts: 9,
  expensiveEvaluations: 4,
  ...over,
});

/** A run in good health: nothing met, nothing spent, nothing stalled. */
const healthy = {
  caps,
  budgetsUsed: spent(),
  allTargetsMet: false,
  roundsSinceLastImprovement: 0,
  roundsOfCostClimbingWithoutImprovement: 0,
};

describe("when a Simulator Lab run should stop", () => {
  it("does not stop a run that is still getting somewhere", () => {
    expect(nextStopReason(healthy)).toBeNull();
  });

  describe("each of the conditions", () => {
    it("stops when every target has been met", () => {
      expect(nextStopReason({ ...healthy, allTargetsMet: true })).toEqual({ kind: "all-targets-met" });
    });

    it("stops when the person asked it to", () => {
      expect(nextStopReason({ ...healthy, userStopRequested: true })).toEqual({ kind: "user-stop" });
    });

    it("stops when the wall-clock budget is spent, and says what the limit was", () => {
      expect(
        nextStopReason({ ...healthy, budgetsUsed: spent({ wallClockMs: caps.wallClockMs }) })
      ).toEqual({ kind: "wall-clock-budget", limitMs: caps.wallClockMs });
    });

    it("stops when the model-call budget is spent", () => {
      expect(nextStopReason({ ...healthy, budgetsUsed: spent({ modelCalls: 400 }) })).toEqual({
        kind: "model-call-budget",
        limit: 400,
      });
    });

    it("stops when it has made as many attempts as it may", () => {
      expect(nextStopReason({ ...healthy, budgetsUsed: spent({ attempts: 250 }) })).toEqual({
        kind: "max-attempts",
        limit: 250,
      });
    });

    it("stops when nothing has improved for as many rounds as allowed", () => {
      expect(nextStopReason({ ...healthy, roundsSinceLastImprovement: 6 })).toEqual({
        kind: "no-measurable-progress",
        rounds: 6,
      });
    });

    it("stops when cost keeps climbing and nothing improves", () => {
      expect(
        nextStopReason({ ...healthy, roundsOfCostClimbingWithoutImprovement: 6, roundsSinceLastImprovement: 6 })
      ).toEqual({ kind: "cost-climbing-without-improvement", rounds: 6 });
    });
  });

  describe("a budget that is over, not merely level", () => {
    it("stops on a budget already past its cap", () => {
      expect(
        nextStopReason({ ...healthy, budgetsUsed: spent({ wallClockMs: caps.wallClockMs + 5_000 }) })
      ).toEqual({ kind: "wall-clock-budget", limitMs: caps.wallClockMs });
    });

    it("does not stop one round short of the stall limit", () => {
      expect(nextStopReason({ ...healthy, roundsSinceLastImprovement: 5 })).toBeNull();
    });

    it("does not stop one call short of the model budget", () => {
      expect(nextStopReason({ ...healthy, budgetsUsed: spent({ modelCalls: 399 }) })).toBeNull();
    });
  });

  describe("which reason wins when several are true at once", () => {
    it("reports the targets being met over a budget running out in the same moment", () => {
      // What the run was for actually happened, and that is why it ended.
      const reason = nextStopReason({
        ...healthy,
        allTargetsMet: true,
        budgetsUsed: spent({ wallClockMs: caps.wallClockMs, modelCalls: 400, attempts: 250 }),
        roundsSinceLastImprovement: 20,
      });
      expect(reason).toEqual({ kind: "all-targets-met" });
    });

    it("reports cost climbing rather than a plain stall, being the more specific of the two", () => {
      const reason = nextStopReason({
        ...healthy,
        roundsSinceLastImprovement: 9,
        roundsOfCostClimbingWithoutImprovement: 7,
      });
      expect(reason).toEqual({ kind: "cost-climbing-without-improvement", rounds: 7 });
    });

    it("reports the budget that ran out first in the declared order, not a mixture", () => {
      const reason = nextStopReason({
        ...healthy,
        budgetsUsed: spent({ wallClockMs: caps.wallClockMs, modelCalls: 400, attempts: 250 }),
      });
      expect(reason).toEqual({ kind: "wall-clock-budget", limitMs: caps.wallClockMs });
    });
  });

  describe("a cap that was never set", () => {
    it("ignores a cap of zero rather than stopping before the run starts", () => {
      // 0 reads as "no limit given", not "stop immediately": a run capped at
      // nothing would end before its first attempt.
      const reason = nextStopReason({
        ...healthy,
        caps: { wallClockMs: 0, modelCalls: 0, maxAttempts: 0, roundsWithoutImprovement: 0 },
      });
      expect(reason).toBeNull();
    });
  });

  describe("purity", () => {
    it("does not mutate what it is given", () => {
      const input = { ...healthy, budgetsUsed: spent({ modelCalls: 400 }) };
      const before = JSON.stringify(input);
      nextStopReason(input);
      expect(JSON.stringify(input)).toBe(before);
    });
  });
});
