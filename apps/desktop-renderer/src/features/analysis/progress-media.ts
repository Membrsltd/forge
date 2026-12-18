/**
 * The progress screen's pick of the pipeline's blueprint, 3D preview,
 * infographic and concept images from a job's report media (newest first).
 * CAD exports are report media too, but they are the user's downloads, not
 * pipeline artifacts, so they are left out: an exported blueprint must not
 * replace the pipeline's own, and with only exports the blueprint stays
 * missing so the pipeline still generates one.
 */
import { isCadExportFile } from "../report/media";

type MediaItem = { kind: string; label: string; filePath: string };

export type ProgressMedia<T extends MediaItem> = {
  blueprint: T | null;
  preview: T | null;
  infographic: T | null;
  images: T[];
};

export const pickProgressMedia = <T extends MediaItem>(items: readonly T[]): ProgressMedia<T> => {
  const imageItems = items.filter((item) => item.kind === "image" && !isCadExportFile(item.filePath));
  return {
    blueprint: imageItems.find((item) => /blueprint/i.test(item.label)) ?? null,
    preview: imageItems.find((item) => /3d preview/i.test(item.label)) ?? null,
    infographic: imageItems.find((item) => /simulation infographic/i.test(item.label)) ?? null,
    images: imageItems.filter(
      (item) =>
        !/blueprint/i.test(item.label) &&
        !/3d preview/i.test(item.label) &&
        !/simulation infographic/i.test(item.label) &&
        !/build sequence/i.test(item.label)
    ),
  };
};
