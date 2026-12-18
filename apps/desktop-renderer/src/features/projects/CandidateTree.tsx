// The candidate tree and the build route.
//
// The explorer has been recording lineage and coverage for a while, and the
// main process has been writing a build route grounded in the measured
// numbers, but none of it reached the screen: the project view listed
// candidates as a flat ranked list, so a refinement looked exactly like a
// fresh proposal and a crossover of two approaches looked like a third
// unrelated one. The thing the engine is actually for — this came from those
// two, and here is what it took from each — was in the record and invisible.
//
// Two rules run through everything below.
//
// Nothing invented is presented as if it had been built. A crossover is always
// a prediction, so it carries that label; so does any newly designed
// structure. The build route says it at the top, before the first step.
//
// A gap is shown as loudly as a result. A step resting on nothing measured is
// marked, the route's unmeasured list is not folded away behind a disclosure,
// and a candidate's score sits next to how completely it was tested, so a high
// number on thin evidence cannot read as a high number on thorough evidence.
//
// Each candidate opens on its headline: score, coverage, title, warnings and
// where it came from. Its rationale and measurements fold away, and the fold's
// hint counts what was measured next to what was not, so folding keeps the
// gap exactly as loud as the result.

import { Details } from "../common/Details";
import "./candidate-tree.css";
import { NotModelledNote, SurvivalPanel } from "./SurvivalPanel.js";
import { RedesignPanel } from "./RedesignPanel.js";
import { MarginPanel } from "./MarginPanel.js";
import {
  formatSecondaryDisciplineStatus,
  formatSubsystemLabel,
  type SecondaryDisciplineStatus,
} from "./redesignFormat.js";
import {
  UNGROUNDED_STEP_TEXT,
  formatCostUsd,
  formatDesignChangeStage,
  formatDesignChangeValue,
  formatRouteVerdict,
  formatStepEstimates,
  formatStepGrounding,
  formatTimeDays,
} from "./buildRouteFormat";

export { SurvivalPanel, RedesignPanel, MarginPanel };

/** How complete the testing was, as a word and a colour. */
const coverageBadge = (tested: ForgeCandidateCoverage | undefined) => {
  if (!tested) return null;
  const className =
    tested.depth === "thorough" ? "badge badge--go" : tested.depth === "thin" ? "badge badge--nogo" : "badge";
  return (
    <span className={className} title={`${tested.measured.length} of ${tested.measured.length + tested.missing.length} applicable checks produced a number`}>
      tested {tested.measured.length}/{tested.measured.length + tested.missing.length}
    </span>
  );
};

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const scoreBadge = (score: number) => (
  <span className={score >= 70 ? "badge badge--go" : score >= 40 ? "badge" : "badge badge--nogo"}>{score}/100</span>
);

