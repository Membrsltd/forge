import fs from "node:fs";
import path from "node:path";

/**
 * Moves user data from the pre-rename directory into the current one.
 *
 * Electron derives its user-data directory from the application's name. Setting
 * `productName` to "Forge" was necessary to finish the rebrand — without it the
 * running application still called itself "feasibilityai" — but it also moves
 * that directory. Anyone who built the earlier source-available release has a
 * database and a configuration file under the old name, and on first launch of
 * a renamed build the application would look in the new place, find nothing,
 * and present itself as a fresh install with every project gone.
 *
 * The data is still on disk in that situation, so this is recoverable by hand,
 * but nobody should have to work that out from an empty project list.
 *
 * Deliberately conservative:
 *   - runs only when the new directory has no database and no configuration,
 *     so it can never overwrite newer data;
 *   - copies rather than moves, leaving the old directory untouched as a
 *     fallback if anything goes wrong afterwards;
 *   - carries only real user data. Electron's caches (Cache, GPUCache,
 *     Crashpad, Local Storage and the rest) are rebuilt on demand and are not
 *     worth the risk of copying between versions.
 */

/** Directory names this app has used before, newest first. */
const PREVIOUS_APP_NAMES = ["feasibilityai", "FeasibilityAI"];

/**
 * Files and directories that hold data the user would miss. The database name
 * is unchanged by the rebrand: renaming the file as well would have orphaned it
 * for no benefit.
 */
const CARRIED_OVER = [
  "config.json",
  "feasibilityai.db",
  "feasibilityai.db-shm",
  "feasibilityai.db-wal",
  "media",
  "exports",
  "gpu-runtime",
];

/** True when the directory holds no database and no configuration. */
const looksEmpty = (dir: string): boolean => {
  if (!fs.existsSync(dir)) return true;
  try {
    const entries = fs.readdirSync(dir);
    return !entries.some(
      (entry) => entry === "config.json" || entry.endsWith(".db")
    );
  } catch {
    // Unreadable is not the same as empty. Do nothing rather than guess.
    return false;
  }
};

const copyInto = (from: string, to: string): string[] => {
  const copied: string[] = [];
  for (const entry of CARRIED_OVER) {
    const source = path.join(from, entry);
    const target = path.join(to, entry);
    if (!fs.existsSync(source) || fs.existsSync(target)) continue;
    try {
      fs.cpSync(source, target, { recursive: true, errorOnExist: false });
      copied.push(entry);
    } catch {
      // One unreadable file should not abandon the rest of the migration.
    }
  }
  return copied;
};

export type MigrationResult =
  | { migrated: false; reason: string }
  | { migrated: true; from: string; copied: string[] };

/**
 * @param userDataDir the current user-data directory, from
 *   `app.getPath("userData")`. Passed in rather than read here so this can be
 *   tested without an Electron app object.
 */
export const migratePreviousUserData = (
  userDataDir: string
): MigrationResult => {
  if (!looksEmpty(userDataDir)) {
    return { migrated: false, reason: "current user data already present" };
  }

  // The old directory is a sibling of the current one: Electron puts them all
  // under the same parent on every platform it supports.
  const parent = path.dirname(userDataDir);
  const currentName = path.basename(userDataDir);

  for (const name of PREVIOUS_APP_NAMES) {
    if (name === currentName) continue;
    const candidate = path.join(parent, name);
    if (!fs.existsSync(candidate) || looksEmpty(candidate)) continue;

    try {
      fs.mkdirSync(userDataDir, { recursive: true });
    } catch {
      return { migrated: false, reason: "could not create user data directory" };
    }

    const copied = copyInto(candidate, userDataDir);
    if (copied.length === 0) {
      return { migrated: false, reason: "nothing to carry over" };
    }
    return { migrated: true, from: candidate, copied };
  }

  return { migrated: false, reason: "no previous user data found" };
};
