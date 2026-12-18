import { seedSimLabTargets } from "../simlab/seed.js";
import { holdReportFixture } from "./fixtures/report-hold.js";
import type { ReportPayload } from "../db.js";
import type { SimLabTarget } from "../simlab/types.js";

/**
 * Seeding a Simulator Lab run from a finished analysis.
 *
 * A Hold or No-go verdict already says what is wrong: the numerical model
 * reports, per target, how far the best case falls short. The lab starts from
 * those blockers rather than from a blank page, and carries the cost blockers
 * and the prior art alongside them as context the hunt has to respect.
 *
 * Pure: no database, no network, no model. It reads the report the analysis
 * saved and returns the targets a run would be seeded with.
 */

/** A report with a verdict and the numerical model the verdict rests on. */
const reportWith = (payload: Partial<ReportPayload>): ReportPayload =>
  ({
    reportVersion: 1,
    generatedAt: "2026-12-18T10:00:00.000Z",
    summary: "Wall-mounted heater",
    ...payload,
  }) as unknown as ReportPayload;

/** Two blocking targets, as the numerical model reports them. */
const diagnosis = {
  kind: "over_constrained" as const,
  allPassBase: 0,
  allPassCeiling: 12,
  blocking: [
    { label: "Peak surface temperature", target: 55, op: "<=" as const, bestCase: 61.2, shortBy: 1.11 },
    { label: "Continuous output", target: 1800, op: ">=" as const, bestCase: 1540, shortBy: 1.17 },
  ],
  verdict: "Two targets cannot be met together",
};

const numericalTests = {
  title: "Wall heater",
  trials: 20000,
  allPassRate: 0,
  requirements: [
    {
      label: "Peak surface temperature",
      op: "<=" as const,
      target: 55,
      unit: "C",
      targetStated: true,
      source: "must stay under 55 C to be safe to touch",
      passRate: 0,
      p5: 58,
      median: 63,
      p95: 69,
    },
    {
      label: "Continuous output",
      op: ">=" as const,
      target: 1800,
      unit: "W",
      targetStated: false,
      passRate: 4,
      p5: 1400,
      median: 1540,
      p95: 1680,
    },
  ],
  inputs: [],
  outputs: [],
  diagnosis,
};

const holdReport = reportWith({
  decision: { verdict: "Hold", confidence: 48, rationale: "Thermal target is tight", nextSteps: [] },
  numericalTests,
});

const noGoReport = reportWith({
  decision: { verdict: "No-go", confidence: 22, rationale: "Cannot meet both targets", nextSteps: [] },
  numericalTests,
});

const withContext = reportWith({
  decision: { verdict: "No-go", confidence: 22, rationale: "Cannot meet both targets", nextSteps: [] },
  numericalTests,
  buildBudget: { currency: "USD", low: 4000, high: 9000, notes: ["Excludes certification"] },
  novelty: {
    noveltyScore: 41,
    ftoStatus: "caution",
    differentiators: ["Phase-change buffer"],
    conflictsFound: [
      { title: "US9876543 Wall heater with conduction plate", overlapLevel: "high", note: "Same conduction path" },
      { title: "EP1234567 Panel heater", overlapLevel: "low", note: "Different mounting" },
    ],
    rationale: "Close prior art on the conduction path",
  },
  labResults: {
    compounds: [],
    ran: {} as never,
    unitEconomics: {
      arpuPerMonth: 0,
      grossMarginPct: -12,
      churnPerMonth: 0,
      cac: 0,
      monthlyContributionMargin: -4,
      expectedLifetimeMonths: 0,
      ltv: 0,
      paybackMonths: 0,
      verdict: "underwater",
    },
  } as never,
  technical: {
    feasibilityScore: 40,
    trlLevel: 3,
    keySubproblems: [],
    engineeringRisks: [],
    rationale: "",
  },
});

const targetFor = (targets: SimLabTarget[], metric: string) => targets.find((t) => t.metric === metric);

