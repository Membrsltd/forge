import React from "react";
import { Details } from "../../common/Details";
import type { BuildTimelineItem, DecisionLogEntry, ExperimentEntry, ReportSnapshot, RoadmapDetail, RoadmapMeta } from "../ProjectDetails";

export type BuildPlanPanelProps = {
  /** The report's build plan and business sections. */
  plan: {
    report: ReportSnapshot | null;
    reportReady: boolean;
    canViewReport: boolean;
    executiveMode: boolean;
    buildTimeline: { label: string; durationWeeks?: number | undefined; deliverable?: string | undefined; critical?: boolean | undefined; dependsOn?: string[] | undefined; }[];
    buildBudget: { currency?: string | undefined; low?: number | undefined; medium?: number | undefined; high?: number | undefined; notes?: string[] | undefined; } | undefined;
    budgetCurrency: string;
    budgetBurn: { phase: string; monthlyBurn?: number | undefined; notes?: string | undefined; }[];
    complianceChecklist: string[];
    constraintGates: { gate: string; status: "pass" | "review" | "risk"; note?: string | undefined; }[];
    supplierScout: { category: string; leadTimeWeeks?: number | undefined; notes?: string | undefined; vendors?: string[] | undefined; }[];
    bomItems: { item: string; quantity: string; notes?: string | undefined; criticality?: "high" | "medium" | "low" | undefined; }[];
    bomCosts: Record<string, number>;
    bomTotals: { total: number; count: number; };
    handleBomCostChange: (item: string, value: string) => void;
    hiringPlan: { phase: string; roles: string[]; headcount: number; }[];
    ipStrategy: { summary: string; claimThemes: string[]; filingPlan: string[]; risks: string[]; } | undefined;
    goToMarket: { positioning?: string | undefined; targetSegments?: string[] | undefined; channels?: string[] | undefined; launchPlan?: string[] | undefined; marketingAssets?: string[] | undefined; salesMotion?: string[] | undefined; partnerships?: string[] | undefined; successMetrics?: string[] | undefined; } | undefined;
    pricingStrategy: { model?: string | undefined; tiers?: string[] | undefined; rationale?: string | undefined; targetMargins?: string[] | undefined; } | undefined;
    revenueModel: { streams?: string[] | undefined; unitEconomics?: string[] | undefined; breakEven?: string | undefined; } | undefined;
    operationsPlan: { manufacturing?: string[] | undefined; qa?: string[] | undefined; logistics?: string[] | undefined; support?: string[] | undefined; } | undefined;
    scenarioAnalysis: { bestCase: string; expectedCase: string; worstCase: string; sensitivities: string[]; } | undefined;
    competitiveIntel: { players: string[]; differentiators: string[]; priceBands: string[]; } | undefined;
    executiveBrief: { verdictSummary: string; fundingAsk?: { currency?: string | undefined; low?: number | undefined; high?: number | undefined; } | undefined; riskMap?: { category: string; severity: "high" | "medium" | "low"; note?: string | undefined; }[] | undefined; slideDeck?: { title: string; bullets: string[]; }[] | undefined; } | undefined;
    adjustedRiskBurndown: { riskRemaining: number; stage: string; note?: string | undefined; }[];
    evidenceTitleMap: Map<string, string>;
    buildNextSteps: string[];
    buildPlanHint: string;
  };
  /** Readiness and the at-a-glance numbers. */
  glance: {
    evidenceCount: number;
    evidenceCredibility: { score: number; tier: "high" | "medium" | "low"; rationale: string; } | undefined;
    evidenceTone: "high" | "medium" | "low";
    riskCount: number;
    riskTone: "high" | "medium" | "low";
    verdictLabel: string;
    readinessItems: { label: string; term?: string; ready: boolean; weight: number; }[];
    readinessScore: number;
    readinessStyle: React.CSSProperties;
    readinessTone: "ready" | "steady" | "blocked";
  };
  /** The roadmap: milestones, critical path and the step and briefing dialogs. */
  roadmap: {
    completedCount: number;
    completedSet: Set<number>;
    criticalPathIndices: Set<number>;
    ganttItems: { total: number; leftPercent: number; widthPercent: number; label: string; start: number; end: number; duration: number; critical?: boolean | undefined; index: number; }[];
    missionTotalWeeks: number;
    roadmapMeta: Record<string, RoadmapMeta>;
    setCompletedMilestones: React.Dispatch<React.SetStateAction<number[]>>;
    toggleMilestone: (index: number) => void;
    setRoadmapDetail: React.Dispatch<React.SetStateAction<RoadmapDetail | null>>;
    buildDetailFromStep: (step: string) => RoadmapDetail;
    buildDetailFromTimeline: (item: BuildTimelineItem) => RoadmapDetail;
    setMissionOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setExecSnapshotOpen: React.Dispatch<React.SetStateAction<boolean>>;
  };
  /** The experiment ledger. */
  ledger: {
    experiments: ExperimentEntry[];
    experimentsError: string | null;
    experimentsLoading: boolean;
    experimentForm: { title: string; hypothesis: string; approach: string; successCriteria: string; };
    setExperimentForm: React.Dispatch<React.SetStateAction<{ title: string; hypothesis: string; approach: string; successCriteria: string; }>>;
    handleAddExperiment: () => Promise<void>;
    handleExperimentBlur: (entry: ExperimentEntry, field: keyof ExperimentEntry, value: string) => void;
    handleExperimentStatus: (entry: ExperimentEntry, status: "planned" | "running" | "passed" | "failed") => void;
    updateExperimentLocal: (id: string, patch: Partial<ExperimentEntry>) => void;
    refreshExperiments: () => Promise<void>;
  };
  /** The decision log. */
  decisionLog: {
    decisions: DecisionLogEntry[];
    decisionsError: string | null;
    decisionsLoading: boolean;
    decisionForm: { decision: string; owner: string; status: "hold" | "needs-review" | "approved" | "rejected" | undefined; rationale: string; };
    setDecisionForm: React.Dispatch<React.SetStateAction<{ decision: string; owner: string; status: "hold" | "needs-review" | "approved" | "rejected" | undefined; rationale: string; }>>;
    handleAddDecision: () => Promise<void>;
    refreshDecisions: () => Promise<void>;
  };
  /** The assumption lab. */
  assumptions: {
    assumptionMap: { assumption: string; impact: "high" | "medium" | "low"; confidence: number; evidenceIds: string[]; mitigation?: string | undefined; }[];
    assumptionMapGenerating: boolean;
    assumptionMapMessage: string | null;
    handleGenerateAssumptionMap: () => Promise<void>;
  };
  /** Moving around the app. */
  navigation: {
    onViewReport: (target: { projectId: string; jobId?: string | undefined; }) => void;
    scrollToSection: (id: string) => void;
  };
  /** Text helpers shared with the page. */
  formatters: {
    formatBudget: (value?: number | undefined) => string;
    summarizeText: (text: string, maxSentences?: number) => string;
  };
};

