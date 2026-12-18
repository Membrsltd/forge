import type { LabResults } from "../db.js";
import { realVariationLabs, stillOpenAfter, conditionRulingFor, type VariationLabs } from "./variation.js";
import {
  runRedesign,
  leverKeysFor,
  type BrokenFigure,
  type RedesignBaseline,
  type RedesignAttempt,
  type NoLever,
} from "./redesign.js";

/**
 * A chain of design changes, when no single change is enough.
 *
 * runRedesign changes one variable and keeps it if the design breaks under
 * fewer conditions. Often one change is not enough: a beam wants both a deeper
 * section and a shorter span, and neither alone clears every condition. This
 * chains them — each step one variable, applied on top of the last kept state,
 * each step re-measured by the same real labs, each step kept only if the
 * design survives more conditions than the step before it.
 *
 * It invents nothing. Every change comes from runRedesign's own levers, which
 * this module cannot add to; all it does is decide when to go round again and
 * when to stop.
 *
 * Four things stop it.
 *
 * A variable is moved at most once. Each lever is bounded so that a kept change
 * is one somebody could actually make, and applying the same one twice would
 * compound straight past that bound. A chain of three changes is three
 * different variables.
 *
 * The depth limit. A chain long enough to touch everything is not a redesign,
 * it is a different product, and nobody reading it would know which change
 * mattered.
 *
 * The wall-clock budget. Every step is a full re-measurement through the real
 * labs, and a step can dock. The budget is checked before each step, and a
 * chain that stops on it says so rather than presenting a partial search as a
 * finished one.
 *
 * Stalling. When a step keeps nothing, the chain is over. It reports what it
 * reached and what was still breaking, and does not dress up the last state as
 * a solution.
 */

export const DEFAULT_PATH_DEPTH = 3;
export const DEFAULT_PATH_BUDGET_MS = 5 * 60_000;

/** One kept step in the chain. */
export type PathStep = {
  /** 1 for the first change, 2 for the one applied on top of it, and so on. */
  order: number;
  lever: string;
  label: string;
  /** The part of the candidate this step moved, when known. */
  subsystem?: string;
  variable: string;
  from: number | string;
  to: number | string;
  /** Breaking conditions before this step and after it. */
  breaksBefore: number;
  breaksAfter: number;
  /** Figures that were breaking before this step and no longer are. */
  fixed: string[];
  /** The re-measurement this step was judged on. */
  report?: RedesignBaseline;
};

export type RedesignPathReport = {
  candidateId: string;
  candidateTitle: string;
  domain: LabResults["domain"];
  /** False when there was nothing to chain for, or no lever to chain with. */
  attempted: boolean;
  /** The kept steps, in the order they were applied. */
  steps: PathStep[];
  /** The proposal with every kept step applied. */
  revisedInputs?: Record<string, unknown>;
  /** Breaking conditions at the start and at the end of the chain. */
  breaksAtStart: number;
  breaksAtEnd: number;
  /** True when the chain reached a design that breaks under no condition. */
  saved: boolean;
  /** Figures still breaking when the chain stopped, and under what. */
  stillBreaking: BrokenFigure[];
  /** Why it stopped: it ran out of road, of depth, of time, or it succeeded. */
  /*
   * "stalled" means changes were tried and none survived more conditions.
   *
   * It is also what a run with no lever at all reports, which is a different
   * claim: nothing was tried. The honest value would be a sixth, "no-lever",
   * but this field is mirrored in db.ts and assigned in analysis-agents.ts,
   * and both are owned elsewhere. Until then the distinction is carried by
   * `attempted` (false), by `noLever`, and by describeRedesignPath, which says
   * no chain was attempted rather than that one stalled. A reader of the
   * field alone cannot tell the two apart.
   */
  stoppedBecause: "saved" | "stalled" | "depth" | "budget" | "cancelled";
  /** The changes tried at the step that stalled, so a reader can see what failed. */
  stalledAttempts?: RedesignAttempt[];
  noLever?: NoLever;
  error?: string;
};

/** Breaking conditions, by the labs' own ruling rather than the narrowed word. */
const breaksIn = (report: RedesignBaseline): number =>
  report.outcomes.filter((outcome) => conditionRulingFor(outcome) === "broke").length;

/**
 * Whether a chain may be called saved.
 *
 * Saved means every figure that broke at the start is now HELD by the labs'
 * own verdict, not merely absent from the broke list: a figure a step pushed
 * out of the simulated window leaves that list too, and calling that "through
 * every condition tried" is the same false claim `runRedesign` was making
 * about a single step.
 *
 * Exported and tested directly because it had exactly one call site and no
 * test: both mutations that gutted it -- dropping the open-figure check, and
 * reading it as "still breaking" instead of "not held" -- survived the whole
 * suite. The per-step keep rule does not cover it, because `originallyBroken`
 * is captured once while each step is judged only against the state before it:
 * a figure repaired by step one is not in step two's broken set, so step two
 * can silence it and still be kept.
 */
