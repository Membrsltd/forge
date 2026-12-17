import {
  SAMPLE_SHARE_EXACT_LABEL,
  formatCornerFactors,
  formatMarginNumber,
  formatSharePct,
} from "./marginFormat";
import { formatSubsystemLabel } from "./redesignFormat";

export const HARDENING_COMPUTATIONAL_NOTE = "computational prediction, not a tested build";
export const HARDENING_OVERLAP_LABEL = "not shown to help";

const formatLeverValue = (value: number | string): string =>
  typeof value === "number" ? formatMarginNumber(value) : String(value);

export const isHardeningStoppedEarly = (
  reason: ForgeHardeningReport["stoppedBecause"]
): boolean => reason === "budget" || reason === "cancelled";

export const formatHardeningStopReason = (
  reason: ForgeHardeningReport["stoppedBecause"]
): string => {
  switch (reason) {
    case "complete":
      return "completed";
    case "budget":
      return "reached the time budget";
    case "cancelled":
      return "stopped early (cancelled)";
    case "nothing-to-harden":
      return "nothing to harden (no measured subsystem's worst-case corner broke)";
    case "no-lever":
      return "no controllable design lever available";
  }
};

export const wilsonIntervalsOverlap = (
  before: Pick<ForgeStressMixSample, "wilsonLow" | "wilsonHigh">,
  after: Pick<ForgeStressMixSample, "wilsonLow" | "wilsonHigh">
): boolean => before.wilsonLow <= after.wilsonHigh && after.wilsonLow <= before.wilsonHigh;

export const isAttemptOverlapping = (
  attempt: ForgeHardeningAttempt,
  beforeSample?: ForgeStressMixSample
): boolean => {
  if (attempt.intervalsOverlap === true) return true;
  if (attempt.intervalsOverlap === false) return false;
  if (beforeSample && attempt.sample) {
    return wilsonIntervalsOverlap(beforeSample, attempt.sample);
  }
  return false;
};

export const formatHardeningCornerSummary = (corner: ForgeStressMixCorner): string => {
  if (corner.error) return `not run (${corner.error})`;
  return corner.held ? `holds (${corner.verdict})` : `breaks (${corner.verdict})`;
};

export const formatHardeningSampleSummary = (sample: ForgeStressMixSample): string => {
  const judged = sample.held + sample.broke;
  if (sample.trials === 0 || judged === 0) {
    return `not run (0 sampled trials completed; not a pass; seed ${sample.seed})`;
  }
  const notRunNote = sample.notRun ? `, ${sample.notRun} refused by the lab` : "";
  return `${formatSharePct(sample.share)} (${sample.held}/${judged} judged held, ${sample.broke} broke${notRunNote}; 95% Wilson interval ${formatSharePct(sample.wilsonLow)} to ${formatSharePct(sample.wilsonHigh)}; seed ${sample.seed})`;
};

export const formatHardeningAttemptStatus = (
  attempt: ForgeHardeningAttempt,
  beforeSample?: ForgeStressMixSample
): string => {
  if (attempt.verdict === "kept") {
    return `kept (${HARDENING_COMPUTATIONAL_NOTE})`;
  }
  if (attempt.verdict === "not-run") {
    return "not kept (not run)";
  }
  const overlaps = isAttemptOverlapping(attempt, beforeSample);
  return overlaps ? `not kept (${HARDENING_OVERLAP_LABEL})` : "not kept";
};

