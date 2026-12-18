/**
 * Saves the files built by exports/bundle.ts into the CAD export folder (the
 * same userData/exports folder the STL export uses) and returns each saved
 * path keyed by role, e.g. { gltfPath, glbPath }.
 */
import fs from "node:fs";
import path from "node:path";
import type { ExportFile } from "./exports/bundle.js";

export type SavedExportPaths = Record<string, string>;

export const saveExportFiles = (dir: string, files: readonly ExportFile[]): SavedExportPaths => {
  const saved: SavedExportPaths = {};
  for (const file of files) {
    const filePath = path.join(dir, file.fileName);
    try {
      fs.mkdirSync(dir, { recursive: true });
      if (typeof file.data === "string") fs.writeFileSync(filePath, file.data, "utf8");
      else fs.writeFileSync(filePath, file.data);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`Could not save ${file.fileName}: ${reason}`);
    }
    saved[`${file.role}Path`] = filePath;
  }
  return saved;
};
