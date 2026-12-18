// Seeding a Simulator Lab run from a finished analysis.
//
// A Hold or No-go verdict is not a dead end and not a blank page: the
// numerical model has already said, per target, how far the best case falls
// short once every uncertain quantity is pinned to the favourable end of its
// own stated range. Those blocking constraints are exactly what a hunt should
// aim at, so the run is seeded from them rather than from whatever the model
// is asked to invent at the start.
//
// Two things ride alongside the targets without becoming targets. The cost
// blockers say what the hunt may spend, and the prior art says what ground is
// already taken: a change that meets every number and reads on a published
// claim has not solved the problem. Both are carried as context.
//
// No number here is invented. A blocker whose threshold the model could not
// put a finite figure on does not become a target with a made-up value; it is
// carried as context whose figure is missing and says why, in the same
// "not measured: <reason>" form the measurement contract uses. A blocker with
// no unit gets an empty unit rather than a guessed one.
//
// Pure: it reads the saved report and returns a value. No database, no
// network, no model call.

import type { NumericalTests, ReportPayload } from "../db.js";
import type { SimLabNotMeasured, SimLabTarget, SimLabTool } from "./types.js";

/** The verdict a run can be seeded from. */
export type SimLabSeedVerdict = "Go" | "Hold" | "No-go";

/**
 * Where a context figure came from. Either a lab measured it, or it was read
 * from a section of the saved report, or there was no figure to read and this
 * says why. As with a measurement, a figure is present only when its
 * provenance names where it came from.
 */
export type SimLabSeedFigureProvenance = SimLabTool | `report: ${string}`;

/**
 * A figure carried as context. A present figure names its source; a missing
 * one is null and says why, so nothing downstream can mistake an absent cost
 * for a zero one.
 */
export type SimLabSeedFigure =
  | { name: string; value: number; unit: string; provenance: SimLabSeedFigureProvenance }
  | { name: string; value: null; unit: string; provenance: SimLabNotMeasured };

/**
 * What the hunt has to respect without aiming at it.
 *
 * Only a money finding is a cost finding. labs/constraints.ts prefixes a
 * route's blocking constraint with the kind of constraint that broke
 * ("money: ...", "equipment: ..."), and a wet lab the idea does not have is
 * not a cost problem however much the route costs. A gap is not a blocker
 * either: the evaluator records gaps at severity "gap" and still calls the
 * route walkable. Keeping these apart is what lets a cost filter downstream
 * pick out the cost picture and nothing else.
 */
export type SimLabSeedContextKind =
  /** A money figure: a cap, a margin, or a cost-blocked route's spend. */
  | "cost"
  /** The route was blocked, but not on money. */
  | "route-blocker"
  /** The route is walkable; something about it could not be verified. */
  | "route-gap"
  /** The model named a blocker and put no threshold on it. */
  | "unmeasurable-blocker";

export type SimLabSeedContext = {
  kind: SimLabSeedContextKind;
  /** The budget line, margin or route finding, named as the report names it. */
  label: string;
  /** What it says, in words a reader can check against the report. */
  detail: string;
  /**
   * The figure, where there is one to carry. Absent on a finding that is not
   * about a number: a route blocked on equipment has a spend, but quoting it
   * would dress a non-cost blocker as a cost one.
   */
  measurement?: SimLabSeedFigure;
};

/**
 * Ground already taken. A piece of prior art is not a target: overlap has no
 * numeric threshold, and "must not read on this claim" is not something a
 * target can say. It is a constraint the hunt routes around, with the overlap
 * level as a field a screening step can key on rather than prose it would have
 * to parse. This is the novelty assessment's own rating, not a patentability
 * or freedom-to-operate opinion.
 */
export type SimLabSeedDesignConstraint = {
  /** The conflicting work, titled as the report titles it. */
  source: string;
  overlap: "low" | "medium" | "high";
  /** What the novelty assessment said about the conflict. */
  detail: string;
  /** What a change must not read on, in words an attempt can be judged against. */
  routeAround: string;
};

