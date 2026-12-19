/**
 * What to tell a person about ChEMBL, in plain words, after a run was set up.
 *
 * The panel used to say one thing whatever had happened: "ChEMBL returned no
 * measurement for this target, or could not be reached". That is two different
 * situations, and the difference decides what to do next. Nothing to find means
 * the idea is on its own. A slow service means try again in a bit. Recorded
 * twice in a row on a slow afternoon, the lab ran with no molecules and the
 * panel gave no hint which of the two it was.
 */
import type { ChemblOrigin } from "../labs/biomed.js";
import type { SourceFailure } from "../labs/source-failure.js";

export type ChemblStanding = {
  /**
   * Set when any answer came from a saved copy: "saved copy from 18 Dec 2026".
   * Said in the lab's own name so a saved answer is never taken for a live one.
   */
  copyNote: string | null;
  /** Why ChEMBL could not be used, for when it could not. */
  problem: string;
};

const day = (iso: string): string => {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return "an earlier run";
  // Fixed locale and zone, so the same copy reads the same everywhere.
  return when.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};

/** The reason, worded for the thing that actually went wrong. */
export const problemFrom = (failures: readonly SourceFailure[]): string => {
  if (failures.some((f) => f.timedOut)) {
    return "ChEMBL did not answer in time. It is slow at times, and running the lab again later usually works.";
  }
  const throttled = failures.find((f) => f.kind === "http" && f.status === 429);
  if (throttled) return "ChEMBL asked us to slow down. Try again in a few minutes.";
  const http = failures.find((f) => f.kind === "http");
  if (http) return `ChEMBL answered with an error (HTTP ${http.status}). Try again later.`;
  if (failures.some((f) => f.kind === "network")) {
    return "ChEMBL could not be reached. Check the connection and try again.";
  }
  if (failures.some((f) => f.kind === "parse")) {
    return "ChEMBL sent a reply this version could not read. Try again later.";
  }
  // Nothing went wrong, and nothing was found: the honest reading is the plain one.
  return "ChEMBL holds no measurements for this target.";
};

export const describeChemblStanding = (input: {
  failures: readonly SourceFailure[];
  /** A Map, or an array of pairs: both are iterable as [what, origin]. */
  origins: Iterable<readonly [string, ChemblOrigin]>;
}): ChemblStanding => {
  const origins = [...input.origins].map(([, origin]) => origin);
  const saved = origins.filter((o): o is Extract<ChemblOrigin, { origin: "saved" }> => o.origin === "saved");
  let copyNote: string | null = null;
  if (saved.length > 0) {
    // The oldest, because that is the limit of how fresh the whole answer is.
    const oldest = saved.map((o) => o.savedAt).sort()[0]!;
    const fallback = saved.some((o) => o.stale);
    copyNote = `saved copy from ${day(oldest)}${fallback ? ", because ChEMBL did not answer" : ""}`;
  }
  return { copyNote, problem: problemFrom(input.failures) };
};
