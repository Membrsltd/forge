/**
 * Path checks for everything the main process writes or reads on the
 * renderer's behalf. Each function takes the path module to use, so the
 * Windows rules (drive letters, UNC shares, backslashes) are tested on any
 * platform with path.win32.
 *
 * SECURITY_REVIEW.md: SR-02 (export destination), SR-03 (ids in file names),
 * SR-05 (model files read only inside userData), SR-34 (writes through links),
 * SR-35 (bundle media read through links), SR-36 (forge-app: through links).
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
 * The real path of candidate, with every link followed, if that is inside
 * root with every link followed; null otherwise, and when either does not
 * exist. A ".." segment is refused (SR-40): fs.realpathSync applies it as text
 * before following links, while the file system follows a link first, so the
 * two would name different files. Read or copy the returned path, never the
 * one passed in, so what is opened is what was checked.
 */
export const realPathInside = (root: string, candidate: string): string | null => {
  if (typeof root !== "string" || typeof candidate !== "string" || !candidate || candidate.includes("\0")) return null;
  if (candidate.split(/[\\/]/).includes("..")) return null;
  try {
    const real = fs.realpathSync(candidate);
    return isInside(fs.realpathSync(root), real) ? real : null;
  } catch {
    return null;
  }
};

/** Whether candidate is really inside root: realPathInside found a path. */
export const isRealPathInside = (root: string, candidate: string) => realPathInside(root, candidate) !== null;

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

/**
 * File system calls the link-aware checks make. Tests pass fakes, with
 * path.win32, to apply the Windows rules (drive letters, UNC shares,
 * junctions) on any platform.
 */
export type PathOps = {
  p?: PathModule;
  realpath?: (value: string) => string;
  /** Whether anything, a dangling link included, is at value (lstat). */
  lexists?: (value: string) => boolean;
  isFile?: (value: string) => boolean;
  mkdir?: (value: string) => void;
};

const withDefaults = (ops: PathOps = {}) => ({
  p: ops.p ?? path,
  realpath: ops.realpath ?? ((value: string) => fs.realpathSync(value)),
  lexists:
    ops.lexists ??
    ((value: string) => {
      try {
        fs.lstatSync(value);
        return true;
      } catch {
        return false;
      }
    }),
  isFile:
    ops.isFile ??
    ((value: string) => {
      try {
        return fs.statSync(value).isFile();
      } catch {
        return false;
      }
    }),
  mkdir: ops.mkdir ?? ((value: string) => void fs.mkdirSync(value, { recursive: true })),
});

/**
 * Where value really is: every link in the part that exists followed, and the
 * part not created yet appended. Null when an existing part cannot be
 * followed (a dangling link, a loop), since writing there would follow it.
 */
const realLocation = (value: string, o: ReturnType<typeof withDefaults>) => {
  let existing = o.p.resolve(value);
  const rest: string[] = [];
  while (!o.lexists(existing)) {
    const parent = o.p.dirname(existing);
    if (parent === existing) return null;
    rest.unshift(o.p.basename(existing));
    existing = parent;
  }
  try {
    return o.p.join(o.realpath(existing), ...rest);
  } catch {
    return null;
  }
};

/**
 * Whether candidate, with every link followed, is root or inside root with
 * every link followed. Works for files not written yet: the nearest part that
 * exists is followed. A ".." segment is refused rather than resolved, because
 * the file system applies it after following a link and path.resolve before.
 */
export const resolvesInside = (root: string, candidate: string, ops?: PathOps): boolean => {
  if (typeof root !== "string" || typeof candidate !== "string" || !root || !candidate) return false;
  if (root.includes("\0") || candidate.includes("\0")) return false;
  const o = withDefaults(ops);
  if (candidate.split(/[\\/]/).includes("..")) return false;
  const realRoot = realLocation(root, o);
  const real = realLocation(candidate, o);
  return realRoot !== null && real !== null && isInside(realRoot, real, o.p);
};

/**
 * dir/name for a file about to be written, after checking that dir and the
 * file really are inside root with links followed. dir is created only after
 * that check, so a folder that is a link out gets nothing created through it.
 */
export const writablePathInside = (root: string, dir: string, name: string, ops?: PathOps): string => {
  const o = withDefaults(ops);
  const full = fileInside(dir, name, o.p);
  const refuse = () => new Error(`Refused: ${JSON.stringify(full.slice(0, 160))} resolves outside ${root}.`);
  if (!resolvesInside(root, dir, o)) throw refuse();
  o.mkdir(dir);
  if (!resolvesInside(root, full, o)) throw refuse();
  return full;
};

/**
 * The file a forge-app: URL names inside the renderer folder, or null. The
 * path is taken from the URL's pathname, decoded once; it must stay inside
 * the folder both as written and with links followed, and be a file.
 */
export const resolveForgeAppPath = (rendererRoot: string, url: string, ops?: PathOps): string | null => {
  const o = withDefaults(ops);
  let requestPath: string;
  try {
    requestPath = decodeURIComponent(new URL(url).pathname);
  } catch {
    return null;
  }
  if (requestPath.includes("\0")) return null;
  const relativePath = requestPath === "/" ? "index.html" : requestPath.slice(1);
  const resolved = o.p.resolve(rendererRoot, relativePath);
  if (!isInside(rendererRoot, resolved, o.p) || !resolvesInside(rendererRoot, resolved, o) || !o.isFile(resolved)) {
    return null;
  }
  return resolved;
};

/**
 * The file a forge-media: URL names inside the media folder, with links
 * followed, or null. The URL carries an absolute path, decoded once.
 */
export const resolveForgeMediaPath = (mediaRoot: string, url: string, ops?: PathOps): string | null => {
  const o = withDefaults(ops);
  const prefix = "forge-media://";
  if (typeof url !== "string" || !url.startsWith(prefix)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(url.slice(prefix.length));
  } catch {
    return null;
  }
  if (!decoded || decoded.includes("\0")) return null;
  const resolved = o.p.resolve(decoded);
  if (!isInside(mediaRoot, resolved, o.p) || !resolvesInside(mediaRoot, resolved, o)) return null;
  try {
    const real = o.realpath(resolved);
    return o.isFile(real) ? real : null;
  } catch {
    return null;
  }
};
