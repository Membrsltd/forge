// Shows what survives and what breaks when the winning candidate is re-run
// under varied real-world conditions.
//
// Two honesty rules mirror apps/desktop-main/src/labs/variation.ts:
// 1. Only show measurements the lab tools actually produced; conditions the tools
//    cannot represent are listed explicitly as not modelled (never omitted).
// 2. Where a tool defines no pass/fail threshold, mark the number as having no
//    line drawn and state plainly that no line drawn is not a pass.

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

const formatBaselineValue = (value: number | string): string =>
  typeof value === "number" ? formatNumber(value) : value;

type WatchedSummary = {
  label: string;
  baseline?: number;
  standard: string;
  hasLine: boolean;
  broke: boolean;
  brokenBy: string[];
};

const summarizeWatchedFigures = (variation: ForgeVariationReport): WatchedSummary[] => {
  const byLabel = new Map<string, WatchedSummary>();

  const ensure = (label: string): WatchedSummary => {
    let entry = byLabel.get(label);
    if (!entry) {
      entry = {
        label,
        standard: "",
        hasLine: false,
        broke: false,
        brokenBy: [],
      };
      byLabel.set(label, entry);
    }
    return entry;
  };

  for (const outcome of variation.outcomes) {
    for (const delta of outcome.deltas) {
      const entry = ensure(delta.label);
      if (entry.baseline === undefined) entry.baseline = delta.baseline;
      if (!entry.standard && delta.standard) entry.standard = delta.standard;
      if (delta.broke !== null) entry.hasLine = true;
      if (delta.broke === true) {
        entry.broke = true;
        if (!entry.brokenBy.includes(outcome.condition.label)) {
          entry.brokenBy.push(outcome.condition.label);
        }
      }
    }
  }

  for (const broken of variation.broke) {
    const entry = ensure(broken.label);
    entry.hasLine = true;
    entry.broke = true;
    for (const condition of broken.underConditions) {
      if (!entry.brokenBy.includes(condition)) {
        entry.brokenBy.push(condition);
      }
    }
  }

  for (const label of variation.survived) {
    const existing = byLabel.get(label);
    if (!existing) {
      byLabel.set(label, {
        label,
        standard: "",
        hasLine: true,
        broke: false,
        brokenBy: [],
      });
    }
  }

  return [...byLabel.values()];
};

const cellStyle = {
  padding: "6px 8px",
  textAlign: "left" as const,
  borderBottom: "1px solid var(--color-stroke, rgba(128,128,128,0.25))",
  verticalAlign: "top" as const,
};

/**
 * Renders the varied-condition survival report under the build route:
 * baseline numbers beside each varied condition's numbers, a clear survives/breaks
 * (or no-line-drawn) badge per number, the condition that broke it, and the
 * unmodelled conditions in plain words.
 */
