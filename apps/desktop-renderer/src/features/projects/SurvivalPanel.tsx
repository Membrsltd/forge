// Shows what survives and what breaks when the winning candidate is re-run
// under varied real-world conditions.
//
// Two honesty rules mirror apps/desktop-main/src/labs/variation.ts:
// 1. Only show measurements the lab tools actually produced; conditions the tools
//    cannot represent are listed explicitly as not modelled (never omitted), and
//    subsystems that were never stressed are listed explicitly as untested.
// 2. Where a tool defines no pass/fail threshold, mark the number as having no
//    line drawn and state plainly that no line drawn is not a pass.

import {
  formatSubsystemLabel,
  groupVariationBySubsystem,
  hasSubsystemAttribution,
  type VariationBreakEntry,
} from "./redesignFormat";
import { MarginPanel } from "./MarginPanel";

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

export type WatchedSummary = {
  label: string;
  baseline?: number;
  standard: string;
  hasLine: boolean;
  broke: boolean;
  /**
   * Whether the labs actually ruled on this figure at every condition.
   *
   * The sixth review round found this panel deciding for itself, from
   * `delta.broke` alone, and printing "survives / Held across every varied
   * condition tried" for a figure the main process had called unjudged in the
   * same report. `variation.survived` is the main process's own answer -- it
   * excludes any figure some condition could not judge -- and it was being used
   * only to ADD labels, never to withhold the claim.
   */
  judged: boolean;
  brokenBy: string[];
};

/*
 * Exported for the test in apps/desktop-main/src/__tests__: the renderer has no
 * test runner of its own, so pure functions that make an honesty claim are
 * transpiled and exercised from there.
 */
