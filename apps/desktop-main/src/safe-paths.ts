/**
 * Path checks for everything the main process writes or reads on the
 * renderer's behalf. Each function takes the path module to use, so the
 * Windows rules (drive letters, UNC shares, backslashes) are tested on any
 * platform with path.win32.
 *
 * SECURITY_REVIEW.md: SR-02 (export destination), SR-03 (ids in file names),
 * SR-05 (model files read only inside userData).
 */
import fs from "node:fs";
import path from "node:path";

type PathModule = typeof path.posix;

/** Ids the app creates are UUIDs; this also allows short test ids such as "job-1". */
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

/**
 * An id that is going into a file name. Anything with a separator, a dot
 * segment, a drive letter, an encoded character or a NUL is refused, not
 * cleaned up: a cleaned id would not match the record it claims to be.
 */
export const fileToken = (value: unknown, what = "id"): string => {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) {
    const shown = typeof value === "string" ? JSON.stringify(value.slice(0, 80)) : typeof value;
    throw new Error(`Refused: ${shown} is not a valid ${what}.`);
  }
  return value;
};

/** Whether candidate is root or inside it, after resolving "." and "..". No file system access. */
export const isInside = (root: string, candidate: string, p: PathModule = path) => {
  const relative = p.relative(p.resolve(root), p.resolve(candidate));
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${p.sep}`) && !p.isAbsolute(relative));
};

/**
 * root/name, for a name that must be a single file name. Refuses separators
 * (both kinds on Windows), "." and "..", and NUL, then checks the result is
 * inside root.
 */
export const fileInside = (root: string, name: string, p: PathModule = path) => {
  if (!name || name === "." || name === ".." || name.includes("\0") || p.basename(name) !== name || name.includes("/")) {
    throw new Error(`Refused: ${JSON.stringify(name.slice(0, 80))} is not a valid file name.`);
  }
  const full = p.join(root, name);
  if (!isInside(root, full, p) || full === p.resolve(root)) {
    throw new Error(`Refused: ${JSON.stringify(name.slice(0, 80))} is outside ${root}.`);
  }
  return full;
};

/**
 * Whether candidate, with every link followed, is inside root with every link
 * followed. False when either does not exist.
 */
export const isRealPathInside = (root: string, candidate: string) => {
  if (typeof candidate !== "string" || candidate.includes("\0")) return false;
  try {
    return isInside(fs.realpathSync(root), fs.realpathSync(candidate));
  } catch {
    return false;
  }
};

/**
 * Paths the person picked in a save or folder dialog this session. Only those
 * exact paths (after resolving "." and "..") may be written to; a path built
 * from one, such as a sibling or a file inside a picked file, is not allowed.
 * Windows compares without regard to case, as its file system does.
 */
export const createDestinationGrants = (p: PathModule = path, caseInsensitive = p === path.win32 || process.platform === "win32") => {
  const key = (value: string) => {
    const resolved = p.resolve(value);
    return caseInsensitive ? resolved.toLowerCase() : resolved;
  };
  const granted = new Set<string>();
  return {
    allow(value: string) {
      if (typeof value === "string" && value && !value.includes("\0")) granted.add(key(value));
    },
    isAllowed(value: unknown) {
      return typeof value === "string" && value !== "" && !value.includes("\0") && granted.has(key(value));
    },
  };
};
