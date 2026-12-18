import React, { useState } from "react";
import { notify } from "../../lib/toast";
import { isWebMode } from "../../web-helpers";
import { savedMessage } from "../common/download";
import {
  extractJobExplorer,
  formatSecondaryDisciplineStatus,
  formatStopReason,
  formatSubsystemLabel,
  getPathSubsystems,
  groupBreaksBySubsystem,
  groupRedesignAttemptsBySubsystem,
  groupVariationBySubsystem,
  hasSubsystemAttribution,
  hasValidKeptAttempt,
  isExplicitlyNotRun,
  isPathFullySurvived,
  isPathNotRun,
  pathStillBreaking,
  resolveRepairSubsystem,
  type VariationBreakEntry,
} from "./redesignFormat";
import { buildMarginPdfBlocks, buildPdfFromBlocks, type PdfBlock } from "./renderTextPdf";
import { formatMarginTextLines } from "./marginFormat";
import { formatHardeningTextLines } from "./hardeningFormat";
import { formatBuildRouteTextLines } from "./buildRouteFormat";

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
  margin?: ForgeMarginReport;
  stressMix?: ForgeStressMixReport;
  hardening?: ForgeHardeningReport;
  buildRoute?: ForgeBuildRoute;
  explorer?: ForgeExplorerReport;
};

