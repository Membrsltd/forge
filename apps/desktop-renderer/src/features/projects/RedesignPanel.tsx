// Shows Forge's single-lever repair attempts and multi-step path to survival
// when the winning candidate breaks under varied real-world conditions.
//
// Honesty rules mirroring SurvivalPanel.tsx and labs/redesign.ts:
// 1. Only show measurements produced by re-running the real lab tools under the
//    same conditions; domains without levers state that plainly by name.
// 2. Never show a panel, attempt, or path as a success when it was not run.
// 3. Describe kept changes, material swaps, and multi-step paths as
//    computational predictions from the lab tools, not tested builds.

import {
  formatStopReason,
  formatSubsystemLabel,
  getPathSubsystems,
  groupBreaksBySubsystem,
  groupRedesignAttemptsBySubsystem,
  hasValidKeptAttempt,
  isExplicitlyNotRun,
  isPathFullySurvived,
  isPathNotRun,
  pathStillBreaking,
  resolveRepairSubsystem,
  type VariationBreakEntry,
} from "./redesignFormat";

const formatNumber = (value: number): string => {
  if (!Number.isFinite(value)) return "n/a";
  if (Number.isInteger(value)) return value.toLocaleString("en-GB");
  const abs = Math.abs(value);
  if (abs >= 100) return value.toFixed(1);
  if (abs >= 1) return Number(value.toFixed(3)).toString();
  return Number(value.toPrecision(3)).toString();
};

const formatValue = (value: number | string): string =>
  typeof value === "number" ? formatNumber(value) : value;

const formatNumericDeltaPct = (from: number | string, to: number | string): string | null => {
  if (typeof from !== "number" || typeof to !== "number") return null;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === 0) return null;
  const pct = Number((((to - from) / Math.abs(from)) * 100).toFixed(1));
  if (!Number.isFinite(pct)) return null;
  if (pct === 0) return "0%";
  return `${pct > 0 ? "+" : ""}${pct}%`;
};

const attemptVerdictDisplay = (
  verdict: ForgeRedesignAttempt["verdict"]
): { label: string; className: string } => {
  switch (verdict) {
    case "kept":
      return { label: "kept", className: "badge badge--go" };
    case "rejected":
      return { label: "rejected", className: "badge badge--nogo badge--overlap-high" };
    case "not-run":
      return { label: "not run", className: "badge badge--nogo badge--overlap-high" };
  }
};

const singleLeverSummaryBadge = (
  redesign: ForgeRedesignReport
): { label: string; className: string } => {
  const ranAttempts = redesign.attempts.filter((attempt) => attempt.verdict !== "not-run");
  if (ranAttempts.length === 0) {
    return { label: "not run", className: "badge badge--nogo badge--overlap-high" };
  }
  const keptMatches = hasValidKeptAttempt(redesign);
  if (keptMatches && redesign.kept) {
    if (redesign.kept.breaksAfter === 0) {
      return { label: "kept — 0 breaks remaining", className: "badge badge--go" };
    }
    const noun = redesign.kept.breaksAfter === 1 ? "break" : "breaks";
    return {
      label: `kept — ${redesign.kept.breaksAfter} ${noun} remaining`,
      className: "badge redesign__badge--partial",
    };
  }
  return { label: "no single change kept", className: "badge badge--nogo badge--overlap-high" };
};

const subsystemRepairBadge = (
  attempts: ForgeRedesignAttempt[],
  kept?: ForgeRedesignKept
): { label: string; className: string } => {
  const ranAttempts = attempts.filter((attempt) => attempt.verdict !== "not-run");
  if (ranAttempts.length === 0) {
    return { label: "not run", className: "badge badge--nogo badge--overlap-high" };
  }
  const keptAttempt = attempts.find((attempt) => attempt.verdict === "kept");
  if (keptAttempt) {
    const breaksAfter = kept?.lever === keptAttempt.lever ? kept.breaksAfter : keptAttempt.breaksAfter;
    if (breaksAfter === 0) {
      return { label: "repaired", className: "badge badge--go" };
    }
    return { label: "partial repair", className: "badge redesign__badge--partial" };
  }
  return { label: "not repaired", className: "badge badge--nogo badge--overlap-high" };
};

