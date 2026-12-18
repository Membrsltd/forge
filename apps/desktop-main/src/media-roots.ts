/**
 * Which files report media may be served from: userData/media (pipeline
 * renders, blueprints, videos) and userData/exports (the CAD exports, which
 * are recorded as report media too). Shared by the desktop forge-media://
 * protocol (main.ts) and the web build's /media-abs route (apps/web), so the
 * two cannot drift. No Electron imports: callers pass userData.
 */
import fs from "node:fs";
import path from "node:path";

export const mediaRoots = (userData: string): string[] => [
  path.join(userData, "media"),
  path.join(userData, "exports"),
];

export const isPathWithin = (root: string, candidate: string) => {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return (
    relative === "" ||
    (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
};

export type ServableMedia = { path: string; root: string };

/**
 * The real path of an existing regular file inside one of the media roots,
 * checked both before and after resolving symlinks; null for anything else.
 */
export const resolveServableMedia = (userData: string, requested: string): ServableMedia | null => {
  if (!requested) return null;
  const candidate = path.resolve(requested);
  for (const root of mediaRoots(userData)) {
    const resolvedRoot = path.resolve(root);
    if (!isPathWithin(resolvedRoot, candidate)) continue;
    try {
      const realRoot = fs.realpathSync(resolvedRoot);
      const realPath = fs.realpathSync(candidate);
      if (isPathWithin(realRoot, realPath) && fs.statSync(realPath).isFile()) {
        return { path: realPath, root: realRoot };
      }
    } catch {
      // missing root or file
    }
  }
  return null;
};

/** forge-media://<encoded absolute path> -> the file to serve, or null. */
export const resolveForgeMediaUrl = (url: string, userData: string): string | null => {
  /*
   * The scheme is required rather than stripped wherever it appears, and a NUL
   * byte is refused before any path call: path.resolve throws on one, and this
   * runs inside a protocol handler where a throw is not caught.
   */
  const prefix = "forge-media://";
  if (typeof url !== "string" || !url.startsWith(prefix)) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(url.slice(prefix.length));
  } catch {
    return null;
  }
  if (!decoded || decoded.includes("\0")) return null;
  return resolveServableMedia(userData, decoded)?.path ?? null;
};

/** /media-abs?path=<absolute path> -> the file and the root to send it from, or null. */
export const resolveMediaAbsPath = (queryPath: string, userData: string): ServableMedia | null =>
  resolveServableMedia(userData, queryPath);
