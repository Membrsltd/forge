// The mock Simulator Lab source must have the contract's shape and must never
// show a number no lab produced: every value is either a measurement with a
// provenance or `not measured: <reason>` with no value.
import { describe, expect, it } from "@jest/globals";
import { createMockSimLabSource, type MockScheduler } from "../src/features/simulator-lab/mockSimLabSource";
import type { SimLabBudget, SimLabEvent, SimLabStatus } from "../src/features/simulator-lab/simlabContract";

const NOT_MEASURED = /^not measured: .+/;

function harness(budget?: Partial<SimLabBudget>) {
  let clock = Date.parse("2026-12-18T10:00:00Z");
  let fn: (() => void) | null = null;
  const scheduler: MockScheduler = {
    set: (f) => ((fn = f), 1),
    clear: () => (fn = null),
  };
  const source = createMockSimLabSource({ now: () => clock, scheduler, tickMs: 1000, budget });
  const events: SimLabEvent[] = [];
  const unsubscribe = source.subscribe((e) => events.push(e));
  const tick = (n = 1) => {
    for (let i = 0; i < n; i++) {
      clock += 1000;
      fn?.();
    }
  };
  const advance = (ms: number) => {
    clock += ms;
  };
  return { source, events, tick, advance, unsubscribe, timerRunning: () => fn !== null };
}

function assertHonest(status: SimLabStatus) {
  for (const a of status.attempts) {
    expect(typeof a.change).toBe("string");
    expect(typeof a.why).toBe("string");
    expect(a.tools.length).toBeGreaterThan(0);
    expect(["kept", "rejected"]).toContain(a.decision);
    expect(a.reason.length).toBeGreaterThan(0);
    for (const m of a.measurements) {
      if (m.value === null) {
        expect(m.provenance).toMatch(NOT_MEASURED);
      } else {
        expect(typeof m.value).toBe("number");
        expect(typeof m.provenance).toBe("object");
        expect(m.provenance.lab).toBeTruthy();
        expect(m.provenance.runId).toMatch(/^mock-run-/);
      }
    }
  }
  for (const d of status.bestSoFar?.distances ?? []) {
    if (d.distance === null) expect(d.provenance).toMatch(NOT_MEASURED);
    else expect(d.distance).toBeGreaterThanOrEqual(0);
  }
  for (const c of status.archive.cells) {
    if (c.state === "not-measured") expect(c.reason).toMatch(NOT_MEASURED);
  }
  for (const r of status.screeningRejections) expect(r.predictedMargin.basis).toBe("predicted");
}

describe("mock Simulator Lab source", () => {
  it("runs the script to the end with an honest status at every step", () => {
    const { source, events, tick } = harness();
    tick(20);
    const status = source.getStatus();
    expect(status.state).toBe("stopped");
    expect(status.stoppedBecause).toBe("no more candidates to try");
    expect(status.attempts.length).toBe(6);
    expect(status.screeningRejections.length).toBe(2);
    expect(status.archive.cells.length).toBe(status.archive.blockers.length * status.archive.columns.length);
    expect(new Set(status.archive.cells.map((c) => c.state))).toEqual(new Set(["measured", "not-measured", "empty"]));
    expect(status.labs.available.length).toBeGreaterThan(0);
    expect(status.labs.notAvailable.length).toBeGreaterThan(0);
    for (const e of events) if (e.type === "status") assertHonest(e.status);
    expect(events.some((e) => e.type === "attempt")).toBe(true);
    expect(events.some((e) => e.type === "screened")).toBe(true);
    expect(events.filter((e) => e.type === "stopped").length).toBe(1);
  });

  it("never gives the unavailable cost lab a number", () => {
    const { source, tick } = harness();
    tick(20);
    const status = source.getStatus();
    for (const a of status.attempts) {
      const cost = a.measurements.find((m) => m.name === "unit cost");
      expect(cost?.value).toBeNull();
    }
    const costDistance = status.bestSoFar?.distances.find((d) => d.target === "unit cost");
    expect(costDistance).toMatchObject({ distance: null, met: null });
    expect(status.progress.targetsNotMeasured).toBeGreaterThanOrEqual(1);
  });

  it("pauses, resumes and stops", () => {
    const { source, tick, timerRunning } = harness();
    tick(1);
    expect(source.getStatus().inFlight).not.toBeNull();
    source.pause();
    expect(source.getStatus().state).toBe("paused");
    expect(timerRunning()).toBe(false);
    const frozen = source.getStatus().elapsedMs;
    tick(5);
    expect(source.getStatus().elapsedMs).toBe(frozen);
    source.resume();
    tick(1);
    expect(source.getStatus().attempts.length).toBe(1);
    source.stop();
    const s = source.getStatus();
    expect(s.state).toBe("stopped");
    expect(s.stoppedBecause).toBe("stopped by user");
    expect(s.inFlight).toBeNull();
  });

  it("stops on each budget limit and rejects a budget out of range", () => {
    const attempts = harness({ maxAttempts: 1 });
    attempts.tick(20);
    expect(attempts.source.getStatus().stoppedBecause).toBe("budget: max attempts reached");
    expect(attempts.source.getStatus().attempts.length).toBe(1);

    const calls = harness();
    calls.source.setBudget({ modelCalls: 3 });
    calls.tick(20);
    expect(calls.source.getStatus().stoppedBecause).toBe("budget: model calls used up");
    expect(calls.source.getStatus().budget.used.modelCalls).toBeLessThanOrEqual(3);

    const clock = harness({ wallClockMs: 2500 });
    clock.tick(20);
    expect(clock.source.getStatus().stoppedBecause).toBe("budget: wall-clock time used up");

    expect(() => calls.source.setBudget({ maxAttempts: 0 })).not.toThrow(); // ignored once stopped
    const live = harness();
    expect(() => live.source.setBudget({ maxAttempts: 0 })).toThrow(RangeError);
    expect(() => live.source.setBudget({ modelCalls: 1e9 })).toThrow(RangeError);
    expect(live.source.caps()).toMatchObject({ canPause: true, canResume: true, canStop: true, canSetBudget: true });
  });

  it("hands out copies, not its own state", () => {
    const { source, tick } = harness();
    tick(2);
    const s = source.getStatus();
    s.attempts.length = 0;
    expect(source.getStatus().attempts.length).toBe(1);
  });
});

