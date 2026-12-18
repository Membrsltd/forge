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
  groupMarginsBySubsystem,
  isStoppedEarly,
} from "./marginFormat";
import { formatSubsystemLabel } from "./redesignFormat";

export const SAMPLE_SHARE_LABEL = "share of sampled combinations within these ranges";

const StoppedEarlyNotice = ({
  stoppedBecause,
  notReached,
}: {
  stoppedBecause: ForgeMarginReport["stoppedBecause"] | ForgeStressMixReport["stoppedBecause"];
  notReached?: string[];
}) => {
  const hasNotReached = Boolean(notReached && notReached.length > 0);
  const early = isStoppedEarly(stoppedBecause);
  if (!early && !hasNotReached) return null;

  return (
    <p className="margin__detail margin__muted" style={{ marginTop: 8 }}>
      {stoppedBecause === "budget" && (
        <span className="badge badge--nogo badge--overlap-high" style={{ marginRight: 6 }}>
          time budget
        </span>
      )}
      {stoppedBecause === "cancelled" && (
        <span className="badge badge--nogo badge--overlap-high" style={{ marginRight: 6 }}>
          cancelled
        </span>
      )}
      {hasNotReached && (
        <span className="badge badge--nogo badge--overlap-high" style={{ marginRight: 6 }}>
          not reached
        </span>
      )}
      <strong>Stopped ({formatMarginStopReason(stoppedBecause)}):</strong>{" "}
      {hasNotReached
        ? `not reached: ${notReached!.join(", ")}. Unmeasured checks are not a pass.`
        : "stopped before every check finished; unmeasured checks are not a pass."}
    </p>
  );
};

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
      <>
        <div className="margin__verdict">
          <span className="badge badge--nogo badge--overlap-high">not run</span>
          <span className="margin__intro">
            No margin sweep was produced for <strong>{margin.candidateTitle}</strong>. {margin.error}
          </span>
        </div>
        <StoppedEarlyNotice stoppedBecause={margin.stoppedBecause} notReached={margin.notReached} />
      </>
    );
  }

  if (margin.noAxes || margin.stoppedBecause === "no-axes") {
    return (
      <div className="margin__verdict">
        <span className="badge">no sweepable axis</span>
        <span className="margin__intro">
          {margin.noAxes ? (
            <>
              <strong>No operating axis to sweep in {margin.noAxes.domain}:</strong> {margin.noAxes.why}
            </>
          ) : (
            <strong>No sweepable operating axis for {margin.candidateTitle}.</strong>
          )}
        </span>
      </div>
    );
  }

  if (!margin.attempted) {
    const badgeLabel =
      margin.stoppedBecause === "budget"
        ? "time budget"
        : margin.stoppedBecause === "cancelled"
          ? "cancelled"
          : "not run";
    return (
      <>
        <div className="margin__verdict">
          <span className="badge badge--nogo badge--overlap-high">{badgeLabel}</span>
          <span className="margin__intro">
            No margin sweep ran for <strong>{margin.candidateTitle}</strong>
            {isStoppedEarly(margin.stoppedBecause)
              ? ` (${formatMarginStopReason(margin.stoppedBecause)}). Unmeasured checks are not a pass.`
              : "."}
          </span>
        </div>
        {margin.notReached && margin.notReached.length > 0 && (
          <StoppedEarlyNotice stoppedBecause={margin.stoppedBecause} notReached={margin.notReached} />
        )}
      </>
    );
  }

  const marginGroups = groupMarginsBySubsystem(margin.margins);

  return (
    <>
      {marginGroups.length === 0 ? (
        <p className="margin__detail margin__muted">No margin axes were measured.</p>
      ) : (
        marginGroups.map((group) => (
          <section key={group.subsystem} className="margin__subsystem">
            <div className="margin__subsystem-header">
              <strong>{group.label}</strong>
              <span className="badge">
                {group.items.length} {group.items.length === 1 ? "axis" : "axes"}
              </span>
            </div>
            <ul className="margin__list">
              {group.items.map((item) => {
                const badge = axisBadge(item);
                return (
                  <li key={`${item.subsystem}-${item.axis}`} className="margin__item">
                    <div className="margin__header">
                      <span className={badge.className}>{badge.label}</span>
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
          </section>
        ))
      )}

      <StoppedEarlyNotice stoppedBecause={margin.stoppedBecause} notReached={margin.notReached} />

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
        <StoppedEarlyNotice stoppedBecause={stressMix.stoppedBecause} notReached={stressMix.notReached} />
      </div>
    );
  }

  if (stressMix.noAxes || stressMix.stoppedBecause === "no-axes") {
    return (
      <div className="margin__subblock">
        <h4 className="review__sub">Combined stress mix</h4>
        <div className="margin__verdict">
          <span className="badge">no sweepable axis</span>
          <span className="margin__intro">
            {stressMix.noAxes ? (
              <>
                <strong>No combined stressor ranges in {stressMix.noAxes.domain}:</strong> {stressMix.noAxes.why}
              </>
            ) : (
              <strong>No combined stressor ranges for {stressMix.candidateTitle}.</strong>
            )}
          </span>
        </div>
      </div>
    );
  }

  if (!stressMix.attempted) {
    const badgeLabel =
      stressMix.stoppedBecause === "budget"
        ? "time budget"
        : stressMix.stoppedBecause === "cancelled"
          ? "cancelled"
          : "not run";
    return (
      <div className="margin__subblock">
        <h4 className="review__sub">Combined stress mix</h4>
        <div className="margin__verdict">
          <span className="badge badge--nogo badge--overlap-high">{badgeLabel}</span>
          <span className="margin__intro">
            No combined stress mix ran for <strong>{stressMix.candidateTitle}</strong>
            {isStoppedEarly(stressMix.stoppedBecause)
              ? ` (${formatMarginStopReason(stressMix.stoppedBecause)}). Unmeasured checks are not a pass.`
              : "."}
          </span>
        </div>
        {stressMix.notReached && stressMix.notReached.length > 0 && (
          <StoppedEarlyNotice stoppedBecause={stressMix.stoppedBecause} notReached={stressMix.notReached} />
        )}
      </div>
    );
  }

  return (
    <div className="margin__subblock">
      <h4 className="review__sub">Combined stress mix (worst-case corner &amp; seeded sample)</h4>
      {stressMix.subsystems.length === 0 ? (
        <p className="margin__detail margin__muted">No combined stress-mix subsystems were measured.</p>
      ) : (
        stressMix.subsystems.map((sub) => {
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
                      {sub.sample.trials === 0 ? (
                        <>
                          <div className="margin__header">
                            <span className="badge badge--nogo badge--overlap-high">not run</span>
                            <strong>{sub.sample.label || SAMPLE_SHARE_LABEL}</strong>
                          </div>
                          <p className="margin__detail margin__muted">
                            No sampled trials completed (not a pass) · <code>seed {sub.sample.seed}</code>
                          </p>
                        </>
                      ) : (
                        <>
                          <div className="margin__header">
                            <span className="badge">{formatSharePct(sub.sample.share)} held</span>
                            <strong>{sub.sample.label || SAMPLE_SHARE_LABEL}</strong>
                          </div>
                          <p className="margin__detail">
                            {/*
                              Over the judged trials, which is what the share
                              and the interval beside it are over. held/trials
                              put a second denominator next to the percentage:
                              with a refused trial, "10% held" sat beside
                              "3 of 40", which is 7.5%.
                            */}
                            <strong>Sample count:</strong> {sub.sample.held} of {sub.sample.held + sub.sample.broke}{" "}
                            judged held ({sub.sample.broke} broke
                            {sub.sample.notRun ? `, ${sub.sample.notRun} refused by the lab` : ""}) ·{" "}
                            <strong>95% Wilson interval:</strong> {formatSharePct(sub.sample.wilsonLow)}–
                            {formatSharePct(sub.sample.wilsonHigh)} · <code>seed {sub.sample.seed}</code>
                          </p>
                          <p className="margin__detail margin__muted">
                            {/*
                              "across N draws" has to be the N the share is
                              over, for the same reason the fraction above
                              does: the share is over the judged
                              combinations, so naming the drawn count here
                              contradicted the line three rows up.
                            */}
                            This reports the {SAMPLE_SHARE_LABEL} across the {sub.sample.held + sub.sample.broke}{" "}
                            combinations judged out of {sub.sample.trials} reproducible draws, not a
                            real-world probability of field failure.
                          </p>
                        </>
                      )}
                    </div>
                  )}
                </>
              )}
            </section>
          );
        })
      )}

      <StoppedEarlyNotice stoppedBecause={stressMix.stoppedBecause} notReached={stressMix.notReached} />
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
