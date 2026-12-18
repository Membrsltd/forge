import { distancesFor, leverProposer, runSimLabJob } from "../simlab/runner.js";
import type { SimLabCascadeStageRun } from "../simlab/cascade.js";
import type { SimLabMeasurement, SimLabTarget } from "../simlab/types.js";

const target = (over: Partial<SimLabTarget> = {}): SimLabTarget => ({
  id: "t-onset",
  metric: "onset",
  comparator: "<=",
  value: 20,
  unit: "min",
  seededFrom: "Sub-20-minute onset was met in 0% of 20,000 trials",
  ...over,
});

const caps = {
  wallClockMs: 60_000,
  modelCalls: 0,
  maxAttempts: 12,
  roundsWithoutImprovement: 3,
};

/** A stage runner that reports one measurement, so a test can steer the result. */
const stageRun = (value: number | null): SimLabCascadeStageRun =>
  async (stage) => {
    if (stage !== "monte-carlo") {
      return { stage, verdict: "unavailable", reason: `${stage} is not wired up in this test`, measurements: [] };
    }
    const m: SimLabMeasurement =
      value === null
        ? { measured: false, name: "onset", provenance: "not measured: no model for this change" }
        : { measured: true, name: "onset", value, unit: "min", provenance: "monte-carlo" };
    return { stage, verdict: "pass", measurements: [m] };
  };

describe("Simulator Lab runner", () => {
  describe("distance to a target", () => {
    it("is zero once a '<=' target is met, and the gap when it is not", () => {
      expect(distancesFor([target()], [
        { measured: true, name: "onset", value: 14, unit: "min", provenance: "monte-carlo" },
      ])).toEqual([{ targetId: "t-onset", distance: 0, unit: "min", met: true }]);

      expect(distancesFor([target()], [
        { measured: true, name: "onset", value: 31, unit: "min", provenance: "monte-carlo" },
      ])).toEqual([{ targetId: "t-onset", distance: 11, unit: "min", met: false }]);
    });

    it("gives an unmeasured target no distance at all, rather than scoring it", () => {
      expect(distancesFor([target()], [
        { measured: false, name: "onset", provenance: "not measured: docking not installed" },
      ])).toEqual([]);
    });
  });

  describe("the lever proposer", () => {
    it("proposes one change per lever per unmet target, and names the lever in the change", () => {
      const out = leverProposer({
        targets: [target()],
        levers: ["particle size", "disintegrant load"],
        round: 0,
        archive: [],
      });
      expect(out).toHaveLength(2);
      expect(out.map((p) => p.cell.mechanism)).toEqual(["particle size", "disintegrant load"]);
      expect(out[0]?.change).toContain("particle size");
      expect(out[0]?.why).toContain("onset");
    });

    it("tries single levers before pairs", () => {
      const first = leverProposer({ targets: [target()], levers: ["a", "b"], round: 0, archive: [] });
      const later = leverProposer({ targets: [target()], levers: ["a", "b"], round: 1, archive: [] });
      expect(first.some((p) => p.cell.mechanism.includes("+"))).toBe(false);
      expect(later.some((p) => p.cell.mechanism.includes("+"))).toBe(true);
    });

    it("proposes nothing when the report gave it no levers", () => {
      expect(leverProposer({ targets: [target()], levers: [], round: 0, archive: [] })).toEqual([]);
    });
  });

  describe("the loop", () => {
    it("stops as soon as the targets are met, and says that is why", async () => {
      const result = await runSimLabJob({
        jobId: "job-1",
        projectId: "p-1",
        targets: [target()],
        levers: ["particle size"],
        caps,
        run: stageRun(12),
      });
      expect(result.stopReason).toEqual({ kind: "all-targets-met" });
      expect(result.bestSoFar.distances).toEqual([
        { targetId: "t-onset", distance: 0, unit: "min", met: true },
      ]);
      expect(result.attempts.length).toBeGreaterThan(0);
    });

    it("stops on no measurable progress when nothing it tries helps", async () => {
      const result = await runSimLabJob({
        jobId: "job-2",
        projectId: "p-1",
        targets: [target()],
        levers: ["particle size", "disintegrant load"],
        caps: { ...caps, maxAttempts: 0 },
        run: stageRun(31),
      });
      expect(result.stopReason?.kind).toBe("no-measurable-progress");
      // It still reports what it tried, rather than going quiet.
      expect(result.attempts.length).toBeGreaterThan(0);
      expect(result.bestSoFar.distances.every((d) => !d.met)).toBe(true);
    });

    it("respects the attempt budget", async () => {
      const result = await runSimLabJob({
        jobId: "job-3",
        projectId: "p-1",
        targets: [target()],
        levers: ["a", "b", "c", "d"],
        caps: { ...caps, maxAttempts: 3 },
        run: stageRun(31),
      });
      expect(result.budgetsUsed.attempts).toBeLessThanOrEqual(3);
      expect(result.stopReason).toEqual({ kind: "max-attempts", limit: 3 });
    });

    it("pauses without a stop reason, so the job can be resumed", async () => {
      let calls = 0;
      const result = await runSimLabJob({
        jobId: "job-4",
        projectId: "p-1",
        targets: [target()],
        levers: ["a", "b"],
        caps,
        run: stageRun(31),
        control: () => (calls++ > 2 ? "pause" : null),
      });
      expect(result.paused).toBe(true);
      expect(result.stopReason).toBeNull();
    });

    it("stops when the person asks it to", async () => {
      const result = await runSimLabJob({
        jobId: "job-5",
        projectId: "p-1",
        targets: [target()],
        levers: ["a"],
        caps,
        run: stageRun(31),
        control: () => "stop",
      });
      expect(result.stopReason).toEqual({ kind: "user-stop" });
    });

    it("records an attempt whose measurement never happened, rather than scoring it", async () => {
      const seen: string[] = [];
      const result = await runSimLabJob({
        jobId: "job-6",
        projectId: "p-1",
        targets: [target()],
        levers: ["a"],
        caps: { ...caps, maxAttempts: 2 },
        run: stageRun(null),
        onAttempt: (a) => seen.push(a.decision),
      });
      expect(seen.length).toBeGreaterThan(0);
      expect(result.bestSoFar.attemptId).toBeNull();
      const everyMeasurement = result.attempts.flatMap((a) => a.measurements);
      expect(everyMeasurement.every((m) => m.measured === false)).toBe(true);
    });

    it("checkpoints every round, so a restart can pick the job up", async () => {
      const checkpoints: number[] = [];
      await runSimLabJob({
        jobId: "job-7",
        projectId: "p-1",
        targets: [target()],
        levers: ["a", "b"],
        caps: { ...caps, maxAttempts: 6 },
        run: stageRun(31),
        onCheckpoint: (c) => checkpoints.push(c.round),
      });
      expect(checkpoints.length).toBeGreaterThan(0);
      expect(checkpoints).toEqual([...checkpoints].sort((x, y) => x - y));
    });

    it("counts the expensive evaluations screening saved", async () => {
      const result = await runSimLabJob({
        jobId: "job-8",
        projectId: "p-1",
        targets: [target()],
        levers: ["a"],
        caps: { ...caps, maxAttempts: 2 },
        run: stageRun(31),
      });
      expect(result.metrics.expensiveEvaluationsSavedByScreening).toBeGreaterThanOrEqual(0);
      expect(result.metrics.attempts).toBe(result.budgetsUsed.attempts);
    });
  });
});