describe("mock Simulator Lab source: review fixes", () => {
  it("holds the run's clock while nobody is subscribed, and replays the current state to the next subscriber", () => {
    const { source, tick, advance, unsubscribe, timerRunning } = harness({ wallClockMs: 5000 });
    tick(3); // attempt 1 done, attempt 2 in flight
    const before = source.getStatus();
    expect(before.inFlight).not.toBeNull();
    unsubscribe();
    expect(timerRunning()).toBe(false);
    advance(10 * 60 * 1000); // panel closed for ten minutes
    expect(source.getStatus().elapsedMs).toBe(before.elapsedMs);

    const replayed: SimLabEvent[] = [];
    source.subscribe((e) => replayed.push(e));
    expect(replayed.length).toBeGreaterThan(0);
    const first = replayed[0]!;
    expect(first.type).toBe("status");
    if (first.type !== "status") return;
    expect(first.status.state).toBe("running");
    expect(first.status.elapsedMs).toBe(before.elapsedMs);
    expect(first.status.attempts).toEqual(before.attempts);
    expect(first.status.inFlight).toEqual(before.inFlight);

    tick(1);
    const after = source.getStatus();
    expect(after.state).toBe("running");
    expect(after.attempts.length).toBe(before.attempts.length + 1);
  });

  it("keeps source.job.budget in step with setBudget", () => {
    const { source } = harness();
    source.setBudget({ maxAttempts: 5 });
    expect(source.job.budget.maxAttempts).toBe(5);
    source.setBudget({ modelCalls: 30, wallClockMs: 120000 });
    expect(source.job.budget).toEqual(source.getStatus().budget.limits);
    expect(source.job.budget).toEqual({ wallClockMs: 120000, modelCalls: 30, maxAttempts: 5 });
  });

  it("records an attempt cut off by the wall-clock limit as rejected instead of dropping it", () => {
    const { source, events, tick } = harness({ wallClockMs: 1500 });
    tick(1); // attempt 1 starts
    const started = source.getStatus().inFlight;
    expect(started).not.toBeNull();
    tick(1); // the limit passes before the lab reports
    const status = source.getStatus();
    expect(status.stoppedBecause).toBe("budget: wall-clock time used up");
    expect(status.inFlight).toBeNull();
    expect(status.attempts.length).toBe(1);
    const cut = status.attempts[0]!;
    expect(cut.change).toBe(started!.change);
    expect(cut.decision).toBe("rejected");
    expect(cut.reason).toMatch(/wall-clock/);
    for (const m of cut.measurements) {
      expect(m.value).toBeNull();
      expect(m.provenance).toMatch(NOT_MEASURED);
    }
    const kinds = events.map((e) => e.type);
    expect(kinds).toContain("attempt");
    expect(kinds.lastIndexOf("attempt")).toBeLessThan(kinds.indexOf("stopped"));
    expect(status.progress.rejected).toBe(1);
  });
});
