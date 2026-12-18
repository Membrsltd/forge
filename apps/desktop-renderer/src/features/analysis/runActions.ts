// What the progress screen's buttons do, kept apart from the screen so the
// outcome of each can be checked without a running analysis.

/** Asks the app to stop a run. Returns a message for the reader if it could not. */
export const stopRun = async (
  cancel: ((jobId: string) => Promise<unknown>) | undefined,
  jobId: string | null,
): Promise<string | null> => {
  if (!cancel || !jobId) return "Stopping isn't available here.";
  try {
    await cancel(jobId);
    return null;
  } catch {
    return "Couldn't stop the run. Try again.";
  }
};