/** One blocking constraint, with how far the best case fell short of it. */
export type SimLabSeedBlocker = {
  /** The target this blocker seeded, or null when it had no finite threshold. */
  targetId: string | null;
  metric: string;
  /** The model's best case for this metric, or null when it reported none. */
  bestCase: number | null;
  /**
   * What kind of shortfall the model reported. "unreachable" is a mechanism
   * failure: the best case is on the wrong side of zero, so no amount of
   * scaling reaches the target, and the model reports an infinite multiple.
   * "not-computable" is a multiple that would mean nothing (a zero target, a
   * non-finite best case). Both leave shortByMultiple null, and they want
   * opposite treatment, so they are told apart here.
   */
  shortfallKind: "multiple" | "unreachable" | "not-computable";
  /**
   * How many times short the best case is, as the numerical model computes it:
   * best/target for a "<=" target, target/best for a ">=" one, where 1 is
   * exactly on target. A multiple, not a difference — it is not a distance in
   * the target's unit and must not be read as one. Null when the model
   * reported no finite multiple, which includes a mechanism failure, where it
   * reports an infinite one.
   */
  shortByMultiple: number | null;
};

export type SimLabSeedResult =
  | {
      kind: "seeded";
      verdict: "Hold" | "No-go";
      /** One per blocking constraint that had a finite threshold. */
      targets: SimLabTarget[];
      blockers: SimLabSeedBlocker[];
      context: SimLabSeedContext[];
      designConstraints: SimLabSeedDesignConstraint[];
      /**
       * What the build route's steps were estimated to cost, in the route's own
       * currency: the figure an attempt's cost band is measured from. Never a
       * second ceiling, and never converted into the budget's currency — there
       * is no rate here that would not be invented. Null when no route priced
       * its steps.
       */
      costBaseline: SimLabSeedFigure | null;
    }
  | {
      kind: "nothing-to-hunt";
      /** The verdict read from the report, or null when it had none. */
      verdict: SimLabSeedVerdict | null;
      /** Why there is nothing for a run to aim at. */
      reason: string;
      context: SimLabSeedContext[];
      designConstraints: SimLabSeedDesignConstraint[];
      costBaseline: SimLabSeedFigure | null;
    };

/** Worst overlap first, and otherwise the order the report listed them in. */
const OVERLAP_ORDER = { high: 0, medium: 1, low: 2 } as const;

const notMeasured = (reason: string): SimLabNotMeasured => `not measured: ${reason}` as SimLabNotMeasured;

/** A figure the report states, or a missing one that says why it is missing. */
const figure = (
  name: string,
  value: number | undefined | null,
  unit: string,
  provenance: SimLabSeedFigureProvenance,
  missingReason: string
): SimLabSeedFigure =>
  typeof value === "number" && Number.isFinite(value)
    ? { name, value, unit, provenance }
    : { name, value: null, unit, provenance: notMeasured(missingReason) };

/**
 * What kind of shortfall the model reported, read from the figures that
 * survive being stored.
 *
 * quant-sim reports an infinite multiple for a mechanism failure, but a report
 * is saved with JSON.stringify (db.ts), and JSON has no way to write Infinity:
 * it is written as null. So by the time the lab sees a report — the only form
 * it ever sees — an infinite multiple and an uncomputable one look identical
 * in shortBy, and the two want opposite treatment. The target and the best
 * case do survive, so the judgement is made from those, by quant-sim's own
 * rule: a best case on the wrong side of zero against a positive ">=" target
 * never gets there by scaling.
 */
const shortfallKindOf = (blocker: {
  target: number;
  op: ">=" | "<=";
  bestCase: number;
  shortBy: number;
}): "multiple" | "unreachable" | "not-computable" => {
  if (Number.isFinite(blocker.shortBy)) return "multiple";
  // Still true in memory, before the report is stored.
  if (blocker.shortBy === Number.POSITIVE_INFINITY) return "unreachable";
  if (!Number.isFinite(blocker.bestCase) || blocker.target === 0) return "not-computable";
  if (blocker.op === ">=" && blocker.target > 0 && blocker.bestCase <= 0) return "unreachable";
  return "not-computable";
};

/** The unit the numerical model used for a requirement, or "" when it gave none. */
const unitFor = (tests: NumericalTests, label: string): string =>
  tests.requirements.find((requirement) => requirement.label === label)?.unit ?? "";

