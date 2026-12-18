import { formatSubsystemLabel } from "./redesignFormat";

export const SAMPLE_SHARE_EXACT_LABEL = "share of sampled combinations within these ranges";

export const formatFactor = (factor: number): string => {
  if (!Number.isFinite(factor)) return "n/a";
  return Number(factor.toFixed(2)).toString();
};

export const formatMarginNumber = (value: number): string => {
  if (!Number.isFinite(value)) return "n/a";
  if (Number.isInteger(value)) return value.toLocaleString("en-GB");
  const abs = Math.abs(value);
  if (abs >= 100) return value.toFixed(1);
  if (abs >= 1) return Number(value.toFixed(3)).toString();
  return Number(value.toPrecision(3)).toString();
};

export const formatSharePct = (share: number): string => {
  if (!Number.isFinite(share)) return "n/a";
  return `${Number((share * 100).toFixed(1))}%`;
};

export type SubsystemMarginGroup = {
  subsystem: string;
  label: string;
  items: ForgeMarginAxisResult[];
};

export const groupMarginsBySubsystem = (margins: ForgeMarginAxisResult[]): SubsystemMarginGroup[] => {
  const groups = new Map<string, ForgeMarginAxisResult[]>();
  for (const item of margins) {
    const key = item.subsystem || "general";
    const existing = groups.get(key) ?? [];
    existing.push(item);
    groups.set(key, existing);
  }
  return [...groups.entries()].map(([subsystem, items]) => ({
    subsystem,
    label: formatSubsystemLabel(subsystem),
    items,
  }));
};

export const isStoppedEarly = (
  reason: ForgeMarginReport["stoppedBecause"] | ForgeStressMixReport["stoppedBecause"]
): boolean => reason === "budget" || reason === "cancelled";

export const formatMarginStopReason = (
  reason: ForgeMarginReport["stoppedBecause"] | ForgeStressMixReport["stoppedBecause"]
): string => {
  switch (reason) {
    case "complete":
      return "completed";
    case "budget":
      return "reached the time budget";
    case "cancelled":
      return "stopped early (cancelled)";
    case "no-axes":
      return "no sweepable operating axis";
  }
};

export const formatAxisHeadline = (item: ForgeMarginAxisResult): string => {
  if (item.noLine) {
    return `no pass/fail line — ${item.noLine} (no line drawn is not a pass)`;
  }
  if (item.error) {
    const partial =
      item.searchedTo !== undefined ? ` (held to ${formatFactor(item.searchedTo)}× before stopping)` : "";
    return `not measured — ${item.error}${partial}`;
  }
  if (item.flipFactor !== undefined) {
    return `breaks at ${formatFactor(item.flipFactor)}× the stated ${item.label}`;
  }
  return `held to ${formatFactor(item.searchedTo ?? 1)}× (end of range searched, not a claim of no limit)`;
};

export const formatCornerFactors = (factors: Record<string, number>): string => {
  const entries = Object.entries(factors);
  if (entries.length === 0) return "none";
  return entries.map(([axis, factor]) => `${axis} ${formatFactor(factor)}×`).join(", ");
};

