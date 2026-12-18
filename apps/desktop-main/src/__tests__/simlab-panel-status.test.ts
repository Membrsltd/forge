import { stopReasonInWords, toPanelStatus } from "../simlab/panel-status.js";
import type { PanelStatusInput } from "../simlab/panel-status.js";
import type { SimLabAttempt, SimLabTarget } from "../simlab/types.js";

const target: SimLabTarget = {
  id: "t-onset",
  metric: "onset",
  comparator: "<=",
  value: 20,
  unit: "min",
  seededFrom: "Sub-20-minute onset was met in 0% of 20,000 trials",
};

const attempt = (over: Partial<SimLabAttempt> = {}): SimLabAttempt =>
  ({
    id: "a-1",
    jobId: "job-1",
    index: 1,
    round: 0,
    change: "Reduce particle size",
    why: "onset is the blocking constraint",
    tools: ["monte-carlo"],
    measurements: [
      { measured: true, name: "onset", value: 18, unit: "min", provenance: "monte-carlo" },
    ],
    decision: "keep",
    reason: "took a cell nothing had reached",
    distances: [{ targetId: "t-onset", distance: 0, unit: "min", met: true }],
    cell: { blocker: "onset", mechanism: "particle size", costBand: "low" },
    startedAt: "2026-12-18T18:00:00.000Z",
    finishedAt: "2026-12-18T18:00:04.000Z",
    ...over,
  }) as SimLabAttempt;

const input = (over: Partial<PanelStatusInput> = {}): PanelStatusInput => ({
  jobId: "job-1",
  state: "running",
  stopReason: null,
  targets: [target],
  attempts: [attempt()],
  archive: [
    {
      blocker: "onset",
      mechanism: "particle size",
      costBand: "low",
      eliteAttemptId: "a-1",
      distances: [{ targetId: "t-onset", distance: 0, unit: "min", met: true }],
      visits: 1,
      filledAt: "2026-12-18T18:00:04.000Z",
      updatedAt: "2026-12-18T18:00:04.000Z",
    },
  ],
  bestSoFarAttemptId: "a-1",
  bestSoFarDistances: [{ targetId: "t-onset", distance: 0, unit: "min", met: true }],
  caps: { wallClockMs: 60_000, modelCalls: 0, maxAttempts: 10, roundsWithoutImprovement: 3 },
  budgetsUsed: { wallClockMs: 4_000, modelCalls: 0, attempts: 1, expensiveEvaluations: 1 },
  elapsedMs: 4_000,
  labsAvailable: [{ id: "monte-carlo", name: "Monte-Carlo" }],
  labsMissing: [{ id: "docking", name: "Molecular docking", reason: "AutoDock Vina not installed" }],
  ...over,
});

describe("the Simulator Lab panel's view of a run", () => {
  it("carries a measured value with the lab that produced it", () => {
    const status = toPanelStatus(input());
    const m = status.attempts[0]?.measurements[0];
    expect(m).toEqual({
      name: "onset",
      value: 18,
      unit: "min",
      provenance: { lab: "monte-carlo", runId: "job-1", at: "2026-12-18T18:00:04.000Z" },
    });
  });

  it("keeps a value nothing measured as null, with the reason, never a number", () => {
    const status = toPanelStatus(
      input({
        attempts: [
          attempt({
            measurements: [
              {
                measured: false,
                name: "binding affinity",
                provenance: "not measured: AutoDock Vina not installed",
              },
            ],
          }),
        ],
      })
    );
    expect(status.attempts[0]?.measurements[0]).toEqual({
      name: "binding affinity",
      value: null,
      unit: "",
      provenance: "not measured: AutoDock Vina not installed",
    });
  });

  it("counts a target nothing measured apart from one that was missed", () => {
    const second: SimLabTarget = { ...target, id: "t-cost", metric: "unit cost", unit: "GBP", value: 8 };
    const status = toPanelStatus(input({ targets: [target, second] }));
    expect(status.progress.targetsMet).toBe(1);
    expect(status.progress.targetsNotMet).toBe(0);
    expect(status.progress.targetsNotMeasured).toBe(1);
  });

  it("builds the archive from the cells attempts actually took", () => {
    const status = toPanelStatus(input());
    expect(status.archive.blockers).toEqual(["onset"]);
    expect(status.archive.columns).toEqual(["particle size"]);
    expect(status.archive.cells).toEqual([
      { blocker: "onset", column: "particle size", state: "measured", attemptIndex: 0 },
    ]);
    expect(status.progress.archive).toEqual({ measured: 1, notMeasured: 0, empty: 0 });
  });

  it("names the labs that could not run, with why", () => {
    const status = toPanelStatus(input());
    expect(status.labs.notAvailable).toEqual([
      { id: "docking", name: "Molecular docking", reason: "AutoDock Vina not installed" },
    ]);
  });

  it("has no best-so-far until an attempt has been kept", () => {
    expect(toPanelStatus(input({ bestSoFarAttemptId: null })).bestSoFar).toBeNull();
  });

  it("maps the engine's decision to the panel's wording", () => {
    expect(toPanelStatus(input()).attempts[0]?.decision).toBe("kept");
    expect(
      toPanelStatus(input({ attempts: [attempt({ decision: "reject" })] })).attempts[0]?.decision
    ).toBe("rejected");
  });

  describe("why a run ended, in plain words", () => {
    it.each([
      [{ kind: "all-targets-met" } as const, "Every target was met."],
      [{ kind: "user-stop" } as const, "You stopped the run."],
      [
        { kind: "no-measurable-progress", rounds: 5 } as const,
        "Nothing it tried moved a target for 5 rounds, so it stopped rather than keep spending.",
      ],
      [{ kind: "max-attempts", limit: 24 } as const, "It reached its limit of 24 attempts."],
    ])("%p reads as %s", (reason, words) => {
      expect(stopReasonInWords(reason)).toBe(words);
    });

    it("is null while the run has not stopped", () => {
      expect(toPanelStatus(input()).stoppedBecause).toBeNull();
    });

    it("is set once it has", () => {
      expect(
        toPanelStatus(input({ state: "stopped", stopReason: { kind: "all-targets-met" } })).stoppedBecause
      ).toBe("Every target was met.");
    });
  });
});