describe("seeding a Simulator Lab run from a verdict", () => {
  describe("a Hold or No-go verdict", () => {
    it("seeds one target per blocking constraint rather than a blank page", () => {
      const seeded = seedSimLabTargets(holdReport);

      expect(seeded.kind).toBe("seeded");
      if (seeded.kind !== "seeded") throw new Error("expected targets");
      expect(seeded.verdict).toBe("Hold");
      expect(seeded.targets).toHaveLength(2);
      expect(seeded.targets.map((t) => t.metric)).toEqual(["Peak surface temperature", "Continuous output"]);
    });

    it("carries each blocker's threshold, direction and unit, and says where it came from", () => {
      const seeded = seedSimLabTargets(noGoReport);
      if (seeded.kind !== "seeded") throw new Error("expected targets");
      expect(seeded.verdict).toBe("No-go");

      expect(targetFor(seeded.targets, "Peak surface temperature")).toMatchObject({
        metric: "Peak surface temperature",
        comparator: "<=",
        value: 55,
        unit: "C",
      });
      expect(targetFor(seeded.targets, "Continuous output")).toMatchObject({ comparator: ">=", value: 1800, unit: "W" });

      // Provenance names the model the blocker came from, and the words the
      // target was taken from when the idea stated it.
      expect(targetFor(seeded.targets, "Peak surface temperature")?.seededFrom).toContain("numerical");
      expect(targetFor(seeded.targets, "Peak surface temperature")?.seededFrom).toContain("safe to touch");
      // A target the app assumed says so rather than claiming the idea stated it.
      expect(targetFor(seeded.targets, "Continuous output")?.seededFrom).toMatch(/assumed|not stated/i);
    });

    it("gives every target a distinct id and keeps how far each fell short", () => {
      const seeded = seedSimLabTargets(holdReport);
      if (seeded.kind !== "seeded") throw new Error("expected targets");
      expect(new Set(seeded.targets.map((t) => t.id)).size).toBe(seeded.targets.length);
      // shortBy is a multiple, not a difference: quant-sim reports best/target
      // (or target/best), where 1 is exactly on target. Carried under a name
      // that says so, so a run loop cannot read it as a distance in the
      // target's own unit.
      expect(
        seeded.blockers.map((b) => ({ metric: b.metric, shortByMultiple: b.shortByMultiple, bestCase: b.bestCase }))
      ).toEqual([
        { metric: "Peak surface temperature", shortByMultiple: 1.11, bestCase: 61.2 },
        { metric: "Continuous output", shortByMultiple: 1.17, bestCase: 1540 },
      ]);
    });
  });

  describe("nothing to hunt", () => {
    it("says so for a Go verdict instead of starting an empty run", () => {
      const seeded = seedSimLabTargets(reportWith({
        decision: { verdict: "Go", confidence: 80, rationale: "Meets its targets", nextSteps: [] },
        numericalTests,
      }));

      expect(seeded.kind).toBe("nothing-to-hunt");
      if (seeded.kind !== "nothing-to-hunt") throw new Error("expected nothing to hunt");
      expect(seeded.verdict).toBe("Go");
      expect(seeded.reason).toMatch(/go/i);
      // States the verdict, and claims nothing about what the model found: a
      // Go report can still carry blocking entries.
      expect(seeded.reason).not.toMatch(/nothing blocking/i);
      expect(seeded).not.toHaveProperty("targets");
    });

    /*
     * This used to expect "nothing to hunt" whenever diagnosis.blocking was
     * empty. On a real report that is wrong, and it stopped the lab opening on
     * the case it exists for: the model only fills diagnosis.blocking when a
     * requirement is out of reach, so a Hold that is "reachable" but met in
     * none of its trials arrived here with an empty list and a requirement at
     * a 0% pass rate. A requirement the trials did not all meet is blocking.
     */
    it("seeds from a requirement the trials did not all meet, even when the diagnosis lists no blocker", () => {
      const seeded = seedSimLabTargets(reportWith({
        decision: { verdict: "Hold", confidence: 50, rationale: "Evidence is thin", nextSteps: [] },
        numericalTests: { ...numericalTests, diagnosis: { ...diagnosis, blocking: [] } },
      }));

      expect(seeded.kind).toBe("seeded");
      if (seeded.kind !== "seeded") throw new Error("expected a seeded run");
      expect(seeded.targets.map((t) => t.metric)).toContain("Peak surface temperature");
    });

    it("says so only when every requirement was met in all of its trials", () => {
      const allMet = numericalTests.requirements.map((r) => ({ ...r, passRate: 100 }));
      const seeded = seedSimLabTargets(reportWith({
        decision: { verdict: "Hold", confidence: 50, rationale: "Evidence is thin", nextSteps: [] },
        numericalTests: { ...numericalTests, requirements: allMet, diagnosis: { ...diagnosis, blocking: [] } },
      }));

      expect(seeded.kind).toBe("nothing-to-hunt");
      if (seeded.kind !== "nothing-to-hunt") throw new Error("expected nothing to hunt");
      expect(seeded.reason).toMatch(/met in all of its trials/i);
    });

    it("tells a model that produced no diagnosis apart from no model at all", () => {
      // diagnosis arrived later than numericalTests, so reports saved by older
      // builds have a full model and no diagnosis. Saying it ran no model
      // would be false.
      const { diagnosis: _dropped, ...withoutDiagnosis } = numericalTests;
      const seeded = seedSimLabTargets(reportWith({
        decision: { verdict: "No-go", confidence: 20, rationale: "x", nextSteps: [] },
        numericalTests: withoutDiagnosis as typeof numericalTests,
      }));

      expect(seeded.kind).toBe("nothing-to-hunt");
      if (seeded.kind !== "nothing-to-hunt") throw new Error("expected nothing to hunt");
      expect(seeded.reason).toMatch(/produced no diagnosis/i);
      expect(seeded.reason).not.toMatch(/ran no numerical model/i);
    });

    it("says so when the report ran no numerical model at all, naming that as the reason", () => {
      const seeded = seedSimLabTargets(reportWith({
        decision: { verdict: "No-go", confidence: 20, rationale: "Too early", nextSteps: [] },
      }));

      expect(seeded.kind).toBe("nothing-to-hunt");
      if (seeded.kind !== "nothing-to-hunt") throw new Error("expected nothing to hunt");
      expect(seeded.reason).toMatch(/numerical/i);
    });

    it("says so when the report has no verdict to read", () => {
      const seeded = seedSimLabTargets(reportWith({ numericalTests }));
      expect(seeded.kind).toBe("nothing-to-hunt");
      if (seeded.kind !== "nothing-to-hunt") throw new Error("expected nothing to hunt");
      expect(seeded.verdict).toBeNull();
      expect(seeded.reason).toMatch(/verdict/i);
    });
  });

  describe("cost blockers and prior art as context", () => {
    it("carries the cost blockers through as context, with their figures", () => {
      const seeded = seedSimLabTargets(withContext);
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      const cost = seeded.context.filter((entry) => entry.kind === "cost");
      expect(cost.length).toBeGreaterThan(0);
      expect(cost.map((entry) => entry.label).join(" ")).toMatch(/budget|margin|cost/i);
      // The stated build budget is carried as a figure, not re-derived.
      const budget = cost.find((entry) => /budget/i.test(entry.label));
      expect(budget?.measurement).toMatchObject({ value: 9000, unit: "USD" });
    });

    it("carries each prior-art hit as a design constraint, worst overlap first, with a structured level", () => {
      const seeded = seedSimLabTargets(withContext);
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      expect(seeded.designConstraints.map((entry) => entry.source)).toEqual([
        "US9876543 Wall heater with conduction plate",
        "EP1234567 Panel heater",
      ]);
      // The overlap level is a field a screening step can key on, not prose.
      expect(seeded.designConstraints.map((entry) => entry.overlap)).toEqual(["high", "low"]);
      expect(seeded.designConstraints[0].detail).toContain("Same conduction path");
      expect(seeded.designConstraints[0].routeAround).toContain("US9876543");
      // Prior art is not a cost blocker.
      expect(seeded.context.filter((entry) => entry.kind === "cost").length).toBeGreaterThan(0);
    });

    it("does not turn prior art or the margin into targets", () => {
      const seeded = seedSimLabTargets(withContext);
      if (seeded.kind !== "seeded") throw new Error("expected targets");
      // Two blockers plus the one promoted cost ceiling, and nothing else.
      expect(seeded.targets).toHaveLength(3);
      expect(seeded.targets.map((t) => t.metric)).not.toContain("US9876543 Wall heater with conduction plate");
      expect(seeded.targets.map((t) => t.metric)).not.toContain("Gross margin");
    });

    it("still reports context when there is nothing to hunt", () => {
      const seeded = seedSimLabTargets(reportWith({
        decision: { verdict: "Go", confidence: 80, rationale: "Meets its targets", nextSteps: [] },
        numericalTests,
        novelty: {
          noveltyScore: 41,
          ftoStatus: "caution",
          differentiators: [],
          conflictsFound: [{ title: "US9876543", overlapLevel: "high", note: "Same conduction path" }],
          rationale: "",
        },
      }));
      if (seeded.kind !== "nothing-to-hunt") throw new Error("expected nothing to hunt");
      expect(seeded.designConstraints.map((entry) => entry.source)).toContain("US9876543");
    });
  });

  describe("the cost ceiling as a target", () => {
    it("promotes the stated build budget ceiling to a target the run aims at", () => {
      const seeded = seedSimLabTargets(withContext);
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      const cost = seeded.targets.find((target) => target.id === "cost-budget");
      expect(cost).toMatchObject({ comparator: "<=", value: 9000, unit: "USD" });
      expect(cost?.seededFrom).toMatch(/budget/i);
      expect(new Set(seeded.targets.map((t) => t.id)).size).toBe(seeded.targets.length);
    });

    it("does not promote a budget with no figure, and does not invent a currency", () => {
      const noFigure = seedSimLabTargets(reportWith({
        decision: { verdict: "No-go", confidence: 22, rationale: "x", nextSteps: [] },
        numericalTests,
        buildBudget: { currency: "USD", notes: ["No figures yet"] },
      }));
      if (noFigure.kind !== "seeded") throw new Error("expected targets");
      expect(noFigure.targets.map((t) => t.id)).not.toContain("cost-budget");

      // A figure with no currency is still a ceiling, but its unit stays empty.
      const noCurrency = seedSimLabTargets(reportWith({
        decision: { verdict: "No-go", confidence: 22, rationale: "x", nextSteps: [] },
        numericalTests,
        buildBudget: { high: 9000 },
      }));
      if (noCurrency.kind !== "seeded") throw new Error("expected targets");
      expect(noCurrency.targets.find((t) => t.id === "cost-budget")).toMatchObject({ value: 9000, unit: "" });
    });

    it("keeps the build route's estimated cost as a baseline, in its own currency, not as a target", () => {
      const seeded = seedSimLabTargets(reportWith({
        decision: { verdict: "No-go", confidence: 22, rationale: "x", nextSteps: [] },
        numericalTests,
        buildBudget: { currency: "GBP", high: 7000 },
        labResults: {
          compounds: [],
          ran: {} as never,
          explorer: {
            buildRoute: {
              candidateId: "c1",
              candidateTitle: "Conduction plate",
              prediction: true,
              steps: [],
              measured: [],
              unmeasured: [],
              verdict: "blocked",
              blockingConstraint: "Vacuum panels push the unit cost past the target",
              totalEstimatedCostUsd: 41250,
            },
          },
        } as never,
      }));
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      // The route is in USD and the budget in GBP: no rate, so no conversion
      // and no merging. The route's figure is the baseline a cost band is
      // measured from, never a second ceiling.
      expect(seeded.costBaseline).toMatchObject({ value: 41250, unit: "USD" });
      expect(seeded.targets.filter((t) => t.unit === "USD")).toEqual([]);
      expect(seeded.targets.find((t) => t.id === "cost-budget")).toMatchObject({ value: 7000, unit: "GBP" });
    });

    it("has no baseline when no route priced its steps", () => {
      const seeded = seedSimLabTargets(holdReport);
      if (seeded.kind !== "seeded") throw new Error("expected targets");
      expect(seeded.costBaseline).toBeNull();
    });
  });

  describe("a build route that blocks without naming one constraint", () => {
    const routeReport = (route: Record<string, unknown>) =>
      reportWith({
        decision: { verdict: "No-go", confidence: 22, rationale: "x", nextSteps: [] },
        numericalTests,
        labResults: { compounds: [], ran: {} as never, explorer: { buildRoute: route } } as never,
      });

    it("reads a blocked verdict even with no blockingConstraint string", () => {
      const seeded = seedSimLabTargets(routeReport({
        candidateId: "c1", candidateTitle: "t", prediction: true, steps: [], measured: [], unmeasured: [],
        verdict: "blocked", totalEstimatedCostUsd: 41250,
      }));
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      const route = seeded.context.find((entry) => /route/i.test(entry.label));
      expect(route).toBeDefined();
      // Blocked, but it never said on what, so it is not filed as a cost
      // finding and carries no cost figure. The spend is still the baseline.
      expect(route?.kind).toBe("route-blocker");
      expect(route?.measurement).toBeUndefined();
      expect(seeded.costBaseline).toMatchObject({ value: 41250, unit: "USD" });
    });

    it("reads the route's constraint gaps as its detail when it names no single constraint", () => {
      const seeded = seedSimLabTargets(routeReport({
        candidateId: "c1", candidateTitle: "t", prediction: true, steps: [], measured: [], unmeasured: [],
        verdict: "walkable-with-gaps",
        constraintGaps: ["step 2 has no numeric cost estimate", "step 4 needs equipment the idea does not list"],
      }));
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      const route = seeded.context.find((entry) => /route/i.test(entry.label));
      expect(route?.detail).toContain("step 2 has no numeric cost estimate");
      expect(route?.detail).toContain("step 4 needs equipment");
      // Gaps on a walkable route are not a blocker and not a cost finding, so
      // there is no cost figure to read as 0 or as missing.
      expect(route?.kind).toBe("route-gap");
      expect(route?.measurement).toBeUndefined();
      expect(seeded.context.filter((entry) => entry.kind === "cost")).toEqual([]);
    });

    it("carries no blocking entry for a priced walkable route with nothing blocking and nothing missing", () => {
      // A real walkable route always has a price: it is the sum of its steps'
      // own estimates. Being priced is not being blocked.
      const seeded = seedSimLabTargets(routeReport({
        candidateId: "c1", candidateTitle: "t", prediction: true, steps: [], measured: [], unmeasured: [],
        verdict: "walkable", totalEstimatedCostUsd: 460,
      }));
      if (seeded.kind !== "seeded") throw new Error("expected targets");
      expect(seeded.context.find((entry) => /blocking constraint/i.test(entry.label))).toBeUndefined();
      // The figure is not lost: it is still the baseline a cost band is measured from.
      expect(seeded.costBaseline).toMatchObject({ value: 460, unit: "USD" });
    });
  });

  describe("the build route's own money cap", () => {
    /** A route the money constraint blocked, as labs/constraints.ts evaluates it. */
    const blockedOnMoney = (extra: Record<string, unknown> = {}) => ({
      candidateId: "c1",
      candidateTitle: "Conduction plate",
      prediction: true,
      steps: [],
      measured: [],
      unmeasured: [],
      verdict: "blocked",
      blockingConstraint: "money: Step 1 estimated cost ($2,600) exceeds stated budget ($2,000)",
      totalEstimatedCostUsd: 3500,
      constraints: {
        money: { status: "stated", maxAmount: 2000, currency: "USD", maxUsd: 2000, sources: ["Budget: $2,000 total"] },
      },
      ...extra,
    });

    const reportWithRoute = (route: Record<string, unknown>, budget?: Record<string, unknown>) =>
      reportWith({
        decision: { verdict: "No-go", confidence: 22, rationale: "x", nextSteps: [] },
        numericalTests,
        ...(budget ? { buildBudget: budget } : {}),
        labResults: { compounds: [], ran: {} as never, explorer: { buildRoute: route } } as never,
      });

    it("makes the route's stated money cap a cost target, in USD, from the cap the repo already converted", () => {
      const seeded = seedSimLabTargets(reportWithRoute(blockedOnMoney()));
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      const cost = seeded.targets.find((target) => target.id === "cost-route");
      expect(cost).toMatchObject({ metric: "Build cost", comparator: "<=", value: 2000, unit: "USD" });
      // The cap the route actually broke, quoting the words it was read from.
      expect(cost?.seededFrom).toContain("Budget: $2,000 total");
      // And the spend that broke it is the baseline, not a second ceiling.
      expect(seeded.costBaseline).toMatchObject({ value: 3500, unit: "USD" });
    });

    it("prefers the route's cap over the roadmap's build budget rather than carrying two ceilings", () => {
      // The roadmap writes high = base * 4, orders of magnitude above the cap
      // the route broke. Two "<=" cost targets that far apart would leave the
      // cost dimension of the hunt satisfied from attempt zero.
      const seeded = seedSimLabTargets(
        reportWithRoute(blockedOnMoney(), { currency: "USD", low: 100000, medium: 200000, high: 400000 })
      );
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      expect(seeded.targets.map((t) => t.id)).toContain("cost-route");
      expect(seeded.targets.map((t) => t.id)).not.toContain("cost-budget");
      expect(seeded.targets.filter((t) => t.metric === "Build cost")).toHaveLength(1);
    });

    it("falls back to the build budget when the route states no money cap", () => {
      const seeded = seedSimLabTargets(
        reportWithRoute(
          { ...blockedOnMoney(), constraints: { money: { status: "unstated" } } },
          { currency: "USD", high: 9000 }
        )
      );
      if (seeded.kind !== "seeded") throw new Error("expected targets");
      expect(seeded.targets.map((t) => t.id)).toContain("cost-budget");
      expect(seeded.targets.map((t) => t.id)).not.toContain("cost-route");
    });

    it("invents no cap when neither the route nor the report states one", () => {
      const seeded = seedSimLabTargets(reportWithRoute({ ...blockedOnMoney(), constraints: undefined }));
      if (seeded.kind !== "seeded") throw new Error("expected targets");
      expect(seeded.targets.filter((t) => t.metric === "Build cost")).toEqual([]);
      // The route's spend is still reported; it is just not a limit.
      expect(seeded.costBaseline).toMatchObject({ value: 3500, unit: "USD" });
    });
  });

  describe("what kind of finding the build route reported", () => {
    const routeReportOf = (route: Record<string, unknown>) =>
      reportWith({
        decision: { verdict: "No-go", confidence: 22, rationale: "x", nextSteps: [] },
        numericalTests,
        labResults: { compounds: [], ran: {} as never, explorer: { buildRoute: route } } as never,
      });

    const base = {
      candidateId: "c1", candidateTitle: "t", prediction: true, steps: [], measured: [], unmeasured: [],
    };

    it("files a money finding as the cost blocker it is, with the route's spend", () => {
      // constraints.ts prefixes the blocking constraint with the kind of
      // constraint that broke: "money: ...", "equipment: ...", and so on.
      const seeded = seedSimLabTargets(routeReportOf({
        ...base,
        verdict: "blocked",
        blockingConstraint: "money: Step 1 estimated cost ($2,600) exceeds stated budget ($2,000)",
        totalEstimatedCostUsd: 3500,
        constraints: {
          money: { status: "stated", maxAmount: 2000, currency: "USD", maxUsd: 2000, sources: ["Budget: $2,000 total"] },
        },
      }));
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      const entry = seeded.context.find((item) => /route/i.test(item.label));
      expect(entry?.kind).toBe("cost");
      expect(entry?.measurement).toMatchObject({ value: 3500, unit: "USD" });
      // And a stated money cap is still the cost target.
      expect(seeded.targets.find((target) => target.id === "cost-route")).toMatchObject({ value: 2000, unit: "USD" });
    });

    it("does not file an equipment finding as a cost blocker, or give it a cost figure", () => {
      // A wet lab the idea does not have is not a cost problem, and the spend
      // is beside the point: here it is 3.5% of the stated budget.
      const seeded = seedSimLabTargets(routeReportOf({
        ...base,
        verdict: "blocked",
        blockingConstraint: 'equipment: Step 1 requires "wet lab", which is stated as unavailable',
        totalEstimatedCostUsd: 700,
        constraints: {
          money: { status: "stated", maxAmount: 20000, currency: "USD", maxUsd: 20000, sources: ["Budget: $20,000 total"] },
        },
      }));
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      const entry = seeded.context.find((item) => /route/i.test(item.label));
      expect(entry?.kind).toBe("route-blocker");
      expect(entry?.detail).toContain("wet lab");
      expect(entry?.measurement).toBeUndefined();
      expect(seeded.context.filter((item) => item.kind === "cost")).toEqual([]);
      // The money cap is still a target; it is just not what blocked the route.
      expect(seeded.targets.find((target) => target.id === "cost-route")).toMatchObject({ value: 20000 });
    });

    it("does not call a walkable-with-gaps route blocked", () => {
      // constraints.ts records a gap at severity "gap", not "blocking", and
      // says the route is walkable. Two of these gaps are about a timeline.
      const seeded = seedSimLabTargets(routeReportOf({
        ...base,
        verdict: "walkable-with-gaps",
        totalEstimatedCostUsd: 2700,
        constraintGaps: [
          "timeline is unstated, so step 1's duration cannot be verified",
          "step 2 has no numeric cost estimate to check against stated budget",
          "timeline is unstated, so step 2's duration cannot be verified",
        ],
      }));
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      expect(seeded.context.find((item) => /blocking constraint/i.test(item.label))).toBeUndefined();
      const gaps = seeded.context.find((item) => item.kind === "route-gap");
      expect(gaps?.label).toMatch(/unverified/i);
      expect(gaps?.detail).toContain("step 2 has no numeric cost estimate");
      expect(seeded.context.filter((item) => item.kind === "cost")).toEqual([]);
    });

    it("does not file a route that produced no steps under a cost label", () => {
      const seeded = seedSimLabTargets(routeReportOf({
        ...base, verdict: "blocked", blockingConstraint: "no build steps were produced",
      }));
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      const entry = seeded.context.find((item) => /route/i.test(item.label));
      expect(entry?.kind).toBe("route-blocker");
      expect(entry?.measurement).toBeUndefined();
      expect(seeded.context.filter((item) => item.kind === "cost")).toEqual([]);
    });
  });

  describe("a route blocked on more than one kind of constraint", () => {
    const routeOf = (blockingConstraint: string, extra: Record<string, unknown> = {}) =>
      reportWith({
        decision: { verdict: "No-go", confidence: 22, rationale: "x", nextSteps: [] },
        numericalTests,
        labResults: {
          compounds: [],
          ran: {} as never,
          explorer: {
            buildRoute: {
              candidateId: "c1", candidateTitle: "t", prediction: true, steps: [], measured: [], unmeasured: [],
              verdict: "blocked",
              blockingConstraint,
              totalEstimatedCostUsd: 2650,
              constraints: {
                money: { status: "stated", maxAmount: 2000, currency: "USD", maxUsd: 2000, sources: ["Budget: $2,000 total"] },
              },
              ...extra,
            },
          },
        } as never,
      });

    /** The evaluator joins one violation per kind with "; ", in step order. */
    const equipmentThenMoney =
      'equipment: Step 1 requires "wet lab", which is stated as unavailable; money: Step 2 estimated cost ($2,600) exceeds stated budget ($2,000)';
    const moneyThenEquipment =
      'money: Step 1 estimated cost ($2,600) exceeds stated budget ($2,000); equipment: Step 2 requires "wet lab", which is stated as unavailable';

    it("finds the money finding wherever it sits in the joined list", () => {
      // The same two broken constraints and the same spend must not classify
      // differently because the equipment step happened to come first.
      for (const blockingConstraint of [equipmentThenMoney, moneyThenEquipment]) {
        const seeded = seedSimLabTargets(routeOf(blockingConstraint));
        if (seeded.kind !== "seeded") throw new Error("expected targets");
        const entry = seeded.context.find((item) => /blocking constraint/i.test(item.label));
        expect(`${blockingConstraint.slice(0, 9)}: ${entry?.kind}`).toBe(`${blockingConstraint.slice(0, 9)}: cost`);
        expect(entry?.measurement).toMatchObject({ value: 2650, unit: "USD" });
      }
    });

    it("still files a block with no money finding in it as a non-cost blocker", () => {
      const seeded = seedSimLabTargets(
        routeOf('equipment: Step 1 requires "wet lab", which is stated as unavailable; time: Step 2 takes 40 days')
      );
      if (seeded.kind !== "seeded") throw new Error("expected targets");
      const entry = seeded.context.find((item) => /blocking constraint/i.test(item.label));
      expect(entry?.kind).toBe("route-blocker");
      expect(entry?.measurement).toBeUndefined();
    });

    it("carries a blocked route's unverified steps as well as its blocker", () => {
      // A money block with an unstated timeline is the ordinary case, and the
      // gaps are real findings: they are reported alongside, not dropped.
      const seeded = seedSimLabTargets(
        routeOf(moneyThenEquipment, {
          constraintGaps: [
            "timeline is unstated, so step 1's duration cannot be verified",
            "step 2 has no numeric cost estimate to check against stated budget",
          ],
        })
      );
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      expect(seeded.context.map((item) => item.kind)).toEqual(expect.arrayContaining(["cost", "route-gap"]));
      const gaps = seeded.context.find((item) => item.kind === "route-gap");
      expect(gaps?.detail).toContain("timeline is unstated");
      expect(gaps?.measurement).toBeUndefined();
    });
  });

  describe("which words a cost cap is attributed to", () => {
    const capWith = (sources: string[], maxAmount: number, maxUsd: number) =>
      reportWith({
        decision: { verdict: "No-go", confidence: 22, rationale: "x", nextSteps: [] },
        numericalTests,
        labResults: {
          compounds: [],
          ran: {} as never,
          explorer: {
            buildRoute: {
              candidateId: "c1", candidateTitle: "t", prediction: true, steps: [], measured: [], unmeasured: [],
              verdict: "blocked",
              blockingConstraint: "money: over budget",
              totalEstimatedCostUsd: 3500,
              constraints: { money: { status: "stated", maxAmount, currency: "USD", maxUsd, sources } },
            },
          },
        } as never,
      });

    it("quotes the stated words when only one money statement was read", () => {
      const seeded = seedSimLabTargets(capWith(["Budget: $2,000 total"], 2000, 2000));
      if (seeded.kind !== "seeded") throw new Error("expected targets");
      expect(seeded.targets.find((t) => t.id === "cost-route")?.seededFrom).toContain("Budget: $2,000 total");
    });

    it("quotes none of them when several were read, rather than the wrong one", () => {
      // parseConstraints keeps the lowest cap but collects every money
      // statement, so the first is not necessarily the one the cap came from:
      // quoting it would point a reader at $5,000 for an $800 cap.
      const seeded = seedSimLabTargets(
        capWith(["Total project budget is $5,000", "No more than $800 on materials"], 800, 800)
      );
      if (seeded.kind !== "seeded") throw new Error("expected targets");
      const cost = seeded.targets.find((t) => t.id === "cost-route");
      expect(cost?.value).toBe(800);
      expect(cost?.seededFrom).not.toContain("5,000");
      expect(cost?.seededFrom).toBe("the build route's stated money cap");
    });
  });

  describe("a shortfall the model could not put a multiple on", () => {
    const blockingWith = (shortBy: number) => ({
      ...diagnosis,
      kind: "mechanism_fails" as const,
      blocking: [{ label: "Peak surface temperature", target: 55, op: "<=" as const, bestCase: -8.9, shortBy }],
    });
    const seedWith = (shortBy: number) =>
      seedSimLabTargets(reportWith({
        decision: { verdict: "No-go", confidence: 20, rationale: "x", nextSteps: [] },
        numericalTests: { ...numericalTests, diagnosis: blockingWith(shortBy) },
      }));

    it("tells an unreachable target apart from one with no computable multiple", () => {
      // quant-sim reports Infinity when the best case is on the wrong side of
      // zero (the mechanism does not get there by scaling) and NaN when a
      // multiple means nothing. Those want opposite treatment downstream.
      const unreachable = seedWith(Number.POSITIVE_INFINITY);
      if (unreachable.kind !== "seeded") throw new Error("expected targets");
      expect(unreachable.blockers[0]).toMatchObject({ shortByMultiple: null, shortfallKind: "unreachable" });
      expect(unreachable.blockers[0].bestCase).toBe(-8.9);

      const notComputable = seedWith(Number.NaN);
      if (notComputable.kind !== "seeded") throw new Error("expected targets");
      expect(notComputable.blockers[0]).toMatchObject({ shortByMultiple: null, shortfallKind: "not-computable" });
    });

    it("still calls a mechanism failure unreachable after the report has been stored", () => {
      // db.ts saves a report with JSON.stringify, and JSON has no way to write
      // Infinity: it becomes null. Reading shortBy alone therefore cannot tell
      // a mechanism failure from an uncomputable multiple once the report has
      // been through storage, which is the only form the lab ever sees.
      const live = reportWith({
        decision: { verdict: "No-go", confidence: 20, rationale: "x", nextSteps: [] },
        numericalTests: {
          ...numericalTests,
          requirements: [{ ...numericalTests.requirements[1], label: "Continuous output" }],
          diagnosis: {
            ...diagnosis,
            kind: "mechanism_fails" as const,
            blocking: [
              { label: "Continuous output", target: 1800, op: ">=" as const, bestCase: -370, shortBy: Number.POSITIVE_INFINITY },
            ],
          },
        },
      });
      const stored = JSON.parse(JSON.stringify(live)) as typeof live;
      expect(stored.numericalTests!.diagnosis!.blocking[0].shortBy).toBeNull();

      for (const [where, report] of [["in memory", live], ["from storage", stored]] as const) {
        const seeded = seedSimLabTargets(report);
        if (seeded.kind !== "seeded") throw new Error("expected targets");
        expect(`${where}: ${seeded.blockers[0].shortfallKind}`).toBe(`${where}: unreachable`);
        // Decided from the figures storage keeps, so nothing is invented.
        expect(seeded.blockers[0].bestCase).toBe(-370);
        expect(seeded.blockers[0].shortByMultiple).toBeNull();
      }
    });

    it("still calls a zero target not-computable after storage, rather than unreachable", () => {
      const live = reportWith({
        decision: { verdict: "No-go", confidence: 20, rationale: "x", nextSteps: [] },
        numericalTests: {
          ...numericalTests,
          requirements: [{ ...numericalTests.requirements[0], label: "Leakage", target: 0, unit: "mL/h" }],
          diagnosis: {
            ...diagnosis,
            blocking: [{ label: "Leakage", target: 0, op: "<=" as const, bestCase: 1, shortBy: Number.NaN }],
          },
        },
      });
      const stored = JSON.parse(JSON.stringify(live)) as typeof live;
      const seeded = seedSimLabTargets(stored);
      if (seeded.kind !== "seeded") throw new Error("expected targets");
      expect(seeded.blockers[0].shortfallKind).toBe("not-computable");
    });

    it("calls an ordinary shortfall a multiple", () => {
      const seeded = seedSimLabTargets(holdReport);
      if (seeded.kind !== "seeded") throw new Error("expected targets");
      expect(seeded.blockers.map((blocker) => blocker.shortfallKind)).toEqual(["multiple", "multiple"]);
    });
  });

  describe("no invented numbers", () => {
    it("leaves a blocker with no numeric threshold out of the targets and records why", () => {
      const seeded = seedSimLabTargets(reportWith({
        decision: { verdict: "No-go", confidence: 22, rationale: "x", nextSteps: [] },
        numericalTests: {
          ...numericalTests,
          diagnosis: {
            ...diagnosis,
            blocking: [
              ...diagnosis.blocking,
              { label: "Certification", target: Number.NaN, op: ">=" as const, bestCase: Number.NaN, shortBy: Number.NaN },
            ],
          },
        },
      }));
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      expect(seeded.targets.map((t) => t.metric)).not.toContain("Certification");
      const unmeasured = seeded.context.find((entry) => entry.label === "Certification");
      expect(unmeasured?.measurement?.value).toBeNull();
      expect(unmeasured?.measurement?.provenance).toMatch(/^not measured: /);
      // A blocker with no threshold is not a cost item, so a cost filter
      // downstream does not sweep it into the cost picture.
      expect(unmeasured?.kind).toBe("unmeasurable-blocker");
      expect(seeded.context.filter((entry) => entry.kind === "cost")).toEqual([]);
    });

    it("gives a blocker with no unit an empty unit rather than guessing one", () => {
      const seeded = seedSimLabTargets(reportWith({
        decision: { verdict: "Hold", confidence: 40, rationale: "x", nextSteps: [] },
        numericalTests: {
          ...numericalTests,
          requirements: [{ ...numericalTests.requirements[0], unit: undefined }],
          diagnosis: { ...diagnosis, blocking: [diagnosis.blocking[0]] },
        },
      }));
      if (seeded.kind !== "seeded") throw new Error("expected targets");
      expect(seeded.targets[0].unit).toBe("");
    });

    it("says a missing cost figure was not measured instead of carrying a zero", () => {
      const seeded = seedSimLabTargets(reportWith({
        decision: { verdict: "No-go", confidence: 22, rationale: "x", nextSteps: [] },
        numericalTests,
        buildBudget: { currency: "USD", notes: ["No figures yet"] },
      }));
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      const budget = seeded.context.find((entry) => entry.kind === "cost" && /budget/i.test(entry.label));
      expect(budget?.measurement?.value).toBeNull();
      expect(budget?.measurement?.provenance).toMatch(/^not measured: /);
    });

    it("reports no context at all when the report carries no cost or prior-art fields", () => {
      const seeded = seedSimLabTargets(holdReport);
      if (seeded.kind !== "seeded") throw new Error("expected targets");
      expect(seeded.context).toEqual([]);
    });
  });

  /**
   * The cases above build reports inline, one aspect at a time. These drive a
   * stored report of the shape the pipeline writes, so the seed is exercised
   * end to end on realistic data rather than only on fragments.
   */
  describe("a stored analysis report", () => {
    it("seeds the run from the report's own blockers, cap and prior art", () => {
      const seeded = seedSimLabTargets(holdReportFixture);
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      expect(seeded.verdict).toBe("Hold");
      expect(seeded.targets.map((target) => ({ id: target.id, metric: target.metric, comparator: target.comparator, value: target.value, unit: target.unit }))).toEqual([
        { id: "blocker-1", metric: "Hold time at 2-8 C", comparator: ">=", value: 72, unit: "h" },
        { id: "blocker-2", metric: "Unit cost", comparator: "<=", value: 150, unit: "USD" },
        // The cap the route broke, not the roadmap's order-of-magnitude budget.
        { id: "cost-route", metric: "Build cost", comparator: "<=", value: 2000, unit: "USD" },
      ]);
      expect(seeded.targets[0].seededFrom).toContain("must hold 2-8 C for 72 hours");
    });

    it("carries the fixture's shortfalls as multiples, matching what quant-sim computes", () => {
      const seeded = seedSimLabTargets(holdReportFixture);
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      // 72 / 61 = 1.18 for the ">=" target, 160 / 150 = 1.07 for the "<=" one.
      // Recomputed here from the fixture's own numbers, so a shortfall stored
      // as a difference would not pass.
      const blocking = holdReportFixture.numericalTests!.diagnosis!.blocking;
      for (const blocker of seeded.blockers) {
        const source = blocking.find((entry) => entry.label === blocker.metric)!;
        const expected =
          source.op === ">=" ? source.target / source.bestCase : source.bestCase / source.target;
        expect(blocker.shortByMultiple).toBeCloseTo(expected, 2);
      }
      expect(seeded.blockers.map((blocker) => blocker.shortByMultiple)).toEqual([1.18, 1.07]);
    });

    it("carries the fixture's prior art as design constraints, worst overlap first", () => {
      const seeded = seedSimLabTargets(holdReportFixture);
      if (seeded.kind !== "seeded") throw new Error("expected targets");

      // Stored medium-then-high; seeded worst first.
      expect(seeded.designConstraints.map((entry) => [entry.source, entry.overlap])).toEqual([
        ["Passive vaccine carrier with phase-change liner", "high"],
        ["Solar direct-drive vaccine refrigerator", "medium"],
      ]);
    });

    it("keeps the fixture's route spend as the baseline, not as a second ceiling", () => {
      const seeded = seedSimLabTargets(holdReportFixture);
      if (seeded.kind !== "seeded") throw new Error("expected targets");
      expect(seeded.costBaseline).toMatchObject({ value: 3500, unit: "USD" });
      expect(seeded.targets.filter((target) => target.metric === "Build cost")).toHaveLength(1);
    });

    it("refuses the same report once its verdict reads Go", () => {
      const seeded = seedSimLabTargets({
        ...holdReportFixture,
        decision: { ...holdReportFixture.decision!, verdict: "Go" },
      });
      expect(seeded.kind).toBe("nothing-to-hunt");
      if (seeded.kind !== "nothing-to-hunt") throw new Error("expected nothing to hunt");
      // The prior art and the route cap still come back, so a reader sees them.
      expect(seeded.designConstraints).toHaveLength(2);
      expect(seeded.costBaseline).toMatchObject({ value: 3500 });
    });
  });
});
