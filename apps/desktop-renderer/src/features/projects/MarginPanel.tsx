// Shows how much room a candidate has before its lab verdict flips, which
// pairwise faults break together, and how each subsystem behaves at its
// worst-case corner and across a seeded sample of combined conditions.
//
// Honesty rules mirroring apps/desktop-main/src/labs/margin.ts:
// 1. Every flip, combined fault, corner, and sample trial is a computational
//    prediction from the same lab tools — never a tested physical build.
// 2. A sweep that reaches the end of the range searched reports that bound
//    plainly and never claims there is no limit.
// 3. Where a lab draws no pass/fail line, no line drawn is not a pass.
// 4. The seeded sample reports the share of sampled combinations within the
//    stated ranges (with its 95% Wilson interval), never a real-world
//    probability of success or failure.

import {
  formatAxisHeadline,
  formatCornerFactors,
  formatFactor,
  formatMarginNumber,
  formatMarginStopReason,
  formatSharePct,
} from "./marginFormat";
import { formatSubsystemLabel } from "./redesignFormat";

export const SAMPLE_SHARE_LABEL = "share of sampled combinations within these ranges";

const axisBadge = (item: ForgeMarginAxisResult): { label: string; className: string } => {
  if (item.noLine) {
    return { label: "no line drawn", className: "badge" };
  }
  if (item.error) {
    return { label: "not measured", className: "badge badge--nogo badge--overlap-high" };
  }
  if (item.flipFactor !== undefined) {
    return {
      label: `breaks at ${formatFactor(item.flipFactor)}×`,
      className: "badge redesign__badge--partial",
    };
  }
  return {
    label: `held to ${formatFactor(item.searchedTo ?? 1)}×`,
    className: "badge badge--go",
  };
};