export const formatHardeningTextLines = (hardening?: ForgeHardeningReport): string[] => {
  if (!hardening) return [];

  const lines: string[] = [
    "Hardening pass",
    `Note: any kept hardening change is a ${HARDENING_COMPUTATIONAL_NOTE}. Sampled shares report the ${SAMPLE_SHARE_EXACT_LABEL}, not a real-world failure rate.`,
  ];

  if (hardening.candidateTitle) {
    lines.push(`Candidate: ${hardening.candidateTitle}`);
  }

  if (hardening.error) {
    lines.push(`  - Status: not run (${hardening.error})`);
  } else if (hardening.noLever || hardening.stoppedBecause === "no-lever") {
    lines.push(
      hardening.noLever
        ? `  - Status: not run (no controllable design lever in ${hardening.noLever.domain}: ${hardening.noLever.why})`
        : `  - Status: not run (${formatHardeningStopReason("no-lever")}).`
    );
  } else if (hardening.stoppedBecause === "nothing-to-harden") {
    lines.push(`  - Status: ${formatHardeningStopReason("nothing-to-harden")}.`);
  } else if (!hardening.attempted) {
    lines.push(
      isHardeningStoppedEarly(hardening.stoppedBecause)
        ? `  - Status: not run (${formatHardeningStopReason(hardening.stoppedBecause)}; unmeasured checks are not a pass).`
        : "  - Status: not run."
    );
  } else if (hardening.subsystems.length === 0) {
    lines.push("  - No subsystems required hardening.");
  } else {
    for (const sub of hardening.subsystems) {
      const subLabel = sub.label || formatSubsystemLabel(sub.subsystem);
      lines.push(`${subLabel}:`);
      lines.push(`  - Trigger: ${sub.trigger}`);

      if (sub.error) {
        lines.push(`  - Status: not measured (${sub.error})`);
        continue;
      }

      if (sub.noLever) {
        lines.push(
          `  - Status: no controllable design lever in ${sub.noLever.domain}: ${sub.noLever.why}`
        );
      }

      const beforeCornerText = formatHardeningCornerSummary(sub.beforeCorner);
      const afterCornerText = sub.afterCorner
        ? formatHardeningCornerSummary(sub.afterCorner)
        : `unchanged (${beforeCornerText})`;
      const factorText = formatCornerFactors(sub.beforeCorner.factors);
      lines.push(
        `  - Worst-case corner (before -> after): ${beforeCornerText} -> ${afterCornerText} at [${factorText}]`
      );

      if (sub.beforeSample || sub.afterSample) {
        const sampleLabel =
          sub.afterSample?.label || sub.beforeSample?.label || SAMPLE_SHARE_EXACT_LABEL;
        if (sub.beforeSample && sub.afterSample) {
          const overlapNote = wilsonIntervalsOverlap(sub.beforeSample, sub.afterSample)
            ? ` (${HARDENING_OVERLAP_LABEL})`
            : "";
          lines.push(
            `  - ${sampleLabel} (before -> after): ${formatHardeningSampleSummary(sub.beforeSample)} -> ${formatHardeningSampleSummary(sub.afterSample)}${overlapNote}`
          );
        } else if (sub.beforeSample) {
          lines.push(
            `  - ${sampleLabel} (before): ${formatHardeningSampleSummary(sub.beforeSample)}`
          );
        } else if (sub.afterSample) {
          lines.push(
            `  - ${sampleLabel} (after): ${formatHardeningSampleSummary(sub.afterSample)}`
          );
        }
      }

      if (sub.kept) {
        lines.push(
          `  - Kept change (${HARDENING_COMPUTATIONAL_NOTE}): ${sub.kept.label} (${sub.kept.variable}: ${formatLeverValue(sub.kept.from)} -> ${formatLeverValue(sub.kept.to)}) — ${sub.kept.reason}`
        );
      } else if (!sub.noLever) {
        lines.push("  - Outcome: no lever kept.");
      }

      if (sub.attempts.length > 0) {
        lines.push("  - Levers tried:");
        for (const attempt of sub.attempts) {
          const status = formatHardeningAttemptStatus(attempt, sub.beforeSample);
          const overlaps = isAttemptOverlapping(attempt, sub.beforeSample);
          const parts: string[] = [
            `[${status}] ${attempt.label} (${attempt.variable}: ${formatLeverValue(attempt.from)} -> ${formatLeverValue(attempt.to)})`,
          ];
          if (attempt.corner) {
            parts.push(`corner ${formatHardeningCornerSummary(attempt.corner)}`);
          }
          if (attempt.sample) {
            const label = attempt.sample.label || SAMPLE_SHARE_EXACT_LABEL;
            parts.push(`${label}: ${formatHardeningSampleSummary(attempt.sample)}`);
          }
          const whyParts: string[] = [];
          if (attempt.reason) {
            whyParts.push(attempt.reason);
          }
          if (
            attempt.verdict !== "kept" &&
            overlaps &&
            !attempt.reason.toLowerCase().includes(HARDENING_OVERLAP_LABEL)
          ) {
            whyParts.push(`Wilson intervals overlap (${HARDENING_OVERLAP_LABEL}).`);
          }
          if (attempt.note) {
            whyParts.push(attempt.note);
          }
          if (attempt.error) {
            whyParts.push(`error: ${attempt.error}`);
          }
          if (whyParts.length > 0) {
            parts.push(`why: ${whyParts.join(" ")}`);
          }
          lines.push(`  - ${parts.join("; ")}`);
        }
      }
    }
  }

  if (hardening.notReached && hardening.notReached.length > 0) {
    lines.push(
      `  - Not reached (${formatHardeningStopReason(hardening.stoppedBecause)}): ${hardening.notReached.join(", ")}.`
    );
  } else if (isHardeningStoppedEarly(hardening.stoppedBecause)) {
    lines.push(
      `  - Stopped early (${formatHardeningStopReason(hardening.stoppedBecause)}): stopped before every check finished; unmeasured checks are not a pass.`
    );
  }

  return lines;
};
