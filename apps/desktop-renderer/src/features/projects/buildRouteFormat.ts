import { formatMarginNumber } from "./marginFormat";
import { formatSubsystemLabel } from "./redesignFormat";

export const UNGROUNDED_STEP_TEXT =
  "nothing measured in this run — this step rests on judgement alone.";

export const formatDesignChangeValue = (value: number | string): string =>
  typeof value === "number" ? formatMarginNumber(value) : String(value);

export const formatDesignChangeStage = (
  stage: ForgeBuildRouteDesignChange["stage"]
): string => (stage === "hardening" ? "hardening" : "repair");

export const formatDesignChangeLine = (
  change: ForgeBuildRouteDesignChange
): string => {
  const stageTag = change.subsystem
    ? `${formatDesignChangeStage(change.stage)} · ${formatSubsystemLabel(change.subsystem)}`
    : formatDesignChangeStage(change.stage);
  const whyPart = change.why?.trim() ? ` — ${change.why.trim()}` : "";
  return `[${stageTag}] ${change.label} (${change.variable}: ${formatDesignChangeValue(change.from)} -> ${formatDesignChangeValue(change.to)})${whyPart}`;
};

export const formatRouteVerdict = (
  verdict?: ForgeBuildRoute["verdict"],
  blockingConstraint?: string
): string | null => {
  if (!verdict) return null;
  if (verdict === "walkable") return "walkable";
  if (verdict === "walkable-with-gaps") return "walkable with gaps";
  const detail = blockingConstraint?.trim() ? ` — ${blockingConstraint.trim()}` : "";
  return `blocked${detail}`;
};

export const formatCostUsd = (
  usd: number | null | undefined,
  note?: string
): string => {
  const base =
    usd === null || usd === undefined || !Number.isFinite(usd)
      ? "not estimated"
      : `$${usd.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  return note?.trim() ? `${base} (${note.trim()})` : base;
};

export const formatTimeDays = (
  days: number | null | undefined,
  note?: string
): string => {
  const base =
    days === null || days === undefined || !Number.isFinite(days)
      ? "not estimated"
      : `${days} ${days === 1 ? "day" : "days"}`;
  return note?.trim() ? `${base} (${note.trim()})` : base;
};

export const formatStepEstimates = (
  step: Pick<ForgeBuildRouteStep, "costEstimate" | "timeEstimate">
): string => {
  const cost = formatCostUsd(step.costEstimate?.usd, step.costEstimate?.note);
  const time = formatTimeDays(step.timeEstimate?.days, step.timeEstimate?.note);
  return `cost: ${cost}; time: ${time}`;
};

export const formatStepGrounding = (
  step: Pick<ForgeBuildRouteStep, "grounding">
): string => {
  const grounding = Array.isArray(step.grounding) ? step.grounding : [];
  if (grounding.length === 0) {
    return UNGROUNDED_STEP_TEXT;
  }
  return grounding.map((item) => `${item.label} = ${item.value}`).join("; ");
};

const pushDesignAndBreaksLines = (lines: string[], route: ForgeBuildRoute) => {
  if (Array.isArray(route.designChanges)) {
    lines.push("Design to build:");
    if (route.designChanges.length === 0) {
      lines.push("  - Original winning candidate (no repair or hardening design changes applied).");
    } else {
      for (const change of route.designChanges) {
        lines.push(`  - ${formatDesignChangeLine(change)}`);
      }
    }
  }

  if (route.designNote?.trim()) {
    lines.push(`Design note: ${route.designNote.trim()}`);
  }

  if (Array.isArray(route.knownBreaks) && route.knownBreaks.length > 0) {
    lines.push("What still breaks:");
    for (const item of route.knownBreaks) {
      lines.push(`  - ${item}`);
    }
  }
};

export const formatBuildRouteTextLines = (route?: ForgeBuildRoute): string[] => {
  if (!route) return [];

  const lines: string[] = ["Build route"];

  if (route.candidateTitle) {
    lines.push(`Candidate: ${route.candidateTitle}`);
  }

  if (route.prediction) {
    lines.push(
      "Note: nobody has made or tested this, so every figure below is a computational prediction, not an observation."
    );
  }

  pushDesignAndBreaksLines(lines, route);

  if (route.error) {
    lines.push(`Status: no build route was produced (${route.error})`);
    return lines;
  }

  const verdictText = formatRouteVerdict(route.verdict, route.blockingConstraint);
  if (verdictText) {
    lines.push(`Verdict: ${verdictText}`);
  }

  lines.push(
    `Estimated totals: cost ${formatCostUsd(route.totalEstimatedCostUsd)}; time ${formatTimeDays(route.totalEstimatedTimeDays)}`
  );

  if (Array.isArray(route.constraintGaps) && route.constraintGaps.length > 0) {
    lines.push("Constraint gaps:");
    for (const gap of route.constraintGaps) {
      lines.push(`  - ${gap}`);
    }
  }

  const steps = Array.isArray(route.steps) ? route.steps : [];
  if (steps.length > 0) {
    lines.push("Steps:");
    for (const step of steps) {
      lines.push(`  ${step.order}. ${step.action}`);
      lines.push(`  - Done when: ${step.successCriterion}`);
      lines.push(`  - Grounded in: ${formatStepGrounding(step)}`);
      if (Array.isArray(step.assumptions) && step.assumptions.length > 0) {
        lines.push(`  - Assumes: ${step.assumptions.join("; ")}`);
      }
      lines.push(`  - Estimated: ${formatStepEstimates(step)}`);
    }
  }

  const unmeasured = Array.isArray(route.unmeasured) ? route.unmeasured : [];
  if (unmeasured.length > 0) {
    lines.push("Unmeasured (where the risk sits):");
    for (const item of unmeasured) {
      lines.push(`  - ${item}`);
    }
    lines.push("Treat each unmeasured item as work still to do, not as a detail.");
  }

  return lines;
};
