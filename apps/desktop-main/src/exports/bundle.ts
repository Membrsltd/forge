/**
 * One place that turns a report's export source into the files for each CAD
 * export, shared by the Electron main process (ipc.ts saves them to disk) and
 * the web build (web-shim.ts builds them in the browser and downloads them).
 * Pure: no Electron, Node or database imports.
 */
import { buildBuildSequenceSvg, buildTurntableGlb } from "./animation.js";
import { buildBlueprintSpec, buildBlueprintSvg } from "./blueprint.js";
import { buildGlb, buildGltf } from "./gltf.js";
import { buildBlueprintPdf } from "./pdf.js";
import type { CadDimensions, CadSummary, Material } from "./types.js";

export type ExportKind = "gltf" | "blueprint-svg" | "blueprint-pdf" | "animation";

/** What the exporters need from a report, gathered by ipc.ts (`cad:export-source`). */
export type ExportSource = {
  title: string;
  primitive: NonNullable<CadSummary["primitive"]>;
  dimensions: CadDimensions;
  materials?: Material[];
  engine?: string;
  /** report.payload.prototypePlan */
  prototypePlan?: string[];
  /** report.payload.simulation.actionPlan */
  actionPlan?: string[];
  /** YYYY-MM-DD for the title block. */
  date?: string;
};

/** File role; the saved path comes back to the renderer as `${role}Path`. */
export type ExportRole = "gltf" | "glb" | "svg" | "pdf";

/** Report media kind each file is recorded as (db.ts ReportMediaKind). */
export type ExportMediaKind = "model" | "image" | "document";

export type ExportFile = {
  role: ExportRole;
  fileName: string;
  mime: string;
  data: string | Uint8Array;
  mediaKind: ExportMediaKind;
  /** Report media label. Avoids "concept"/"render" so it is never picked as a concept image. */
  label: string;
};

const hasText = (entry: unknown) => typeof entry === "string" && entry.trim() !== "";

/** prototypePlan when it has any non-blank entry, otherwise actionPlan, otherwise none. */
export const pickPlan = (prototypePlan?: readonly string[], actionPlan?: readonly string[]): string[] => {
  if (Array.isArray(prototypePlan) && prototypePlan.some(hasText)) return [...prototypePlan];
  if (Array.isArray(actionPlan) && actionPlan.some(hasText)) return [...actionPlan];
  return [];
};

/** A job id made safe for a file name: no path separators, no "..". */
const safeId = (jobId: string) => {
  const cleaned = String(jobId).replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "");
  return cleaned || "export";
};

const GLTF_MIME = "model/gltf+json";
const GLB_MIME = "model/gltf-binary";
const SVG_MIME = "image/svg+xml";
const PDF_MIME = "application/pdf";

export const buildExportFiles = (kind: ExportKind, source: ExportSource, jobId: string): ExportFile[] => {
  const id = safeId(jobId);
  const cad: CadSummary = { primitive: source.primitive, dimensions: source.dimensions };
  const spec = () =>
    buildBlueprintSpec({
      title: source.title,
      dimensions: source.dimensions,
      primitive: source.primitive,
      materials: source.materials,
      engine: source.engine,
      date: source.date,
    });

  switch (kind) {
    case "gltf":
      return [
        {
          role: "gltf",
          fileName: `prototype-${id}.gltf`,
          mime: GLTF_MIME,
          data: buildGltf(cad, source.title),
          mediaKind: "model",
          label: "glTF model (.gltf)",
        },
        {
          role: "glb",
          fileName: `prototype-${id}.glb`,
          mime: GLB_MIME,
          data: buildGlb(cad, source.title),
          mediaKind: "model",
          label: "glTF model (.glb)",
        },
      ];
    case "blueprint-svg":
      return [
        {
          role: "svg",
          fileName: `blueprint-${id}.svg`,
          mime: SVG_MIME,
          data: buildBlueprintSvg(spec()),
          mediaKind: "image",
          label: "Blueprint (SVG export)",
        },
      ];
    case "blueprint-pdf":
      return [
        {
          role: "pdf",
          fileName: `blueprint-${id}.pdf`,
          mime: PDF_MIME,
          data: buildBlueprintPdf(spec()),
          mediaKind: "document",
          label: "Blueprint (PDF)",
        },
      ];
    case "animation":
      return [
        {
          role: "glb",
          fileName: `turntable-${id}.glb`,
          mime: GLB_MIME,
          data: buildTurntableGlb(cad, source.title),
          mediaKind: "model",
          label: "Turntable animation (.glb)",
        },
        {
          role: "svg",
          fileName: `build-sequence-${id}.svg`,
          mime: SVG_MIME,
          data: buildBuildSequenceSvg(spec(), pickPlan(source.prototypePlan, source.actionPlan)),
          mediaKind: "image",
          // "diagram" keeps it out of the Trellis image-to-3D source pick (isBlueprintLabel)
          label: "Build sequence animation (SVG diagram)",
        },
      ];
    default:
      throw new Error(`Unknown export kind: ${String(kind)}`);
  }
};