const AttemptItem = ({
  attempt,
  isKept,
}: {
  attempt: ForgeRedesignAttempt;
  isKept: boolean;
}) => {
  const badge = attemptVerdictDisplay(attempt.verdict);
  const deltaPct = formatNumericDeltaPct(attempt.from, attempt.to);

  return (
    <li className={isKept ? "redesign__attempt redesign__attempt--best" : "redesign__attempt"}>
      <div className="redesign__attempt-header">
        <span className={badge.className}>{badge.label}</span>
        <strong>{attempt.label}</strong>
      </div>

      <p className="redesign__detail">
        <strong>Variable:</strong> <code>{attempt.variable}</code>{" "}
        <span className="redesign__change-values">
          {formatValue(attempt.from)} → {formatValue(attempt.to)}
          {deltaPct ? ` (${deltaPct})` : ""}
        </span>
      </p>

      {attempt.verdict === "not-run" ? (
        <p className="redesign__detail redesign__muted">
          {attempt.note ?? "The lab did not return a measurement for this design change."}
        </p>
      ) : (
        <>
          <p className="redesign__detail">
            <strong>Breaking conditions:</strong> {attempt.breaksBefore} → {attempt.breaksAfter}
          </p>

          {attempt.fixed.length > 0 ? (
            <p className="redesign__detail">
              <span className="badge badge--go">fixed</span> {attempt.fixed.join("; ")}.
            </p>
          ) : (
            <p className="redesign__detail redesign__muted">Fixed: none.</p>
          )}

          {attempt.regressed.length > 0 ? (
            <p className="redesign__detail">
              <span className="badge badge--nogo badge--overlap-high">regressed</span>{" "}
              {attempt.regressed.join("; ")}.
            </p>
          ) : (
            <p className="redesign__detail redesign__muted">Regressed: none.</p>
          )}

          {attempt.note && <p className="redesign__cost">{attempt.note}</p>}
        </>
      )}
    </li>
  );
};

const SingleLeverSection = ({
  redesign,
  breaks,
}: {
  redesign: ForgeRedesignReport;
  breaks?: VariationBreakEntry[];
}) => {
  if (redesign.error) {
    return (
      <>
        <div className="redesign__verdict">
          <span className="badge badge--nogo badge--overlap-high">not run</span>
          <span className="redesign__intro">
            No redesign was run for <strong>{redesign.candidateTitle}</strong>. {redesign.error}
          </span>
        </div>
      </>
    );
  }

  if (redesign.noLever) {
    return (
      <div className="redesign__not-modelled">
        <p style={{ margin: "0 0 6px" }}>
          <span className="badge badge--nogo badge--overlap-high">no lever modelled</span>{" "}
          <strong>No controllable design lever in {redesign.noLever.domain}:</strong> {redesign.noLever.why} Untested is
          not repaired, and no line drawn is not a pass.
        </p>
      </div>
    );
  }

  if (!redesign.attempted) {
    return (
      <div className="redesign__verdict">
        <span className="badge">not run</span>
        <span className="redesign__intro">
          No redesign was run for <strong>{redesign.candidateTitle}</strong> because nothing broke under the varied
          conditions tried.
        </span>
      </div>
    );
  }

  const summary = singleLeverSummaryBadge(redesign);
  const ranCount = redesign.attempts.filter((attempt) => attempt.verdict !== "not-run").length;
  const attemptGroups = groupRedesignAttemptsBySubsystem(redesign.attempts, breaks);

  return (
    <>
      <div className="redesign__verdict">
        <span className={summary.className}>{summary.label}</span>
        <span className="redesign__intro">
          Tested {redesign.attempts.length} bounded single-variable{" "}
          {redesign.attempts.length === 1 ? "change" : "changes"} (including material swaps where modelled) on{" "}
          <strong>{redesign.candidateTitle}</strong> through the same real lab tools under the same conditions.{" "}
          {ranCount > 0 ? (
            <>
              Any kept change or material swap is a <strong>computational prediction, not a tested build</strong>.
            </>
          ) : (
            <>No attempt produced a usable lab measurement.</>
          )}
        </span>
      </div>

      {redesign.attempts.length > 0 ? (
        attemptGroups ? (
          attemptGroups.map((group) => {
            const badge = subsystemRepairBadge(group.attempts, redesign.kept);
            return (
              <section key={group.subsystem} className="redesign__subsystem">
                <div className="redesign__subsystem-header">
                  <strong>{group.label}</strong>
                  <span className={badge.className}>{badge.label}</span>
                </div>
                <ul className="redesign__attempts">
                  {group.attempts.map((attempt, index) => (
                    <AttemptItem
                      key={`${group.subsystem}-${attempt.lever}-${index}`}
                      attempt={attempt}
                      isKept={attempt.verdict === "kept" && redesign.kept?.lever === attempt.lever}
                    />
                  ))}
                </ul>
              </section>
            );
          })
        ) : (
          <ul className="redesign__attempts">
            {redesign.attempts.map((attempt, index) => (
              <AttemptItem
                key={`${attempt.lever}-${index}`}
                attempt={attempt}
                isKept={attempt.verdict === "kept" && redesign.kept?.lever === attempt.lever}
              />
            ))}
          </ul>
        )
      ) : (
        <p className="redesign__muted" style={{ margin: "6px 0 0" }}>
          No single-variable change was run.
        </p>
      )}
    </>
  );
};

