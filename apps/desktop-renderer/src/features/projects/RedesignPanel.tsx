// Shows Forge's single-lever repair attempts when the winning candidate breaks
// under varied real-world conditions.
//
// Honesty rules mirroring SurvivalPanel.tsx:
// 1. Only show outcomes produced by re-running the real lab tools; design levers
//    the tools cannot represent are listed explicitly as not modelled (never
//    omitted or collapsed).
// 2. Where a tool defines no pass/fail threshold, no line drawn is not a pass
//    and not a repair.
// 3. Never crown a best attempt when nothing was repaired.

const formatNumber = (value: number): string => {
  if (!Number.isFinite(value)) return "n/a";
  if (Number.isInteger(value)) return value.toLocaleString("en-GB");
  const abs = Math.abs(value);
  if (abs >= 100) return value.toFixed(1);
  if (abs >= 1) return Number(value.toFixed(3)).toString();
  return Number(value.toPrecision(3)).toString();
};

const formatChangePct = (pct: number): string => {
  if (!Number.isFinite(pct)) return "—";
  if (pct === 0) return "0%";
  return `${pct > 0 ? "+" : ""}${pct}%`;
};

const formatChangeValue = (value: number | string, unit?: string): string => {
  const formatted = typeof value === "number" ? formatNumber(value) : value;
  if (!unit) return formatted;
  return formatted.includes(unit) ? formatted : `${formatted} ${unit}`;
};

const formatNumericDeltaPct = (from: number | string, to: number | string): string | null => {
  if (typeof from !== "number" || typeof to !== "number") return null;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === 0) return null;
  const pct = Number((((to - from) / Math.abs(from)) * 100).toFixed(1));
  return formatChangePct(pct);
};

const overallVerdictDisplay = (
  verdict: ForgeRedesignReport["verdict"]
): { label: string; className: string } => {
  switch (verdict) {
    case "repaired":
      return { label: "repaired", className: "badge badge--go" };
    case "partly-repaired":
      return { label: "partly repaired", className: "badge redesign__badge--partial" };
    case "unrepaired":
      return {
        label: "could not be repaired by any lever Forge can test",
        className: "badge badge--nogo badge--overlap-high",
      };
  }
};

const attemptVerdictDisplay = (
  verdict: ForgeRedesignAttempt["verdict"]
): { label: string; className: string } => {
  switch (verdict) {
    case "repaired":
      return { label: "repaired", className: "badge badge--go" };
    case "partly-repaired":
      return { label: "partly repaired", className: "badge redesign__badge--partial" };
    case "unrepaired":
      return { label: "did not repair", className: "badge badge--nogo badge--overlap-high" };
    case "not-run":
      return { label: "not run", className: "badge badge--nogo badge--overlap-high" };
  }
};

const isBestAttempt = (attempt: ForgeRedesignAttempt, redesign: ForgeRedesignReport): boolean =>
  redesign.verdict !== "unrepaired" &&
  attempt.verdict !== "unrepaired" &&
  attempt.verdict !== "not-run" &&
  redesign.bestAttemptKey !== undefined &&
  attempt.change.key === redesign.bestAttemptKey;

/**
 * Renders the single-lever repair attempts report under SurvivalPanel:
 * overall plain-word verdict, each design change (from → to with its basis),
 * fixed/remaining/newly-broken figures, cost or trade-off notes, the best
 * attempt highlighted when one helped, and every unmodelled lever.
 */
