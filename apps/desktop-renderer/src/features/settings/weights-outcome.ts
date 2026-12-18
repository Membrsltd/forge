// What the Settings screen shows after "Download model weights". Kept free of
// imports so a main-process test can run it as it ships.

export type WeightsOutcome = { error: string | null; notice: string | null };

/**
 * A download that was skipped on purpose (research is off, so the warm-up
 * that fetches the weights may not reach the public MSA server) is a notice
 * with its reason, not an error: nothing went wrong.
 */
export const weightsOutcome = (result: unknown): WeightsOutcome => {
  const outcome = result as { ok?: boolean; skipped?: boolean; message?: string } | null | undefined;
  if (!outcome || outcome.ok !== false) return { error: null, notice: null };
  if (outcome.skipped) return { error: null, notice: outcome.message || "The weights were not downloaded." };
  return { error: outcome.message || "The weights could not be downloaded.", notice: null };
};
