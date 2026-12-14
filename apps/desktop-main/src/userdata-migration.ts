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
 * The scope the workspace packages used before the rename. A development run
 * and the browser version name their directory after the package, so theirs
 * moved from "@feasibilityai/<package>" to "@forge/<package>".
 */
const PREVIOUS_SCOPE = "@feasibilityai";

/** What the database file was called before it was renamed to match the app. */
const LEGACY_DATABASE = "feasibilityai.db";
export const DATABASE_FILE = "forge.db";
const DATABASE_SUFFIXES = ["", "-shm", "-wal"];

/**
 * Files and directories that hold data the user would miss, and the name each
 * takes in the new directory. The database is carried under its new name so a
 * migrated profile and a fresh one look the same.
 */
const CARRIED_OVER: Array<[from: string, to: string]> = [
  ["config.json", "config.json"],
  ...DATABASE_SUFFIXES.map(
    (suffix): [string, string] => [`${DATABASE_FILE}${suffix}`, `${DATABASE_FILE}${suffix}`]
  ),
  ...DATABASE_SUFFIXES.map(
    (suffix): [string, string] => [`${LEGACY_DATABASE}${suffix}`, `${DATABASE_FILE}${suffix}`]
  ),
  ["media", "media"],
  ["exports", "exports"],
  ["gpu-runtime", "gpu-runtime"],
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
  // One database, with its own journal. If the old directory somehow holds
  // both names, the current one wins outright: a journal from the other file
  // must never be paired with it.
  const hasCurrentDatabase = fs.existsSync(path.join(from, DATABASE_FILE));
  for (const [sourceName, targetName] of CARRIED_OVER) {
    if (hasCurrentDatabase && sourceName.startsWith(LEGACY_DATABASE)) continue;
    const source = path.join(from, sourceName);
    const target = path.join(to, targetName);
    if (!fs.existsSync(source) || fs.existsSync(target)) continue;
    try {
      fs.cpSync(source, target, { recursive: true, errorOnExist: false });
      copied.push(targetName);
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

  const candidates = PREVIOUS_APP_NAMES.filter((name) => name !== currentName).map((name) =>
    path.join(parent, name)
  );
  // A scoped directory ("@forge/desktop-main") has its predecessor one level
  // up, under the old scope, with the same package name. Tried first: it is the
  // exact counterpart of this directory, where the plain names are a fallback.
  if (path.basename(parent).startsWith("@") && path.basename(parent) !== PREVIOUS_SCOPE) {
    candidates.unshift(path.join(path.dirname(parent), PREVIOUS_SCOPE, currentName));
  }

  for (const candidate of candidates) {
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

/**
 * Gives an existing profile's database its current name.
 *
 * Renaming the application moved the user-data directory, and the copy above
 * handles that. This handles the other case: a profile that is already in the
 * right directory but still holds "feasibilityai.db", which is every profile
 * created by a build that used the new application name and the old file name.
 * Without it the app would open a new, empty "forge.db" beside the real one.
 *
 * The journal files are renamed with the database. SQLite finds them by name,
 * so leaving a "-wal" behind would silently drop whatever had not yet been
 * checkpointed into the main file.
 *
 * Must run before the database is opened. Does nothing if "forge.db" exists.
 */
export const adoptLegacyDatabase = (userDataDir: string): boolean => {
  const current = path.join(userDataDir, DATABASE_FILE);
  const legacy = path.join(userDataDir, LEGACY_DATABASE);
  if (fs.existsSync(current) || !fs.existsSync(legacy)) return false;
  for (const suffix of DATABASE_SUFFIXES) {
    const from = `${legacy}${suffix}`;
    const to = `${current}${suffix}`;
    // A journal under the new name with no database beside it is a leftover
    // from something else. Left there it would be applied to this database.
    if (suffix && fs.existsSync(to)) fs.rmSync(to, { force: true });
    if (fs.existsSync(from)) fs.renameSync(from, to);
  }
  return true;
};