export const formatMarginTextLines = (
  margin?: ForgeMarginReport,
  stressMix?: ForgeStressMixReport
): string[] => {
  if (!margin && !stressMix) return [];

  const lines: string[] = [
    "Margins and combined stress mix",
    "Note: margins, pairwise combined faults, worst-case corners, and sampled combinations are computational predictions from the lab tools, not tested physical builds.",
  ];

  const candidateTitle = margin?.candidateTitle || stressMix?.candidateTitle;
  if (candidateTitle) {
    lines.push(`Candidate: ${candidateTitle}`);
  }

  if (margin) {
    lines.push("Breaking points by axis:");
    if (margin.error) {
      lines.push(`  - Status: not measured (${margin.error})`);
    } else if (margin.noAxes || margin.stoppedBecause === "no-axes") {
      lines.push(
        margin.noAxes
          ? `  - Status: not run (no sweepable axis in ${margin.noAxes.domain}: ${margin.noAxes.why})`
          : "  - Status: not run (no sweepable operating axis)."
      );
    } else if (!margin.attempted) {
      lines.push(
        isStoppedEarly(margin.stoppedBecause)
          ? `  - Status: not run (${formatMarginStopReason(margin.stoppedBecause)}; unmeasured checks are not a pass).`
          : "  - Status: not run."
      );
    } else if (margin.margins.length === 0) {
      lines.push("  - None recorded.");
    } else {
      for (const item of margin.margins) {
        const sub = formatSubsystemLabel(item.subsystem);
        const headline = formatAxisHeadline(item);
        const details: string[] = [];
        if (item.headroomPct !== undefined && item.flipFactor !== undefined && !item.noLine && !item.error) {
          details.push(`${formatMarginNumber(item.headroomPct)}% headroom`);
        }
        if (item.flipVerdict && item.flipFactor !== undefined) {
          details.push(`verdict ${item.nominalVerdict} -> ${item.flipVerdict}`);
        } else if (!item.noLine && !item.error) {
          details.push(`nominal verdict: ${item.nominalVerdict}`);
        }
        if (item.nominalValue !== undefined && item.flipValue !== undefined && item.flipFactor !== undefined) {
          details.push(`${formatMarginNumber(item.nominalValue)} -> ${formatMarginNumber(item.flipValue)}`);
        }
        details.push(`${item.labCalls} lab ${item.labCalls === 1 ? "call" : "calls"}`);
        lines.push(`  - [${sub}] ${item.label} (${item.variable}): ${headline} (${details.join("; ")})`);
      }
    }

    if (margin.notReached && margin.notReached.length > 0) {
      lines.push(
        `  - Not reached (${formatMarginStopReason(margin.stoppedBecause)}): ${margin.notReached.join(", ")}.`
      );
    } else if (isStoppedEarly(margin.stoppedBecause)) {
      lines.push(
        `  - Stopped early (${formatMarginStopReason(margin.stoppedBecause)}): stopped before every check finished; unmeasured checks are not a pass.`
      );
    }

    if (margin.combined.length > 0) {
      lines.push("Pairwise combined faults:");
      for (const pair of margin.combined) {
        const status = pair.verdict === "not-run" || pair.error
          ? "not run"
          : pair.failedTogether
            ? "fails together"
            : "holds together";
        const pct = Math.round(pair.fractionOfEachMargin * 100);
        const factorText = pair.factors.map((f) => `${formatFactor(f)}×`).join(", ");
        const detail = pair.error ? `${pair.note} (${pair.error})` : pair.note;
        lines.push(
          `  - ${pair.label} — ${status} at ${pct}% of each margin (${factorText}; verdict: ${pair.verdict}). ${detail}`
        );
      }
    }
  }

  if (stressMix) {
    lines.push("Combined stress mix:");
    if (stressMix.error) {
      lines.push(`  - Status: not measured (${stressMix.error})`);
    } else if (stressMix.noAxes || stressMix.stoppedBecause === "no-axes") {
      lines.push(
        stressMix.noAxes
          ? `  - Status: not run (no sweepable axis in ${stressMix.noAxes.domain}: ${stressMix.noAxes.why})`
          : "  - Status: not run (no sweepable operating axis)."
      );
    } else if (!stressMix.attempted) {
      lines.push(
        isStoppedEarly(stressMix.stoppedBecause)
          ? `  - Status: not run (${formatMarginStopReason(stressMix.stoppedBecause)}; unmeasured checks are not a pass).`
          : "  - Status: not run."
      );
    } else if (stressMix.subsystems.length === 0) {
      lines.push("  - None recorded.");
    } else {
      for (const sub of stressMix.subsystems) {
        const subLabel = sub.label || formatSubsystemLabel(sub.subsystem);
        if (sub.noLine) {
          lines.push(`  - ${subLabel}: no pass/fail line — ${sub.noLine} (no line drawn is not a pass)`);
          continue;
        }
        if (sub.error) {
          lines.push(`  - ${subLabel}: not measured — ${sub.error}`);
          continue;
        }
        const rangeText = sub.axes
          .map((axis) => `${axis.label} (${formatFactor(axis.minFactor)}× to ${formatFactor(axis.maxFactor)}×, worst ${formatFactor(axis.worstFactor)}×)`)
          .join("; ");
        if (rangeText) {
          lines.push(`  - ${subLabel} ranges (nominal ${sub.nominalVerdict}): ${rangeText}`);
        }
        if (sub.corner) {
          const cornerStatus = sub.corner.error
            ? `not run (${sub.corner.error})`
            : sub.corner.held
              ? `holds (${sub.corner.verdict})`
              : `breaks (${sub.corner.verdict})`;
          const factorText = formatCornerFactors(sub.corner.factors);
          lines.push(
            `  - ${subLabel} worst-case corner: ${cornerStatus} at [${factorText}]${sub.corner.note ? `. ${sub.corner.note}` : ""}`
          );
        }
        if (sub.sample) {
          const sampleLabel = sub.sample.label || SAMPLE_SHARE_EXACT_LABEL;
          if (sub.sample.trials === 0) {
            lines.push(`  - ${subLabel} ${sampleLabel}: not run (0 sampled trials completed; not a pass)`);
          } else {
            const notRunNote = sub.sample.notRun ? `, ${sub.sample.notRun} refused by the lab` : "";
            /*
             * The fraction has to be over the same trials the share is.
             *
             * `share` and the Wilson interval are both over the combinations
             * the lab actually judged, so printing held/trials beside the
             * percentage put two different denominators next to each other:
             * a refused trial made "10%" sit next to "3/40", which is 7.5%.
             */
            const judged = sub.sample.held + sub.sample.broke;
            lines.push(
              `  - ${subLabel} ${sampleLabel}: ${formatSharePct(sub.sample.share)} (${sub.sample.held}/${judged} judged held, ${sub.sample.broke} broke${notRunNote}; 95% Wilson interval ${formatSharePct(sub.sample.wilsonLow)} to ${formatSharePct(sub.sample.wilsonHigh)}; seed ${sub.sample.seed})`
            );
          }
        }
      }
    }

    if (stressMix.notReached && stressMix.notReached.length > 0) {
      lines.push(
        `  - Not reached (${formatMarginStopReason(stressMix.stoppedBecause)}): ${stressMix.notReached.join(", ")}.`
      );
    } else if (isStoppedEarly(stressMix.stoppedBecause)) {
      lines.push(
        `  - Stopped early (${formatMarginStopReason(stressMix.stoppedBecause)}): stopped before every check finished; unmeasured checks are not a pass.`
      );
    }
  }

  return lines;
};