/**
 * The build plan: roadmap, budget, compliance, suppliers, experiments and decisions.
 * Moved out of ProjectDetails as it was: the page owns the state and passes
 * it in, so this only renders.
 */
export const BuildPlanPanel = ({ plan, glance, roadmap, ledger, decisionLog, assumptions, navigation, formatters }: BuildPlanPanelProps) => {
  const { report, reportReady, canViewReport, executiveMode, buildTimeline, buildBudget, budgetCurrency, budgetBurn, complianceChecklist, constraintGates, supplierScout, bomItems, bomCosts, bomTotals, handleBomCostChange, hiringPlan, ipStrategy, goToMarket, pricingStrategy, revenueModel, operationsPlan, scenarioAnalysis, competitiveIntel, executiveBrief, adjustedRiskBurndown, evidenceTitleMap, buildNextSteps, buildPlanHint } = plan;
  const { evidenceCount, evidenceCredibility, evidenceTone, riskCount, riskTone, verdictLabel, readinessItems, readinessScore, readinessStyle, readinessTone } = glance;
  const { completedCount, completedSet, criticalPathIndices, ganttItems, missionTotalWeeks, roadmapMeta, setCompletedMilestones, toggleMilestone, setRoadmapDetail, buildDetailFromStep, buildDetailFromTimeline, setMissionOpen, setExecSnapshotOpen } = roadmap;
  const { experiments, experimentsError, experimentsLoading, experimentForm, setExperimentForm, handleAddExperiment, handleExperimentBlur, handleExperimentStatus, updateExperimentLocal, refreshExperiments } = ledger;
  const { decisions, decisionsError, decisionsLoading, decisionForm, setDecisionForm, handleAddDecision, refreshDecisions } = decisionLog;
  const { assumptionMap, assumptionMapGenerating, assumptionMapMessage, handleGenerateAssumptionMap } = assumptions;
  const { onViewReport, scrollToSection } = navigation;
  const { formatBudget, summarizeText } = formatters;
  return (
    <div
      className="details__panel details__panel--secondary details__panel--wide"
      id="section-build-mode"
    >
      <div className="details__section-header">
        <h2>Build plan</h2>
        <div className="details__panel-actions">
          <button
            type="button"
            className="ghost"
            onClick={() => scrollToSection("section-build-pack")}
          >
            Open exports and packs
          </button>
          <button
            type="button"
            className="ghost"
            onClick={() => setExecSnapshotOpen(true)}
            disabled={!reportReady}
          >
            One-page summary
          </button>
          <button
            type="button"
            className="ghost"
            onClick={() => setMissionOpen(true)}
            disabled={!reportReady}
          >
            Run briefing
          </button>
          <button
            type="button"
            className="ghost"
            disabled={!canViewReport}
            onClick={() => {
              if (report) {
                onViewReport({ projectId: report.projectId, jobId: report.jobId });
              }
            }}
          >
            Open report
          </button>
        </div>
      </div>
      <Details className="details__fold" label="The build plan" hint={buildPlanHint}>
        <div className="details__build-mode-grid">
          <div className="details__build-card">
            <span className="details__label">Workshop progress</span>
            <div className="details__readiness">
              <div className={`details__readiness-score is-${readinessTone}`}>
                {readinessScore}
                <span>/100</span>
              </div>
              <div className="details__readiness-meter">
                <div className={`details__readiness-bar is-${readinessTone}`} style={readinessStyle} />
              </div>
              <div className="details__readiness-note">
                {verdictLabel === "Hold"
                  ? "Prototype only: validate the risks before building."
                  : readinessTone === "ready"
                  ? "Build pack ready for a controlled prototype."
                  : readinessTone === "steady"
                    ? "Critical items remain before build."
                    : "Complete missing assets to unlock build."}
              </div>
              {evidenceCredibility && (
                <div className="details__credibility">
                  Evidence credibility: {evidenceCredibility.tier} (
                  {evidenceCredibility.score}/100)
                </div>
              )}
            </div>
            <div className="details__checklist">
              {readinessItems.map((item) => (
                <div key={item.label} className="details__check-item">
                  <span className={`details__check-dot ${item.ready ? "is-ready" : "is-pending"}`} />
                  <span title={item.term}>{item.label}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="details__build-card">
            <span className="details__label">Next actions</span>
            {buildNextSteps.length ? (
              <ol className="details__build-steps">
                {buildNextSteps.map((item, index) => {
                  const meta = roadmapMeta[item];
                  const status = meta?.status ?? "planned";
                  return (
                    <li key={`${item}-${index}`}>
                      <span>{item}</span>
                      <span className={`details__status-chip details__status-chip--${status}`}>
                        {status.replace("_", " ")}
                      </span>
                      <button
                        type="button"
                        className="ghost details__mini-action"
                        onClick={() => setRoadmapDetail(buildDetailFromStep(item))}
                      >
                        Details
                      </button>
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="details__muted">Run simulation or generate a build roadmap.</p>
            )}
            <div className="details__build-gates">
              <div className={`details__gate is-${riskTone}`}>
                <span>Risk signals</span>
                <strong>{riskCount}</strong>
                <em>{riskCount ? "Review mitigation" : "No major risks yet"}</em>
              </div>
              <div className={`details__gate is-${evidenceTone}`}>
                <span>Evidence coverage</span>
                <strong>{evidenceCount}</strong>
                <em>{evidenceCount ? "Prior art captured" : "Add evidence"}</em>
              </div>
            </div>
          </div>
          <div className="details__build-card">
            <span className="details__label">Assumption lab</span>
            <div className="details__build-actions">
              <button
                type="button"
                className="ghost"
                onClick={handleGenerateAssumptionMap}
                disabled={!reportReady || assumptionMapGenerating}
              >
                {assumptionMapGenerating ? "Refreshing..." : "Refresh mapping"}
              </button>
              {assumptionMapMessage && (
                <span className="details__muted">{assumptionMapMessage}</span>
              )}
            </div>
            {assumptionMap.length ? (
              <ul className="details__assumptions">
                {assumptionMap
                  .slice(0, executiveMode ? 3 : 6)
                  .map((entry, index) => (
                    <li key={`${entry.assumption}-${index}`}>
                      <div>
                        <strong>{entry.assumption}</strong>
                        {entry.mitigation && (
                          <span className="details__muted">{entry.mitigation}</span>
                        )}
                        {entry.evidenceIds.length ? (
                          <span className="details__muted">
                            Evidence: {entry.evidenceIds
                              .map((id) => evidenceTitleMap.get(id) ?? id)
                              .slice(0, 2)
                              .join(" • ")}
                          </span>
                        ) : null}
                      </div>
                      <div className="details__assumption-meta">
                        <span className={`details__tag details__tag--${entry.impact}`}>
                          {entry.impact}
                        </span>
                        <span className="details__assumption-score">
                          {Math.round(entry.confidence)}%
                        </span>
                      </div>
                    </li>
                  ))}
              </ul>
            ) : (
              <p className="details__muted">Generate the assumption lab to map evidence links.</p>
            )}
          </div>
          <div className="details__build-card">
            <span className="details__label">Milestone timeline</span>
            {buildTimeline.length ? (
              <>
                <div className="details__timeline-progress">
                  <span>{completedCount} of {buildTimeline.length} milestones complete</span>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => setCompletedMilestones([])}
                    disabled={completedCount === 0}
                  >
                    Reset
                  </button>
                </div>
                <div className="details__timeline">
                  {buildTimeline
                    .slice(0, executiveMode ? 3 : 6)
                    .map((item, index) => {
                    const isComplete = completedSet.has(index);
                    const meta = roadmapMeta[item.label];
                    const status = meta?.status ?? (isComplete ? "done" : "planned");
                    return (
                      <div key={`${item.label}-${index}`} className="details__timeline-item">
                        <div className="details__timeline-meta">
                          <div className="details__timeline-title">
                            <button
                              type="button"
                              className={`details__timeline-toggle ${
                                isComplete ? "is-complete" : ""
                              }`}
                              onClick={() => toggleMilestone(index)}
                              title={isComplete ? "Mark incomplete" : "Mark complete"}
                            >
                              {isComplete ? "Done" : "To do"}
                            </button>
                            <strong>{item.label}</strong>
                          </div>
                          {item.critical && <span className="details__tag">Critical</span>}
                          <span className={`details__status-chip details__status-chip--${status}`}>
                            {status.replace("_", " ")}
                          </span>
                        </div>
                        <div className="details__timeline-info">
                          <span>
                            {item.durationWeeks ? `${item.durationWeeks} wk` : "TBD"}
                          </span>
                          <em>{item.deliverable ?? "Deliverable defined in build pack."}</em>
                          <button
                            type="button"
                            className="ghost details__mini-action"
                            onClick={() => setRoadmapDetail(buildDetailFromTimeline(item))}
                          >
                            Details
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                {ganttItems.length ? (
                  <div className="details__gantt">
                    <div className="details__gantt-legend">
                      <span>Gantt view</span>
                      <div>
                        <span className="details__gantt-chip">Critical</span>
                        <span className="details__gantt-chip is-complete">Completed</span>
                      </div>
                    </div>
                    {ganttItems.slice(0, executiveMode ? 3 : 6).map((item) => (
                      <div key={`${item.label}-${item.index}`} className="details__gantt-row">
                        <span>{item.label}</span>
                        <div className="details__gantt-track">
                          <div
                            className={`details__gantt-bar ${
                              item.critical ? "is-critical" : ""
                            } ${completedSet.has(item.index) ? "is-complete" : ""}`}
                            style={{
                              left: `${item.leftPercent}%`,
                              width: `${Math.max(4, item.widthPercent)}%`,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </>
            ) : (
              <p className="details__muted">Generate a build roadmap to see milestones.</p>
            )}
          </div>
          <div className="details__build-card details__build-card--mission">
            <span className="details__label">Mission timeline</span>
            {ganttItems.length ? (
              <>
                <div className="details__mission-header">
                  <div>
                    <strong>Critical path</strong>
                    <span>
                      {criticalPathIndices.size
                        ? `${criticalPathIndices.size} lanes highlighted`
                        : "Auto-selected lanes"}
                    </span>
                  </div>
                  <div>
                    <strong>Window</strong>
                    <span>{missionTotalWeeks ? `${missionTotalWeeks} wks` : "TBD"}</span>
                  </div>
                </div>
                <div className="details__mission">
                  {ganttItems.slice(0, executiveMode ? 4 : 8).map((item) => {
                    const isCritical = criticalPathIndices.has(item.index);
                    const isComplete = completedSet.has(item.index);
                    return (
                      <div
                        key={`${item.label}-${item.index}`}
                        className={`details__mission-row ${
                          isCritical ? "is-critical" : ""
                        } ${isComplete ? "is-complete" : ""}`}
                      >
                        <span>{item.label}</span>
                        <div className="details__mission-track">
                          <div
                            className="details__mission-bar"
                            style={{
                              left: `${item.leftPercent}%`,
                              width: `${Math.max(4, item.widthPercent)}%`,
                            }}
                          />
                          <div
                            className="details__mission-glow"
                            style={{
                              left: `${item.leftPercent}%`,
                              width: `${Math.max(6, item.widthPercent)}%`,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <p className="details__muted">
                  Amber bars are on the critical path. Green bars are complete.
                </p>
              </>
            ) : (
              <p className="details__muted">Generate a build roadmap to visualize the mission path.</p>
            )}
          </div>
          <div className="details__build-card">
            <span className="details__label">Budget envelope</span>
            {buildBudget ? (
              <>
                <div className="details__budget-grid">
                  <div>
                    <span className="details__budget-label">Low</span>
                    <strong>{formatBudget(buildBudget.low)}</strong>
                  </div>
                  <div>
                    <span className="details__budget-label">Medium</span>
                    <strong>{formatBudget(buildBudget.medium)}</strong>
                  </div>
                  <div>
                    <span className="details__budget-label">High</span>
                    <strong>{formatBudget(buildBudget.high)}</strong>
                  </div>
                </div>
                {buildBudget.notes?.length ? (
                  <ul className="details__budget-notes">
                    {buildBudget.notes
                      .slice(0, executiveMode ? 2 : 6)
                      .map((note, index) => (
                      <li key={`${note}-${index}`}>{note}</li>
                    ))}
                  </ul>
                ) : null}
              </>
            ) : (
              <p className="details__muted">Generate a build roadmap to estimate budget.</p>
            )}
          </div>
          <div className="details__build-card">
            <span className="details__label">Compliance checklist</span>
              {complianceChecklist.length ? (
                <ul className="details__compliance">
                  {complianceChecklist
                    .slice(0, executiveMode ? 4 : 8)
                    .map((item, index) => (
                    <li key={`${item}-${index}`}>{item}</li>
                  ))}
                </ul>
              ) : (
                <p className="details__muted">Generate a build roadmap to see compliance gates.</p>
              )}
          </div>
          <div className="details__build-card">
            <span className="details__label">Supplier scout</span>
            {supplierScout.length ? (
              <div className="details__supplier">
                {supplierScout
                  .slice(0, executiveMode ? 3 : 6)
                  .map((item, index) => (
                  <div key={`${item.category}-${index}`} className="details__supplier-item">
                    <div>
                      <strong>{item.category}</strong>
                      {item.vendors?.length ? (
                        <div className="details__muted">
                          {item.vendors
                            .slice(0, executiveMode ? 2 : 4)
                            .join(" • ")}
                        </div>
                      ) : null}
                      {item.notes && <div className="details__muted">{item.notes}</div>}
                    </div>
                    <div className="details__supplier-meta">
                      <span>
                        {item.leadTimeWeeks ? `${item.leadTimeWeeks} wk` : "TBD"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="details__muted">Generate a build roadmap to scout suppliers.</p>
            )}
          </div>
          <div className="details__build-card">
            <span className="details__label">Risk burn-down</span>
            {adjustedRiskBurndown.length ? (
              <div className="details__burndown">
                {adjustedRiskBurndown
                  .slice(0, executiveMode ? 4 : 6)
                  .map((item, index) => (
                  <div key={`${item.stage}-${index}`} className="details__burndown-item">
                    <div className="details__burndown-meta">
                      <span>{item.stage}</span>
                      <strong>{item.riskRemaining}%</strong>
                    </div>
                    <div className="details__burndown-track">
                      <div
                        className="details__burndown-fill"
                        style={{ width: `${Math.min(100, item.riskRemaining)}%` }}
                      />
                    </div>
                    {item.note && <em>{item.note}</em>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="details__muted">Generate a build roadmap to see risk burn-down.</p>
            )}
          </div>
          <div className="details__build-card">
            <div className="details__build-header">
              <span className="details__label">Experiment ledger</span>
              <button type="button" className="ghost" onClick={refreshExperiments}>
                Refresh
              </button>
            </div>
            {experimentsLoading ? (
              <p className="details__muted">Loading experiments...</p>
            ) : experimentsError ? (
              <p className="details__error">{experimentsError}</p>
            ) : experiments.length ? (
              <div className="details__experiments">
                {experiments.slice(0, executiveMode ? 3 : 8).map((entry) => (
                  <div key={entry.id} className="details__experiment">
                    <div>
                      <strong>{entry.title}</strong>
                      {entry.hypothesis && (
                        <p className="details__muted">Hypothesis: {entry.hypothesis}</p>
                      )}
                      <label className="details__experiment-field">
                        <span>Outcome</span>
                        <input
                          type="text"
                          value={entry.outcome ?? ""}
                          onChange={(event) =>
                            updateExperimentLocal(entry.id, { outcome: event.target.value })
                          }
                          onBlur={(event) =>
                            handleExperimentBlur(entry, "outcome", event.target.value)
                          }
                        />
                      </label>
                    </div>
                    <div className="details__experiment-meta">
                      <select
                        value={entry.status}
                        onChange={(event) =>
                          handleExperimentStatus(
                            entry,
                            event.target.value as ExperimentEntry["status"]
                          )
                        }
                      >
                        <option value="planned">Planned</option>
                        <option value="running">Running</option>
                        <option value="passed">Passed</option>
                        <option value="failed">Failed</option>
                      </select>
                      <span className="details__muted">
                        Updated {new Date(entry.updatedAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="details__muted">No experiments logged yet.</p>
            )}
            <div className="details__experiment-form">
              <input
                type="text"
                placeholder="Experiment title"
                value={experimentForm.title}
                onChange={(event) =>
                  setExperimentForm((prev) => ({ ...prev, title: event.target.value }))
                }
              />
              <input
                type="text"
                placeholder="Hypothesis"
                value={experimentForm.hypothesis}
                onChange={(event) =>
                  setExperimentForm((prev) => ({ ...prev, hypothesis: event.target.value }))
                }
              />
              <button type="button" className="ghost" onClick={handleAddExperiment}>
                Add experiment
              </button>
            </div>
          </div>
          <div className="details__build-card">
            <div className="details__build-header">
              <span className="details__label">Decision log</span>
              <button type="button" className="ghost" onClick={refreshDecisions}>
                Refresh
              </button>
            </div>
            {decisionsLoading ? (
              <p className="details__muted">Loading decisions...</p>
            ) : decisionsError ? (
              <p className="details__error">{decisionsError}</p>
            ) : decisions.length ? (
              <ul className="details__decisions">
                {decisions.slice(0, executiveMode ? 3 : 8).map((entry) => (
                  <li key={entry.id}>
                    <strong>{entry.decision}</strong>
                    <span className="details__muted">
                      {entry.owner ? `${entry.owner} • ` : ""}
                      {entry.status ?? "needs-review"}
                    </span>
                    {entry.rationale && (
                      <span className="details__muted">{entry.rationale}</span>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="details__muted">No decisions logged yet.</p>
            )}
            <div className="details__decision-form">
              <input
                type="text"
                placeholder="Decision summary"
                value={decisionForm.decision}
                onChange={(event) =>
                  setDecisionForm((prev) => ({ ...prev, decision: event.target.value }))
                }
              />
              <div className="details__decision-row">
                <input
                  type="text"
                  placeholder="Owner"
                  value={decisionForm.owner}
                  onChange={(event) =>
                    setDecisionForm((prev) => ({ ...prev, owner: event.target.value }))
                  }
                />
                <select
                  value={decisionForm.status ?? "needs-review"}
                  onChange={(event) =>
                    setDecisionForm((prev) => ({
                      ...prev,
                      status: event.target.value as DecisionLogEntry["status"],
                    }))
                  }
                >
                  <option value="needs-review">Needs review</option>
                  <option value="approved">Approved</option>
                  <option value="hold">Hold</option>
                  <option value="rejected">Rejected</option>
                </select>
              </div>
              <textarea
                rows={2}
                placeholder="Rationale / notes"
                value={decisionForm.rationale}
                onChange={(event) =>
                  setDecisionForm((prev) => ({ ...prev, rationale: event.target.value }))
                }
              />
              <button type="button" className="ghost" onClick={handleAddDecision}>
                Add decision
              </button>
            </div>
          </div>
          <div className="details__build-card">
            <span className="details__label" title="Costed bill of materials (BOM)">Costed parts list</span>
            {bomItems.length ? (
              <div className="details__bom">
                {bomItems.slice(0, executiveMode ? 3 : bomItems.length).map((item) => (
                  <div key={item.item} className="details__bom-row">
                    <div>
                      <strong>{item.item}</strong>
                      <span className="details__muted">{item.quantity}</span>
                    </div>
                    <div className="details__bom-input">
                      <span className="details__muted">Unit cost</span>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={bomCosts[item.item] ?? ""}
                        onChange={(event) => handleBomCostChange(item.item, event.target.value)}
                      />
                    </div>
                  </div>
                ))}
                <div className="details__bom-total">
                  <span>Total estimated cost</span>
                  <strong>
                    {bomTotals.count
                      ? `${budgetCurrency} ${Math.round(bomTotals.total).toLocaleString()}`
                      : "Add unit costs"}
                  </strong>
                </div>
              </div>
            ) : (
              <p className="details__muted">No parts listed yet.</p>
            )}
          </div>
          <div className="details__build-card">
            <span className="details__label">IP strategy</span>
            {ipStrategy ? (
              <div className="details__ip">
                <p className="details__muted">{ipStrategy.summary}</p>
                {ipStrategy.claimThemes.length ? (
                  <>
                    <span className="details__muted">Claim themes</span>
                    <ul>
                      {ipStrategy.claimThemes
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
                {ipStrategy.filingPlan.length ? (
                  <>
                    <span className="details__muted">Filing plan</span>
                    <ul>
                      {ipStrategy.filingPlan
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
                {ipStrategy.risks.length ? (
                  <>
                    <span className="details__muted">Risks</span>
                    <ul>
                      {ipStrategy.risks
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </div>
            ) : (
              <p className="details__muted">Generate a build roadmap to map IP strategy.</p>
            )}
          </div>
          <div className="details__build-card">
            <span className="details__label">Executive brief</span>
            {executiveBrief ? (
              <div className="details__executive">
                <p>{summarizeText(executiveBrief.verdictSummary, 2)}</p>
                <div className="details__executive-funding">
                  <span>Funding ask</span>
                  <strong>
                    {executiveBrief.fundingAsk?.currency ?? "USD"}{" "}
                    {Math.round(executiveBrief.fundingAsk?.low ?? 0).toLocaleString()}{" "}
                    –{" "}
                    {Math.round(executiveBrief.fundingAsk?.high ?? 0).toLocaleString()}
                  </strong>
                </div>
                {executiveBrief.slideDeck?.length ? (
                  <div className="details__executive-deck">
                    {executiveBrief.slideDeck.slice(0, 3).map((slide, index) => (
                      <div key={`${slide.title}-${index}`}>
                        <strong>{slide.title}</strong>
                        <ul>
                          {slide.bullets
                            .slice(0, executiveMode ? 2 : 4)
                            .map((bullet, bulletIndex) => (
                            <li key={`${bullet}-${bulletIndex}`}>{bullet}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="details__muted">Generate a build roadmap to create the executive brief.</p>
            )}
          </div>
          <div className="details__build-card">
            <span className="details__label">Constraint gates</span>
            {constraintGates.length ? (
              <div className="details__gates">
                {constraintGates
                  .slice(0, executiveMode ? 4 : 8)
                  .map((gate, index) => (
                  <div key={`${gate.gate}-${index}`} className={`details__gate-row is-${gate.status}`}>
                    <span>{gate.gate}</span>
                    <strong>{gate.status}</strong>
                    {gate.note && <em>{gate.note}</em>}
                  </div>
                ))}
              </div>
            ) : (
              <p className="details__muted">No constraint gates yet.</p>
            )}
          </div>
          <div className="details__build-card">
            <span className="details__label">Hiring plan</span>
            {hiringPlan.length ? (
              <div className="details__hiring">
                {hiringPlan
                  .slice(0, executiveMode ? 2 : hiringPlan.length)
                  .map((item, index) => (
                  <div key={`${item.phase}-${index}`} className="details__hiring-item">
                    <div>
                      <strong>{item.phase}</strong>
                      <div className="details__muted">
                        {item.roles.slice(0, 3).join(" • ")}
                      </div>
                    </div>
                    <div className="details__hiring-meta">
                      <span>{item.headcount} FTE</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="details__muted">Generate a build roadmap to see staffing needs.</p>
            )}
          </div>
          <div className="details__build-card">
            <span className="details__label">Budget burn</span>
            {budgetBurn.length ? (
              <div className="details__burn">
                {budgetBurn
                  .slice(0, executiveMode ? 2 : budgetBurn.length)
                  .map((item, index) => (
                  <div key={`${item.phase}-${index}`} className="details__burn-item">
                    <div>
                      <strong>{item.phase}</strong>
                      {item.notes && <div className="details__muted">{item.notes}</div>}
                    </div>
                    <div className="details__burn-meta">
                      <span>
                        {item.monthlyBurn ? formatBudget(item.monthlyBurn) : "TBD"} / month
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="details__muted">Generate a build roadmap to estimate burn.</p>
            )}
          </div>
          <div className="details__build-card">
            <span className="details__label">Scenario analysis</span>
            {scenarioAnalysis ? (
              <div className="details__scenario">
                <p>
                  <strong>Best case:</strong> {scenarioAnalysis.bestCase}
                </p>
                <p>
                  <strong>Expected case:</strong> {scenarioAnalysis.expectedCase}
                </p>
                <p>
                  <strong>Worst case:</strong> {scenarioAnalysis.worstCase}
                </p>
                {scenarioAnalysis.sensitivities.length ? (
                  <div className="details__scenario-list">
                    <span>Sensitivities</span>
                    <ul>
                      {scenarioAnalysis.sensitivities
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item, index) => (
                        <li key={`${item}-${index}`}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="details__muted">Generate a build roadmap to see scenarios.</p>
            )}
          </div>
          <div className="details__build-card">
            <span className="details__label">Competitive intelligence</span>
            {competitiveIntel ? (
              <div className="details__intel">
                <div>
                  <span className="details__muted">Closest players</span>
                  <ul>
                    {competitiveIntel.players
                      .slice(0, executiveMode ? 3 : 5)
                      .map((item, index) => (
                      <li key={`${item}-${index}`}>{item}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <span className="details__muted">Differentiators</span>
                  <ul>
                    {competitiveIntel.differentiators
                      .slice(0, executiveMode ? 3 : 5)
                      .map((item, index) => (
                      <li key={`${item}-${index}`}>{item}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <span className="details__muted">Price bands</span>
                  <ul>
                    {competitiveIntel.priceBands
                      .slice(0, executiveMode ? 2 : 3)
                      .map((item, index) => (
                      <li key={`${item}-${index}`}>{item}</li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : (
              <p className="details__muted">Generate a build roadmap to map competitors.</p>
            )}
          </div>
          <div className="details__build-card">
            <span className="details__label">Go-to-market</span>
            {goToMarket ? (
              <div className="details__market">
                {goToMarket.positioning && (
                  <p>
                    <strong>Positioning:</strong> {goToMarket.positioning}
                  </p>
                )}
                {goToMarket.targetSegments?.length ? (
                  <div>
                    <span className="details__muted">Target segments</span>
                    <ul>
                      {goToMarket.targetSegments
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {goToMarket.channels?.length ? (
                  <div>
                    <span className="details__muted">Channels</span>
                    <ul>
                      {goToMarket.channels
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {goToMarket.launchPlan?.length ? (
                  <div>
                    <span className="details__muted">Launch plan</span>
                    <ul>
                      {goToMarket.launchPlan
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {goToMarket.marketingAssets?.length ? (
                  <div>
                    <span className="details__muted">Marketing assets</span>
                    <ul>
                      {goToMarket.marketingAssets
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {goToMarket.salesMotion?.length ? (
                  <div>
                    <span className="details__muted">Sales motion</span>
                    <ul>
                      {goToMarket.salesMotion
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {goToMarket.partnerships?.length ? (
                  <div>
                    <span className="details__muted">Partnerships</span>
                    <ul>
                      {goToMarket.partnerships
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {goToMarket.successMetrics?.length ? (
                  <div>
                    <span className="details__muted">Success metrics</span>
                    <ul>
                      {goToMarket.successMetrics
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="details__muted">Generate a build roadmap to map go-to-market.</p>
            )}
          </div>
          <div className="details__build-card">
            <span className="details__label">Pricing & revenue</span>
            {pricingStrategy || revenueModel ? (
              <div className="details__pricing">
                {pricingStrategy?.model && (
                  <p>
                    <strong>Model:</strong> {pricingStrategy.model}
                  </p>
                )}
                {pricingStrategy?.tiers?.length ? (
                  <div>
                    <span className="details__muted">Tiers</span>
                    <ul>
                      {pricingStrategy.tiers
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {pricingStrategy?.rationale && (
                  <p className="details__muted">{pricingStrategy.rationale}</p>
                )}
                {pricingStrategy?.targetMargins?.length ? (
                  <div>
                    <span className="details__muted">Target margins</span>
                    <ul>
                      {pricingStrategy.targetMargins
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {revenueModel?.streams?.length ? (
                  <div>
                    <span className="details__muted">Revenue streams</span>
                    <ul>
                      {revenueModel.streams
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {revenueModel?.unitEconomics?.length ? (
                  <div>
                    <span className="details__muted">Unit economics</span>
                    <ul>
                      {revenueModel.unitEconomics
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {revenueModel?.breakEven && (
                  <p className="details__muted">Break-even: {revenueModel.breakEven}</p>
                )}
              </div>
            ) : (
              <p className="details__muted">Generate a build roadmap to model pricing.</p>
            )}
          </div>
          <div className="details__build-card">
            <span className="details__label">Operations & fulfillment</span>
            {operationsPlan ? (
              <div className="details__ops">
                {operationsPlan.manufacturing?.length ? (
                  <div>
                    <span className="details__muted">Manufacturing</span>
                    <ul>
                      {operationsPlan.manufacturing
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {operationsPlan.qa?.length ? (
                  <div>
                    <span className="details__muted">QA</span>
                    <ul>
                      {operationsPlan.qa
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {operationsPlan.logistics?.length ? (
                  <div>
                    <span className="details__muted">Logistics</span>
                    <ul>
                      {operationsPlan.logistics
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {operationsPlan.support?.length ? (
                  <div>
                    <span className="details__muted">Support</span>
                    <ul>
                      {operationsPlan.support
                        .slice(0, executiveMode ? 3 : 6)
                        .map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : (
              <p className="details__muted">Generate a build roadmap to plan operations.</p>
            )}
          </div>
        </div>
      </Details>
    </div>
);
};
