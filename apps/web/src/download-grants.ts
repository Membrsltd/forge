/**
 * SR-04: what the web adapter's /api/download may serve.
 *
 * The web build cannot encrypt keys, so config.json holds them as typed, and
 * the database, the temp folder and Downloads hold other private files. A
 * script running in the page (renderer XSS) has a session, so a folder check
 * alone handed it all of those. Only a file one of these channels has just
 * returned may be downloaded: the renderer downloads exactly those, straight
 * after the export (web-shim.ts `downloadFromServer`).
 *
 * Files are compared by real path, so a link is its target: a link to
 * config.json is config.json, which no export returns.
 */
import fs from "node:fs";

export const EXPORT_CHANNELS: ReadonlySet<string> = new Set([
  "analysis:export-pdf",
  "report:export-pitch-pack",
  "report:export-exec-pdf",
  "report:export-exec-reel",
  "simulation:export-bom",
  "report:export-bundle",
  "report:export-compliance-pack",
  "report:export-rfq-pack",
  "cad:export-stl",
]);

/** How many exported files stay downloadable; the oldest is dropped first. */
export const MAX_DOWNLOADABLE = 200;

/** The paths an export result names: a string result, or its `…Path` string fields. */
export const exportedPaths = (result: unknown): string[] => {
  if (typeof result === "string") return [result];
  if (!result || typeof result !== "object" || Array.isArray(result)) return [];
  return Object.entries(result as Record<string, unknown>)
    .filter(([key, value]) => /Path$/.test(key) && typeof value === "string")
    .map(([, value]) => value as string);
};

/** The real path of an existing regular file, or null. */
const realFile = (candidate: string): string | null => {
  if (!candidate) return null;
  try {
    const real = fs.realpathSync(candidate);
    return fs.statSync(real).isFile() ? real : null;
  } catch {
    return null;
  }
};

export type DownloadGrants = {
  /** Call with every IPC reply; only the export channels' results are kept. */
  recordExport: (channel: string, result: unknown) => void;
  /** True only for a file an export channel returned, compared by real path. */
  isGranted: (file: string) => boolean;
  size: () => number;
};

export const createDownloadGrants = (options: { max?: number } = {}): DownloadGrants => {
  const max = options.max ?? MAX_DOWNLOADABLE;
  /** Real paths, oldest first (a Set keeps insertion order). */
  const granted = new Set<string>();
  return {
    recordExport(channel, result) {
      if (!EXPORT_CHANNELS.has(channel)) return;
      for (const candidate of exportedPaths(result)) {
        const real = realFile(candidate);
        if (!real) continue; // a folder bundle, or nothing written: nothing to download
        granted.delete(real);
        granted.add(real);
      }
      while (granted.size > max) granted.delete(granted.values().next().value as string);
    },
    isGranted(file) {
      const real = realFile(file);
      return real !== null && granted.has(real);
    },
    size: () => granted.size,
  };
};
