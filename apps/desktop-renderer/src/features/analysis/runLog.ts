// The progress page's activity log.

export type RunLogEntry = { timestamp: string; stage: string; status: string; message: string };

const same = (a: RunLogEntry, b: RunLogEntry) =>
  a.timestamp === b.timestamp && a.stage === b.stage && a.status === b.status && a.message === b.message;

/**
 * Adds a live log line unless the log already has it (UX-06). In the browser
 * build the started job can come back already holding its lines, and the same
 * lines then arrive again as live events.
 */
export const appendLogEntry = (prev: RunLogEntry[], entry: RunLogEntry): RunLogEntry[] =>
  prev.some((line) => same(line, entry)) ? prev : [...prev, entry];

/** Why a step was skipped, from its last "skipped" log line (UX-08). */
export const skipReason = (entries: RunLogEntry[], stageId: string): string | undefined => {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i]!;
    if (entry.stage === stageId && entry.status === "skipped" && entry.message.trim()) return entry.message.trim();
  }
  return undefined;
};
