import { describe, expect, it } from "@jest/globals";

import { runScreeningCascade } from "../simlab/cascade.js";
import type { SimLabCascadeStageRun } from "../simlab/cascade.js";
import { distancesFor } from "../simlab/runner.js";
import { auditPoint, summariseAudit } from "../simlab/self-audit.js";
import type { SimLabMeasurement, SimLabTarget } from "../simlab/types.js";

/*
 * Properties of the arithmetic every figure the lab prints comes from.
 *
 * An example test says "for this input, that output", and an example is
 * written by the same person who wrote the code, so it tends to agree with the
 * bug. Two of this session's bugs got past exactly that: a chart drawn upside
 * down while its tests passed, and a NaN measurement that sailed through as a
 * distance of NaN. The NaN was found by feeding the arithmetic its edge values
 * and asking whether two statements that must agree did.
 *
 * These state what must always hold and then try to break it with thousands
 * of generated cases, edges included.
 *
 * No property-testing library: it would be a new dependency in a signed
 * build for ten lines of generator. The generator is seeded, so a failure
 * replays exactly, which is also how the rest of the lab behaves.
 */

/** mulberry32: small, fast and good enough to explore with. Seeded, so it replays. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const CASES = 2000;

/** Ordinary values, and the awkward ones that real arithmetic produces. */
const awkward = [0, -0, 1e-300, -1e-300, 1e300, -1e300, 0.1 + 0.2, Number.MIN_VALUE, Number.MAX_VALUE];

const draw = (next: () => number): number => {
  const pick = next();
  if (pick < 0.15) return awkward[Math.floor(next() * awkward.length)]!;
  if (pick < 0.6) return (next() - 0.5) * 200;
  if (pick < 0.9) return Math.round((next() - 0.5) * 100);
  return (next() - 0.5) * 1e6;
};

const target = (over: Partial<SimLabTarget> = {}): SimLabTarget => ({
  id: "t",
  metric: "m",
  comparator: "<=",
  value: 20,
  unit: "u",
  seededFrom: "a property test",
  ...over,
});

const measured = (value: number): SimLabMeasurement => ({
  measured: true,
  name: "m",
  value,
  unit: "u",
  provenance: "monte-carlo",
});

const distanceOf = (t: SimLabTarget, value: number) => distancesFor([t], [measured(value)])[0];

