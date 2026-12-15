import React, { useState } from "react";
import { notify } from "../../lib/toast";

type JobExportPdfProps = {
  jobId: string;
  variation?: ForgeVariationReport;
  redesign?: ForgeRedesignReport;
  redesignPath?: ForgeRedesignPath;
};

const formatStopReason = (reason: string): string => {
  const trimmed = reason.trim();
  if (!trimmed) return "no stop reason recorded";
  switch (trimmed.toLowerCase()) {
    case "max-steps":
      return "reached the 3-step limit";
    case "no-improvement":
    case "no-further-improvement":
      return "no further single change lowered breaks without regressions";
    case "aborted":
    case "cancelled":
      return "stopped early (cancelled)";
    case "no-lever":
      return "no usable design lever remained";
    case "not-run":
      return "path search was not run";
    case "survived-all":
      return "survived every tested condition";
    default:
      return trimmed;
  }
};

const isPathNotRun = (path: ForgeRedesignPath): boolean =>
  path.steps.length === 0 || /^not[-_\s]?run$/i.test(path.stoppedBecause.trim());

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
  } else if (
    redesign.kept &&
    redesign.attempts.some((attempt) => attempt.verdict === "kept" && attempt.lever === redesign.kept?.lever)
  ) {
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
    const explicitlyNotRun = /^not[-_\s]?run$/i.test(redesignPath.stoppedBecause.trim());
    lines.push(
      `Status: ${explicitlyNotRun ? "not run" : "no path found"}.`,
      `Stopped because: ${formatStopReason(redesignPath.stoppedBecause)}.`
    );
    if (redesignPath.remaining.length > 0) {
      lines.push("Still breaks:");
      for (const item of redesignPath.remaining) {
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

  if (redesignPath.survivesAll && redesignPath.remaining.length === 0) {
    lines.push("Outcome: survives every tested condition (computational prediction, not a tested build).");
  } else {
    lines.push(
      "Outcome: did not survive every tested condition.",
      `Stopped because: ${formatStopReason(redesignPath.stoppedBecause)}.`,
      "Still breaks:"
    );
    if (redesignPath.remaining.length === 0) {
      lines.push("  - Unspecified remaining breaks");
    } else {
      for (const item of redesignPath.remaining) {
        lines.push(`  - ${item}`);
      }
    }
  }

  return lines.join("\n");
};

export const JobExportPdf = ({ jobId, variation, redesign, redesignPath }: JobExportPdfProps) => {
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
  const redesignSummary = formatRedesignPdfSection(redesign);
  const redesignPathSummary = formatRedesignPathPdfSection(redesignPath);

  return (
    <button
      type="button"
      className="ghost"
      onClick={handleExport}
      disabled={isExporting}
      data-varied-conditions={variedConditionsSummary ?? undefined}
      data-redesign={redesignSummary ?? undefined}
      data-redesign-path={redesignPathSummary ?? undefined}
    >
      {isExporting ? "Exporting..." : "Export PDF"}
    </button>
  );
};