/** Where a blocking constraint's threshold came from, in words a reader can check. */
const provenanceFor = (tests: NumericalTests, label: string): string => {
  const requirement = tests.requirements.find((item) => item.label === label);
  const head = `the numerical model's blocking constraint "${label}"`;
  if (requirement?.targetStated && requirement.source) {
    return `${head}; target stated in the idea: "${requirement.source}"`;
  }
  if (requirement?.targetStated) {
    return `${head}; target stated in the idea`;
  }
  return `${head}; target assumed by the app, not stated in the idea`;
};

/** The cost blockers the report carries: what the hunt may spend. */
const costContext = (report: ReportPayload): SimLabSeedContext[] => {
  const context: SimLabSeedContext[] = [];

  const budget = report.buildBudget;
  if (budget) {
    const currency = budget.currency ?? "";
    // The ceiling is what a change has to fit under, so the highest figure the
    // report states is the one carried; "high" is that figure when it has one.
    const ceiling = budget.high ?? budget.medium ?? budget.low;
    context.push({
      kind: "cost",
      label: "Stated build budget",
      detail: [
        [budget.low, budget.high].every((value) => typeof value === "number")
          ? `${budget.low}-${budget.high} ${currency}`.trim()
          : "no range stated",
        ...(budget.notes ?? []),
      ].join("; "),
      measurement: figure(
        "build budget ceiling",
        ceiling,
        currency,
        "report: build budget",
        "the report's build budget states no figure"
      ),
    });
  }

  const economics = report.labResults?.unitEconomics;
  if (economics && economics.verdict !== "healthy") {
    context.push({
      kind: "cost",
      label: "Gross margin",
      detail: `Unit economics read as ${economics.verdict}`,
      measurement: figure(
        "gross margin",
        economics.grossMarginPct,
        "%",
        "unitEconomics",
        "the unit economics lab reported no gross margin"
      ),
    });
  }

  const route = report.labResults?.explorer?.buildRoute;
  const gaps = route?.constraintGaps ?? [];
  // A priced route is not a blocked one: the price is the sum of its steps'
  // own estimates, so every walkable route has one. The figure is carried as
  // the cost baseline instead.
  const blocked = Boolean(route?.blockingConstraint) || route?.verdict === "blocked";
  if (route && blocked) {
    // constraints.ts joins one violation per kind with "; ", in step order, so
    // a route blocked on equipment and money reads "equipment: ...; money: ...".
    // Money is a cost finding wherever it sits in that list: the same two
    // broken constraints must not classify differently because one step came
    // first. A finding with no prefix at all — a route that produced no steps,
    // or one that failed — is not a cost finding.
    const onMoney = /(?:^|;\s*)money:/.test(route.blockingConstraint ?? "");
    context.push({
      kind: onMoney ? "cost" : "route-blocker",
      label: "Blocking constraint on the build route",
      detail: route.blockingConstraint ?? `Build route verdict: ${route.verdict ?? "unknown"}`,
      // The spend belongs to a cost finding. On any other blocker it would
      // read as the thing that broke; it is still carried as the baseline.
      ...(onMoney
        ? {
            measurement: figure(
              "total estimated cost",
              route.totalEstimatedCostUsd,
              "USD",
              "report: build route",
              "the build route put no total cost on its steps"
            ),
          }
        : {}),
    });
  }
  if (route && gaps.length > 0) {
    // Something the route could not check. Not a blocker — the evaluator
    // records these at severity "gap" — and reported whether or not the route
    // was also blocked: a money block with an unstated timeline is the
    // ordinary case, and dropping its gaps would lose real findings.
    context.push({
      kind: "route-gap",
      label: "Unverified steps on the build route",
      detail: gaps.join("; "),
    });
  }

  return context;
};

/** The prior art the report found, worst overlap first: what ground is taken. */
const designConstraintsOf = (report: ReportPayload): SimLabSeedDesignConstraint[] => {
  const novelty = report.novelty;
  if (!novelty?.conflictsFound?.length) return [];
  return novelty.conflictsFound
    .map((conflict, order) => ({ conflict, order }))
    .sort((a, b) => OVERLAP_ORDER[a.conflict.overlapLevel] - OVERLAP_ORDER[b.conflict.overlapLevel] || a.order - b.order)
    .map(({ conflict }) => ({
      source: conflict.title,
      overlap: conflict.overlapLevel,
      detail: `${conflict.overlapLevel} overlap: ${conflict.note}`,
      routeAround: `Must not read on "${conflict.title}": ${conflict.note}`,
    }));
};