describe("the arithmetic behind every figure the lab prints", () => {
  describe("distance to a target", () => {
    it("is met exactly when the distance is zero, for every comparator", () => {
      // The two statements a reader sees side by side. If they ever disagree,
      // the panel says "met" beside a gap or a gap beside "met".
      const next = random(1);
      for (let i = 0; i < CASES; i += 1) {
        const comparator = (["<=", ">=", "="] as const)[i % 3]!;
        const t = target({ comparator, value: draw(next), tolerance: comparator === "=" ? Math.abs(draw(next)) : undefined });
        const d = distanceOf(t, draw(next));
        expect(d).toBeDefined();
        expect(d!.met).toBe(d!.distance === 0);
      }
    });

    it("is never negative, never NaN and never infinite for a finite measurement", () => {
      const next = random(2);
      for (let i = 0; i < CASES; i += 1) {
        const comparator = (["<=", ">=", "="] as const)[i % 3]!;
        const d = distanceOf(target({ comparator, value: draw(next) }), draw(next));
        expect(Number.isFinite(d!.distance)).toBe(true);
        expect(d!.distance).toBeGreaterThanOrEqual(0);
      }
    });

    it("never improves when a '<=' measurement gets larger, nor a '>=' one smaller", () => {
      // The direction of a target is the whole of its meaning. A distance that
      // fell as the figure moved the wrong way would have the lab rewarding
      // exactly the change it ought to reject.
      const next = random(3);
      for (let i = 0; i < CASES; i += 1) {
        const bar = draw(next);
        const a = draw(next);
        const b = a + Math.abs(draw(next));
        // MAX_VALUE plus anything overflows to Infinity, which is not a
        // measurement and correctly gets no distance; it is not a case about
        // direction, so it is not drawn here.
        if (!Number.isFinite(b)) continue;
        const worseUp = distanceOf(target({ comparator: "<=", value: bar }), b)!.distance;
        const betterDown = distanceOf(target({ comparator: "<=", value: bar }), a)!.distance;
        expect(worseUp).toBeGreaterThanOrEqual(betterDown);

        const worseDown = distanceOf(target({ comparator: ">=", value: bar }), a)!.distance;
        const betterUp = distanceOf(target({ comparator: ">=", value: bar }), b)!.distance;
        expect(worseDown).toBeGreaterThanOrEqual(betterUp);
      }
    });

    it("counts a value sitting exactly on the bar as met", () => {
      const next = random(4);
      for (let i = 0; i < CASES; i += 1) {
        const bar = draw(next);
        for (const comparator of ["<=", ">="] as const) {
          expect(distanceOf(target({ comparator, value: bar }), bar)!.met).toBe(true);
        }
      }
    });

    it("is the gap itself, in the target's own unit, when a target is missed", () => {
      const next = random(5);
      for (let i = 0; i < CASES; i += 1) {
        // Bounded so the integers are exact. At 1e300 adding 5 changes nothing
        // in floating point, so "the gap is 5" cannot hold there, and a version
        // of this test that drew from the awkward values failed on it — the
        // test's mistake, not the code's.
        const bar = Math.round((next() - 0.5) * 2e6);
        const over = Math.floor(next() * 1e6) + 1;
        expect(distanceOf(target({ comparator: "<=", value: bar }), bar + over)!.distance).toBe(over);
        expect(distanceOf(target({ comparator: ">=", value: bar }), bar - over)!.distance).toBe(over);
      }
    });

    it("gives a number that is not a number no distance at all", () => {
      // The bug: NaN became a distance of NaN beside met: false, and negative
      // infinity was reported as meeting a '<=' target. The cascade now
      // converts these before they get here; this holds the line a second time
      // for anyone who calls the function directly.
      for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        for (const comparator of ["<=", ">=", "="] as const) {
          expect(distancesFor([target({ comparator })], [measured(bad)])).toEqual([]);
        }
      }
    });

    it("scores nothing for a target nobody measured", () => {
      expect(distancesFor([target()], [])).toEqual([]);
      expect(
        distancesFor(
          [target()],
          [{ measured: false, name: "m", value: null, unit: "u", provenance: "not measured: no lab ran" }]
        )
      ).toEqual([]);
    });
  });

  describe("the cascade's intake", () => {
    const cell = { blocker: "b", mechanism: "m", costBand: "low" as const };

    it("lets no non-finite number through as a measurement, whatever a stage returns", async () => {
      const next = random(6);
      for (let i = 0; i < 300; i += 1) {
        const values = Array.from({ length: 4 }, () =>
          next() < 0.3 ? ([Number.NaN, Infinity, -Infinity][Math.floor(next() * 3)] as number) : draw(next)
        );
        const run: SimLabCascadeStageRun = async (stage) => ({
          stage,
          verdict: "pass",
          measurements: stage === "monte-carlo" ? values.map((v) => measured(v)) : [],
        });
        const result = await runScreeningCascade({ change: "c", cell, targets: [target()], run });
        for (const m of result.measurements) {
          if (m.measured) expect(Number.isFinite(m.value)).toBe(true);
        }
        // Nothing is lost, only relabelled: one measurement in, one out.
        expect(result.measurements).toHaveLength(values.length);
      }
    });
  });

  describe("grading a prediction against the world", () => {
    it("round-trips: the measurement plus the error gives back the prediction", () => {
      const next = random(7);
      for (let i = 0; i < CASES; i += 1) {
        const predicted = 3 + next() * 9;
        const nanomolar = 10 ** (next() * 8 - 3);
        const point = auditPoint("x", predicted, nanomolar);
        expect(point).not.toBeNull();
        expect(point!.measuredPchembl + point!.errorLogUnits).toBeCloseTo(predicted, 9);
      }
    });

    it("signs the error so too optimistic is always positive", () => {
      const next = random(8);
      for (let i = 0; i < CASES; i += 1) {
        const nanomolar = 10 ** (next() * 6 - 2);
        const truth = 9 - Math.log10(nanomolar);
        const over = auditPoint("x", truth + 0.1 + next() * 3, nanomolar)!;
        const under = auditPoint("x", truth - 0.1 - next() * 3, nanomolar)!;
        expect(over.errorLogUnits).toBeGreaterThan(0);
        expect(under.errorLogUnits).toBeLessThan(0);
      }
    });

    it("refuses anything that cannot be a concentration", () => {
      for (const bad of [0, -1, -1e-9, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
        expect(auditPoint("x", 8, bad)).toBeNull();
      }
      // And a prediction that is not a number cannot be graded either.
      expect(auditPoint("x", Number.NaN, 5)).toBeNull();
      expect(auditPoint("x", Number.POSITIVE_INFINITY, 5)).toBeNull();
    });

    it("keeps its median inside the range of the errors it summarises, and never below a fold of one", () => {
      const next = random(9);
      for (let i = 0; i < 500; i += 1) {
        const count = 1 + Math.floor(next() * 12);
        const points = Array.from({ length: count }, () => ({
          chemblId: "x",
          predictedPchembl: 8,
          measuredPchembl: 8,
          errorLogUnits: (next() - 0.5) * 8,
        }));
        const summary = summariseAudit(points);
        const magnitudes = points.map((p) => Math.abs(p.errorLogUnits));
        expect(summary.checked).toBe(count);
        expect(summary.medianErrorLogUnits!).toBeGreaterThanOrEqual(Math.min(...magnitudes) - 1e-12);
        expect(summary.medianErrorLogUnits!).toBeLessThanOrEqual(Math.max(...magnitudes) + 1e-12);
        expect(summary.medianFold!).toBeGreaterThanOrEqual(1);
        expect(summary.tooOptimistic).toBeLessThanOrEqual(count);
      }
    });

    it("is not moved by the order the errors arrive in", () => {
      const next = random(10);
      for (let i = 0; i < 300; i += 1) {
        const points = Array.from({ length: 2 + Math.floor(next() * 9) }, () => ({
          chemblId: "x",
          predictedPchembl: 8,
          measuredPchembl: 8,
          errorLogUnits: (next() - 0.5) * 6,
        }));
        const shuffled = [...points].sort(() => next() - 0.5);
        expect(summariseAudit(shuffled).medianErrorLogUnits).toBeCloseTo(
          summariseAudit(points).medianErrorLogUnits!,
          12
        );
      }
    });
  });
});
