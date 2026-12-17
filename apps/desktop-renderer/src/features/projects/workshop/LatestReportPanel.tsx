import React from "react";
import { Details } from "../../common/Details";
import { InfinityLoader } from "../../common/InfinityLoader";
import type { Project, ReportSnapshot } from "../ProjectDetails";

export type LatestReportPanelProps = {
  canViewReport: boolean;
  executiveMode: boolean;
  listLimit: 3 | undefined;
  onViewReport: (target: { projectId: string; jobId?: string | undefined; }) => void;
  project: Project;
  renderList: (items: string[], limit?: number | undefined) => React.JSX.Element;
  renderScorecard: (scorecard: { overall: number; technicalPlausibility: number; noveltyRisk: number; complexity: number; costRealism: number; assumptionImpact: number; rationale?: Record<string, string> | undefined; }) => React.JSX.Element;
  report: ReportSnapshot | null;
  reportBuildPlan: string[] | undefined;
  reportError: string | null;
  reportLoading: boolean;
  setReport: React.Dispatch<React.SetStateAction<ReportSnapshot | null>>;
  setReportError: React.Dispatch<React.SetStateAction<string | null>>;
  setReportLoading: React.Dispatch<React.SetStateAction<boolean>>;
  summarizeText: (text: string, maxSentences?: number) => string;
  verdictLabel: string;
  verdictScore: number | null;
};

/**
 * What the latest report says, with a link to the full report.
 * Moved out of ProjectDetails as it was: the page owns the state and passes
 * it in, so this only renders.
 */