/**
 * The money cap the build route was judged against, as a target the run aims
 * at. This is the cap a cost-blocked route actually broke, which is the figure
 * the hunt has to come back under. maxUsd was converted where the cap was
 * parsed (labs/constraints.ts), so reading it invents no rate.
 */
const routeMoneyTarget = (report: ReportPayload): SimLabTarget | null => {
  const money = report.labResults?.explorer?.buildRoute?.constraints?.money;
  if (!money || money.status !== "stated" || !Number.isFinite(money.maxUsd)) return null;
  // parseConstraints keeps the lowest cap but collects every money statement
  // the idea made, and the first is not necessarily the one this cap came
  // from. Quoting it anyway would point a reader at "$5,000" for an $800 cap,
  // so the words are quoted only when there is exactly one and no doubt which
  // they are.
  const sources = money.sources ?? [];
  const quoted = sources.length === 1 ? sources[0] : undefined;
  return {
    id: "cost-route",
    metric: "Build cost",
    comparator: "<=",
    value: money.maxUsd,
    unit: "USD",
    seededFrom: quoted
      ? `the build route's stated money cap, read from "${quoted}"`
      : "the build route's stated money cap",
  };
};

/**
 * The stated build budget ceiling as a target the run aims at, so the cost of
 * a change is measured the way every other target is measured. Only a figure
 * the report states becomes one; a budget with no figure does not, and a
 * currency the report omits leaves the unit empty rather than guessing one.
 *
 * Used only when the route states no cap of its own. The roadmap writes this
 * budget as an order-of-magnitude estimate (high = base * 4), so preferring it
 * over a real cap would hand the run a ceiling it already sits under.
 */
const budgetTarget = (report: ReportPayload): SimLabTarget | null => {
  const budget = report.buildBudget;
  if (!budget) return null;
  const ceiling = budget.high ?? budget.medium ?? budget.low;
  if (typeof ceiling !== "number" || !Number.isFinite(ceiling)) return null;
  return {
    id: "cost-budget",
    metric: "Build cost",
    comparator: "<=",
    value: ceiling,
    unit: budget.currency ?? "",
    seededFrom: "the report's stated build budget ceiling",
  };
};

/** The build route's priced total: the baseline a cost band is measured from. */
const costBaselineOf = (report: ReportPayload): SimLabSeedFigure | null => {
  const total = report.labResults?.explorer?.buildRoute?.totalEstimatedCostUsd;
  if (typeof total !== "number" || !Number.isFinite(total)) return null;
  return { name: "build route estimated cost", value: total, unit: "USD", provenance: "report: build route" };
};

/**
 * Turns a finished analysis into the targets a Simulator Lab run is seeded
 * with: one per blocking constraint the numerical model found, with the cost
 * blockers and prior art carried alongside as context.
 *
 * A Go verdict, a verdict with no blocking constraint, a report with no
 * numerical model and a report with no verdict all return "nothing-to-hunt"
 * with the reason, so a caller never starts a run with nothing to aim at.
 */
