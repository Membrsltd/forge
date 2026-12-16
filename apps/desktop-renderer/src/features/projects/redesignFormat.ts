const NOT_RUN_STOP_REASON_RE = /^not[-_\s]?run$/i;

export const formatStopReason = (reason: string): string => {
  const trimmed = reason.trim();
  if (!trimmed) return "no stop reason recorded";
  switch (trimmed.toLowerCase()) {
    case "max-steps":
    case "depth":
      return "reached the 3-step limit";
    case "budget":
      return "reached the time budget";
    case "no-improvement":
    case "no-further-improvement":
    case "stalled":
      return "no further single change lowered breaks without regressions";
    case "aborted":
    case "cancelled":
      return "stopped early (cancelled)";
    case "no-lever":
      return "no usable design lever remained";
    case "not-run":
      return "path search was not run";
    case "survived-all":
    case "saved":
      return "survived every tested condition";
    default:
      return trimmed;
  }
};

export const isExplicitlyNotRun = (path: ForgeRedesignPath): boolean =>
  NOT_RUN_STOP_REASON_RE.test(path.stoppedBecause.trim());

export const isPathNotRun = (path: ForgeRedesignPath): boolean =>
  path.steps.length === 0 || isExplicitlyNotRun(path);

/**
 * The figures still breaking when the chain stopped, as plain labels.
 *
 * One helper rather than field access at each call site, because the producer
 * stores objects carrying the conditions as well as the label, and every place
 * that wants a readable list wants the same reduction.
 */
export const pathStillBreaking = (path: ForgeRedesignPath): string[] =>
  (path.stillBreaking ?? []).map((entry) => entry.label);

export const isPathFullySurvived = (path: ForgeRedesignPath): boolean =>
  !isPathNotRun(path) && path.saved === true && pathStillBreaking(path).length === 0;

export const hasValidKeptAttempt = (redesign: ForgeRedesignReport): boolean =>
  Boolean(
    redesign.kept &&
      redesign.attempts.some(
        (attempt) => attempt.verdict === "kept" && attempt.lever === redesign.kept?.lever
      )
  );

export const extractJobExplorer = (
  report: { payload?: { labResults?: { explorer?: ForgeExplorerReport } } } | null | undefined
): ForgeExplorerReport | undefined => report?.payload?.labResults?.explorer;

export type VariationBreakEntry = {
  label: string;
  underConditions: string[];
  subsystem?: string;
};

export type SubsystemVariationGroup = {
  subsystem: string;
  label: string;
  outcomes: ForgeVariationOutcome[];
  broke: VariationBreakEntry[];
  survived: string[];
};

export type SubsystemBreakGroup = {
  subsystem: string;
  label: string;
  items: VariationBreakEntry[];
};

export type SubsystemRedesignGroup = {
  subsystem: string;
  label: string;
  attempts: ForgeRedesignAttempt[];
};

export type SecondaryDisciplineStatus = {
  domain: string;
  candidateId?: string;
  candidateTitle?: string;
  status: "stressed" | "skipped-for-time" | "never-stressed";
  detail: string;
  survival?: ForgeSecondarySurvival;
};

const SUBSYSTEM_LABELS: Record<string, string> = {
  beam: "Structure (beam)",
  column: "Structure (column)",
  conduction: "Thermal (heat conduction)",
  circuit: "Circuit",
  unitEconomics: "Unit economics",
  "unit-economics": "Unit economics",
  economics: "Unit economics",
  business: "Unit economics",
  docking: "Compound (docking)",
  drug: "Compound (docking)",
  compound: "Compound (docking)",
  engineering: "Structure",
  structure: "Structure",
  general: "General",
};

