import React from "react";
import { notify } from "../../lib/toast";
import { isWebMode } from "../../web-helpers";
import { savedMessage } from "../common/download";
import { formatBuildRouteTextLines } from "./buildRouteFormat";
import { formatHardeningTextLines } from "./hardeningFormat";
import {
  SAMPLE_SHARE_EXACT_LABEL,
  formatAxisHeadline,
  formatCornerFactors,
  formatFactor,
  formatMarginNumber,
  formatMarginStopReason,
  formatSharePct,
  isStoppedEarly,
} from "./marginFormat";
import {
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
  margin?: ForgeMarginReport;
  stressMix?: ForgeStressMixReport;
  hardening?: ForgeHardeningReport;
  buildRoute?: ForgeBuildRoute;
  explorer?: ForgeExplorerReport;
};

type JobExportProps = {
  job: JobRecord;
  variation?: ForgeVariationReport;
  redesign?: ForgeRedesignReport;
  redesignPath?: ForgeRedesignPath;
  margin?: ForgeMarginReport;
  stressMix?: ForgeStressMixReport;
  hardening?: ForgeHardeningReport;
  buildRoute?: ForgeBuildRoute;
  explorer?: ForgeExplorerReport;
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

const pushMarkdownSurvivedAndBroken = (
  lines: string[],
  survived: string[],
  broke: VariationBreakEntry[],
  headingLevel: "###" | "####"
) => {
  lines.push(`${headingLevel} Survived figures`);
  if (survived.length === 0) {
    lines.push("- None");
  } else {
    for (const label of survived) {
      lines.push(`- ${label}`);
    }
  }
  lines.push("");

  lines.push(`${headingLevel} Broken figures`);
  if (broke.length === 0) {
    lines.push("- None");
  } else {
    for (const item of broke) {
      const conditions = item.underConditions.length > 0 ? item.underConditions.join(", ") : "unspecified condition";
      lines.push(`- ${item.label} (broken under: ${conditions})`);
    }
  }
  lines.push("");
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

  const groups = hasSubsystemAttribution(variation) ? groupVariationBySubsystem(variation) : [];
  if (groups.length > 0) {
    for (const group of groups) {
      lines.push(`### Subsystem: ${group.label}`, "");
      pushMarkdownSurvivedAndBroken(lines, group.survived, group.broke, "####");
    }
  } else {
    pushMarkdownSurvivedAndBroken(lines, variation.survived, variation.broke, "###");
  }

  const untestedList = variation.untested ?? [];
  if (untestedList.length > 0) {
    lines.push("### Untested parts (untested is not survival)");
    for (const item of untestedList) {
      lines.push(`- ${formatSubsystemLabel(item.subsystem)}: ${item.why}`);
    }
    lines.push("");
  }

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

const formatAttemptMarkdownLine = (attempt: ForgeRedesignAttempt): string => {
  if (attempt.verdict === "not-run") {
    return `- ${attempt.label} (${attempt.variable}: ${attempt.from} -> ${attempt.to}) — not run${attempt.note ? `: ${attempt.note}` : ""}`;
  }
  const fixedText = attempt.fixed.length > 0 ? attempt.fixed.join(", ") : "none";
  const regressedText = attempt.regressed.length > 0 ? attempt.regressed.join(", ") : "none";
  return `- ${attempt.label} (${attempt.variable}: ${attempt.from} -> ${attempt.to}) — ${attempt.verdict}; breaks ${attempt.breaksBefore} -> ${attempt.breaksAfter}; fixed: ${fixedText}; regressed: ${regressedText}${attempt.note ? ` (${attempt.note})` : ""}`;
};

export const formatRedesignMarkdown = (
  redesign?: ForgeRedesignReport,
  breaks?: VariationBreakEntry[],
  untested?: ForgeVariationUntested[]
): string => {
  if (!redesign) return "";

  const lines: string[] = ["", "## Redesign (single-lever attempts)", ""];
  if (redesign.candidateTitle) {
    lines.push(`Candidate: ${redesign.candidateTitle}`, "");
  }

  if (breaks && breaks.length > 0) {
    const breakGroups = groupBreaksBySubsystem(breaks);
    if (breakGroups) {
      lines.push("### Breaks to fix");
      for (const group of breakGroups) {
        const text = group.items
          .map((item) => `${item.label} (under ${item.underConditions.join(", ")})`)
          .join("; ");
        lines.push(`- ${group.label}: ${text}`);
      }
      lines.push("");
    } else {
      lines.push(
        `Breaks to fix: ${breaks.map((item) => `${item.label} (under ${item.underConditions.join(", ")})`).join("; ")}.`,
        ""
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
      "Note: any kept design change or material lever is a computational prediction from the lab tools, not a tested build."
    );
  } else {
    lines.push("Status: no single change lowered breaks without regressions.");
  }

  lines.push("", "### Attempts");
  if (redesign.attempts.length === 0) {
    lines.push("- None");
  } else {
    const attemptGroups = groupRedesignAttemptsBySubsystem(redesign.attempts, breaks);
    if (attemptGroups) {
      for (const group of attemptGroups) {
        lines.push("", `#### Subsystem: ${group.label}`);
        for (const attempt of group.attempts) {
          lines.push(formatAttemptMarkdownLine(attempt));
        }
      }
    } else {
      for (const attempt of redesign.attempts) {
        lines.push(formatAttemptMarkdownLine(attempt));
      }
    }
  }

  if (untested && untested.length > 0) {
    lines.push(
      "",
      `Untested parts (not repaired): ${untested
        .map((item) => `${formatSubsystemLabel(item.subsystem)} (${item.why})`)
        .join("; ")}.`
    );
  }

  return lines.join("\n");
};

export const formatRedesignPathMarkdown = (
  redesignPath?: ForgeRedesignPath,
  breaks?: VariationBreakEntry[]
): string => {
  if (!redesignPath) return "";

  const lines: string[] = [
    "",
    "## Redesign path (multi-step)",
    "",
    "Note: multi-step redesign paths and material levers are computational predictions from re-running the same real lab tools, not tested builds.",
    "",
  ];

  const pathSubsystems = getPathSubsystems(redesignPath.steps, breaks);
  if (pathSubsystems.length > 1) {
    lines.push(`Cross-subsystem path: ${pathSubsystems.map(formatSubsystemLabel).join(" -> ")}.`, "");
  }

  if (isPathNotRun(redesignPath)) {
    const explicitlyNotRun = isExplicitlyNotRun(redesignPath);
    lines.push(
      `Status: ${explicitlyNotRun ? "not run" : "no path found"}.`,
      `Stopped because: ${formatStopReason(redesignPath.stoppedBecause)}.`
    );
    if (pathStillBreaking(redesignPath).length > 0) {
      lines.push("", "### Still breaks");
      for (const item of pathStillBreaking(redesignPath)) {
        lines.push(`- ${item}`);
      }
    }
    return lines.join("\n");
  }

  lines.push("### Steps");
  redesignPath.steps.forEach((step, index) => {
    const fixedText = step.fixed.length > 0 ? step.fixed.join(", ") : "none";
    const stepSub = resolveRepairSubsystem(step.variable, step.fixed, breaks);
    const subTag = stepSub ? `[${formatSubsystemLabel(stepSub)}] ` : "";
    lines.push(
      `${index + 1}. ${subTag}${step.label} (${step.variable}: ${step.from} -> ${step.to}) — breaks ${step.breaksBefore} -> ${step.breaksAfter}; fixed: ${fixedText}`
    );
  });

  lines.push("");
  if (isPathFullySurvived(redesignPath)) {
    lines.push("Outcome: survives every tested condition (computational prediction, not a tested build).");
  } else {
    lines.push(
      `Outcome: did not survive every tested condition.`,
      `Stopped because: ${formatStopReason(redesignPath.stoppedBecause)}.`,
      "",
      "### Still breaks"
    );
    if (pathStillBreaking(redesignPath).length === 0) {
      lines.push("- Unspecified remaining breaks");
    } else {
      for (const item of pathStillBreaking(redesignPath)) {
        lines.push(`- ${item}`);
      }
    }
  }

  return lines.join("\n");
};

export const formatMarginMarkdown = (
  margin?: ForgeMarginReport,
  stressMix?: ForgeStressMixReport
): string => {
  if (!margin && !stressMix) return "";

  const lines: string[] = [
    "",
    "## Margins and combined stress mix",
    "",
    "Note: margins, pairwise combined faults, worst-case corners, and sampled combinations are computational predictions from the lab tools, not tested physical builds.",
    "",
  ];

  const candidateTitle = margin?.candidateTitle || stressMix?.candidateTitle;
  if (candidateTitle) {
    lines.push(`Candidate: ${candidateTitle}`, "");
  }

  if (margin) {
    lines.push("### Breaking points by axis");
    if (margin.error) {
      lines.push(`Status: not measured (${margin.error})`);
    } else if (margin.noAxes || margin.stoppedBecause === "no-axes") {
      lines.push(
        margin.noAxes
          ? `Status: not run (no sweepable axis in ${margin.noAxes.domain}: ${margin.noAxes.why})`
          : "Status: not run (no sweepable operating axis)."
      );
    } else if (!margin.attempted) {
      lines.push(
        isStoppedEarly(margin.stoppedBecause)
          ? `Status: not run (${formatMarginStopReason(margin.stoppedBecause)}; unmeasured checks are not a pass).`
          : "Status: not run."
      );
    } else if (margin.margins.length === 0) {
      lines.push("- None");
    } else {
      for (const item of margin.margins) {
        const sub = formatSubsystemLabel(item.subsystem);
        const headline = formatAxisHeadline(item);
        const extras: string[] = [];
        if (item.headroomPct !== undefined && item.flipFactor !== undefined && !item.noLine && !item.error) {
          extras.push(`${formatMarginNumber(item.headroomPct)}% headroom`);
        }
        if (item.flipVerdict && item.flipFactor !== undefined) {
          extras.push(`verdict ${item.nominalVerdict} -> ${item.flipVerdict}`);
        } else if (!item.noLine && !item.error) {
          extras.push(`nominal verdict: ${item.nominalVerdict}`);
        }
        if (item.nominalValue !== undefined && item.flipValue !== undefined && item.flipFactor !== undefined) {
          extras.push(`${formatMarginNumber(item.nominalValue)} -> ${formatMarginNumber(item.flipValue)}`);
        }
        extras.push(`${item.labCalls} lab ${item.labCalls === 1 ? "call" : "calls"}`);
        lines.push(`- [${sub}] ${item.label} (${item.variable}): ${headline} (${extras.join("; ")})`);
      }
    }

    if (margin.notReached && margin.notReached.length > 0) {
      lines.push(
        `- Not reached (${formatMarginStopReason(margin.stoppedBecause)}): ${margin.notReached.join(", ")}.`
      );
    } else if (isStoppedEarly(margin.stoppedBecause)) {
      lines.push(
        `- Stopped early (${formatMarginStopReason(margin.stoppedBecause)}): stopped before every check finished; unmeasured checks are not a pass.`
      );
    }
    lines.push("");

    if (margin.combined.length > 0) {
      lines.push("### Pairwise combined faults");
      for (const pair of margin.combined) {
        const status =
          pair.verdict === "not-run" || pair.error
            ? "not run"
            : pair.failedTogether
              ? "fails together"
              : "holds together";
        const pct = Math.round(pair.fractionOfEachMargin * 100);
        const factorText = pair.factors.map((f) => `${formatFactor(f)}×`).join(", ");
        const detail = pair.error ? `${pair.note} (${pair.error})` : pair.note;
        lines.push(
          `- ${pair.label} — ${status} at ${pct}% of each margin (${factorText}; verdict: ${pair.verdict}). ${detail}`
        );
      }
      lines.push("");
    }
  }

  if (stressMix) {
    lines.push("### Combined stress mix");
    if (stressMix.error) {
      lines.push(`Status: not measured (${stressMix.error})`);
    } else if (stressMix.noAxes || stressMix.stoppedBecause === "no-axes") {
      lines.push(
        stressMix.noAxes
          ? `Status: not run (no sweepable axis in ${stressMix.noAxes.domain}: ${stressMix.noAxes.why})`
          : "Status: not run (no sweepable operating axis)."
      );
    } else if (!stressMix.attempted) {
      lines.push(
        isStoppedEarly(stressMix.stoppedBecause)
          ? `Status: not run (${formatMarginStopReason(stressMix.stoppedBecause)}; unmeasured checks are not a pass).`
          : "Status: not run."
      );
    } else if (stressMix.subsystems.length === 0) {
      lines.push("- None");
    } else {
      for (const sub of stressMix.subsystems) {
        const subLabel = sub.label || formatSubsystemLabel(sub.subsystem);
        lines.push(`#### ${subLabel}`);
        if (sub.noLine) {
          lines.push(`- No pass/fail line: ${sub.noLine} (no line drawn is not a pass)`);
          continue;
        }
        if (sub.error) {
          lines.push(`- Not measured: ${sub.error}`);
          continue;
        }
        if (sub.axes.length > 0) {
          const ranges = sub.axes
            .map(
              (axis) =>
                `${axis.label} (${formatFactor(axis.minFactor)}× to ${formatFactor(axis.maxFactor)}×, worst ${formatFactor(axis.worstFactor)}×)`
            )
            .join("; ");
          lines.push(`- Stressor ranges (nominal ${sub.nominalVerdict}): ${ranges}`);
        }
        if (sub.corner) {
          const cornerStatus = sub.corner.error
            ? `not run (${sub.corner.error})`
            : sub.corner.held
              ? `holds (${sub.corner.verdict})`
              : `breaks (${sub.corner.verdict})`;
          lines.push(
            `- Worst-case corner verdict: ${cornerStatus} at [${formatCornerFactors(sub.corner.factors)}]${sub.corner.note ? `. ${sub.corner.note}` : ""}`
          );
        }
        if (sub.sample) {
          const sampleLabel = sub.sample.label || SAMPLE_SHARE_EXACT_LABEL;
          if (sub.sample.trials === 0) {
            lines.push(`- ${sampleLabel}: not run (0 sampled trials completed; not a pass)`);
          } else {
            const notRunText = sub.sample.notRun ? `, ${sub.sample.notRun} refused by the lab` : "";
            lines.push(
              // Over the judged trials, as the share and the interval are.
              `- ${sampleLabel}: ${formatSharePct(sub.sample.share)} (${sub.sample.held}/${sub.sample.held + sub.sample.broke} judged held, ${sub.sample.broke} broke${notRunText}; 95% Wilson interval ${formatSharePct(sub.sample.wilsonLow)} to ${formatSharePct(sub.sample.wilsonHigh)}; seed ${sub.sample.seed})`
            );
          }
        }
      }
    }

    if (stressMix.notReached && stressMix.notReached.length > 0) {
      lines.push(
        `- Not reached (${formatMarginStopReason(stressMix.stoppedBecause)}): ${stressMix.notReached.join(", ")}.`
      );
    } else if (isStoppedEarly(stressMix.stoppedBecause)) {
      lines.push(
        `- Stopped early (${formatMarginStopReason(stressMix.stoppedBecause)}): stopped before every check finished; unmeasured checks are not a pass.`
      );
    }
    lines.push("");
  }

  return lines.join("\n");
};

export const formatBuildRouteMarkdown = (route?: ForgeBuildRoute): string => {
  const textLines = formatBuildRouteTextLines(route);
  if (textLines.length === 0) return "";
  const lines: string[] = ["", `## ${textLines[0]}`, ""];
  let inStep = false;
  for (const line of textLines.slice(1)) {
    if (line.startsWith("  - ")) {
      lines.push(inStep ? `   - ${line.slice(4)}` : `- ${line.slice(4)}`);
    } else if (/^  \d+\. /.test(line)) {
      inStep = true;
      lines.push(line.slice(2));
    } else if (/^[A-Za-z][^:]*:$/.test(line.trim())) {
      inStep = false;
      lines.push("", `### ${line.trim().slice(0, -1)}`);
    } else {
      inStep = false;
      lines.push(line);
    }
  }
  lines.push("");
  return lines.join("\n");
};

export const formatHardeningMarkdown = (hardening?: ForgeHardeningReport): string => {
  const textLines = formatHardeningTextLines(hardening);
  if (textLines.length === 0) return "";
  const lines: string[] = ["", `## ${textLines[0]}`, ""];
  for (const line of textLines.slice(1)) {
    if (line.startsWith("  - ")) {
      lines.push(`- ${line.slice(4)}`);
    } else if (/^[A-Za-z][^:]*:$/.test(line.trim())) {
      lines.push("", `### ${line.trim().slice(0, -1)}`);
    } else {
      lines.push(line);
    }
  }
  lines.push("");
  return lines.join("\n");
};

export const formatSecondarySurvivalMarkdown = (explorer?: ForgeExplorerReport): string => {
  const statuses = formatSecondaryDisciplineStatus(explorer);
  if (statuses.length === 0) return "";

  const lines: string[] = ["", "## Secondary discipline survival", ""];
  for (const item of statuses) {
    lines.push(
      `### ${formatSubsystemLabel(item.domain)}${item.candidateTitle ? ` — ${item.candidateTitle}` : ""}`
    );
    if (item.status === "stressed" && item.survival?.variation) {
      lines.push(`Status: stressed (${item.detail})`);
      const subVariation = formatVariedConditionsMarkdown(item.survival.variation);
      if (subVariation) lines.push(subVariation);
      const subRedesign = formatRedesignMarkdown(
        item.survival.redesign,
        item.survival.variation.broke,
        item.survival.variation.untested
      );
      if (subRedesign) lines.push(subRedesign);
      const subPath = formatRedesignPathMarkdown(
        item.survival.redesignPath,
        item.survival.variation.broke
      );
      if (subPath) lines.push(subPath);
    } else {
      const label = item.status === "skipped-for-time" ? "skipped for time" : "never stressed";
      lines.push(`Status: ${label} (${item.detail}). Untested is not survival.`);
    }
    if (item.survival?.margin || item.survival?.stressMix) {
      const subMargin = formatMarginMarkdown(item.survival.margin, item.survival.stressMix);
      if (subMargin) lines.push(subMargin);
    }
    if (item.survival?.hardening) {
      const subHardening = formatHardeningMarkdown(item.survival.hardening);
      if (subHardening) lines.push(subHardening);
    }
    lines.push("");
  }

  return lines.join("\n");
};

export const formatJobMarkdown = (
  job: JobRecord,
  variation?: ForgeVariationReport,
  redesign?: ForgeRedesignReport,
  redesignPath?: ForgeRedesignPath,
  explorer?: ForgeExplorerReport,
  margin?: ForgeMarginReport,
  stressMix?: ForgeStressMixReport,
  hardening?: ForgeHardeningReport,
  buildRoute?: ForgeBuildRoute
): string => {
  const resolvedExplorer = explorer ?? job.explorer;
  const resolvedVariation = variation ?? job.variation ?? resolvedExplorer?.variation;
  const resolvedRedesign = redesign ?? job.redesign ?? resolvedExplorer?.redesign;
  const resolvedRedesignPath = redesignPath ?? job.redesignPath ?? resolvedExplorer?.redesignPath;
  const resolvedMargin = margin ?? job.margin ?? resolvedExplorer?.margin;
  const resolvedStressMix = stressMix ?? job.stressMix ?? resolvedExplorer?.stressMix;
  const resolvedHardening = hardening ?? job.hardening ?? resolvedExplorer?.hardening;
  const resolvedBuildRoute = buildRoute ?? job.buildRoute ?? resolvedExplorer?.buildRoute;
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

  const redesignSection = formatRedesignMarkdown(
    resolvedRedesign,
    resolvedVariation?.broke,
    resolvedVariation?.untested
  );
  if (redesignSection) {
    lines.push(redesignSection);
  }

  const redesignPathSection = formatRedesignPathMarkdown(
    resolvedRedesignPath,
    resolvedVariation?.broke
  );
  if (redesignPathSection) {
    lines.push(redesignPathSection);
  }

  const marginSection = formatMarginMarkdown(resolvedMargin, resolvedStressMix);
  if (marginSection) {
    lines.push(marginSection);
  }

  const hardeningSection = formatHardeningMarkdown(resolvedHardening);
  if (hardeningSection) {
    lines.push(hardeningSection);
  }

  const buildRouteSection = formatBuildRouteMarkdown(resolvedBuildRoute);
  if (buildRouteSection) {
    lines.push(buildRouteSection);
  }

  const secondarySection = formatSecondarySurvivalMarkdown(resolvedExplorer);
  if (secondarySection) {
    lines.push(secondarySection);
  }

  return lines.join("\n");
};

export const JobExport = ({ job, variation, redesign, redesignPath, margin, stressMix, hardening, buildRoute, explorer }: JobExportProps) => {
  const resolvedExplorer = explorer ?? job.explorer;
  const resolvedVariation = variation ?? job.variation ?? resolvedExplorer?.variation;
  const resolvedRedesign = redesign ?? job.redesign ?? resolvedExplorer?.redesign;
  const resolvedRedesignPath = redesignPath ?? job.redesignPath ?? resolvedExplorer?.redesignPath;
  const resolvedMargin = margin ?? job.margin ?? resolvedExplorer?.margin;
  const resolvedStressMix = stressMix ?? job.stressMix ?? resolvedExplorer?.stressMix;
  const resolvedHardening = hardening ?? job.hardening ?? resolvedExplorer?.hardening;
  const resolvedBuildRoute = buildRoute ?? job.buildRoute ?? resolvedExplorer?.buildRoute;

  const handleExportJson = () => {
    const filename = `run-${job.id}.json`;
    const payload = {
      ...job,
      ...(resolvedVariation ? { variation: resolvedVariation } : {}),
      ...(resolvedRedesign ? { redesign: resolvedRedesign } : {}),
      ...(resolvedRedesignPath ? { redesignPath: resolvedRedesignPath } : {}),
      ...(resolvedMargin ? { margin: resolvedMargin } : {}),
      ...(resolvedStressMix ? { stressMix: resolvedStressMix } : {}),
      ...(resolvedHardening ? { hardening: resolvedHardening } : {}),
      ...(resolvedBuildRoute ? { buildRoute: resolvedBuildRoute } : {}),
      ...(resolvedExplorer?.secondarySurvival
        ? { secondarySurvival: resolvedExplorer.secondarySurvival }
        : {}),
    };
    downloadBlob(filename, JSON.stringify(payload, null, 2), "application/json");
    notify(savedMessage(filename, isWebMode()));
  };

  const handleExportMarkdown = () => {
    const filename = `run-${job.id}.md`;
    downloadBlob(
      filename,
      formatJobMarkdown(
        job,
        resolvedVariation,
        resolvedRedesign,
        resolvedRedesignPath,
        resolvedExplorer,
        resolvedMargin,
        resolvedStressMix,
        resolvedHardening,
        resolvedBuildRoute
      ),
      "text/markdown;charset=utf-8"
    );
    notify(savedMessage(filename, isWebMode()));
  };

  return (
    <>
      <button type="button" className="ghost export-choice" onClick={handleExportMarkdown}>
        <span className="export-choice__label">Run log (Markdown)</span>
        <span className="export-choice__what">Steps and messages from this run, as text you can edit</span>
      </button>
      <button type="button" className="ghost export-choice" onClick={handleExportJson}>
        <span className="export-choice__label">Run data (JSON)</span>
        <span className="export-choice__what">Steps and messages from this run, as raw data for other tools</span>
      </button>
    </>
  );
};