export const RedesignPanel = ({ redesign }: { redesign: ForgeRedesignReport }) => {
  const notModelledSection = redesign.notModelled.length > 0 && (
    <div className="redesign__not-modelled">
      <p style={{ margin: "0 0 6px" }}>
        <span className="badge badge--nogo badge--overlap-high">not modelled</span>{" "}
        <strong>Levers not modelled by anything here:</strong> these design changes were not tested because the lab tools
        cannot represent them — untested is not repaired, and no line drawn is not a pass.
      </p>
      <ul className="overlap-list">
        {redesign.notModelled.map((item) => (
          <li key={item.key}>
            <strong>{item.label}</strong>
            <p className="redesign__muted" style={{ margin: "2px 0 0" }}>
              {item.why}
            </p>
          </li>
        ))}
      </ul>
    </div>
  );

  if (redesign.error) {
    return (
      <div className="redesign">
        <h3 className="review__sub">Repair attempts</h3>
        <p className="redesign__muted" style={{ margin: "4px 0 10px" }}>
          No repair attempt was produced for this run. {redesign.error}
        </p>
        {notModelledSection}
      </div>
    );
  }

  const overall = overallVerdictDisplay(redesign.verdict);
  const leverWord = redesign.attempts.length === 1 ? "single-lever change" : "single-lever changes";

  return (
    <div className="redesign">
      <h3 className="review__sub">Repair attempts</h3>
      <div className="redesign__verdict">
        <span className={overall.className}>{overall.label}</span>
        <span className="redesign__intro">
          Tested {redesign.attempts.length} {leverWord} on <strong>{redesign.candidateTitle}</strong> through the same
          lab tools under the same varied conditions. Where a tool defines no threshold,{" "}
          <strong>no line drawn is not a pass</strong>.
        </span>
      </div>

      {redesign.originalBreaks.length > 0 && (
        <p className="redesign__breaks">
          <strong>Breaks to fix:</strong>{" "}
          {redesign.originalBreaks
            .map((item) => `${item.label} (under ${item.underConditions.join(", ")})`)
            .join("; ")}
          .
        </p>
      )}

      {redesign.attempts.length > 0 ? (
        <ul className="redesign__attempts">
          {redesign.attempts.map((attempt) => {
            const best = isBestAttempt(attempt, redesign);
            const attemptBadge = attemptVerdictDisplay(attempt.verdict);
            const fromText = formatChangeValue(attempt.change.from, attempt.change.unit);
            const toText = formatChangeValue(attempt.change.to, attempt.change.unit);
            const deltaPct = formatNumericDeltaPct(attempt.change.from, attempt.change.to);
            const costNote = attempt.costNote || attempt.change.costNote || "Not modelled by the lab tool.";

            return (
              <li
                key={attempt.change.key}
                className={best ? "redesign__attempt redesign__attempt--best" : "redesign__attempt"}
              >
                <div className="redesign__attempt-header">
                  <span className={attemptBadge.className}>{attemptBadge.label}</span>
                  {best && <span className="badge badge--go">best attempt</span>}
                  <strong>{attempt.change.label}</strong>
                </div>

                <p className="redesign__detail">
                  <strong>Changed:</strong>{" "}
                  <span className="redesign__change-values">
                    {fromText} → {toText}
                    {deltaPct ? ` (${deltaPct})` : ""}
                  </span>
                </p>

                <p className="redesign__detail">
                  <strong>Basis:</strong> {attempt.change.basis}
                </p>

                {attempt.verdict === "not-run" ? (
                  <p className="redesign__detail redesign__muted">
                    {attempt.note ?? "The lab did not return a measurement for this design change."}
                  </p>
                ) : (
                  <>
                    {attempt.fixed.length > 0 ? (
                      <p className="redesign__detail">
                        <span className="badge badge--go">fixed</span> {attempt.fixed.join("; ")}.
                      </p>
                    ) : (
                      <p className="redesign__detail redesign__muted">Fixed: none.</p>
                    )}

                    {attempt.remaining.length > 0 ? (
                      <p className="redesign__detail">
                        <span className="badge badge--nogo badge--overlap-high">remains</span> {attempt.remaining.join("; ")}.
                      </p>
                    ) : (
                      <p className="redesign__detail redesign__muted">Remaining breaks: none.</p>
                    )}

                    {attempt.newlyBroken.length > 0 ? (
                      <p className="redesign__detail">
                        <span className="badge badge--nogo badge--overlap-high">newly broke</span>{" "}
                        {attempt.newlyBroken.join("; ")}.
                      </p>
                    ) : (
                      <p className="redesign__detail redesign__muted">Newly broke: none.</p>
                    )}
                  </>
                )}

                <p className="redesign__cost">
                  <strong>Cost / trade-off:</strong> {costNote}
                </p>

                {attempt.verdict !== "not-run" && attempt.note && (
                  <p className="redesign__cost">{attempt.note}</p>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="redesign__muted" style={{ margin: "6px 0 0" }}>
          No design lever in this domain can be varied by the lab tools.
        </p>
      )}

      {notModelledSection}
    </div>
  );
};