export const summarizeWatchedFigures = (
  outcomes: ForgeVariationOutcome[],
  broke: VariationBreakEntry[],
  survived: string[]
): WatchedSummary[] => {
  const byLabel = new Map<string, WatchedSummary>();

  const ensure = (label: string): WatchedSummary => {
    let entry = byLabel.get(label);
    if (!entry) {
      entry = {
        label,
        standard: "",
        hasLine: false,
        broke: false,
        judged: false,
        brokenBy: [],
      };
      byLabel.set(label, entry);
    }
    return entry;
  };

  for (const outcome of outcomes) {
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

  for (const broken of broke) {
    const entry = ensure(broken.label);
    entry.hasLine = true;
    entry.broke = true;
    // The labs called it a failure, so they ruled on it.
    entry.judged = true;
    for (const condition of broken.underConditions) {
      if (!entry.brokenBy.includes(condition)) {
        entry.brokenBy.push(condition);
      }
    }
  }

  for (const label of survived) {
    const existing = byLabel.get(label);
    if (existing) {
      // The one line this function was missing: the main process says the labs
      // judged this figure at every condition, so the panel may say so too.
      existing.judged = true;
      continue;
    }
    byLabel.set(label, {
      label,
      standard: "",
      hasLine: true,
      broke: false,
      judged: true,
      brokenBy: [],
    });
  }

  return [...byLabel.values()];
};

const cellStyle = {
  padding: "6px 8px",
  textAlign: "left" as const,
  borderBottom: "1px solid var(--color-stroke, rgba(128,128,128,0.25))",
  verticalAlign: "top" as const,
};

export const subsystemBadge = (
  outcomes: ForgeVariationOutcome[],
  summaries: WatchedSummary[],
  brokeCount: number
): { label: string; className: string } => {
  /*
   * "Did the tools run here?" is answered by whether they produced
   * measurements, not by the stored verdict word.
   *
   * A condition the lab could not judge is stored as "not-run" -- the record's
   * type admits four words and has none for "unjudged" -- so filtering on that
   * string badged a mount with four measured figures at every condition as
   * "not run", in the red no-go styling, above a table of its measurements.
   */
  const ranOutcomes = outcomes.filter((outcome) => outcome.deltas.length > 0);
  if (outcomes.length > 0 && ranOutcomes.length === 0) {
    return { label: "not run", className: "badge badge--nogo badge--overlap-high" };
  }
  if (brokeCount > 0 || summaries.some((item) => item.broke)) {
    return { label: "breaks", className: "badge badge--nogo badge--overlap-high" };
  }
  /*
   * "Survives" is a claim about what the labs ruled, so it needs a figure they
   * ruled on and held. A figure with a line that nobody judged everywhere is
   * unjudged, and saying "survives" for it is the same false pass this panel
   * was printing per figure.
   */
  if (summaries.some((item) => item.hasLine && item.judged)) {
    return { label: "survives", className: "badge badge--go" };
  }
  if (summaries.some((item) => item.hasLine && !item.judged)) {
    return { label: "unjudged", className: "badge" };
  }
  if (outcomes.length === 0) {
    return { label: "not run", className: "badge badge--nogo badge--overlap-high" };
  }
  return { label: "no line drawn", className: "badge" };
};

/**
 * What one figure's row claims, as a value rather than as JSX.
 *
 * Pulled out of the markup for the same reason `subsystemBadge` is a function:
 * it decides what the labs said, and a decision of that kind has to be
 * exercisable by a test. Putting "survives" back on an unjudged figure is a
 * one-word change in the markup and nothing caught it.
 */
export const watchedFigureStatus = (
  item: WatchedSummary
): { badge: string; className: string; note: string } => {
  if (item.broke) {
    return {
      badge: "breaks",
      className: "badge badge--nogo badge--overlap-high",
      note: `Broke under: ${item.brokenBy.join("; ")}.`,
    };
  }
  if (item.hasLine && item.judged) {
    return {
      badge: "survives",
      className: "badge badge--go",
      note: "Held across every varied condition tried.",
    };
  }
  if (item.hasLine) {
    return {
      badge: "unjudged",
      className: "badge",
      note:
        "The labs produced no verdict for this figure at one or more of the conditions tried, so it is neither held nor broken — unjudged is not a pass.",
    };
  }
  return {
    badge: "no line drawn",
    className: "badge",
    note: "No pass/fail line is defined by the lab for this figure — no line drawn is not a pass.",
  };
};

const WatchedSummaryList = ({ summaries }: { summaries: WatchedSummary[] }) => {
  if (summaries.length === 0) return null;
  return (
    <ul className="overlap-list" style={{ marginBottom: 12 }}>
      {summaries.map((item) => {
        const status = watchedFigureStatus(item);
        return (
        <li key={item.label}>
          <div>
            <span className={status.className}>{status.badge}</span>{" "}
            <strong>{item.label}</strong>
            {item.baseline !== undefined && (
              <span style={{ color: "var(--color-ink-muted)" }}> (baseline {formatNumber(item.baseline)})</span>
            )}
          </div>
          <p
            style={
              item.broke ? { margin: "2px 0 0" } : { margin: "2px 0 0", color: "var(--color-ink-muted)" }
            }
          >
            {item.broke ? <strong>Broke under:</strong> : null}
            {item.broke ? ` ${item.brokenBy.join("; ")}.` : status.note}
          </p>
          {item.standard && (
            <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)", fontSize: "0.82em" }}>
              Lab standard: {item.standard}.
            </p>
          )}
        </li>
        );
      })}
    </ul>
  );
};

