import React, { useState } from "react";
import { notify } from "../../lib/toast";
import {
  extractJobExplorer,
  formatStopReason,
  hasValidKeptAttempt,
  isExplicitlyNotRun,
  isPathFullySurvived,
  isPathNotRun,
  pathStillBreaking,
} from "./redesignFormat";
import { buildPdfFromBlocks, type PdfBlock } from "./renderTextPdf";

export type PdfJobRecord = {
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
  redesign?: ForgeRedesignReport;
  redesignPath?: ForgeRedesignPath;
  explorer?: ForgeExplorerReport;
};

type JobExportPdfProps = {
  jobId: string;
  job?: PdfJobRecord;
  variation?: ForgeVariationReport;
  redesign?: ForgeRedesignReport;
  redesignPath?: ForgeRedesignPath;
};

const downloadPdfBytes = (filename: string, bytes: Uint8Array) => {
  const blob = new Blob([bytes.slice()], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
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

export const formatRedesignPdfSection = (redesign?: ForgeRedesignReport): string | null => {
  if (!redesign) return null;

  const lines: string[] = ["Redesign (single-lever attempts)"];
  if (redesign.candidateTitle) {
    lines.push(`Candidate: ${redesign.candidateTitle}`);
  }

  if (redesign.error) {
    lines.push(`Status: not run (${redesign.error})`);
    return lines.join("\n");
  }

  if (redesign.noLever) {
    lines.push(`Status: not run (no controllable lever in ${redesign.noLever.domain}: ${redesign.noLever.why})`);
    return lines.join("\n");
  }

  if (!redesign.attempted) {
    lines.push("Status: not run (nothing broke under the varied conditions tried).");
    return lines.join("\n");
  }

  const ranAttempts = redesign.attempts.filter((attempt) => attempt.verdict !== "not-run");
  if (ranAttempts.length === 0) {
    lines.push("Status: not run (no attempt produced a usable lab measurement).");
  } else if (hasValidKeptAttempt(redesign) && redesign.kept) {
    lines.push(
      `Kept change: ${redesign.kept.label} (${redesign.kept.variable}: ${redesign.kept.from} -> ${redesign.kept.to}; breaks ${redesign.kept.breaksBefore} -> ${redesign.kept.breaksAfter}).`,
      "Note: kept design changes and material levers are computational predictions from the lab tools, not tested builds."
    );
  } else {
    lines.push("Status: no single change lowered breaks without regressions.");
  }

  lines.push("Attempts:");
  if (redesign.attempts.length === 0) {
    lines.push("  - None");
  } else {
    for (const attempt of redesign.attempts) {
      if (attempt.verdict === "not-run") {
        lines.push(
          `  - ${attempt.label} (${attempt.variable}: ${attempt.from} -> ${attempt.to}) — not run${attempt.note ? `: ${attempt.note}` : ""}`
        );
        continue;
      }
      const fixedText = attempt.fixed.length > 0 ? attempt.fixed.join(", ") : "none";
      const regressedText = attempt.regressed.length > 0 ? attempt.regressed.join(", ") : "none";
      lines.push(
        `  - ${attempt.label} (${attempt.variable}: ${attempt.from} -> ${attempt.to}) — ${attempt.verdict}; breaks ${attempt.breaksBefore} -> ${attempt.breaksAfter}; fixed: ${fixedText}; regressed: ${regressedText}`
      );
    }
  }

  return lines.join("\n");
};

export const formatRedesignPathPdfSection = (redesignPath?: ForgeRedesignPath): string | null => {
  if (!redesignPath) return null;

  const lines: string[] = [
    "Redesign path (multi-step)",
    "Note: multi-step redesign paths and material levers are computational predictions, not tested builds.",
  ];

  if (isPathNotRun(redesignPath)) {
    const explicitlyNotRun = isExplicitlyNotRun(redesignPath);
    lines.push(
      `Status: ${explicitlyNotRun ? "not run" : "no path found"}.`,
      `Stopped because: ${formatStopReason(redesignPath.stoppedBecause)}.`
    );
    if (pathStillBreaking(redesignPath).length > 0) {
      lines.push("Still breaks:");
      for (const item of pathStillBreaking(redesignPath)) {
        lines.push(`  - ${item}`);
      }
    }
    return lines.join("\n");
  }

  lines.push("Steps:");
  redesignPath.steps.forEach((step, index) => {
    const fixedText = step.fixed.length > 0 ? step.fixed.join(", ") : "none";
    lines.push(
      `  ${index + 1}. ${step.label} (${step.variable}: ${step.from} -> ${step.to}) — breaks ${step.breaksBefore} -> ${step.breaksAfter}; fixed: ${fixedText}`
    );
  });

  if (isPathFullySurvived(redesignPath)) {
    lines.push("Outcome: survives every tested condition (computational prediction, not a tested build).");
  } else {
    lines.push(
      "Outcome: did not survive every tested condition.",
      `Stopped because: ${formatStopReason(redesignPath.stoppedBecause)}.`,
      "Still breaks:"
    );
    if (pathStillBreaking(redesignPath).length === 0) {
      lines.push("  - Unspecified remaining breaks");
    } else {
      for (const item of pathStillBreaking(redesignPath)) {
        lines.push(`  - ${item}`);
      }
    }
  }

  return lines.join("\n");
};

const pushSectionBlocks = (blocks: PdfBlock[], sectionText: string | null) => {
  if (!sectionText) return;
  const lines = sectionText.split("\n");
  lines.forEach((line, index) => {
    if (index === 0) {
      blocks.push({ kind: "heading", text: line });
    } else if (/^  (?:- |\d+\. )/.test(line)) {
      blocks.push({ kind: "bullet", text: line.trim() });
    } else if (/^[A-Za-z][^:]*:$/.test(line.trim())) {
      blocks.push({ kind: "subheading", text: line.trim() });
    } else {
      blocks.push({ kind: "body", text: line });
    }
  });
};

export const buildJobPdfBytes = ({
  jobId,
  job,
  variation,
  redesign,
  redesignPath,
}: {
  jobId: string;
  job?: PdfJobRecord;
  variation?: ForgeVariationReport;
  redesign?: ForgeRedesignReport;
  redesignPath?: ForgeRedesignPath;
}): Uint8Array => {
  const resolvedVariation = variation ?? job?.variation ?? job?.explorer?.variation;
  const resolvedRedesign = redesign ?? job?.redesign ?? job?.explorer?.redesign;
  const resolvedRedesignPath = redesignPath ?? job?.redesignPath ?? job?.explorer?.redesignPath;

  const blocks: PdfBlock[] = [
    { kind: "title", text: `Forge Run ${jobId.slice(0, 8)}` },
    { kind: "body", text: `Run ID: ${jobId}` },
  ];

  if (job) {
    blocks.push(
      { kind: "body", text: `Project: ${job.projectId}` },
      { kind: "body", text: `Status: ${job.status}` },
      { kind: "body", text: `Started: ${job.startedAt}` },
      { kind: "body", text: `Ended: ${job.endedAt ?? "In progress"}` }
    );

    const stageEntries = Object.entries(job.stages);
    blocks.push({ kind: "heading", text: "Stages" });
    if (stageEntries.length === 0) {
      blocks.push({ kind: "bullet", text: "- None recorded" });
    } else {
      for (const [stage, status] of stageEntries) {
        blocks.push({ kind: "bullet", text: `- ${stage}: ${status}` });
      }
    }

    blocks.push({ kind: "heading", text: "Logs" });
    if (job.logs.length === 0) {
      blocks.push({ kind: "bullet", text: "- No logs recorded" });
    } else {
      for (const log of job.logs) {
        blocks.push({
          kind: "bullet",
          text: `- [${log.timestamp}] ${log.stage} (${log.status}): ${log.message}`,
        });
      }
    }
  }

  pushSectionBlocks(blocks, formatVariedConditionsPdfSection(resolvedVariation));
  pushSectionBlocks(blocks, formatRedesignPdfSection(resolvedRedesign));
  pushSectionBlocks(blocks, formatRedesignPathPdfSection(resolvedRedesignPath));

  return buildPdfFromBlocks(blocks);
};

export const JobExportPdf = ({ jobId, job, variation, redesign, redesignPath }: JobExportPdfProps) => {
  const [isExporting, setIsExporting] = useState(false);

  const handleExport = async () => {
    setIsExporting(true);
    try {
      let resolvedJob = job;
      if (!resolvedJob && window.forge?.getJob) {
        const fetched = await window.forge.getJob(jobId).catch(() => null);
        if (fetched) {
          resolvedJob = fetched;
        }
      }

      let resolvedVariation = variation ?? resolvedJob?.variation ?? resolvedJob?.explorer?.variation;
      let resolvedRedesign = redesign ?? resolvedJob?.redesign ?? resolvedJob?.explorer?.redesign;
      let resolvedRedesignPath = redesignPath ?? resolvedJob?.redesignPath ?? resolvedJob?.explorer?.redesignPath;

      if (
        (!resolvedVariation || !resolvedRedesign || !resolvedRedesignPath) &&
        window.forge?.getReportByJob
      ) {
        const report = await window.forge.getReportByJob(jobId).catch(() => null);
        const explorer = extractJobExplorer(report);
        if (explorer) {
          resolvedVariation = resolvedVariation ?? explorer.variation;
          resolvedRedesign = resolvedRedesign ?? explorer.redesign;
          resolvedRedesignPath = resolvedRedesignPath ?? explorer.redesignPath;
        }
      }

      const pdfBytes = buildJobPdfBytes({
        jobId,
        job: resolvedJob,
        variation: resolvedVariation,
        redesign: resolvedRedesign,
        redesignPath: resolvedRedesignPath,
      });
      const filename = `run-${jobId}.pdf`;
      downloadPdfBytes(filename, pdfBytes);
      notify(`PDF exported as ${filename}`);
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
    >
      {isExporting ? "Exporting..." : "Export PDF"}
    </button>
  );
};