export const LatestReportPanel = ({
  canViewReport, executiveMode, listLimit, onViewReport, project, renderList, renderScorecard,
  report, reportBuildPlan, reportError, reportLoading, setReport, setReportError, setReportLoading,
  summarizeText, verdictLabel, verdictScore,
}: LatestReportPanelProps) => (
    <div
      className="details__panel details__panel--secondary details__panel--wide"
      id="section-report"
    >
      <div className="details__section-header">
        <h2>Latest report</h2>
        <div className="details__panel-actions">
          <button
            type="button"
            className="ghost"
            onClick={() => {
              setReportLoading(true);
              setReportError(null);
              void (async () => {
                if (!window.forge?.getLatestReport) {
                  setReportError("The report isn't available here.");
                  setReportLoading(false);
                  return;
                }
                try {
                  const latest = await window.forge.getLatestReport(project.id);
                  setReport(latest);
                } catch {
                  setReportError("Unable to load report.");
                } finally {
                  setReportLoading(false);
                }
              })();
            }}
          >
            Refresh
          </button>
          <button
            type="button"
            className="primary"
            disabled={!canViewReport}
            onClick={() => {
              if (report) {
                onViewReport({ projectId: report.projectId, jobId: report.jobId });
              }
            }}
          >
            Open full report
          </button>
        </div>
      </div>
      <Details className="details__fold" label="What the latest report says" hint={report ? `${verdictLabel}, ${verdictScore ?? "--"}/100` : "No report yet"}>
        {reportLoading ? (
          <div className="details__loader">
            <InfinityLoader label="Loading report" />
          </div>
        ) : reportError ? (
          <div className="details__error">{reportError}</div>
        ) : !report ? (
          <p className="details__muted">No report generated yet.</p>
        ) : (
          <div className="details__report">
            <p className="details__report-summary">
              {summarizeText(report.payload.summary, executiveMode ? 1 : 3)}
            </p>
            {renderScorecard(report.payload.scorecard)}
            <div className="details__report-grid">
              <div>
                <span className="details__label">Assumptions</span>
                {renderList(report.payload.assumptions, listLimit)}
              </div>
              <div>
                <span className="details__label">Risk signals</span>
                {renderList(report.payload.risks, listLimit)}
              </div>
              <div>
                <span className="details__label">Prototype plan</span>
                {renderList(report.payload.prototypePlan, listLimit)}
              </div>
              {reportBuildPlan?.length ? (
                <div>
                  <span className="details__label">Build roadmap</span>
                  <ol>
                    {reportBuildPlan.map((item, index) => (
                      <li key={`${item}-${index}`}>{item}</li>
                    ))}
                  </ol>
                </div>
              ) : null}
              <div>
                <span className="details__label">3D generation</span>
                {report.payload.cad ? (
                  <div className="details__simulation">
                    {report.payload.cad.engineLabel && (
                      <p className="details__muted">
                        Engine: {report.payload.cad.engineLabel}
                      </p>
                    )}
                    <p>{report.payload.cad.summary}</p>
                    {report.payload.cad.primitive && (
                      <p className="details__muted">
                        Primitive: {report.payload.cad.primitive}
                      </p>
                    )}
                    {report.payload.cad.dimensions && (
                      <p className="details__muted">
                        Dimensions: {report.payload.cad.dimensions.width} x{" "}
                        {report.payload.cad.dimensions.height} x{" "}
                        {report.payload.cad.dimensions.depth}{" "}
                        {report.payload.cad.dimensions.unit}
                      </p>
                    )}
                    {report.payload.cad.outputs.length === 0 ? (
                      <span className="details__empty" title="No CAD outputs yet">No 3D model files yet</span>
                    ) : (
                      <ul>
                        {report.payload.cad.outputs.map((item, index) => (
                          <li key={`${item}-${index}`}>{item}</li>
                        ))}
                      </ul>
                    )}
                    {report.payload.cad.notes?.length ? (
                      <div className="details__muted">
                        {renderList(report.payload.cad.notes, listLimit)}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <span className="details__empty" title="No CAD summary yet">No 3D model summary yet</span>
                )}
              </div>
              <div>
                <span className="details__label">Evidence highlights</span>
                {report.payload.evidence.highlights.length === 0 ? (
                  <span className="details__empty">No highlights yet</span>
                ) : (
                  <ul>
                    {report.payload.evidence.highlights
                      .slice(
                        0,
                        executiveMode ? 3 : report.payload.evidence.highlights.length
                      )
                      .map((hit) => (
                      <li key={hit.id}>{hit.title}</li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <span className="details__label">AI simulation</span>
                {report.payload.simulation ? (
                  <div className="details__simulation">
                    {report.payload.simulation.engineLabel && (
                      <p className="details__muted">
                        Engine: {report.payload.simulation.engineLabel}
                      </p>
                    )}
                    <p>{summarizeText(report.payload.simulation.summary, 2)}</p>
                    <p className="details__muted">
                      Confidence: {report.payload.simulation.confidence}/100
                    </p>
                    {report.payload.simulation.recommendedPath && (
                      <p className="details__muted">
                        Recommended path: {report.payload.simulation.recommendedPath}
                      </p>
                    )}
                    {report.payload.simulation.findings.length === 0 ? (
                      <span className="details__empty">No simulation findings yet</span>
                    ) : (
                      <ul>
                        {report.payload.simulation.findings
                          .slice(
                            0,
                            executiveMode
                              ? 3
                              : report.payload.simulation.findings.length
                          )
                          .map((item, index) => (
                          <li key={`${item}-${index}`}>{item}</li>
                        ))}
                      </ul>
                    )}
                    {report.payload.simulation.actionPlan?.length ? (
                      <>
                        <p className="details__label">Next steps</p>
                        <ol>
                          {report.payload.simulation.actionPlan
                            .slice(0, executiveMode ? 3 : 6)
                            .map((item, index) => (
                            <li key={`${item}-${index}`}>{item}</li>
                          ))}
                        </ol>
                      </>
                    ) : null}
                    {report.payload.simulation.realityGap ? (
                      <p className="details__muted">
                        Reality gap: {report.payload.simulation.realityGap.label} ·{" "}
                        {report.payload.simulation.realityGap.score}/100
                      </p>
                    ) : null}
                    {report.payload.simulation.testMatrix?.length ? (
                      <>
                        <p className="details__label">Test matrix</p>
                        <ul>
                          {report.payload.simulation.testMatrix
                            .slice(0, executiveMode ? 3 : 5)
                            .map((entry, index) => (
                            <li key={`${entry.label}-${index}`}>
                              {entry.label} · {entry.viability}/100 · {entry.status}
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : null}
                    {report.payload.simulation.attempts?.length ? (
                      <p className="details__muted">
                        Attempts tested: {report.payload.simulation.attempts.length}
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <span className="details__empty">No simulation summary yet</span>
                )}
              </div>
            </div>
          </div>
        )}
      </Details>
    </div>
);
