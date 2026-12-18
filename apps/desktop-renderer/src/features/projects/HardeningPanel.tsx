// Shows the Milestone 10 hardening pass for subsystems whose worst-case
// stress-mix corner broke.
//
// Copy rules:
// 1. Overlapping Wilson 95% intervals read "not shown to help".
// 2. Any kept change is a "computational prediction, not a tested build".
// 3. The sampled share keeps the exact label
//    "share of sampled combinations within these ranges".

import {
  HARDENING_COMPUTATIONAL_NOTE,
  HARDENING_OVERLAP_LABEL,
  formatHardeningCornerSummary,
  formatHardeningStopReason,
  isAttemptOverlapping,
  isHardeningStoppedEarly,
  wilsonIntervalsOverlap,
} from "./hardeningFormat";
import {
  SAMPLE_SHARE_EXACT_LABEL,
  formatCornerFactors,
  formatMarginNumber,
  formatSharePct,
} from "./marginFormat";
import { formatSubsystemLabel } from "./redesignFormat";

const formatLeverValue = (value: number | string): string =>
  typeof value === "number" ? formatMarginNumber(value) : String(value);

const SampleMetricsInline = ({ sample }: { sample: ForgeStressMixSample }) => {
  const judged = sample.held + sample.broke;
  if (sample.trials === 0 || judged === 0) {
    return (
      <span>
        not run (0 sampled trials completed; not a pass; <code>seed {sample.seed}</code>)
      </span>
    );
  }
  return (
    <span>
      <strong>{formatSharePct(sample.share)}</strong> ({sample.held} of {judged} judged held,{" "}
      {sample.broke} broke
      {sample.notRun ? `, ${sample.notRun} refused by the lab` : ""}; 95% Wilson interval{" "}
      {formatSharePct(sample.wilsonLow)}–{formatSharePct(sample.wilsonHigh)};{" "}
      <code>seed {sample.seed}</code>)
    </span>
  );
};

const HardeningStopNotice = ({
  stoppedBecause,
  notReached,
}: {
  stoppedBecause: ForgeHardeningReport["stoppedBecause"];
  notReached?: string[];
}) => {
  const hasNotReached = Boolean(notReached && notReached.length > 0);
  const early = isHardeningStoppedEarly(stoppedBecause);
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
      <strong>Stopped ({formatHardeningStopReason(stoppedBecause)}):</strong>{" "}
      {hasNotReached
        ? `not reached: ${notReached!.join(", ")}. Unmeasured checks are not a pass.`
        : "stopped before every check finished; unmeasured checks are not a pass."}
    </p>
  );
};

const attemptBadge = (
  attempt: ForgeHardeningAttempt,
  beforeSample?: ForgeStressMixSample
): { label: string; className: string } => {
  if (attempt.verdict === "kept") {
    return { label: "kept", className: "badge badge--go" };
  }
  if (attempt.verdict === "not-run") {
    return { label: "not kept (not run)", className: "badge badge--nogo badge--overlap-high" };
  }
  if (isAttemptOverlapping(attempt, beforeSample)) {
    return {
      label: `not kept — ${HARDENING_OVERLAP_LABEL}`,
      className: "badge redesign__badge--partial",
    };
  }
  return { label: "not kept", className: "badge badge--nogo badge--overlap-high" };
};

