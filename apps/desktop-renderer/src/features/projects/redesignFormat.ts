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