export const formatSubsystemLabel = (subsystem: string): string => {
  const trimmed = subsystem.trim();
  if (!trimmed) return "General";
  if (SUBSYSTEM_LABELS[trimmed]) return SUBSYSTEM_LABELS[trimmed];
  const spaced = trimmed.replace(/[_-]+/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
};

export const inferSubsystemFromVariable = (variable: string): string | undefined => {
  const lower = variable.trim().toLowerCase();
  if (!lower) return undefined;
  if (lower.startsWith("beam.") || lower === "material") return "beam";
  if (lower.startsWith("column.")) return "column";
  if (lower.startsWith("conduction.") || lower.startsWith("heat.") || lower.startsWith("thermal.")) {
    return "conduction";
  }
  if (
    lower.startsWith("netlist.") ||
    lower.startsWith("circuit.") ||
    lower.startsWith("resistor.") ||
    lower.startsWith("supply.")
  ) {
    return "circuit";
  }
  if (lower.startsWith("uniteconomics.") || lower.startsWith("economics.")) return "unitEconomics";
  if (lower.startsWith("docking.") || lower === "smiles") return "docking";
  return undefined;
};

export const resolveRepairSubsystem = (
  variable: string,
  fixed: string[],
  breaks?: VariationBreakEntry[]
): string | undefined => {
  const inferred = inferSubsystemFromVariable(variable);
  if (inferred) return inferred;
  if (!breaks || breaks.length === 0 || fixed.length === 0) return undefined;
  for (const label of fixed) {
    const match = breaks.find((entry) => entry.label === label && entry.subsystem);
    if (match?.subsystem) return match.subsystem;
  }
  return undefined;
};

export const hasSubsystemAttribution = (variation: ForgeVariationReport): boolean =>
  (variation.subsystems?.length ?? 0) > 0 ||
  (variation.untested?.length ?? 0) > 0 ||
  variation.outcomes.some((outcome) => Boolean(outcome.subsystem)) ||
  variation.broke.some((item) => Boolean(item.subsystem));

export const groupVariationBySubsystem = (variation: ForgeVariationReport): SubsystemVariationGroup[] => {
  const keys: string[] = [];
  const pushKey = (key?: string) => {
    if (key && !keys.includes(key)) keys.push(key);
  };

  for (const sub of variation.subsystems ?? []) pushKey(sub.key);
  for (const outcome of variation.outcomes) pushKey(outcome.subsystem);
  for (const item of variation.broke) pushKey(item.subsystem);

  if (keys.length === 0) return [];

  const outcomesBySub = new Map<string, ForgeVariationOutcome[]>();
  const deltaSubByLabel = new Map<string, string>();
  const ensureOutcomes = (sub: string): ForgeVariationOutcome[] => {
    let list = outcomesBySub.get(sub);
    if (!list) {
      list = [];
      outcomesBySub.set(sub, list);
    }
    return list;
  };

  for (const outcome of variation.outcomes) {
    const sub = outcome.subsystem ?? (keys.length === 1 ? keys[0] : "general");
    pushKey(sub);
    ensureOutcomes(sub).push(outcome);
    for (const delta of outcome.deltas) {
      if (!deltaSubByLabel.has(delta.label)) {
        deltaSubByLabel.set(delta.label, sub);
      }
    }
  }

  const brokeBySub = new Map<string, VariationBreakEntry[]>();
  const ensureBroke = (sub: string): VariationBreakEntry[] => {
    let list = brokeBySub.get(sub);
    if (!list) {
      list = [];
      brokeBySub.set(sub, list);
    }
    return list;
  };

  for (const item of variation.broke) {
    const sub = item.subsystem ?? deltaSubByLabel.get(item.label) ?? (keys.length === 1 ? keys[0] : "general");
    pushKey(sub);
    ensureBroke(sub).push(item);
  }

  const survivedSet = new Set(variation.survived);

  return keys.map((subsystem) => {
    const outcomes = outcomesBySub.get(subsystem) ?? [];
    const broke = brokeBySub.get(subsystem) ?? [];
    const brokeLabels = new Set(broke.map((item) => item.label));
    const survived: string[] = [];
    const pushSurvived = (label: string) => {
      if (!brokeLabels.has(label) && !survived.includes(label)) {
        survived.push(label);
      }
    };

    for (const outcome of outcomes) {
      for (const delta of outcome.deltas) {
        if (delta.broke === true) {
          brokeLabels.add(delta.label);
        } else if (survivedSet.has(delta.label) || delta.broke === false) {
          pushSurvived(delta.label);
        }
      }
    }

    if (keys.length === 1) {
      for (const label of variation.survived) {
        pushSurvived(label);
      }
    }

    return {
      subsystem,
      label: formatSubsystemLabel(subsystem),
      outcomes,
      broke,
      survived: survived.filter((label) => !brokeLabels.has(label)),
    };
  });
};

export const groupBreaksBySubsystem = (breaks: VariationBreakEntry[]): SubsystemBreakGroup[] | null => {
  if (!breaks.some((item) => Boolean(item.subsystem))) return null;
  const groups = new Map<string, VariationBreakEntry[]>();
  for (const item of breaks) {
    const key = item.subsystem ?? "general";
    const existing = groups.get(key) ?? [];
    existing.push(item);
    groups.set(key, existing);
  }
  return [...groups.entries()].map(([subsystem, items]) => ({
    subsystem,
    label: formatSubsystemLabel(subsystem),
    items,
  }));
};

export const groupRedesignAttemptsBySubsystem = (
  attempts: ForgeRedesignAttempt[],
  breaks?: VariationBreakEntry[]
): SubsystemRedesignGroup[] | null => {
  if (attempts.length === 0) return null;
  const groups = new Map<string, ForgeRedesignAttempt[]>();
  for (const attempt of attempts) {
    const key = resolveRepairSubsystem(attempt.variable, attempt.fixed, breaks) ?? "general";
    const existing = groups.get(key) ?? [];
    existing.push(attempt);
    groups.set(key, existing);
  }

  const hasBreakSubsystem = Boolean(breaks?.some((item) => Boolean(item.subsystem)));
  if (groups.size <= 1 && (!hasBreakSubsystem || (groups.size === 1 && groups.has("general")))) {
    return null;
  }

  return [...groups.entries()].map(([subsystem, grouped]) => ({
    subsystem,
    label: formatSubsystemLabel(subsystem),
    attempts: grouped,
  }));
};

export const getPathSubsystems = (
  steps: ForgeRedesignPathStep[],
  breaks?: VariationBreakEntry[]
): string[] => {
  const seen: string[] = [];
  for (const step of steps) {
    const sub = resolveRepairSubsystem(step.variable, step.fixed, breaks);
    if (sub && !seen.includes(sub)) {
      seen.push(sub);
    }
  }
  return seen;
};

export const formatSecondaryDisciplineStatus = (
  explorer?: ForgeExplorerReport
): SecondaryDisciplineStatus[] => {
  if (!explorer) return [];
  const domains: string[] = [];
  const pushDomain = (domain?: string) => {
    if (domain && !domains.includes(domain)) domains.push(domain);
  };

  for (const entry of explorer.secondarySurvival ?? []) pushDomain(entry.domain);
  for (const entry of explorer.secondary ?? []) pushDomain(entry.domain);

  if (domains.length === 0) return [];

  return domains.map((domain) => {
    const survival = explorer.secondarySurvival?.find((entry) => entry.domain === domain);
    const sec = explorer.secondary?.find((entry) => entry.domain === domain);
    const topSec =
      sec?.candidates.find((candidate) => candidate.id === sec.topCandidateId) ?? sec?.candidates[0];
    const candidateId = survival?.candidateId ?? topSec?.id;
    const candidateTitle = survival?.candidateTitle ?? topSec?.title;

    if (survival?.skippedForTime) {
      /*
       * Which cause, not just that it was skipped. This branch reported the
       * budget for every skip, so a discipline left unmeasured by a cancelled
       * run was shown to the user as one the clock had run out on.
       */
      const cancelled = survival.skippedBecause === "cancelled";
      return {
        domain,
        candidateId,
        candidateTitle,
        status: cancelled ? "never-stressed" : "skipped-for-time",
        detail: cancelled
          ? "the run was cancelled before this discipline was stressed"
          : "the exploration budget ran out before this discipline was stressed",
        survival,
      };
    }

    if (survival?.variation && !survival.variation.error && survival.variation.outcomes.length > 0) {
      const pointWord =
        survival.variation.outcomes.length === 1 ? "operating point" : "operating points";
      return {
        domain,
        candidateId,
        candidateTitle,
        status: "stressed",
        detail: `Stressed across ${survival.variation.outcomes.length} varied ${pointWord}.`,
        survival,
      };
    }

    if (explorer.stoppedEarly) {
      return {
        domain,
        candidateId,
        candidateTitle,
        status: "skipped-for-time",
        detail:
          explorer.stoppedEarly.reason === "budget"
            ? "Stopped early on time budget before secondary discipline stress tests ran."
            : "Stopped early (cancelled) before secondary discipline stress tests ran.",
        survival,
      };
    }

    return {
      domain,
      candidateId,
      candidateTitle,
      status: "never-stressed",
      detail:
        survival?.variation?.error ??
        "Explored as a secondary discipline, but never stressed under varied conditions.",
      survival,
    };
  });
};