export const HardeningPanel = ({ hardening }: { hardening?: ForgeHardeningReport }) => {
  if (!hardening) return null;

  return (
    <div className="margin" style={{ marginTop: 12 }}>
      <h3 className="review__sub">Hardening the worst-case corner</h3>
      <p className="margin__intro">
        When a measured subsystem&apos;s worst-case corner breaks, tries one controllable design
        lever at a time over the same operating ranges with a paired seed. Any kept change is a{" "}
        <strong>{HARDENING_COMPUTATIONAL_NOTE}</strong>.
      </p>

      {hardening.error ? (
        <>
          <div className="margin__verdict">
            <span className="badge badge--nogo badge--overlap-high">not run</span>
            <span className="margin__intro">
              No hardening pass was produced for <strong>{hardening.candidateTitle}</strong>.{" "}
              {hardening.error}
            </span>
          </div>
          <HardeningStopNotice
            stoppedBecause={hardening.stoppedBecause}
            notReached={hardening.notReached}
          />
        </>
      ) : hardening.noLever || hardening.stoppedBecause === "no-lever" ? (
        <div className="margin__verdict">
          <span className="badge">no lever</span>
          <span className="margin__intro">
            {hardening.noLever ? (
              <>
                <strong>No controllable design lever in {hardening.noLever.domain}:</strong>{" "}
                {hardening.noLever.why}
              </>
            ) : (
              <strong>
                {formatHardeningStopReason("no-lever")} for {hardening.candidateTitle}.
              </strong>
            )}
          </span>
        </div>
      ) : hardening.stoppedBecause === "nothing-to-harden" ? (
        <div className="margin__verdict">
          <span className="badge badge--go">nothing to harden</span>
          <span className="margin__intro">
            {formatHardeningStopReason("nothing-to-harden")}.
          </span>
        </div>
      ) : !hardening.attempted ? (
        <>
          <div className="margin__verdict">
            <span className="badge badge--nogo badge--overlap-high">
              {hardening.stoppedBecause === "budget"
                ? "time budget"
                : hardening.stoppedBecause === "cancelled"
                  ? "cancelled"
                  : "not run"}
            </span>
            <span className="margin__intro">
              Hardening did not run for <strong>{hardening.candidateTitle}</strong> (
              {formatHardeningStopReason(hardening.stoppedBecause)}). Unmeasured checks are not a
              pass.
            </span>
          </div>
          {hardening.notReached && hardening.notReached.length > 0 && (
            <HardeningStopNotice
              stoppedBecause={hardening.stoppedBecause}
              notReached={hardening.notReached}
            />
          )}
        </>
      ) : hardening.subsystems.length === 0 ? (
        <>
          <p className="margin__detail margin__muted">No subsystems required hardening.</p>
          <HardeningStopNotice
            stoppedBecause={hardening.stoppedBecause}
            notReached={hardening.notReached}
          />
        </>
      ) : (
        <>
          {hardening.subsystems.map((sub) => {
            const subLabel = sub.label || formatSubsystemLabel(sub.subsystem);
            const sampleLabel =
              sub.afterSample?.label || sub.beforeSample?.label || SAMPLE_SHARE_EXACT_LABEL;
            const summaryOverlaps =
              sub.beforeSample && sub.afterSample
                ? wilsonIntervalsOverlap(sub.beforeSample, sub.afterSample)
                : false;

            return (
              <section key={sub.subsystem} className="margin__subsystem">
                <div className="margin__subsystem-header">
                  <strong>{subLabel}</strong>
                  <span className={sub.kept ? "badge badge--go" : "badge"}>
                    {sub.kept ? "hardened (prediction)" : "no lever kept"}
                  </span>
                </div>

                <p className="margin__detail">
                  <strong>Trigger:</strong> {sub.trigger}
                </p>

                {sub.error ? (
                  <p className="margin__detail margin__muted">
                    <span className="badge badge--nogo badge--overlap-high">not run</span>{" "}
                    {sub.error}
                  </p>
                ) : (
                  <>
                    {sub.noLever && (
                      <p className="margin__detail margin__muted">
                        <span className="badge">no lever</span> No controllable design lever in{" "}
                        {sub.noLever.domain}: {sub.noLever.why}
                      </p>
                    )}

                    <div className="margin__box">
                      <div className="margin__header">
                        <span
                          className={
                            sub.afterCorner?.held
                              ? "badge badge--go"
                              : "badge badge--nogo badge--overlap-high"
                          }
                        >
                          {sub.afterCorner?.held ? "corner holds after" : "corner still breaks"}
                        </span>
                        <strong>
                          Worst-case corner (before → after):{" "}
                          {formatHardeningCornerSummary(sub.beforeCorner)} →{" "}
                          {sub.afterCorner
                            ? formatHardeningCornerSummary(sub.afterCorner)
                            : `unchanged (${formatHardeningCornerSummary(sub.beforeCorner)})`}
                        </strong>
                      </div>
                      <p className="margin__detail margin__muted">
                        <strong>Simultaneous worst factors:</strong>{" "}
                        <span className="redesign__change-values">
                          {formatCornerFactors(sub.beforeCorner.factors)}
                        </span>
                      </p>

                      {(sub.beforeSample || sub.afterSample) && (
                        <p className="margin__detail">
                          <strong>{sampleLabel}:</strong>{" "}
                          {sub.beforeSample && (
                            <>
                              before <SampleMetricsInline sample={sub.beforeSample} />
                            </>
                          )}
                          {sub.beforeSample && sub.afterSample && " → "}
                          {sub.afterSample && (
                            <>
                              after <SampleMetricsInline sample={sub.afterSample} />
                            </>
                          )}
                          {summaryOverlaps && (
                            <>
                              {" "}
                              <span className="badge redesign__badge--partial">
                                {HARDENING_OVERLAP_LABEL}
                              </span>
                            </>
                          )}
                        </p>
                      )}
                    </div>

                    {sub.kept && (
                      <div className="margin__box">
                        <div className="margin__header">
                          <span className="badge badge--go">kept</span>
                          <strong>{sub.kept.label}</strong>
                        </div>
                        <p className="margin__detail">
                          <strong>Change:</strong> <code>{sub.kept.variable}</code>{" "}
                          <span className="redesign__change-values">
                            {formatLeverValue(sub.kept.from)} → {formatLeverValue(sub.kept.to)}
                          </span>{" "}
                          ({HARDENING_COMPUTATIONAL_NOTE})
                        </p>
                        <p className="margin__detail margin__muted">{sub.kept.reason}</p>
                      </div>
                    )}

                    {sub.attempts.length > 0 && (
                      <div className="margin__subblock">
                        <h4 className="review__sub">Levers tried</h4>
                        <ul className="margin__list">
                          {sub.attempts.map((attempt, index) => {
                            const badge = attemptBadge(attempt, sub.beforeSample);
                            const overlaps = isAttemptOverlapping(attempt, sub.beforeSample);
                            return (
                              <li
                                key={`${sub.subsystem}-${attempt.lever}-${index}`}
                                className="margin__item"
                              >
                                <div className="margin__header">
                                  <span className={badge.className}>{badge.label}</span>
                                  <strong>{attempt.label}</strong>
                                </div>
                                <p className="margin__detail">
                                  <code>{attempt.variable}</code>{" "}
                                  <span className="redesign__change-values">
                                    {formatLeverValue(attempt.from)} →{" "}
                                    {formatLeverValue(attempt.to)}
                                  </span>
                                  {attempt.verdict === "kept" && (
                                    <> · {HARDENING_COMPUTATIONAL_NOTE}</>
                                  )}
                                </p>
                                {attempt.corner && (
                                  <p className="margin__detail">
                                    <strong>Corner verdict:</strong>{" "}
                                    {formatHardeningCornerSummary(attempt.corner)}
                                  </p>
                                )}
                                {attempt.sample && (
                                  <p className="margin__detail">
                                    <strong>
                                      {attempt.sample.label || SAMPLE_SHARE_EXACT_LABEL}:
                                    </strong>{" "}
                                    <SampleMetricsInline sample={attempt.sample} />
                                  </p>
                                )}
                                <p className="margin__detail margin__muted">
                                  <strong>Why:</strong> {attempt.reason}
                                  {attempt.verdict !== "kept" &&
                                    overlaps &&
                                    !attempt.reason
                                      .toLowerCase()
                                      .includes(HARDENING_OVERLAP_LABEL) && (
                                      <> (Wilson intervals overlap — {HARDENING_OVERLAP_LABEL}.)</>
                                    )}
                                  {attempt.note ? ` ${attempt.note}` : ""}
                                  {attempt.error ? ` (${attempt.error})` : ""}
                                </p>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}
                  </>
                )}
              </section>
            );
          })}
          <HardeningStopNotice
            stoppedBecause={hardening.stoppedBecause}
            notReached={hardening.notReached}
          />
        </>
      )}
    </div>
  );
};