export const SurvivalPanel = ({ variation }: { variation: ForgeVariationReport }) => {
  const baselineEntries = Object.entries(variation.baseline);
  const summaries = summarizeWatchedFigures(variation);

  const notModelledSection = variation.notModelled.length > 0 && (
    <div style={{ marginTop: 10 }}>
      <p style={{ margin: "0 0 6px" }}>
        <span className="badge badge--nogo badge--overlap-high">not modelled</span>{" "}
        <strong>Not modelled by anything here:</strong> these conditions were not tested because the lab tools cannot
        represent them — untested is not fine, and no line drawn is not a pass.
      </p>
      <ul className="overlap-list">
        {variation.notModelled.map((item) => (
          <li key={item.key}>
            <strong>{item.label}</strong>
            <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)" }}>{item.why}</p>
          </li>
        ))}
      </ul>
    </div>
  );

  if (variation.error) {
    return (
      <div style={{ marginTop: 14 }}>
        <h3 className="review__sub">What survives real-world conditions</h3>
        <p style={{ margin: "4px 0 10px", color: "var(--color-ink-muted)" }}>
          No varied-condition check was produced for this run. {variation.error}
        </p>
        {notModelledSection}
      </div>
    );
  }

  const pointWord = variation.outcomes.length === 1 ? "operating point" : "operating points";

  return (
    <div style={{ marginTop: 14 }}>
      <h3 className="review__sub">What survives real-world conditions</h3>
      <p style={{ margin: "4px 0 10px", color: "var(--color-ink-muted)" }}>
        Re-ran <strong>{variation.candidateTitle}</strong> through the same lab tools at {variation.outcomes.length}{" "}
        varied {pointWord}, comparing each number against its baseline using the lab&apos;s own pass/fail line. Where a
        tool defines no threshold, <strong>no line drawn is not a pass</strong>.
      </p>

      {baselineEntries.length > 0 && (
        <p style={{ margin: "0 0 10px", color: "var(--color-ink-muted)", fontSize: "0.85em" }}>
          <strong>Baseline operating point:</strong>{" "}
          {baselineEntries.map(([key, value]) => `${key} = ${formatBaselineValue(value)}`).join("; ")}.
        </p>
      )}

      {summaries.length > 0 && (
        <ul className="overlap-list" style={{ marginBottom: 12 }}>
          {summaries.map((item) => (
            <li key={item.label}>
              <div>
                {item.broke ? (
                  <span className="badge badge--nogo badge--overlap-high">breaks</span>
                ) : item.hasLine ? (
                  <span className="badge badge--go">survives</span>
                ) : (
                  <span className="badge">no line drawn</span>
                )}{" "}
                <strong>{item.label}</strong>
                {item.baseline !== undefined && (
                  <span style={{ color: "var(--color-ink-muted)" }}> (baseline {formatNumber(item.baseline)})</span>
                )}
              </div>
              {item.broke ? (
                <p style={{ margin: "2px 0 0" }}>
                  <strong>Broke under:</strong> {item.brokenBy.join("; ")}.
                </p>
              ) : item.hasLine ? (
                <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)" }}>
                  Held across every varied condition tried.
                </p>
              ) : (
                <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)" }}>
                  No pass/fail line is defined by the lab for this figure — no line drawn is not a pass.
                </p>
              )}
              {item.standard && (
                <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)", fontSize: "0.82em" }}>
                  Lab standard: {item.standard}.
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      {variation.outcomes.length > 0 && (
        <>
          <table className="results-table" style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
            <thead>
              <tr>
                <th style={cellStyle}>Condition</th>
                <th style={cellStyle}>Number</th>
                <th style={cellStyle}>Baseline</th>
                <th style={cellStyle}>Varied</th>
                <th style={cellStyle}>Change</th>
                <th style={cellStyle}>Status</th>
              </tr>
            </thead>
            <tbody>
              {variation.outcomes.flatMap((outcome) => {
                if (outcome.verdict === "not-run" || outcome.deltas.length === 0) {
                  return [
                    <tr key={outcome.condition.key}>
                      <td style={cellStyle}>
                        <strong>{outcome.condition.label}</strong>
                        <div style={{ color: "var(--color-ink-muted)", fontSize: "0.82em" }}>
                          {outcome.condition.basis}
                        </div>
                      </td>
                      <td colSpan={4} style={{ ...cellStyle, color: "var(--color-ink-muted)" }}>
                        {outcome.note ?? "The lab did not return a measurement at this operating point."}
                      </td>
                      <td style={cellStyle}>
                        <span className="badge badge--nogo badge--overlap-high">not run</span>
                      </td>
                    </tr>,
                  ];
                }

                return outcome.deltas.map((delta, index) => (
                  <tr key={`${outcome.condition.key}-${delta.key}`}>
                    <td style={cellStyle}>
                      <strong>{outcome.condition.label}</strong>
                      {index === 0 && (
                        <div style={{ color: "var(--color-ink-muted)", fontSize: "0.82em" }}>
                          {outcome.condition.basis}
                          {outcome.note ? ` ${outcome.note}` : ""}
                        </div>
                      )}
                    </td>
                    <td style={cellStyle}>{delta.label}</td>
                    <td style={cellStyle}>{formatNumber(delta.baseline)}</td>
                    <td style={cellStyle}>{formatNumber(delta.varied)}</td>
                    <td style={cellStyle}>{formatChangePct(delta.changePct)}</td>
                    <td style={cellStyle}>
                      {delta.broke === true ? (
                        <span className="badge badge--nogo badge--overlap-high">breaks</span>
                      ) : delta.broke === false ? (
                        <span className="badge badge--go">survives</span>
                      ) : (
                        <span
                          className="badge"
                          title="No pass/fail line defined by the lab — no line drawn is not a pass"
                        >
                          no line drawn
                        </span>
                      )}
                    </td>
                  </tr>
                ));
              })}
            </tbody>
          </table>
          <p style={{ margin: "6px 0 0", color: "var(--color-ink-muted)", fontSize: "0.82em" }}>
            Where a row says <strong>no line drawn</strong>, the lab tool defines no pass/fail threshold for that
            number; no line drawn is not a pass.
          </p>
        </>
      )}

      {notModelledSection}
    </div>
  );
};