export const chainSaved = (after: RedesignBaseline, originallyBroken: Iterable<string>): boolean =>
  after.broke.length === 0 && stillOpenAfter(after, originallyBroken).length === 0;

const availableLeverKeysFor = (
  domain: LabResults["domain"],
  baseline: RedesignBaseline,
  inputs: Record<string, unknown>
): string[] => {
  const keys: string[] = [];
  const seen = new Set<string>();
  const addKeys = (subsystem?: string) => {
    for (const key of leverKeysFor(domain, subsystem, inputs)) {
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
    }
  };

  if (baseline.broke.length > 0) {
    for (const entry of baseline.broke) {
      addKeys(entry.subsystem);
    }
    return keys;
  }

  const outcomeSubsystems = new Set<string>();
  for (const outcome of baseline.outcomes) {
    if (typeof outcome.subsystem === "string" && outcome.subsystem.trim().length > 0) {
      outcomeSubsystems.add(outcome.subsystem.trim());
    }
  }
  if (outcomeSubsystems.size > 0) {
    for (const sub of outcomeSubsystems) {
      addKeys(sub);
    }
    return keys;
  }

  return leverKeysFor(domain, undefined, inputs);
};

export const runRedesignPath = async (args: {
  candidate: { id: string; title: string; domain?: LabResults["domain"]; smiles?: string };
  /** The proposal the candidate was measured from. */
  inputs: Record<string, unknown>;
  /** The variation run that found the breaks. */
  baseline: RedesignBaseline;
  labs?: VariationLabs;
  materialAlternatives?: string[];
  /** How many changes may be chained. */
  maxDepth?: number;
  /** Wall-clock budget for the whole chain, checked before each step. */
  budgetMs?: number;
  /** Clock used to measure the budget. Defaults to Date.now. */
  now?: () => number;
  pythonPath?: string;
  signal?: AbortSignal;
}): Promise<RedesignPathReport> => {
  const domain = args.candidate.domain;
  const labs = args.labs ?? realVariationLabs;
  const now = args.now ?? Date.now;
  const startedAt = now();
  const budgetMs = args.budgetMs ?? DEFAULT_PATH_BUDGET_MS;
  const maxDepth = Math.max(1, args.maxDepth ?? DEFAULT_PATH_DEPTH);

  const base: RedesignPathReport = {
    candidateId: args.candidate.id,
    candidateTitle: args.candidate.title,
    domain,
    attempted: false,
    steps: [],
    breaksAtStart: breaksIn(args.baseline),
    breaksAtEnd: breaksIn(args.baseline),
    saved: false,
    stillBreaking: args.baseline.broke,
    stoppedBecause: "stalled",
  };

  // No levers at all for any broken part (or for the domain when unattributed):
  // say which part or domain and why, the same refusal runRedesign gives,
  // before checking broke.length === 0 so a break-less baseline on a
  // lever-less domain reports the same refusal as before.
  const initialLeverKeys = availableLeverKeysFor(domain, args.baseline, args.inputs);
  if (initialLeverKeys.length === 0) {
    const probe = await runRedesign({ candidate: args.candidate, inputs: args.inputs, baseline: args.baseline, labs });
    return { ...base, noLever: probe.noLever, stoppedBecause: "stalled" };
  }

  if (args.baseline.broke.length === 0) return base;

  const report: RedesignPathReport = { ...base, attempted: true };
  /** The figures the chain exists to close, by label, from before step one. */
  const originallyBroken = args.baseline.broke.map((entry) => entry.label);
  let inputs = args.inputs;
  let current = args.baseline;
  const used: string[] = [];
  const usedSet = new Set<string>();

  for (let depth = 0; depth < maxDepth; depth += 1) {
    if (args.signal?.aborted) {
      report.stoppedBecause = "cancelled";
      break;
    }
    /*
     * Checked before the step, not during it. A re-measurement cannot be
     * interrupted part way — a dock either runs or it does not — so a chain
     * overshoots by at most the length of the step in flight, and the elapsed
     * time it reports is the real one rather than the budget it aimed at.
     */
    if (now() - startedAt >= budgetMs) {
      report.stoppedBecause = "budget";
      break;
    }

    const currentLeverKeys = availableLeverKeysFor(domain, current, args.inputs);
    if (currentLeverKeys.length === 0) {
      const probe = await runRedesign({
        candidate: args.candidate,
        inputs,
        baseline: current,
        labs,
        excludeLevers: used,
        pythonPath: args.pythonPath,
        signal: args.signal,
      });
      report.noLever = probe.noLever;
      report.stoppedBecause = "stalled";
      break;
    }

    // Every lever for the remaining broken parts is already spent: there is
    // nothing left that would not breach its own bound.
    const remaining = currentLeverKeys.filter((key) => !usedSet.has(key));
    if (remaining.length === 0) {
      report.stoppedBecause = "stalled";
      break;
    }

    const step = await runRedesign({
      candidate: args.candidate,
      inputs,
      baseline: current,
      labs,
      materialAlternatives: args.materialAlternatives,
      excludeLevers: used,
      pythonPath: args.pythonPath,
      signal: args.signal,
    });

    if (!step.kept) {
      // Nothing improved on this state, so the chain is over. What was tried is
      // kept in the report, because "no chain survived" is only honest if a
      // reader can see what was attempted.
      report.stoppedBecause = "stalled";
      report.stalledAttempts = step.attempts;
      if (step.noLever) report.noLever = step.noLever;
      break;
    }

    const kept = step.kept;
    const after = kept.report!;
    used.push(kept.lever);
    usedSet.add(kept.lever);
    inputs = step.revisedInputs!;
    current = after;
    report.steps.push({
      order: report.steps.length + 1,
      lever: kept.lever,
      label: kept.label,
      ...(kept.subsystem ? { subsystem: kept.subsystem } : {}),
      variable: kept.variable,
      from: kept.from,
      to: kept.to,
      breaksBefore: kept.breaksBefore,
      breaksAfter: kept.breaksAfter,
      fixed: kept.fixed,
      report: after,
    });
    report.revisedInputs = inputs;
    report.breaksAtEnd = breaksIn(after);
    report.stillBreaking = after.broke;

    /*
     * Saved means every figure that broke is now held by the labs' own
     * verdict, not merely absent from the broke list: a figure the chain
     * pushed out of the simulated window leaves that list too, and calling
     * that "through every condition tried" was the same false claim
     * runRedesign was making about a single step.
     */
    const openAfter = stillOpenAfter(after, originallyBroken);
    if (chainSaved(after, originallyBroken)) {
      report.saved = true;
      report.stoppedBecause = "saved";
      break;
    }
    if (after.broke.length === 0 && openAfter.length > 0) {
      report.stoppedBecause = "stalled";
      report.noLever = {
        domain: String(domain ?? "unknown"),
        why: `The chain stopped with no verdict at all on ${openAfter.join(", ")}, which broke at the start, so nothing here shows it was repaired.`,
      };
      break;
    }
    // Round again from here. The next step is judged against this state, not
    // against the original, so each step has to earn its place.
    if (depth + 1 >= maxDepth) report.stoppedBecause = "depth";
  }

  return report;
};