const formatStillBreakingList = (
  redesignPath: ForgeRedesignPath,
  breaks?: VariationBreakEntry[]
): string[] => {
  const entries = redesignPath.stillBreaking ?? [];
  if (entries.length === 0) return pathStillBreaking(redesignPath);
  return entries.map((entry) => {
    const matchedSubsystem = breaks?.find((b) => b.label === entry.label && b.subsystem)?.subsystem;
    return matchedSubsystem ? `${formatSubsystemLabel(matchedSubsystem)}: ${entry.label}` : entry.label;
  });
};

const RedesignPathSection = ({
  redesignPath,
  breaks,
}: {
  redesignPath: ForgeRedesignPath;
  breaks?: VariationBreakEntry[];
}) => {
  const notRun = isPathNotRun(redesignPath);
  const explicitlyNotRun = isExplicitlyNotRun(redesignPath);
  const fullySurvived = isPathFullySurvived(redesignPath);
  const pathSubsystems = getPathSubsystems(redesignPath.steps, breaks);
  const stillBreakingLabels = formatStillBreakingList(redesignPath, breaks);

  return (
    <div className="redesign__path">
      <h4 className="review__sub">Path to survival (multi-step redesign)</h4>
      <p className="redesign__intro" style={{ margin: "4px 0 8px" }}>
        When no single change clears every break, Forge chains up to 3 bounded single-variable changes in sequence,
        re-measuring each step with the same real labs under the same conditions. This multi-step path and any material
        lever are <strong>computational predictions, not tested builds</strong>.
      </p>

      {pathSubsystems.length > 1 && (
        <p className="redesign__detail" style={{ marginBottom: 8 }}>
          <strong>Cross-subsystem path:</strong> {pathSubsystems.map(formatSubsystemLabel).join(" → ")}.
        </p>
      )}

      {notRun ? (
        <div className="redesign__path-outcome">
          <div className="redesign__attempt-header">
            <span className="badge badge--nogo badge--overlap-high">
              {explicitlyNotRun ? "not run" : "no path found"}
            </span>
          </div>
          <p className="redesign__detail">
            <strong>Stopped because:</strong> {formatStopReason(redesignPath.stoppedBecause)}.
          </p>
          {stillBreakingLabels.length > 0 && (
            <p className="redesign__detail">
              <strong>Still breaks:</strong> {stillBreakingLabels.join("; ")}.
            </p>
          )}
        </div>
      ) : (
        <>
          <ol className="redesign__path-steps">
            {redesignPath.steps.map((step, index) => {
              const deltaPct = formatNumericDeltaPct(step.from, step.to);
              const stepSubsystem = resolveRepairSubsystem(step.variable, step.fixed, breaks);
              return (
                <li key={`${step.lever}-${index}`} className="redesign__path-step">
                  <div className="redesign__attempt-header">
                    <span className="badge">Step {index + 1}</span>
                    {stepSubsystem && <span className="badge">{formatSubsystemLabel(stepSubsystem)}</span>}
                    <strong>{step.label}</strong>
                  </div>
                  <p className="redesign__detail">
                    <strong>Variable:</strong> <code>{step.variable}</code>{" "}
                    <span className="redesign__change-values">
                      {formatValue(step.from)} → {formatValue(step.to)}
                      {deltaPct ? ` (${deltaPct})` : ""}
                    </span>
                  </p>
                  <p className="redesign__detail">
                    <strong>Breaks:</strong> {step.breaksBefore} → {step.breaksAfter}
                  </p>
                  {step.fixed.length > 0 ? (
                    <p className="redesign__detail">
                      <span className="badge badge--go">fixed</span> {step.fixed.join("; ")}.
                    </p>
                  ) : (
                    <p className="redesign__detail redesign__muted">
                      Fixed: none (lowered break count without clearing a full figure yet).
                    </p>
                  )}
                </li>
              );
            })}
          </ol>

          <div className="redesign__path-outcome">
            {fullySurvived ? (
              <>
                <div className="redesign__attempt-header">
                  <span className="badge badge--go">survives every tested condition</span>
                </div>
                <p className="redesign__detail redesign__muted">
                  Computational prediction from re-running the same real lab tools — not a tested build.
                </p>
              </>
            ) : (
              <>
                <div className="redesign__attempt-header">
                  <span className="badge redesign__badge--partial">did not survive every tested condition</span>
                </div>
                <p className="redesign__detail">
                  <strong>Still breaks:</strong>{" "}
                  {stillBreakingLabels.length > 0
                    ? stillBreakingLabels.join("; ")
                    : "unspecified remaining breaks"}
                  .
                </p>
                <p className="redesign__detail">
                  <strong>Path stopped because:</strong> {formatStopReason(redesignPath.stoppedBecause)}.
                </p>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
};

/**
 * Renders the single-lever redesign attempts and optional multi-step path to
 * survival under SurvivalPanel.
 */
/**
 * What the repairs were trying to fix, named (grouped by subsystem when
 * attributed).
 *
 * The attempts below report break counts ("1 -> 0"), which says how many
 * figures moved but never which ones, so a reader could not tell whether the
 * repair addressed the figure they cared about. These come from the variation
 * run's own `broke` list, so the names and the conditions are the measured
 * ones rather than a restatement.
 */
const BreaksToFix = ({ breaks }: { breaks: VariationBreakEntry[] }) => {
  const groups = groupBreaksBySubsystem(breaks);
  if (groups) {
    return (
      <div className="redesign__breaks">
        <strong>Breaks to fix:</strong>
        <ul className="overlap-list" style={{ margin: "4px 0 0" }}>
          {groups.map((group) => (
            <li key={group.subsystem}>
              <strong>{group.label}:</strong>{" "}
              {group.items.map((item) => `${item.label} (under ${item.underConditions.join(", ")})`).join("; ")}.
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <p className="redesign__breaks">
      <strong>Breaks to fix:</strong>{" "}
      {breaks.map((item) => `${item.label} (under ${item.underConditions.join(", ")})`).join("; ")}.
    </p>
  );
};

export const RedesignPanel = ({
  redesign,
  redesignPath,
  breaks,
  untested,
}: {
  redesign?: ForgeRedesignReport;
  redesignPath?: ForgeRedesignPath;
  /** The figures the variation run found broken, from `variation.broke`. */
  breaks?: { label: string; underConditions: string[] }[] | VariationBreakEntry[];
  /** Subsystems never stressed by variation, so never repaired here either. */
  untested?: ForgeVariationUntested[];
}) => {
  if (!redesign && !redesignPath) return null;

  return (
    <div className="redesign">
      <h3 className="review__sub">Design repairs</h3>
      {breaks && breaks.length > 0 && <BreaksToFix breaks={breaks} />}
      {redesign && <SingleLeverSection redesign={redesign} breaks={breaks} />}
      {redesignPath && <RedesignPathSection redesignPath={redesignPath} breaks={breaks} />}
      {untested && untested.length > 0 && (
        <p className="redesign__detail redesign__muted" style={{ marginTop: 10 }}>
          <span className="badge badge--nogo badge--overlap-high">untested</span>{" "}
          <strong>Not tested or repaired:</strong>{" "}
          {untested.map((item) => `${formatSubsystemLabel(item.subsystem)} (${item.why})`).join("; ")}.
        </p>
      )}
    </div>
  );
};