type JobExportPdfProps = {
  jobId: string;
  job?: PdfJobRecord;
  variation?: ForgeVariationReport;
  redesign?: ForgeRedesignReport;
  redesignPath?: ForgeRedesignPath;
  margin?: ForgeMarginReport;
  stressMix?: ForgeStressMixReport;
  hardening?: ForgeHardeningReport;
  buildRoute?: ForgeBuildRoute;
  explorer?: ForgeExplorerReport;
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

const pushPdfSurvivedAndBroken = (
  lines: string[],
  survived: string[],
  broke: VariationBreakEntry[]
) => {
  lines.push("Survived figures:");
  if (survived.length === 0) {
    lines.push("  - None");
  } else {
    for (const label of survived) {
      lines.push(`  - ${label}`);
    }
  }

  lines.push("Broken figures:");
  if (broke.length === 0) {
    lines.push("  - None");
  } else {
    for (const item of broke) {
      const conditions = item.underConditions.length > 0 ? item.underConditions.join(", ") : "unspecified condition";
      lines.push(`  - ${item.label} (broken under: ${conditions})`);
    }
  }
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

  const groups = hasSubsystemAttribution(variation) ? groupVariationBySubsystem(variation) : [];
  if (groups.length > 0) {
    for (const group of groups) {
      lines.push(`Subsystem — ${group.label}:`);
      pushPdfSurvivedAndBroken(lines, group.survived, group.broke);
    }
  } else {
    pushPdfSurvivedAndBroken(lines, variation.survived, variation.broke);
  }

  const untestedList = variation.untested ?? [];
  if (untestedList.length > 0) {
    lines.push("Untested parts (untested is not survival):");
    for (const item of untestedList) {
      lines.push(`  - ${formatSubsystemLabel(item.subsystem)}: ${item.why}`);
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

const formatAttemptPdfLine = (attempt: ForgeRedesignAttempt): string => {
  if (attempt.verdict === "not-run") {
    return `  - ${attempt.label} (${attempt.variable}: ${attempt.from} -> ${attempt.to}) — not run${attempt.note ? `: ${attempt.note}` : ""}`;
  }
  const fixedText = attempt.fixed.length > 0 ? attempt.fixed.join(", ") : "none";
  const regressedText = attempt.regressed.length > 0 ? attempt.regressed.join(", ") : "none";
  return `  - ${attempt.label} (${attempt.variable}: ${attempt.from} -> ${attempt.to}) — ${attempt.verdict}; breaks ${attempt.breaksBefore} -> ${attempt.breaksAfter}; fixed: ${fixedText}; regressed: ${regressedText}`;
};

export const formatRedesignPdfSection = (
  redesign?: ForgeRedesignReport,
  breaks?: VariationBreakEntry[],
  untested?: ForgeVariationUntested[]
): string | null => {
  if (!redesign) return null;

  const lines: string[] = ["Redesign (single-lever attempts)"];
  if (redesign.candidateTitle) {
    lines.push(`Candidate: ${redesign.candidateTitle}`);
  }

  if (breaks && breaks.length > 0) {
    const breakGroups = groupBreaksBySubsystem(breaks);
    if (breakGroups) {
      lines.push("Breaks to fix:");
      for (const group of breakGroups) {
        const text = group.items
          .map((item) => `${item.label} (under ${item.underConditions.join(", ")})`)
          .join("; ");
        lines.push(`  - ${group.label}: ${text}`);
      }
    } else {
      lines.push(
        `Breaks to fix: ${breaks.map((item) => `${item.label} (under ${item.underConditions.join(", ")})`).join("; ")}.`
      );
    }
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

  const attemptGroups = groupRedesignAttemptsBySubsystem(redesign.attempts, breaks);
  if (attemptGroups) {
    for (const group of attemptGroups) {
      lines.push(`Attempts — ${group.label}:`);
      for (const attempt of group.attempts) {
        lines.push(formatAttemptPdfLine(attempt));
      }
    }
  } else {
    lines.push("Attempts:");
    if (redesign.attempts.length === 0) {
      lines.push("  - None");
    } else {
      for (const attempt of redesign.attempts) {
        lines.push(formatAttemptPdfLine(attempt));
      }
    }
  }

  if (untested && untested.length > 0) {
    lines.push(
      `Untested parts (not repaired): ${untested
        .map((item) => `${formatSubsystemLabel(item.subsystem)} (${item.why})`)
        .join("; ")}.`
    );
  }

  return lines.join("\n");
};

export const formatRedesignPathPdfSection = (
  redesignPath?: ForgeRedesignPath,
  breaks?: VariationBreakEntry[]
): string | null => {
  if (!redesignPath) return null;

  const lines: string[] = [
    "Redesign path (multi-step)",
    "Note: multi-step redesign paths and material levers are computational predictions, not tested builds.",
  ];

  const pathSubsystems = getPathSubsystems(redesignPath.steps, breaks);
  if (pathSubsystems.length > 1) {
    lines.push(`Cross-subsystem path: ${pathSubsystems.map(formatSubsystemLabel).join(" -> ")}.`);
  }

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
    const stepSub = resolveRepairSubsystem(step.variable, step.fixed, breaks);
    const subTag = stepSub ? `[${formatSubsystemLabel(stepSub)}] ` : "";
    lines.push(
      `  ${index + 1}. ${subTag}${step.label} (${step.variable}: ${step.from} -> ${step.to}) — breaks ${step.breaksBefore} -> ${step.breaksAfter}; fixed: ${fixedText}`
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

export const formatMarginPdfSection = (
  margin?: ForgeMarginReport,
  stressMix?: ForgeStressMixReport
): string | null => {
  const lines = formatMarginTextLines(margin, stressMix);
  return lines.length > 0 ? lines.join("\n") : null;
};

export const formatHardeningPdfSection = (
  hardening?: ForgeHardeningReport
): string | null => {
  const lines = formatHardeningTextLines(hardening);
  return lines.length > 0 ? lines.join("\n") : null;
};

export const formatBuildRoutePdfSection = (
  route?: ForgeBuildRoute
): string | null => {
  const lines = formatBuildRouteTextLines(route);
  return lines.length > 0 ? lines.join("\n") : null;
};

export const formatSecondarySurvivalPdfSection = (
  explorer?: ForgeExplorerReport
): string | null => {
  const statuses = formatSecondaryDisciplineStatus(explorer);
  if (statuses.length === 0) return null;

  const lines: string[] = ["Secondary discipline survival"];
  for (const item of statuses) {
    lines.push(
      `Discipline — ${formatSubsystemLabel(item.domain)}${item.candidateTitle ? ` (${item.candidateTitle})` : ""}:`
    );
    if (item.status === "stressed" && item.survival?.variation) {
      lines.push(`  - Stressed: ${item.detail}`);
      for (const broken of item.survival.variation.broke) {
        const conds = broken.underConditions.length > 0 ? broken.underConditions.join(", ") : "unspecified condition";
        lines.push(`  - Broken: ${broken.label} (${conds})`);
      }
      for (const survived of item.survival.variation.survived) {
        lines.push(`  - Survived: ${survived}`);
      }
      for (const untested of item.survival.variation.untested ?? []) {
        lines.push(`  - Untested: ${formatSubsystemLabel(untested.subsystem)} (${untested.why})`);
      }
      if (item.survival.redesign?.kept) {
        lines.push(
          `  - Kept repair (prediction): ${item.survival.redesign.kept.label} (${item.survival.redesign.kept.breaksBefore} -> ${item.survival.redesign.kept.breaksAfter} breaks)`
        );
      }
    } else {
      const label = item.status === "skipped-for-time" ? "skipped for time" : "never stressed";
      lines.push(`  - Status: ${label} (${item.detail}). Untested is not survival.`);
    }
    if (item.survival?.margin || item.survival?.stressMix) {
      const marginLines = formatMarginTextLines(item.survival.margin, item.survival.stressMix);
      for (const line of marginLines.slice(1)) {
        lines.push(line.startsWith("  ") ? line : `  - ${line}`);
      }
    }
    if (item.survival?.hardening) {
      const hardeningLines = formatHardeningTextLines(item.survival.hardening);
      for (const line of hardeningLines.slice(1)) {
        lines.push(line.startsWith("  ") ? line : `  - ${line}`);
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
  margin,
  stressMix,
  hardening,
  buildRoute,
  explorer,
}: {
  jobId: string;
  job?: PdfJobRecord;
  variation?: ForgeVariationReport;
  redesign?: ForgeRedesignReport;
  redesignPath?: ForgeRedesignPath;
  margin?: ForgeMarginReport;
  stressMix?: ForgeStressMixReport;
  hardening?: ForgeHardeningReport;
  buildRoute?: ForgeBuildRoute;
  explorer?: ForgeExplorerReport;
}): Uint8Array => {
  const resolvedExplorer = explorer ?? job?.explorer;
  const resolvedVariation = variation ?? job?.variation ?? resolvedExplorer?.variation;
  const resolvedRedesign = redesign ?? job?.redesign ?? resolvedExplorer?.redesign;
  const resolvedRedesignPath = redesignPath ?? job?.redesignPath ?? resolvedExplorer?.redesignPath;
  const resolvedMargin = margin ?? job?.margin ?? resolvedExplorer?.margin;
  const resolvedStressMix = stressMix ?? job?.stressMix ?? resolvedExplorer?.stressMix;
  const resolvedHardening = hardening ?? job?.hardening ?? resolvedExplorer?.hardening;
  const resolvedBuildRoute = buildRoute ?? job?.buildRoute ?? resolvedExplorer?.buildRoute;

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
  pushSectionBlocks(
    blocks,
    formatRedesignPdfSection(resolvedRedesign, resolvedVariation?.broke, resolvedVariation?.untested)
  );
  pushSectionBlocks(
    blocks,
    formatRedesignPathPdfSection(resolvedRedesignPath, resolvedVariation?.broke)
  );
  blocks.push(...buildMarginPdfBlocks(resolvedMargin, resolvedStressMix));
  pushSectionBlocks(blocks, formatHardeningPdfSection(resolvedHardening));
  pushSectionBlocks(blocks, formatBuildRoutePdfSection(resolvedBuildRoute));
  pushSectionBlocks(blocks, formatSecondarySurvivalPdfSection(resolvedExplorer));

  return buildPdfFromBlocks(blocks);
};

export const JobExportPdf = ({
  jobId,
  job,
  variation,
  redesign,
  redesignPath,
  margin,
  stressMix,
  hardening,
  buildRoute,
  explorer,
}: JobExportPdfProps) => {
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

      let resolvedExplorer = explorer ?? resolvedJob?.explorer;
      let resolvedVariation = variation ?? resolvedJob?.variation ?? resolvedExplorer?.variation;
      let resolvedRedesign = redesign ?? resolvedJob?.redesign ?? resolvedExplorer?.redesign;
      let resolvedRedesignPath =
        redesignPath ?? resolvedJob?.redesignPath ?? resolvedExplorer?.redesignPath;
      let resolvedMargin = margin ?? resolvedJob?.margin ?? resolvedExplorer?.margin;
      let resolvedStressMix = stressMix ?? resolvedJob?.stressMix ?? resolvedExplorer?.stressMix;
      let resolvedHardening = hardening ?? resolvedJob?.hardening ?? resolvedExplorer?.hardening;
      let resolvedBuildRoute = buildRoute ?? resolvedJob?.buildRoute ?? resolvedExplorer?.buildRoute;

      if (
        (!resolvedExplorer ||
          !resolvedVariation ||
          !resolvedRedesign ||
          !resolvedRedesignPath ||
          !resolvedMargin ||
          !resolvedStressMix ||
          !resolvedHardening ||
          !resolvedBuildRoute) &&
        window.forge?.getReportByJob
      ) {
        const report = await window.forge.getReportByJob(jobId).catch(() => null);
        const fetchedExplorer = extractJobExplorer(report);
        if (fetchedExplorer) {
          resolvedExplorer = resolvedExplorer ?? fetchedExplorer;
          resolvedVariation = resolvedVariation ?? fetchedExplorer.variation;
          resolvedRedesign = resolvedRedesign ?? fetchedExplorer.redesign;
          resolvedRedesignPath = resolvedRedesignPath ?? fetchedExplorer.redesignPath;
          resolvedMargin = resolvedMargin ?? fetchedExplorer.margin;
          resolvedStressMix = resolvedStressMix ?? fetchedExplorer.stressMix;
          resolvedHardening = resolvedHardening ?? fetchedExplorer.hardening;
          resolvedBuildRoute = resolvedBuildRoute ?? fetchedExplorer.buildRoute;
        }
      }

      const pdfBytes = buildJobPdfBytes({
        jobId,
        job: resolvedJob,
        variation: resolvedVariation,
        redesign: resolvedRedesign,
        redesignPath: resolvedRedesignPath,
        margin: resolvedMargin,
        stressMix: resolvedStressMix,
        hardening: resolvedHardening,
        buildRoute: resolvedBuildRoute,
        explorer: resolvedExplorer,
      });
      const filename = `run-${jobId}.pdf`;
      downloadPdfBytes(filename, pdfBytes);
      notify(savedMessage(filename, isWebMode()));
    } catch {
      notify("Unable to export PDF.");
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <button
      type="button"
      className="primary export-choice"
      onClick={handleExport}
      disabled={isExporting}
    >
      <span className="export-choice__label">{isExporting ? "Exporting..." : "Run log (PDF)"}</span>
      <span className="export-choice__what">Steps and messages from this run, ready to share</span>
    </button>
  );
};
