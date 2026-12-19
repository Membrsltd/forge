/**
 * A saved copy of what ChEMBL last told us, so a slow day does not erase a run.
 *
 * ChEMBL's sorted queries answered in 6 seconds one morning and 56 to 120 the
 * same afternoon. The lab gave each lookup fifteen seconds, abandoned the slow
 * ones without a word, and ran with no molecules at all, which the panel could
 * not tell apart from "this target has no data". A copy of the last good answer
 * turns that into a run that works, and is honest about it: the panel says it
 * is using a saved copy and from when.
 *
 * Measurements in ChEMBL change slowly, so a copy under a week old is used
 * directly. That is also kinder to a free public service than asking the same
 * heavy question every time somebody opens the lab.
 *
 * Nothing here may break a run. A cache that cannot be read or written is the
 * same as no cache, and every failure is swallowed for exactly that reason.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";

export type SavedCopy<T> = {
  /** ISO-8601 time the copy was written. */
  savedAt: string;
  value: T;
};

export type ChemblCache = {
  read: <T>(key: string) => SavedCopy<T> | null;
  write: <T>(key: string, value: T) => void;
};

/** A copy younger than this is used without asking ChEMBL at all. */
export const SAVED_COPY_FRESH_MS = 7 * 24 * 60 * 60 * 1000;

export const isFresh = (copy: { savedAt: string }, now: number = Date.now()): boolean => {
  const saved = Date.parse(copy.savedAt);
  return Number.isFinite(saved) && now - saved >= 0 && now - saved < SAVED_COPY_FRESH_MS;
};

/**
 * One JSON file per key, under a directory the caller chooses.
 *
 * The file's name is a hash of the key and the key itself is stored inside and
 * checked on the way out. Keys include a gene symbol that came out of a report,
 * and a name made from it directly would be a path somebody else wrote; a hash
 * cannot be one, and the stored key means a collision reads as a miss rather
 * than as somebody else's data.
 */
export const createFileCache = (dir: string): ChemblCache => {
  const fileFor = (key: string) =>
    path.join(dir, `${createHash("sha256").update(key).digest("hex").slice(0, 40)}.json`);
  return {
    read: <T>(key: string): SavedCopy<T> | null => {
      try {
        const parsed = JSON.parse(readFileSync(fileFor(key), "utf8")) as {
          key?: unknown;
          savedAt?: unknown;
          value?: unknown;
        };
        if (parsed.key !== key || typeof parsed.savedAt !== "string" || !("value" in parsed)) return null;
        return { savedAt: parsed.savedAt, value: parsed.value as T };
      } catch {
        return null;
      }
    },
    write: <T>(key: string, value: T) => {
      try {
        mkdirSync(dir, { recursive: true });
        const file = fileFor(key);
        // Written beside the target and renamed over it, so a run that is
        // killed halfway leaves the previous copy intact rather than half of a
        // new one that would then fail to parse.
        const tmp = `${file}.${process.pid}.tmp`;
        writeFileSync(tmp, JSON.stringify({ key, savedAt: new Date().toISOString(), value }), "utf8");
        renameSync(tmp, file);
      } catch {
        // Not being able to save is not a reason to lose the answer in hand.
      }
    },
  };
};
