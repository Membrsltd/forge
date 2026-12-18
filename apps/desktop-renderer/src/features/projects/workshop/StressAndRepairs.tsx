import React from "react";
import { Details } from "../../common/Details";
import { NotModelledNote, SurvivalPanel } from "../SurvivalPanel.js";
import { RedesignPanel } from "../RedesignPanel.js";
import { MarginPanel } from "../MarginPanel";
import { HardeningPanel } from "../HardeningPanel";
import { formatSubsystemLabel } from "../redesignFormat";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type StressAndRepairsProps = {
  /** The lab tools' results for the run shown: its stress test and repairs. */
  explorer?: ForgeExplorerReport | null;
  /** Which run they come from, in plain words. */
  runLabel: string;
};

/**
 * The Survival and Redesign panels, the same ones the result page shows,
 * each behind its own labelled fold.
 */
export const StressAndRepairs = ({ explorer, runLabel }: StressAndRepairsProps) => {
  const variation = explorer?.variation;
  const redesign = explorer?.redesign;
  const redesignPath = explorer?.redesignPath;
  const hasRepairs = Boolean(redesign || redesignPath);
  /*
   * How much room each number has, and what hardening did with it.
   *
   * These panels used to be rendered inline by ProjectDetails. The workshop
   * restructure moved survival and redesign in here and had no home for them,
   * so taking that restructure wholesale would have dropped the margin sweep,
   * the combined-fault corners and the hardening result out of the app
   * entirely -- measured work with tests behind it. They are read from the
   * same explorer report the panels above use.
   */
  const secondaryWithMargin = (explorer?.secondarySurvival ?? []).filter(
    (entry) => entry.margin || entry.stressMix || entry.hardening
  );
  const hasMargins = Boolean(
    explorer?.margin || explorer?.stressMix || explorer?.hardening || secondaryWithMargin.length > 0
  );
  return (
    <div className="details__panel details__panel--secondary details__panel--wide" id="section-stress">
      <div className="details__section-header">
        <h2>Stress test and repairs</h2>
      </div>
      {variation || hasRepairs || hasMargins ? (
        <>
          <p className="details__muted">From {runLabel}.</p>
          {variation && (
            <Details
              className="details__fold"
              label="Survival: how the leading design holds up"
              hint={[
                `${variation.survived.length} held`,
                `${variation.broke.length} broke`,
                variation.untested?.length ? `${count(variation.untested.length, "part")} untested` : "",
                variation.notModelled.length ? `${variation.notModelled.length} not modelled` : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            >
              <SurvivalPanel variation={variation} showNotModelled={false} />
            </Details>
          )}
          {/* What nothing could model is a gap: it stays out of the fold. */}
          {variation && <NotModelledNote variation={variation} />}
          {hasRepairs && (
            <Details
              className="details__fold"
              label="Redesign: repairs tried for what broke"
              hint={
                redesign?.attempts?.length
                  ? `${count(redesign.attempts.length, "repair")} tried${redesign.kept ? ", one kept" : ""}`
                  : "Step-by-step repair path"
              }
            >
              <RedesignPanel
                redesign={redesign}
                redesignPath={redesignPath}
                breaks={variation?.broke}
                untested={variation?.untested}
              />
            </Details>
          )}
          {hasMargins && (
            <Details
              className="details__fold"
              label="Margins, combined faults and hardening"
              hint={[
                explorer?.margin?.margins?.length ? `${count(explorer.margin.margins.length, "axis", "axes")} swept` : "",
                explorer?.stressMix?.subsystems?.length
                  ? `${count(explorer.stressMix.subsystems.length, "part")} stressed together`
                  : "",
                explorer?.hardening ? "hardening tried" : "",
                secondaryWithMargin.length ? `${count(secondaryWithMargin.length, "other discipline")}` : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            >
              {(explorer?.margin || explorer?.stressMix) && (
                <MarginPanel margin={explorer?.margin} stressMix={explorer?.stressMix} />
              )}
              {explorer?.hardening && <HardeningPanel hardening={explorer.hardening} />}
              {secondaryWithMargin.map((entry) => (
                <div key={entry.domain} style={{ marginTop: 12 }}>
                  <h4 className="review__sub">
                    {formatSubsystemLabel(entry.domain)}
                    {entry.candidateTitle ? ` — ${entry.candidateTitle}` : ""}
                  </h4>
                  <MarginPanel margin={entry.margin} stressMix={entry.stressMix} />
                  {entry.hardening && <HardeningPanel hardening={entry.hardening} />}
                </div>
              ))}
            </Details>
          )}
        </>
      ) : (
        <p className="details__muted">
          No stress test or repairs in {runLabel}. They appear when an analysis runs the lab tools.
        </p>
      )}
    </div>
  );
};