export const seedSimLabTargets = (report: ReportPayload): SimLabSeedResult => {
  const context = costContext(report);
  const designConstraints = designConstraintsOf(report);
  const costBaseline = costBaselineOf(report);
  const verdict = report.decision?.verdict ?? null;
  const refused = { context, designConstraints, costBaseline };

  if (verdict === null) {
    return {
      kind: "nothing-to-hunt",
      verdict,
      reason: "The report records no verdict to seed a run from.",
      ...refused,
    };
  }
  if (verdict === "Go") {
    return {
      kind: "nothing-to-hunt",
      verdict,
      reason: "The verdict is Go, so there is no lab to open.",
      ...refused,
    };
  }

  const tests = report.numericalTests;
  if (!tests) {
    return {
      kind: "nothing-to-hunt",
      verdict,
      reason: "The report ran no numerical model, so there is no blocking constraint to aim at.",
      ...refused,
    };
  }
  if (!tests.diagnosis) {
    // The model predates the diagnosis step, so it ran without one. Saying it
    // never ran would be false.
    return {
      kind: "nothing-to-hunt",
      verdict,
      reason: "The numerical model ran but produced no diagnosis, so there is no blocking constraint to aim at.",
      ...refused,
    };
  }

  /*
   * The model only fills diagnosis.blocking when a requirement is out of
   * reach. A Hold is usually the other case — "reachable", but met in few or
   * none of the trials as things stand — and that is exactly what this lab is
   * for. Keying only off diagnosis.blocking meant the lab refused to open on
   * its main case, so a requirement the trials did not all meet counts as
   * blocking too, with its own stated threshold and nothing invented.
   */
  const unmetRequirements = tests.requirements
    .filter((requirement) => Number.isFinite(requirement.target) && (requirement.passRate ?? 100) < 100)
    .map((requirement) => {
      // The model's own percentiles, not a new estimate: for a "<=" target the
      // best the trials managed is the low end, for ">=" the high end.
      const bestCase = requirement.op === "<=" ? requirement.p5 : requirement.p95;
      const shortBy =
        Number.isFinite(bestCase) && requirement.target !== 0
          ? Math.abs(bestCase / requirement.target)
          : Number.NaN;
      return {
        label: requirement.label,
        op: requirement.op,
        target: requirement.target,
        bestCase,
        shortBy,
      };
    });

  const declaredBlocking = tests.diagnosis.blocking ?? [];
  const blocking = declaredBlocking.length > 0 ? declaredBlocking : unmetRequirements;
  if (blocking.length === 0) {
    return {
      kind: "nothing-to-hunt",
      verdict,
      reason:
        "Every requirement the numerical model checked was met in all of its trials, so there is nothing blocking to hunt for.",
      ...refused,
    };
  }

  const targets: SimLabTarget[] = [];
  const blockers: SimLabSeedBlocker[] = [];
  const seededContext = [...context];

  blocking.forEach((blocker, index) => {
    const unit = unitFor(tests, blocker.label);
    const hasThreshold = Number.isFinite(blocker.target);
    const targetId = hasThreshold ? `blocker-${index + 1}` : null;

    if (hasThreshold) {
      targets.push({
        id: `blocker-${index + 1}`,
        metric: blocker.label,
        comparator: blocker.op,
        value: blocker.target,
        unit,
        seededFrom: provenanceFor(tests, blocker.label),
      });
    } else {
      // No finite threshold to aim at. Carried so the blocker is not lost,
      // with no number put in its place.
      seededContext.push({
        kind: "unmeasurable-blocker",
        label: blocker.label,
        detail: `Reported as blocking by the numerical model, with no threshold to aim at: ${provenanceFor(tests, blocker.label)}`,
        measurement: {
          name: blocker.label,
          value: null,
          unit,
          provenance: notMeasured("the numerical model reported no finite threshold for this blocker"),
        },
      });
    }

    blockers.push({
      targetId,
      metric: blocker.label,
      bestCase: Number.isFinite(blocker.bestCase) ? blocker.bestCase : null,
      shortfallKind: shortfallKindOf(blocker),
      shortByMultiple: Number.isFinite(blocker.shortBy) ? blocker.shortBy : null,
    });
  });

  if (targets.length === 0) {
    return {
      kind: "nothing-to-hunt",
      verdict,
      reason: "The numerical model named blocking constraints but put no threshold on any of them, so there is nothing to aim at.",
      context: seededContext,
      designConstraints,
      costBaseline,
    };
  }

  // One cost ceiling, not two: the route's own cap when it has one, and the
  // report's build budget only when it does not.
  const cost = routeMoneyTarget(report) ?? budgetTarget(report);
  return {
    kind: "seeded",
    verdict,
    // The cost ceiling is a target like any other, so the run loop measures a
    // change's cost with the same machinery and the cost-climbing stop reason
    // has a figure to climb against.
    targets: cost ? [...targets, cost] : targets,
    blockers,
    context: seededContext,
    designConstraints,
    costBaseline,
  };
};