const OutcomesTable = ({ outcomes }: { outcomes: ForgeVariationOutcome[] }) => {
  if (outcomes.length === 0) return null;
  return (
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
          {outcomes.flatMap((outcome) => {
            /*
             * A condition the lab could not judge is stored as "not-run" --
             * the record's type has no word for "unjudged" -- but it did run,
             * and the figures it did measure are in its deltas. Collapsing it
             * to the note alone would throw those away, so only an outcome with
             * nothing to show takes the one-line form.
             */
            if (outcome.deltas.length === 0) {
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
  );
};

/**
 * Renders the varied-condition survival report under the build route:
 * baseline numbers beside each varied condition's numbers, grouped by
 * subsystem when attributed, a clear survives/breaks (or no-line-drawn) badge
 * per number, untested subsystems named plainly, and unmodelled conditions.
 */
/**
 * What no lab tool could represent. Exported so a page that folds the rest of
 * the panel away can keep this in view: a gap must stay as loud as a result.
 */
export const NotModelledNote = ({ variation }: { variation: ForgeVariationReport }) =>
  variation.notModelled.length > 0 ? (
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
  ) : null;

export const SurvivalPanel = ({
  variation,
  margin,
  stressMix,
  showNotModelled = true,
}: {
  variation: ForgeVariationReport;
  margin?: ForgeMarginReport;
  stressMix?: ForgeStressMixReport;
  /** Off when the caller already shows NotModelledNote outside a fold. */
  showNotModelled?: boolean;
}) => {
  const baselineEntries = Object.entries(variation.baseline);
  const grouped = hasSubsystemAttribution(variation) ? groupVariationBySubsystem(variation) : [];
  const summaries = summarizeWatchedFigures(variation.outcomes, variation.broke, variation.survived);
  const untestedList = variation.untested ?? [];

  const untestedSection = untestedList.length > 0 && (
    <div style={{ marginTop: 10 }}>
      <p style={{ margin: "0 0 6px" }}>
        <span className="badge badge--nogo badge--overlap-high">untested</span>{" "}
        <strong>Untested parts of this candidate:</strong> these subsystems were never stressed under varied conditions —{" "}
        <strong>untested is not survival</strong>.
      </p>
      <ul className="overlap-list">
        {untestedList.map((item, index) => (
          <li key={`${item.subsystem}-${index}`}>
            <strong>{formatSubsystemLabel(item.subsystem)}</strong>
            <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)" }}>{item.why}</p>
          </li>
        ))}
      </ul>
    </div>
  );

  const notModelledSection = showNotModelled && <NotModelledNote variation={variation} />;

  if (variation.error) {
    return (
      <div style={{ marginTop: 14 }}>
        <h3 className="review__sub">What survives real-world conditions</h3>
        <p style={{ margin: "4px 0 10px", color: "var(--color-ink-muted)" }}>
          No varied-condition check was produced for this run. {variation.error}
        </p>
        {untestedSection}
        {notModelledSection}
        {(margin || stressMix) && <MarginPanel margin={margin} stressMix={stressMix} />}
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

      {(grouped.length > 0 || untestedList.length > 0) && (
        <p style={{ margin: "0 0 10px", fontSize: "0.85em" }}>
          <strong>Parts coverage:</strong>{" "}
          {grouped.map((group) => (
            <span key={`tested-${group.subsystem}`} className="badge badge--go" style={{ marginRight: 6 }}>
              {group.label}: tested
            </span>
          ))}
          {untestedList.map((item, index) => (
            <span
              key={`untested-${item.subsystem}-${index}`}
              className="badge badge--nogo badge--overlap-high"
              style={{ marginRight: 6 }}
            >
              {formatSubsystemLabel(item.subsystem)}: untested
            </span>
          ))}
        </p>
      )}

      {baselineEntries.length > 0 && (
        <p style={{ margin: "0 0 10px", color: "var(--color-ink-muted)", fontSize: "0.85em" }}>
          <strong>Baseline operating point:</strong>{" "}
          {baselineEntries.map(([key, value]) => `${key} = ${formatBaselineValue(value)}`).join("; ")}.
        </p>
      )}

      {grouped.length > 0 ? (
        grouped.map((group) => {
          const groupSummaries = summarizeWatchedFigures(group.outcomes, group.broke, group.survived);
          const badge = subsystemBadge(group.outcomes, groupSummaries, group.broke.length);
          return (
            <section key={group.subsystem} className="survival__subsystem">
              <div className="survival__subsystem-header">
                <strong>{group.label}</strong>
                <span className={badge.className}>{badge.label}</span>
              </div>
              <WatchedSummaryList summaries={groupSummaries} />
              <OutcomesTable outcomes={group.outcomes} />
              {group.outcomes.length === 0 && groupSummaries.length === 0 && (
                <p style={{ margin: 0, color: "var(--color-ink-muted)", fontSize: "0.85em" }}>
                  No varied operating points were recorded for this subsystem.
                </p>
              )}
            </section>
          );
        })
      ) : (
        <>
          <WatchedSummaryList summaries={summaries} />
          <OutcomesTable outcomes={variation.outcomes} />
        </>
      )}

      {untestedSection}
      {notModelledSection}
      {(margin || stressMix) && <MarginPanel margin={margin} stressMix={stressMix} />}
    </div>
  );
};