/** One candidate, with its lineage stated rather than implied. */
const CandidateNode = ({
  candidate,
  byId,
  isTop,
  depth,
  otherDisciplineWarnings,
  untestedParts,
}: {
  candidate: ForgeExplorerCandidate;
  byId: Map<string, ForgeExplorerCandidate>;
  isTop: boolean;
  depth: number;
  otherDisciplineWarnings?: SecondaryDisciplineStatus[];
  untestedParts?: ForgeVariationUntested[];
}) => {
  const parents = (candidate.parentIds ?? []).map((id) => byId.get(id)).filter(Boolean) as ForgeExplorerCandidate[];
  const refinedFrom = candidate.parentId ? byId.get(candidate.parentId) : undefined;
  const isCrossover = candidate.origin === "crossover";

  return (
    <li
      className="candidate"
      style={{
        marginLeft: depth * 18,
        borderLeft: isTop
          ? "3px solid var(--color-accent)"
          : depth > 0
            ? "1px solid var(--color-border, rgba(128,128,128,0.35))"
            : undefined,
        paddingLeft: isTop || depth > 0 ? 12 : undefined,
      }}
    >
      {scoreBadge(candidate.score)} {coverageBadge(candidate.tested)} <strong>{candidate.title}</strong>
      {isTop && (
        <>
          {" "}
          <span className="badge badge--go">top</span>
        </>
      )}
      {isCrossover && (
        <>
          {" "}
          <span className="badge">combined — predicted, never made</span>
        </>
      )}
      {!isCrossover && candidate.novel && (
        <>
          {" "}
          <span className="badge">newly designed — predicted, never made</span>
        </>
      )}
      {otherDisciplineWarnings?.map((warning) => (
        <span key={`warn-${warning.domain}`} className="badge badge--nogo badge--overlap-high" style={{ marginLeft: 6 }}>
          {warning.domain}{" "}
          {warning.status === "skipped-for-time" ? "skipped for time" : "never stressed"}
        </span>
      ))}
      {untestedParts?.map((part, index) => (
        <span
          key={`untested-${part.subsystem}-${index}`}
          className="badge badge--nogo badge--overlap-high"
          style={{ marginLeft: 6 }}
        >
          {formatSubsystemLabel(part.subsystem)} untested
        </span>
      ))}

      {/*
        * The lineage, in words. "Round 3" tells a reader nothing about where a
        * candidate came from; "combined A and B, taking X from one and Y from
        * the other" is the claim the engine is actually making.
        */}
      {isCrossover && parents.length === 2 ? (
        <p style={{ margin: "2px 0 0" }}>
          Combined <strong>{parents[0].title}</strong> ({parents[0].score}/100) with{" "}
          <strong>{parents[1].title}</strong> ({parents[1].score}/100)
          {candidate.inherited && candidate.inherited.length === 2 && (
            <>
              , taking <em>{candidate.inherited[0]}</em> from the first and <em>{candidate.inherited[1]}</em> from the
              second
            </>
          )}
          .
        </p>
      ) : refinedFrom ? (
        <p style={{ margin: "2px 0 0" }}>
          Refined from <strong>{refinedFrom.title}</strong> ({refinedFrom.score}/100) in round {candidate.round}.
        </p>
      ) : (
        <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)" }}>Proposed in round {candidate.round}.</p>
      )}

      <Details
        label="Why it was proposed, and what was measured"
        hint={[
          candidate.outcomes.length ? `${candidate.outcomes.length} measured` : "nothing measured",
          candidate.tested?.missing.length ? `${candidate.tested.missing.length} not tested` : "",
          candidate.failures?.length ? count(candidate.failures.length, "tool failure") : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        <p style={{ margin: "2px 0 0" }}>{candidate.rationale}</p>

        {candidate.smiles && (
          <p
            style={{
              margin: "2px 0 0",
              color: "var(--color-ink-muted)",
              fontFamily: "var(--font-mono, monospace)",
              fontSize: "0.82em",
              wordBreak: "break-all",
            }}
          >
            {candidate.smiles}
          </p>
        )}

        {candidate.outcomes.length > 0 && (
          <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)" }}>
            Measured: {candidate.outcomes.join("; ")}
          </p>
        )}

        {/*
          * What was never measured, next to what was. A candidate can reach a
          * high score on two numbers while five checks never ran, and the score
          * alone cannot show that.
          */}
        {candidate.tested && candidate.tested.missing.length > 0 && (
          <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)" }}>
            <strong>Not tested on:</strong> {candidate.tested.missing.join("; ")}.
          </p>
        )}
        {candidate.tested && candidate.tested.notApplicable.length > 0 && (
          <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)", fontSize: "0.85em" }}>
            Does not apply to something never made: {candidate.tested.notApplicable.join("; ")}.
          </p>
        )}
        {candidate.failures && candidate.failures.length > 0 && (
          <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)", fontSize: "0.85em" }}>
            Tools that failed: {candidate.failures.slice(0, 2).join("; ")}
          </p>
        )}
        {otherDisciplineWarnings && otherDisciplineWarnings.length > 0 && (
          <p style={{ margin: "4px 0 0", color: "var(--color-ink-muted)", fontSize: "0.85em" }}>
            <strong>Other discipline not stressed:</strong>{" "}
            {otherDisciplineWarnings
              .map((warning) => `${formatSubsystemLabel(warning.domain)} (${warning.detail})`)
              .join("; ")}{" "}
            — untested is not survival.
          </p>
        )}
      </Details>
    </li>
  );
};

