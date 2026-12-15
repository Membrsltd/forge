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
  redesign?: ForgeRedesignReport;
  redesignPath?: ForgeRedesignPath;
  explorer?: ForgeExplorerReport;
};

type JobExportProps = {
  job: JobRecord;
  variation?: ForgeVariationReport;
  redesign?: ForgeRedesignReport;
  redesignPath?: ForgeRedesignPath;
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

export const formatRedesignMarkdown = (redesign?: ForgeRedesignReport): string => {
  if (!redesign) return "";

  const lines: string[] = ["", "## Redesign (single-lever attempts)", ""];
  if (redesign.candidateTitle) {
    lines.push(`Candidate: ${redesign.candidateTitle}`, "");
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
      "Note: any kept design change or material lever is a computational prediction from the lab tools, not a tested build."
    );
  } else {
    lines.push("Status: no single change lowered breaks without regressions.");
  }

  lines.push("", "### Attempts");
  if (redesign.attempts.length === 0) {
    lines.push("- None");
  } else {
    for (const attempt of redesign.attempts) {
      if (attempt.verdict === "not-run") {
        lines.push(
          `- ${attempt.label} (${attempt.variable}: ${attempt.from} -> ${attempt.to}) — not run${attempt.note ? `: ${attempt.note}` : ""}`
        );
        continue;
      }
      const fixedText = attempt.fixed.length > 0 ? attempt.fixed.join(", ") : "none";
      const regressedText = attempt.regressed.length > 0 ? attempt.regressed.join(", ") : "none";
      lines.push(
        `- ${attempt.label} (${attempt.variable}: ${attempt.from} -> ${attempt.to}) — ${attempt.verdict}; breaks ${attempt.breaksBefore} -> ${attempt.breaksAfter}; fixed: ${fixedText}; regressed: ${regressedText}${attempt.note ? ` (${attempt.note})` : ""}`
      );
    }
  }

  return lines.join("\n");
};

export const formatRedesignPathMarkdown = (redesignPath?: ForgeRedesignPath): string => {
  if (!redesignPath) return "";

  const lines: string[] = [
    "",
    "## Redesign path (multi-step)",
    "",
    "Note: multi-step redesign paths and material levers are computational predictions from re-running the same real lab tools, not tested builds.",
    "",
  ];

  if (isPathNotRun(redesignPath)) {
    const explicitlyNotRun = /^not[-_\s]?run$/i.test(redesignPath.stoppedBecause.trim());
    lines.push(
      `Status: ${explicitlyNotRun ? "not run" : "no path found"}.`,
      `Stopped because: ${formatStopReason(redesignPath.stoppedBecause)}.`
    );
    if (redesignPath.remaining.length > 0) {
      lines.push("", "### Still breaks");
      for (const item of redesignPath.remaining) {
        lines.push(`- ${item}`);
      }
    }
    return lines.join("\n");
  }

  lines.push("### Steps");
  redesignPath.steps.forEach((step, index) => {
    const fixedText = step.fixed.length > 0 ? step.fixed.join(", ") : "none";
    lines.push(
      `${index + 1}. ${step.label} (${step.variable}: ${step.from} -> ${step.to}) — breaks ${step.breaksBefore} -> ${step.breaksAfter}; fixed: ${fixedText}`
    );
  });

  lines.push("");
  if (redesignPath.survivesAll && redesignPath.remaining.length === 0) {
    lines.push("Outcome: survives every tested condition (computational prediction, not a tested build).");
  } else {
    lines.push(
      `Outcome: did not survive every tested condition.`,
      `Stopped because: ${formatStopReason(redesignPath.stoppedBecause)}.`,
      "",
      "### Still breaks"
    );
    if (redesignPath.remaining.length === 0) {
      lines.push("- Unspecified remaining breaks");
    } else {
      for (const item of redesignPath.remaining) {
        lines.push(`- ${item}`);
      }
    }
  }

  return lines.join("\n");
};

export const formatJobMarkdown = (
  job: JobRecord,
  variation?: ForgeVariationReport,
  redesign?: ForgeRedesignReport,
  redesignPath?: ForgeRedesignPath
): string => {
  const resolvedVariation = variation ?? job.variation ?? job.explorer?.variation;
  const resolvedRedesign = redesign ?? job.redesign ?? job.explorer?.redesign;
  const resolvedRedesignPath = redesignPath ?? job.redesignPath ?? job.explorer?.redesignPath;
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

  const redesignSection = formatRedesignMarkdown(resolvedRedesign);
  if (redesignSection) {
    lines.push(redesignSection);
  }

  const redesignPathSection = formatRedesignPathMarkdown(resolvedRedesignPath);
  if (redesignPathSection) {
    lines.push(redesignPathSection);
  }

  return lines.join("\n");
};

export const JobExport = ({ job, variation, redesign, redesignPath }: JobExportProps) => {
  const resolvedVariation = variation ?? job.variation ?? job.explorer?.variation;
  const resolvedRedesign = redesign ?? job.redesign ?? job.explorer?.redesign;
  const resolvedRedesignPath = redesignPath ?? job.redesignPath ?? job.explorer?.redesignPath;

  const handleExportJson = () => {
    const filename = `run-${job.id}.json`;
    const payload = {
      ...job,
      ...(resolvedVariation ? { variation: resolvedVariation } : {}),
      ...(resolvedRedesign ? { redesign: resolvedRedesign } : {}),
      ...(resolvedRedesignPath ? { redesignPath: resolvedRedesignPath } : {}),
    };
    downloadBlob(filename, JSON.stringify(payload, null, 2), "application/json");
  };

  const handleExportMarkdown = () => {
    const filename = `run-${job.id}.md`;
    downloadBlob(
      filename,
      formatJobMarkdown(job, resolvedVariation, resolvedRedesign, resolvedRedesignPath),
      "text/markdown;charset=utf-8"
    );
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
