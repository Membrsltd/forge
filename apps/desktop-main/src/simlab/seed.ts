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

/** What the hunt has to respect without aiming at it. */
export type SimLabSeedContextKind = "cost" | "prior-art";

export type SimLabSeedContext = {
  kind: SimLabSeedContextKind;
  /** The budget line, margin or piece of prior art, named as the report names it. */
  label: string;
  /** What it says, in words a reader can check against the report. */
  detail: string;
  measurement: SimLabSeedFigure;
};

/** One blocking constraint, with how far the best case fell short of it. */
export type SimLabSeedBlocker = {
  /** The target this blocker seeded, or null when it had no finite threshold. */
  targetId: string | null;
  metric: string;
  /** The model's best case for this metric, or null when it reported none. */
  bestCase: number | null;
  /** How far that best case fell short, or null when the model reported none. */
  shortBy: number | null;
};

export type SimLabSeedResult =
  | {
      kind: "seeded";
      verdict: "Hold" | "No-go";
      /** One per blocking constraint that had a finite threshold. */
      targets: SimLabTarget[];
      blockers: SimLabSeedBlocker[];
      context: SimLabSeedContext[];
    }
  | {
      kind: "nothing-to-hunt";
      /** The verdict read from the report, or null when it had none. */
      verdict: SimLabSeedVerdict | null;
      /** Why there is nothing for a run to aim at. */
      reason: string;
      context: SimLabSeedContext[];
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
  if (route?.blockingConstraint) {
    context.push({
      kind: "cost",
      label: "Blocking constraint on the build route",
      detail: route.blockingConstraint,
      measurement: figure(
        "total estimated cost",
        route.totalEstimatedCostUsd,
        "USD",
        "report: build route",
        "the build route put no total cost on its steps"
      ),
    });
  }

  return context;
};

/** The prior art the report found: what ground is already taken. */
const priorArtContext = (report: ReportPayload): SimLabSeedContext[] => {
  const novelty = report.novelty;
  if (!novelty?.conflictsFound?.length) return [];
  return novelty.conflictsFound
    .map((conflict, order) => ({ conflict, order }))
    .sort((a, b) => OVERLAP_ORDER[a.conflict.overlapLevel] - OVERLAP_ORDER[b.conflict.overlapLevel] || a.order - b.order)
    .map(({ conflict }) => ({
      kind: "prior-art" as const,
      label: conflict.title,
      detail: `${conflict.overlapLevel} overlap: ${conflict.note}`,
      measurement: {
        name: "overlap",
        value: null,
        unit: "",
        // Overlap is a judgement in the novelty assessment, not a measurement,
        // and this is not a freedom-to-operate opinion.
        provenance: notMeasured(`the novelty assessment rated the overlap "${conflict.overlapLevel}", which is not a measurement`),
      },
    }));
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
  const context = [...costContext(report), ...priorArtContext(report)];
  const verdict = report.decision?.verdict ?? null;

  if (verdict === null) {
    return { kind: "nothing-to-hunt", verdict, reason: "The report records no verdict to seed a run from.", context };
  }
  if (verdict === "Go") {
    return {
      kind: "nothing-to-hunt",
      verdict,
      reason: "The verdict is Go: the analysis found nothing blocking to hunt for.",
      context,
    };
  }

  const tests = report.numericalTests;
  if (!tests?.diagnosis) {
    return {
      kind: "nothing-to-hunt",
      verdict,
      reason: "The report ran no numerical model, so there is no blocking constraint to aim at.",
      context,
    };
  }

  const blocking = tests.diagnosis.blocking ?? [];
  if (blocking.length === 0) {
    return {
      kind: "nothing-to-hunt",
      verdict,
      reason: "The numerical model found no blocking constraint, so there is nothing blocking to hunt for.",
      context,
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
        kind: "cost",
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
      shortBy: Number.isFinite(blocker.shortBy) ? blocker.shortBy : null,
    });
  });

  if (targets.length === 0) {
    return {
      kind: "nothing-to-hunt",
      verdict,
      reason: "The numerical model named blocking constraints but put no threshold on any of them, so there is nothing to aim at.",
      context: seededContext,
    };
  }

  return { kind: "seeded", verdict, targets, blockers, context: seededContext };
};
