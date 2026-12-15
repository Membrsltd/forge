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
  variation?: ForgeVariationReport;
};

type JobExportProps = {
  job: JobRecord;
  variation?: ForgeVariationReport;
};

const downloadBlob = (filename: string, data: string, mimeType: string) => {
  const blob = new Blob([data], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

export const formatVariedConditionsMarkdown = (variation?: ForgeVariationReport): string => {
  if (!variation) return "";

  const lines: string[] = ["", "## Varied conditions", ""];
  if (variation.candidateTitle) {
    lines.push(`Candidate: ${variation.candidateTitle}`, "");
  }

  if (variation.error && variation.outcomes.length === 0) {
    lines.push(`No varied-condition check was produced: ${variation.error}`, "");
  }

  lines.push("### Survived figures");
  if (variation.survived.length === 0) {
    lines.push("- None");
  } else {
    for (const label of variation.survived) {
      lines.push(`- ${label}`);
    }
  }
  lines.push("");

  lines.push("### Broken figures");
  if (variation.broke.length === 0) {
    lines.push("- None");
  } else {
    for (const item of variation.broke) {
      const conditions = item.underConditions.length > 0 ? item.underConditions.join(", ") : "unspecified condition";
      lines.push(`- ${item.label} (broken under: ${conditions})`);
    }
  }
  lines.push("");

  lines.push("### Not-modelled conditions");
  if (variation.notModelled.length === 0) {
    lines.push("- None");
  } else {
    for (const item of variation.notModelled) {
      lines.push(`- ${item.label}: ${item.why}`);
    }
  }

  return lines.join("\n");
};

export const formatJobMarkdown = (job: JobRecord, variation?: ForgeVariationReport): string => {
  const resolvedVariation = variation ?? job.variation;
  const lines: string[] = [
    `# Run ${job.id}`,
    "",
    `- Project: ${job.projectId}`,
    `- Status: ${job.status}`,
    `- Started: ${job.startedAt}`,
    `- Ended: ${job.endedAt ?? "In progress"}`,
    "",
    "## Stages",
  ];

  const stageEntries = Object.entries(job.stages);
  if (stageEntries.length === 0) {
    lines.push("- None recorded");
  } else {
    for (const [stage, status] of stageEntries) {
      lines.push(`- ${stage}: ${status}`);
    }
  }

  lines.push("", "## Logs");
  if (job.logs.length === 0) {
    lines.push("- No logs recorded");
  } else {
    for (const log of job.logs) {
      lines.push(`- [${log.timestamp}] ${log.stage} (${log.status}): ${log.message}`);
    }
  }

  const variedSection = formatVariedConditionsMarkdown(resolvedVariation);
  if (variedSection) {
    lines.push(variedSection);
  }

  return lines.join("\n");
};

export const JobExport = ({ job, variation }: JobExportProps) => {
  const resolvedVariation = variation ?? job.variation;

  const handleExportJson = () => {
    const filename = `run-${job.id}.json`;
    const payload = resolvedVariation ? { ...job, variation: resolvedVariation } : job;
    downloadBlob(filename, JSON.stringify(payload, null, 2), "application/json");
  };

  const handleExportMarkdown = () => {
    const filename = `run-${job.id}.md`;
    downloadBlob(filename, formatJobMarkdown(job, resolvedVariation), "text/markdown;charset=utf-8");
  };

  return (
    <>
      <button type="button" className="ghost" onClick={handleExportMarkdown}>
        Export Markdown
      </button>
      <button type="button" className="ghost" onClick={handleExportJson}>
        Export JSON
      </button>
    </>
  );
};
