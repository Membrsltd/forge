/**
 * The glTF, blueprint SVG/PDF and animation export buttons, shared by
 * ReportViewer's 3D generation panel and its Media tab (beside Export STL).
 * ReportViewer owns the state and the export handler; this only renders.
 */
export type CadExportMethod = "exportGltf" | "exportBlueprintSvg" | "exportBlueprintPdf" | "exportAnimation";

export type CadExportMessage = { tone: "success" | "error"; text: string };

type CadExportButtonsProps = {
  /** The export running now, or null; every button is disabled while one runs. */
  busy: CadExportMethod | null;
  onExport: (method: CadExportMethod, label: string) => void;
};

export const CadExportButtons = ({ busy, onExport }: CadExportButtonsProps) => (
  <>
    <button
      type="button"
      className="ghost"
      onClick={() => onExport("exportGltf", "glTF")}
      disabled={busy !== null}
    >
      {busy === "exportGltf" ? "Exporting..." : "Export glTF (.gltf + .glb)"}
    </button>
    <button
      type="button"
      className="ghost"
      onClick={() => onExport("exportBlueprintSvg", "Blueprint SVG")}
      disabled={busy !== null}
    >
      {busy === "exportBlueprintSvg" ? "Exporting..." : "Export blueprint (SVG)"}
    </button>
    <button
      type="button"
      className="ghost"
      onClick={() => onExport("exportBlueprintPdf", "Blueprint PDF")}
      disabled={busy !== null}
    >
      {busy === "exportBlueprintPdf" ? "Exporting..." : "Export blueprint (PDF)"}
    </button>
    <button
      type="button"
      className="ghost"
      onClick={() => onExport("exportAnimation", "Animation")}
      disabled={busy !== null}
    >
      {busy === "exportAnimation" ? "Exporting..." : "Export animation (turntable + build sequence)"}
    </button>
  </>
);

/** Saved paths after success, the reason after failure. */
export const CadExportNote = ({ message }: { message: CadExportMessage | null }) =>
  message ? (
    <div className="report__note" role={message.tone === "error" ? "alert" : "status"}>
      {message.text}
    </div>
  ) : null;