const SecondarySurvivalSection = ({ statuses }: { statuses: SecondaryDisciplineStatus[] }) => {
  if (statuses.length === 0) return null;
  // Each stressed discipline's own "not modelled" conditions stay outside the
  // fold, as the main stress test's do: a gap stays as loud as a result.
  const notModelled = statuses.flatMap((item) =>
    item.status === "stressed" && item.survival?.variation && item.survival.variation.notModelled.length > 0
      ? [{ domain: item.domain, variation: item.survival.variation }]
      : [],
  );
  const notModelledCount = notModelled.reduce((sum, item) => sum + item.variation.notModelled.length, 0);

  return (
    <>
      <Details
        className="candidate-tree__fold"
        label="Secondary discipline survival"
        hint={[
          `${statuses.filter((item) => item.status === "stressed").length} stressed`,
          `${statuses.filter((item) => item.status !== "stressed").length} not stressed`,
          notModelledCount ? `${notModelledCount} not modelled` : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        <ul className="overlap-list">
          {statuses.map((item) => (
            <li key={item.domain}>
              <div>
                {item.status === "stressed" ? (
                  <span className="badge badge--go">stressed</span>
                ) : item.status === "skipped-for-time" ? (
                  <span className="badge badge--nogo badge--overlap-high">skipped for time</span>
                ) : (
                  <span className="badge badge--nogo badge--overlap-high">never stressed</span>
                )}{" "}
                <strong>{formatSubsystemLabel(item.domain)}</strong>
                {item.candidateTitle && (
                  <span style={{ color: "var(--color-ink-muted)" }}> — {item.candidateTitle}</span>
                )}
              </div>
              <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)" }}>
                {item.detail}
                {item.status !== "stressed" ? " Untested is not survival." : ""}
              </p>
              {item.status === "stressed" && item.survival?.variation && (
                <>
                  <SurvivalPanel variation={item.survival.variation} showNotModelled={false} />
                  {(item.survival.redesign || item.survival.redesignPath) && (
                    <RedesignPanel
                      redesign={item.survival.redesign}
                      redesignPath={item.survival.redesignPath}
                      breaks={item.survival.variation?.broke}
                      untested={item.survival.variation?.untested}
                    />
                  )}
                  {(item.survival.margin || item.survival.stressMix) && (
                    <MarginPanel margin={item.survival.margin} stressMix={item.survival.stressMix} />
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      </Details>
      {notModelled.map((item) => (
        <div key={item.domain}>
          {/* Named even when alone, so it does not read as a repeat of the main stress test's note. */}
          <strong>{formatSubsystemLabel(item.domain)}:</strong>
          <NotModelledNote variation={item.variation} />
        </div>
      ))}
    </>
  );
};

/**
 * The candidates as a tree: what was proposed, what was refined from what, and
 * what was combined from two.
 *
 * A crossover is shown under both its parents' block rather than duplicated,
 * and the order within each generation stays the ranked order the engine
 * produced, so the list still reads best-first.
 */
export const CandidateTree = ({ explorer, limit = 8 }: { explorer: ForgeExplorerReport; limit?: number }) => {
  const byId = new Map(explorer.candidates.map((candidate) => [candidate.id, candidate]));
  // Only crown an outright leader: when the best score is shared, the ranking
  // did not separate them and a "top" badge would be inventing a finding.
  const best = explorer.candidates[0];
  const outright = best ? explorer.candidates.filter((c) => c.score === best.score).length === 1 : false;

  /*
   * Capped, because twelve candidates of dense technical prose made this card
   * 3623px tall -- nearly four screens inside a grid whose rows are as tall as
   * their tallest card, so the 298px card beside it left 3325px of blank
   * space. Each node here carries more lines than the flat list did, so the
   * cap matters more rather than less.
   *
   * Taking the best `limit` by rank and then pulling in their ancestors, so a
   * candidate is never shown with its parent cut away: a crossover whose
   * parents had vanished would read as having appeared from nowhere, which is
   * the opposite of what this view is for. That can show slightly more than
   * `limit`, so the count is reported rather than assumed.
   */
  const shown = new Set(explorer.candidates.slice(0, limit).map((candidate) => candidate.id));
  for (const id of [...shown]) {
    let walk: ForgeExplorerCandidate | undefined = byId.get(id);
    const guard = new Set<string>();
    while (walk && !guard.has(walk.id)) {
      guard.add(walk.id);
      const parents: string[] = walk.origin === "crossover" ? (walk.parentIds ?? []) : walk.parentId ? [walk.parentId] : [];
      for (const parent of parents) shown.add(parent);
      walk = parents.map((parent) => byId.get(parent)).find(Boolean);
    }
  }
  const visible = explorer.candidates.filter((candidate) => shown.has(candidate.id));

  const children = new Map<string, ForgeExplorerCandidate[]>();
  const roots: ForgeExplorerCandidate[] = [];
  for (const candidate of visible) {
    // A crossover hangs off its better-scoring parent; a refinement off its
    // single parent; anything whose parent is not in this list is a root, so
    // nothing can be dropped from the view by a missing link.
    const anchor =
      candidate.origin === "crossover"
        ? (candidate.parentIds ?? []).find((id) => shown.has(id))
        : candidate.parentId && shown.has(candidate.parentId)
          ? candidate.parentId
          : undefined;
    if (anchor) children.set(anchor, [...(children.get(anchor) ?? []), candidate]);
    else roots.push(candidate);
  }

  const secondaryStatuses = formatSecondaryDisciplineStatus(explorer);
  const unStressedDisciplines = secondaryStatuses.filter((status) => status.status !== "stressed");
  const winnerId = explorer.topCandidateId ?? explorer.candidates[0]?.id;

  const render = (candidate: ForgeExplorerCandidate, depth: number): JSX.Element[] => [
    <CandidateNode
      key={candidate.id}
      candidate={candidate}
      byId={byId}
      isTop={outright && candidate.id === explorer.topCandidateId}
      depth={depth}
      otherDisciplineWarnings={candidate.id === winnerId ? unStressedDisciplines : undefined}
      untestedParts={candidate.id === winnerId ? explorer.variation?.untested : undefined}
    />,
    ...(children.get(candidate.id) ?? []).flatMap((child) => render(child, depth + 1)),
  ];

  return (
    <>
      <ul className="overlap-list">{roots.flatMap((root) => render(root, 0))}</ul>
      {explorer.variation && (
        <Details
          className="candidate-tree__fold"
          label="Stress test of the leading candidate"
          hint={[
            `${explorer.variation.survived.length} held`,
            `${explorer.variation.broke.length} broke`,
            explorer.variation.untested?.length ? `${count(explorer.variation.untested.length, "part")} untested` : "",
            explorer.variation.notModelled.length ? `${explorer.variation.notModelled.length} not modelled` : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          <SurvivalPanel variation={explorer.variation} showNotModelled={false} />
        </Details>
      )}
      {/* Outside the fold: what nothing could model is a gap, and a gap stays as
          loud as the results the fold summarises. */}
      {explorer.variation && <NotModelledNote variation={explorer.variation} />}
      {(explorer.redesign || explorer.redesignPath) && (
        <Details
          className="candidate-tree__fold"
          label="Repairs tried"
          hint={
            explorer.variation?.broke.length
              ? `What was changed to fix ${count(explorer.variation.broke.length, "break")}`
              : "What was changed, and what it fixed"
          }
        >
          <RedesignPanel
            redesign={explorer.redesign}
            redesignPath={explorer.redesignPath}
            breaks={explorer.variation?.broke}
            untested={explorer.variation?.untested}
          />
        </Details>
      )}
      {(explorer.margin || explorer.stressMix) && (
        <MarginPanel margin={explorer.margin} stressMix={explorer.stressMix} />
      )}
      <SecondarySurvivalSection statuses={secondaryStatuses} />
    </>
  );
};

/**
 * The route to building the winning candidate.
 *
 * Every step either cites measurements from this run or is marked as resting
 * on nothing measured. That marking is the reason this view exists: the
 * grounding was verified in the main process against what the labs actually
 * returned, so a step showing no grounding genuinely has none, rather than
 * having had its citation quietly dropped.
 */
const BuildRouteDesignSummary = ({ route }: { route: ForgeBuildRoute }) => {
  const hasDesignChangesField = Array.isArray(route.designChanges);
  const designChanges = route.designChanges ?? [];
  const designNote = route.designNote?.trim();
  const knownBreaks = Array.isArray(route.knownBreaks) ? route.knownBreaks : [];

  if (!hasDesignChangesField && !designNote && knownBreaks.length === 0) {
    return null;
  }

  return (
    <div style={{ margin: "6px 0 12px" }}>
      {hasDesignChangesField && (
        <div>
          <p style={{ margin: "0 0 4px" }}>
            <strong>Design to build</strong>
          </p>
          {designChanges.length === 0 ? (
            <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)" }}>
              Original winning candidate (no repair or hardening design changes applied).
            </p>
          ) : (
            <ul className="overlap-list" style={{ marginTop: 4 }}>
              {designChanges.map((change, index) => (
                <li key={`${change.stage}-${change.variable}-${index}`}>
                  <span className={change.stage === "hardening" ? "badge badge--go" : "badge"}>
                    {formatDesignChangeStage(change.stage)}
                  </span>
                  {change.subsystem && (
                    <>
                      {" "}
                      <span className="badge">{formatSubsystemLabel(change.subsystem)}</span>
                    </>
                  )}{" "}
                  <strong>{change.label}</strong>{" "}
                  <span style={{ color: "var(--color-ink-muted)" }}>
                    ({change.variable}: {formatDesignChangeValue(change.from)} → {formatDesignChangeValue(change.to)})
                  </span>
                  {change.why && (
                    <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)" }}>{change.why}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {designNote && (
        <p style={{ margin: "6px 0 0", color: "var(--color-ink-muted)" }}>
          <strong>Design note:</strong> {designNote}
        </p>
      )}

      {knownBreaks.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <p style={{ margin: "0 0 4px" }}>
            <span className="badge badge--nogo">still breaks</span>{" "}
            <strong>What still breaks</strong>
          </p>
          <ul className="overlap-list" style={{ marginTop: 4 }}>
            {knownBreaks.map((item, index) => (
              <li key={`known-break-${index}`}>{item}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};

export const BuildRouteView = ({
  route,
  explorer,
  variation,
  redesign,
  redesignPath,
  margin,
  stressMix,
}: {
  route: ForgeBuildRoute;
  explorer?: ForgeExplorerReport;
  variation?: ForgeVariationReport;
  redesign?: ForgeRedesignReport;
  redesignPath?: ForgeRedesignPath;
  margin?: ForgeMarginReport;
  stressMix?: ForgeStressMixReport;
}) => {
  const variationReport = variation ?? explorer?.variation;
  const redesignReport = redesign ?? explorer?.redesign;
  const redesignPathReport = redesignPath ?? explorer?.redesignPath;
  const marginReport = margin ?? explorer?.margin;
  const stressMixReport = stressMix ?? explorer?.stressMix;
  const secondaryStatuses = formatSecondaryDisciplineStatus(explorer);

  if (route.error) {
    return (
      <>
        <BuildRouteDesignSummary route={route} />
        <p style={{ margin: "4px 0 10px", color: "var(--color-ink-muted)" }}>
          No build route was produced for this run. {route.error}
        </p>
        {variationReport && <SurvivalPanel variation={variationReport} />}
        {(redesignReport || redesignPathReport) && (
          <RedesignPanel
            redesign={redesignReport}
            redesignPath={redesignPathReport}
            breaks={variationReport?.broke}
            untested={variationReport?.untested}
          />
        )}
        {(marginReport || stressMixReport) && (
          <MarginPanel margin={marginReport} stressMix={stressMixReport} />
        )}
        <SecondarySurvivalSection statuses={secondaryStatuses} />
      </>
    );
  }

  const verdictText = formatRouteVerdict(route.verdict, route.blockingConstraint);
  const verdictBadgeClass =
    route.verdict === "walkable"
      ? "badge badge--go"
      : route.verdict === "blocked"
        ? "badge badge--nogo"
        : "badge";
  const constraintGaps = Array.isArray(route.constraintGaps) ? route.constraintGaps : [];
  const steps = Array.isArray(route.steps) ? route.steps : [];
  const unmeasured = Array.isArray(route.unmeasured) ? route.unmeasured : [];

  return (
    <>
      <p style={{ margin: "4px 0 10px", color: "var(--color-ink-muted)" }}>
        How to actually build <strong>{route.candidateTitle}</strong>, with each step tied to the figures the lab tools
        measured in this run.{" "}
        {route.prediction && (
          <strong>
            Nobody has made or tested this, so every figure below is a computational prediction, not an observation.
          </strong>
        )}
      </p>

      <BuildRouteDesignSummary route={route} />

      <div style={{ margin: "6px 0 10px" }}>
        <p style={{ margin: "2px 0" }}>
          {verdictText && (
            <>
              <span className={verdictBadgeClass}>{verdictText}</span>{" "}
            </>
          )}
          <span style={{ color: "var(--color-ink-muted)" }}>
            Estimated total cost: {formatCostUsd(route.totalEstimatedCostUsd)} · Estimated total time:{" "}
            {formatTimeDays(route.totalEstimatedTimeDays)}
          </span>
        </p>
        {constraintGaps.length > 0 && (
          <p style={{ margin: "4px 0 0", color: "var(--color-ink-muted)" }}>
            <span className="badge badge--nogo">constraint gap</span> {constraintGaps.join("; ")}
          </p>
        )}
      </div>

      <ol className="overlap-list">
        {steps.map((step) => (
          <li key={step.order}>
            <strong>{step.action}</strong>
            <p style={{ margin: "2px 0 0" }}>
              <span className="badge">done when</span> {step.successCriterion}
            </p>
            {step.grounding.length > 0 ? (
              <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)" }}>
                Grounded in: {formatStepGrounding(step)}.
              </p>
            ) : (
              /*
               * Flagged, not omitted. A step with nothing behind it is the
               * most important thing on this list for a reader deciding how
               * much of the route to believe.
               */
              <p style={{ margin: "2px 0 0" }}>
                <span className="badge badge--nogo">not measured</span>{" "}
                {UNGROUNDED_STEP_TEXT.charAt(0).toUpperCase() + UNGROUNDED_STEP_TEXT.slice(1)}
              </p>
            )}
            {step.assumptions.length > 0 && (
              <p style={{ margin: "2px 0 0" }}>
                <span className="badge">assumes</span> {step.assumptions.join("; ")}
              </p>
            )}
            <p style={{ margin: "2px 0 0", color: "var(--color-ink-muted)" }}>
              <span className="badge">estimated</span> {formatStepEstimates(step)}
            </p>
          </li>
        ))}
      </ol>

      {unmeasured.length > 0 && (
        <p style={{ margin: "10px 0 0" }}>
          <span className="badge badge--nogo">unmeasured</span> <strong>Where the risk sits:</strong>{" "}
          {unmeasured.join("; ")}. Treat each as work still to do, not as a detail.
        </p>
      )}

      {variationReport && <SurvivalPanel variation={variationReport} />}
      {(redesignReport || redesignPathReport) && (
        <RedesignPanel
          redesign={redesignReport}
          redesignPath={redesignPathReport}
          breaks={variationReport?.broke}
          untested={variationReport?.untested}
        />
      )}
      {(marginReport || stressMixReport) && (
        <MarginPanel margin={marginReport} stressMix={stressMixReport} />
      )}
      <SecondarySurvivalSection statuses={secondaryStatuses} />
    </>
  );
};
