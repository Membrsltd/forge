// Which saved report to show for a run, and when that run finished.
//
// A run can have several saved reports: the run saves one, and each later
// workshop action (build plan, assumption lab, …) saves a newer one for the
// same run. getReportByJob returns the run's first report, so reloading with
// it after such an action would hide what the action just added (UX-15).

type ReportApi<R> = {
  getLatestReport?: (projectId: string) => Promise<unknown>;
  getReportByJob?: (jobId: string) => Promise<R | null>;
};

/**
 * The newest saved report for this run: the idea's latest report when it
 * belongs to this run, otherwise the run's own report.
 */
export const latestReportForJob = async <R extends { jobId: string }>(
  api: ReportApi<R> | undefined,
  projectId: string,
  jobId: string,
): Promise<R | null> => {
  if (!api) return null;
  const latest = (await api.getLatestReport?.(projectId).catch(() => null)) as R | null | undefined;
  if (latest && latest.jobId === jobId) return latest;
  return (await api.getReportByJob?.(jobId)) ?? null;
};

/**
 * When the run behind a report finished (UX-19). Saving a newer report later
 * does not change it; without the run's finish time, the report's own time.
 */
export const runFinishedAt = (
  job: { endedAt?: string | null } | null | undefined,
  report: { createdAt: string; payload?: { generatedAt?: string } },
): string => job?.endedAt || report.payload?.generatedAt || report.createdAt;