/** The chain, in plain words, for the analysis message. */
export const describeRedesignPath = (report: RedesignPathReport): string => {
  if (report.noLever && report.steps.length === 0) {
    return `No chain of changes was attempted for "${report.candidateTitle}": ${report.noLever.why}`;
  }
  if (!report.attempted) {
    return `No chain of changes was needed for "${report.candidateTitle}": nothing broke under the conditions tried.`;
  }

  const lines: string[] = [];
  lines.push(
    `Chained redesign for "${report.candidateTitle}" — one variable per step, each step measured again by the same tools and kept only if it breaks under fewer conditions than the step before:`
  );
  for (const step of report.steps) {
    lines.push(
      `  Step ${step.order}: ${step.label} (${step.variable} ${step.from} → ${step.to})${step.subsystem ? ` [${step.subsystem}]` : ""} — breaking conditions ${step.breaksBefore} → ${step.breaksAfter}${
        step.fixed.length > 0 ? `, fixing ${step.fixed.join(", ")}` : ""
      }.`
    );
  }

  if (report.steps.length === 0) {
    lines.push(`  No step survived more conditions than the original, so the chain never started.`);
  }

  if (report.saved) {
    lines.push(
      `${report.steps.length} change${report.steps.length === 1 ? "" : "s"} together bring it through every condition tried, from ${report.breaksAtStart} breaking to none. That is a computational prediction from the same tools, not a tested build, and it is ${report.steps.length} changes rather than one, so the design it describes is further from the original than the figures alone suggest.`
    );
  } else {
    const why =
      report.stoppedBecause === "budget"
        ? "the chain ran out of its time budget"
        : report.stoppedBecause === "depth"
          ? "the chain reached its depth limit"
          : report.stoppedBecause === "cancelled"
            ? "the run was cancelled"
            : report.noLever
              ? /*
                 * Two different reasons used to print as one. A chain that ran
                 * out of levers has none left to try; a chain that ended with a
                 * figure unjudged had levers and used them, and nothing is
                 * breaking at the end -- so "no further controllable lever
                 * exists" would be false, said beside a break count of zero.
                 */
                report.breaksAtEnd === 0 && report.stillBreaking.length === 0
                ? report.noLever.why
                : `no further controllable lever exists (${report.noLever.why})`
              : "no further single change improved on the state it reached";
    lines.push(
      `It was not saved: ${why}. Breaking conditions went from ${report.breaksAtStart} to ${report.breaksAtEnd}${
        report.stillBreaking.length > 0 ? `, and ${report.stillBreaking.map((entry) => entry.label).join(", ")} ${report.stillBreaking.length === 1 ? "is" : "are"} still breaking` : ""
      }. Fixing the rest needs something this software cannot try: a different mechanism, a different material, or a change to a variable the labs do not take as an input.`
    );
  }
  lines.push(
    `Each variable is moved at most once, because every lever is bounded and applying one twice would compound past the bound that makes a change realistic.`
  );
  return lines.join("\n");
};
