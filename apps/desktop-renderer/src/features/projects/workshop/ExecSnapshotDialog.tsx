import React from "react";
import type { Project, ReportSnapshot } from "../ProjectDetails";

export type ExecSnapshotDialogProps = {
  buildBudget: { currency?: string | undefined; low?: number | undefined; medium?: number | undefined; high?: number | undefined; notes?: string[] | undefined; } | undefined;
  buildNextSteps: string[];
  execSnapshotOpen: boolean;
  executiveMode: boolean;
  project: Project;
  report: ReportSnapshot | null;
  setExecSnapshotOpen: React.Dispatch<React.SetStateAction<boolean>>;
  summarizeHud: (text: string, maxSentences?: number) => string;
  verdictLabel: string;
  verdictLine: string;
  verdictScore: number | null;
};

/**
 * The one-page executive snapshot dialog.
 * Moved out of ProjectDetails as it was: the page owns the state and passes
 * it in, so this only renders.
 */
export const ExecSnapshotDialog = ({
  buildBudget, buildNextSteps, execSnapshotOpen, executiveMode, project, report,
  setExecSnapshotOpen, summarizeHud, verdictLabel, verdictLine, verdictScore,
}: ExecSnapshotDialogProps) => (
    <>
      {execSnapshotOpen && (
        <div
          className="details__exec-modal"
          role="dialog"
          aria-modal="true"
          onClick={() => setExecSnapshotOpen(false)}
        >
          <div
            className="details__exec-modal-content"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="details__exec-modal-header">
              <div>
                <span className="details__kicker">One-page summary</span>
                <h3>{project.name}</h3>
              </div>
              <button
                type="button"
                className="ghost"
                onClick={() => setExecSnapshotOpen(false)}
              >
                Close
              </button>
            </div>
            <div className="details__exec-grid">
              <div className="details__exec-panel">
                <span className="details__label">Verdict</span>
                <strong>{verdictLabel}</strong>
                <p>{verdictLine}</p>
              </div>
              <div className="details__exec-panel">
                <span className="details__label">Confidence</span>
                <strong>{verdictScore ?? "--"}/100</strong>
                <p>{summarizeHud(report?.payload.summary ?? "Run analysis to generate summary.", 1)}</p>
              </div>
              <div className="details__exec-panel">
                <span className="details__label">Budget</span>
                <strong>
                  {buildBudget
                    ? `${buildBudget.currency ?? "USD"} ${Math.round(
                        buildBudget.low ?? 0
                      ).toLocaleString()} - ${Math.round(
                        buildBudget.high ?? 0
                      ).toLocaleString()}`
                    : "TBD"}
                </strong>
                <p>{buildBudget?.notes?.[0] ?? "Estimate after supplier quotes."}</p>
              </div>
              <div className="details__exec-panel details__exec-panel--wide">
                <span className="details__label">Top risks</span>
                {report?.payload.risks?.length ? (
                  <ul>
                    {report.payload.risks
                      .slice(0, executiveMode ? 3 : 6)
                      .map((risk, index) => (
                        <li key={`${risk}-${index}`}>{risk}</li>
                      ))}
                  </ul>
                ) : (
                  <p>No major risks flagged.</p>
                )}
              </div>
              <div className="details__exec-panel details__exec-panel--wide">
                <span className="details__label">Next actions</span>
                {buildNextSteps.length ? (
                  <ol>
                    {buildNextSteps
                      .slice(0, executiveMode ? 3 : 6)
                      .map((item, index) => (
                        <li key={`${item}-${index}`}>{item}</li>
                      ))}
                  </ol>
                ) : (
                  <p>Generate a build roadmap to list next actions.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
);
