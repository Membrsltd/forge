import React, { useState } from "react";
import { notify } from "../../lib/toast";

type JobExportPdfProps = {
  jobId: string;
};

export const JobExportPdf = ({ jobId }: JobExportPdfProps) => {
  const [isExporting, setIsExporting] = useState(false);

  const handleExport = async () => {
    if (!window.feasibility?.exportJobPdf) {
      notify("PDF export API unavailable.");
      return;
    }

    setIsExporting(true);
    try {
      const filePath = await window.feasibility.exportJobPdf(jobId);
      notify(`PDF exported to ${filePath}`);
    } catch {
      notify("Unable to export PDF.");
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <button type="button" className="ghost" onClick={handleExport} disabled={isExporting}>
      {isExporting ? "Exporting..." : "Export PDF"}
    </button>
  );
};
