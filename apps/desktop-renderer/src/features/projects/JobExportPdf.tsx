import React, { useState } from "react";
import { notify } from "../../lib/toast";

type JobExportPdfProps = {
  jobId: string;
  variation?: ForgeVariationReport;
};

export const formatVariedConditionsPdfSection = (variation?: ForgeVariationReport): string | null => {
  if (!variation) return null;

  const lines: string[] = ["Varied conditions"];
  if (variation.candidateTitle) {
    lines.push(`Candidate: ${variation.candidateTitle}`);
  }
  if (variation.error && variation.outcomes.length === 0) {
    lines.push(`Note: ${variation.error}`);
  }

  lines.push("Survived figures:");
  if (variation.survived.length === 0) {
    lines.push("  - None");
  } else {
    for (const label of variation.survived) {
      lines.push(`  - ${label}`);
    }
  }

  lines.push("Broken figures:");
  if (variation.broke.length === 0) {
    lines.push("  - None");
  } else {
    for (const item of variation.broke) {
      const conditions = item.underConditions.length > 0 ? item.underConditions.join(", ") : "unspecified condition";
      lines.push(`  - ${item.label} (broken under: ${conditions})`);
    }
  }

  lines.push("Not-modelled conditions:");
  if (variation.notModelled.length === 0) {
    lines.push("  - None");
  } else {
    for (const item of variation.notModelled) {
      lines.push(`  - ${item.label}: ${item.why}`);
    }
  }

  return lines.join("\n");
};

export const JobExportPdf = ({ jobId, variation }: JobExportPdfProps) => {
  const [isExporting, setIsExporting] = useState(false);

  const handleExport = async () => {
    if (!window.forge?.exportJobPdf) {
      notify("PDF export API unavailable.");
      return;
    }

    setIsExporting(true);
    try {
      const filePath = await window.forge.exportJobPdf(jobId);
      notify(`PDF exported to ${filePath}`);
    } catch {
      notify("Unable to export PDF.");
    } finally {
      setIsExporting(false);
    }
  };

  const variedConditionsSummary = formatVariedConditionsPdfSection(variation);

  return (
    <button
      type="button"
      className="ghost"
      onClick={handleExport}
      disabled={isExporting}
      data-varied-conditions={variedConditionsSummary ?? undefined}
    >
      {isExporting ? "Exporting..." : "Export PDF"}
    </button>
  );
};
