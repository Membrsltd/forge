import React from "react";

type JobRecord = {
  id: string;
  projectId: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
  logs: {
    timestamp: string;
    stage: string;
    status: string;
    message: string;
  }[];
  stages: Record<string, string>;
};

type JobExportProps = {
  job: JobRecord;
};

const downloadBlob = (filename: string, data: string) => {
  const blob = new Blob([data], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

export const JobExport = ({ job }: JobExportProps) => {
  const handleExport = () => {
    const filename = `run-${job.id}.json`;
    downloadBlob(filename, JSON.stringify(job, null, 2));
  };

  return (
    <button type="button" className="ghost" onClick={handleExport}>
      Export JSON
    </button>
  );
};
