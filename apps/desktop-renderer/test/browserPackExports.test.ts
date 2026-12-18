// UX-26: in the browser, the exports made with the desktop app's PDF engine
// say at once that they need the desktop app and what to use instead, rather
// than failing with "Unable to export …", the adapter's "open the full report",
// or (the report's compliance pack) a message in another tab.
import { describe, expect, it } from "@jest/globals";
import fs from "node:fs";
import path from "node:path";
import { browserPdfExportMessage } from "../src/features/report/exportMessages";

const SRC = path.join(__dirname, "../src");
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), "utf8");
const handler = (source: string, name: string) =>
  source.match(new RegExp(`const ${name} = async \\(\\) => \\{[\\s\\S]*?\\n  \\};`))?.[0] ?? "";

const PACKS: [file: string, handlerName: string, label: string, call: string][] = [
  ["features/report/ReportViewer.tsx", "handleExportExecutivePdf", "Executive PDF", "exportExecutivePdf"],
  ["features/report/ReportViewer.tsx", "handleExportExecutiveReel", "The executive brief with images", "exportExecutiveReel"],
  ["features/report/ReportViewer.tsx", "handleExportPitchPack", "The pitch pack", "exportPitchPack"],
  ["features/report/ReportViewer.tsx", "handleExportCompliancePack", "The compliance pack", "exportCompliancePack"],
  ["features/projects/ProjectDetails.tsx", "handleExecutiveExport", "Executive PDF", "exportExecutivePdf"],
  ["features/projects/ProjectDetails.tsx", "handleExecutiveReelExport", "The executive brief with images", "exportExecutiveReel"],
  ["features/projects/ProjectDetails.tsx", "handleExportPitchPack", "The pitch pack", "exportPitchPack"],
  ["features/projects/ProjectDetails.tsx", "handleExportCompliancePack", "The compliance pack", "exportCompliancePack"],
  ["features/projects/ProjectDetails.tsx", "handleBusinessPack", "The business pack", "exportCompliancePack"],
];

describe("UX-26: PDF packs in the browser", () => {
  it("says which pack needs the desktop app, and what to use", () => {
    expect(browserPdfExportMessage("The pitch pack")).toBe(
      "The pitch pack needs the desktop app, which makes its PDFs. In the browser, use Print / Save as PDF or Data (JSON) instead.",
    );
  });

  it.each(PACKS)("%s %s says so in the browser before calling the app", (file, name, label, call) => {
    const body = handler(read(file), name);
    expect(body).not.toBe("");
    const check = body.indexOf(
      `if (isWebMode()) {\n      notify(browserPdfExportMessage("${label}"), "info");\n      return;\n    }`,
    );
    expect(check).toBeGreaterThan(-1);
    // The desktop app still makes the pack, after the browser check.
    expect(body.indexOf(`window.forge.${call}(`)).toBeGreaterThan(check);
  });
});