const MarginAxesSection = ({ margin }: { margin: ForgeMarginReport }) => {
  if (margin.error) {
    return (
      <div className="margin__verdict">
        <span className="badge badge--nogo badge--overlap-high">not run</span>
        <span className="margin__intro">
          No margin sweep was produced for <strong>{margin.candidateTitle}</strong>. {margin.error}
        </span>
      </div>
    );
  }

  if (margin.noAxes) {
    return (
      <div className="margin__verdict">
        <span className="badge">no sweepable axis</span>
        <span className="margin__intro">
          <strong>No operating axis to sweep in {margin.noAxes.domain}:</strong> {margin.noAxes.why}
        </span>
      </div>
    );
  }

  if (!margin.attempted) {
    return (
      <div className="margin__verdict">
        <span className="badge badge--nogo badge--overlap-high">not run</span>
        <span className="margin__intro">
          No margin sweep ran for <strong>{margin.candidateTitle}</strong>.
        </span>
      </div>
    );
  }

  return (
    <>
      {margin.margins.length > 0 && (
        <ul className="margin__list">
          {margin.margins.map((item) => {
            const badge = axisBadge(item);
            return (
              <li key={`${item.subsystem}-${item.axis}`} className="margin__item">
                <div className="margin__header">
                  <span className={badge.className}>{badge.label}</span>
                  <span className="badge">{formatSubsystemLabel(item.subsystem)}</span>
                  <strong>{item.label}</strong>
                </div>

                <p className="margin__detail">{formatAxisHeadline(item)}</p>

                {!item.noLine && !item.error && item.flipFactor !== undefined && (
                  <p className="margin__detail">
                    <strong>Verdict flip:</strong> {item.nominalVerdict} → {item.flipVerdict ?? "flipped"}
                    {item.headroomPct !== undefined && (
                      <> ({formatMarginNumber(item.headroomPct)}% headroom)</>
                    )}
                    {item.nominalValue !== undefined && item.flipValue !== undefined && (
                      <>
                        {" "}
                        ·{" "}
                        <span className="redesign__change-values">
                          {formatMarginNumber(item.nominalValue)} → {formatMarginNumber(item.flipValue)}
                        </span>
                      </>
                    )}
                  </p>
                )}

                {item.noLine && (
                  <p className="margin__detail margin__muted">
                    No line drawn is not a pass.
                  </p>
                )}

                <p className="margin__detail margin__muted">
                  <strong>Variable:</strong> <code>{item.variable}</code> ({item.direction}) · {item.labCalls} lab{" "}
                  {item.labCalls === 1 ? "call" : "calls"}. {item.basis}
                </p>
              </li>
            );
          })}
        </ul>
      )}

      {margin.notReached && margin.notReached.length > 0 && (
        <p className="margin__detail margin__muted" style={{ marginTop: 8 }}>
          <span className="badge badge--nogo badge--overlap-high">not reached</span>{" "}
          <strong>Stopped ({formatMarginStopReason(margin.stoppedBecause)}):</strong>{" "}
          {margin.notReached.join(", ")}.
        </p>
      )}

      {margin.combined.length > 0 && (
        <div className="margin__subblock">
          <h4 className="review__sub">Pairwise combined faults</h4>
          <ul className="margin__list">
            {margin.combined.map((pair, index) => {
              const notRun = pair.verdict === "not-run" || Boolean(pair.error);
              const badge = notRun
                ? { label: "not run", className: "badge badge--nogo badge--overlap-high" }
                : pair.failedTogether
                  ? { label: "fails together", className: "badge badge--nogo badge--overlap-high" }
                  : { label: "holds together", className: "badge badge--go" };
              const pct = Math.round(pair.fractionOfEachMargin * 100);
              return (
                <li key={`${pair.axes.join("+")}-${index}`} className="margin__item">
                  <div className="margin__header">
                    <span className={badge.className}>{badge.label}</span>
                    <strong>{pair.label}</strong>
                  </div>
                  <p className="margin__detail">
                    <strong>Loaded at {pct}% of each axis&apos;s room:</strong>{" "}
                    <span className="redesign__change-values">
                      {pair.factors.map((f) => `${formatFactor(f)}×`).join(", ")}
                    </span>{" "}
                    · <strong>Verdict:</strong> {pair.verdict}
                  </p>
                  <p className="margin__detail margin__muted">
                    {pair.note}
                    {pair.error ? ` (${pair.error})` : ""}
                  </p>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
};

const StressMixSection = ({ stressMix }: { stressMix: ForgeStressMixReport }) => {
  if (stressMix.error) {
    return (
      <div className="margin__subblock">
        <h4 className="review__sub">Combined stress mix</h4>
        <div className="margin__verdict">
          <span className="badge badge--nogo badge--overlap-high">not run</span>
          <span className="margin__intro">
            No combined stress mix was produced for <strong>{stressMix.candidateTitle}</strong>. {stressMix.error}
          </span>
        </div>
      </div>
    );
  }

  if (stressMix.noAxes) {
    return (
      <div className="margin__subblock">
        <h4 className="review__sub">Combined stress mix</h4>
        <div className="margin__verdict">
          <span className="badge">no sweepable axis</span>
          <span className="margin__intro">
            <strong>No combined stressor ranges in {stressMix.noAxes.domain}:</strong> {stressMix.noAxes.why}
          </span>
        </div>
      </div>
    );
  }

  if (!stressMix.attempted) {
    return (
      <div className="margin__subblock">
        <h4 className="review__sub">Combined stress mix</h4>
        <div className="margin__verdict">
          <span className="badge badge--nogo badge--overlap-high">not run</span>
          <span className="margin__intro">
            No combined stress mix ran for <strong>{stressMix.candidateTitle}</strong>.
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="margin__subblock">
      <h4 className="review__sub">Combined stress mix (worst-case corner &amp; seeded sample)</h4>
      {stressMix.subsystems.map((sub) => {
        const subLabel = sub.label || formatSubsystemLabel(sub.subsystem);
        return (
          <section key={sub.subsystem} className="margin__subsystem">
            <div className="margin__subsystem-header">
              <strong>{subLabel}</strong>
              <span className="badge">nominal: {sub.nominalVerdict}</span>
            </div>

            {sub.noLine ? (
              <p className="margin__detail margin__muted">
                <span className="badge">no line drawn</span> {sub.noLine} No line drawn is not a pass.
              </p>
            ) : sub.error ? (
              <p className="margin__detail margin__muted">
                <span className="badge badge--nogo badge--overlap-high">not run</span> {sub.error}
              </p>
            ) : (
              <>
                {sub.axes.length > 0 && (
                  <p className="margin__detail margin__muted">
                    <strong>Stressor ranges:</strong>{" "}
                    {sub.axes
                      .map(
                        (axis) =>
                          `${axis.label} (${formatFactor(axis.minFactor)}×–${formatFactor(axis.maxFactor)}×, worst ${formatFactor(axis.worstFactor)}×)`
                      )
                      .join("; ")}
                    .
                  </p>
                )}

                {sub.corner && (
                  <div className="margin__box">
                    <div className="margin__header">
                      <span
                        className={
                          sub.corner.error
                            ? "badge badge--nogo badge--overlap-high"
                            : sub.corner.held
                              ? "badge badge--go"
                              : "badge badge--nogo badge--overlap-high"
                        }
                      >
                        {sub.corner.error ? "corner not run" : sub.corner.held ? "corner holds" : "corner breaks"}
                      </span>
                      <strong>Worst-case corner verdict: {sub.corner.verdict}</strong>
                    </div>
                    <p className="margin__detail">
                      <strong>Simultaneous worst factors:</strong>{" "}
                      <span className="redesign__change-values">{formatCornerFactors(sub.corner.factors)}</span>
                    </p>
                    {(sub.corner.note || sub.corner.error) && (
                      <p className="margin__detail margin__muted">
                        {sub.corner.note}
                        {sub.corner.error ? ` (${sub.corner.error})` : ""}
                      </p>
                    )}
                  </div>
                )}

                {sub.sample && (
                  <div className="margin__box">
                    <div className="margin__header">
                      <span className="badge">{formatSharePct(sub.sample.share)} held</span>
                      <strong>{sub.sample.label || SAMPLE_SHARE_LABEL}</strong>
                    </div>
                    <p className="margin__detail">
                      <strong>Sample count:</strong> {sub.sample.held} of {sub.sample.trials} held (
                      {sub.sample.broke} broke
                      {sub.sample.notRun ? `, ${sub.sample.notRun} not run` : ""}) ·{" "}
                      <strong>95% Wilson interval:</strong> {formatSharePct(sub.sample.wilsonLow)}–
                      {formatSharePct(sub.sample.wilsonHigh)} · <code>seed {sub.sample.seed}</code>
                    </p>
                    <p className="margin__detail margin__muted">
                      This reports the {SAMPLE_SHARE_LABEL} across {sub.sample.trials} reproducible draws, not a
                      real-world probability of field failure.
                    </p>
                  </div>
                )}
              </>
            )}
          </section>
        );
      })}

      {stressMix.notReached && stressMix.notReached.length > 0 && (
        <p className="margin__detail margin__muted" style={{ marginTop: 8 }}>
          <span className="badge badge--nogo badge--overlap-high">not reached</span>{" "}
          <strong>Stopped ({formatMarginStopReason(stressMix.stoppedBecause)}):</strong>{" "}
          {stressMix.notReached.join(", ")}.
        </p>
      )}
    </div>
  );
};

/**
 * Renders per-axis breaking margins, pairwise combined faults, worst-case
 * corner verdicts, and seeded stress-mix sample shares with Wilson intervals.
 */
export const MarginPanel = ({
  margin,
  stressMix,
}: {
  margin?: ForgeMarginReport;
  stressMix?: ForgeStressMixReport;
}) => {
  if (!margin && !stressMix) return null;

  return (
    <div className="margin">
      <h3 className="review__sub">How much room before it breaks</h3>
      <p className="margin__intro">
        Sweeps each operating stressor until the subsystem&apos;s own lab verdict flips, checks pairwise combined
        faults, and evaluates a worst-case corner and seeded stress mix. All figures are{" "}
        <strong>computational predictions from the lab tools, not tested builds</strong>.
      </p>
      {margin && <MarginAxesSection margin={margin} />}
      {stressMix && <StressMixSection stressMix={stressMix} />}
    </div>
  );
};
