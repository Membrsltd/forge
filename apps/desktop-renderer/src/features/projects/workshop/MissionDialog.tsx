import React from "react";

export type MissionDialogProps = {
  buildBudget: { currency?: string | undefined; low?: number | undefined; medium?: number | undefined; high?: number | undefined; notes?: string[] | undefined; } | undefined;
  buildNextSteps: string[];
  buildTimeline: { label: string; durationWeeks?: number | undefined; deliverable?: string | undefined; critical?: boolean | undefined; dependsOn?: string[] | undefined; }[];
  executiveMode: boolean;
  handleMissionNarrate: () => void;
  missionNarrating: boolean;
  missionOpen: boolean;
  missionVoiceStyle: "jarvis" | "neutral" | "fast";
  nextStep: string;
  setMissionOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setMissionVoiceStyle: React.Dispatch<React.SetStateAction<"jarvis" | "neutral" | "fast">>;
  summarizeHud: (text: string, maxSentences?: number) => string;
  summarizeText: (text: string, maxSentences?: number) => string;
  topRisk: string;
  verdictLabel: string;
  verdictLine: string;
};

/**
 * The execution briefing dialog.
 * Moved out of ProjectDetails as it was: the page owns the state and passes
 * it in, so this only renders.
 */
export const MissionDialog = ({
  buildBudget, buildNextSteps, buildTimeline, executiveMode, handleMissionNarrate, missionNarrating,
  missionOpen, missionVoiceStyle, nextStep, setMissionOpen, setMissionVoiceStyle, summarizeHud,
  summarizeText, topRisk, verdictLabel, verdictLine,
}: MissionDialogProps) => (
    <>
      {missionOpen && (
        <div
          className="details__mission-modal"
          role="dialog"
          aria-modal="true"
          onClick={() => setMissionOpen(false)}
        >
          <div
            className="details__mission-modal-content"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="details__mission-modal-header">
              <div>
                <span className="details__kicker">Run briefing</span>
                <h3>Execution briefing</h3>
              </div>
              <div className="details__mission-modal-actions">
                <select
                  className="details__mission-select"
                  value={missionVoiceStyle}
                  onChange={(event) =>
                    setMissionVoiceStyle(event.target.value as typeof missionVoiceStyle)
                  }
                >
                  <option value="jarvis">Jarvis tone</option>
                  <option value="neutral">Neutral</option>
                  <option value="fast">Fast</option>
                </select>
                <button
                  type="button"
                  className="ghost"
                  onClick={handleMissionNarrate}
                >
                  {missionNarrating ? "Stop narration" : "Narrate briefing"}
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => setMissionOpen(false)}
                >
                  Close
                </button>
              </div>
            </div>
            <div className="details__mission-modal-grid">
              <div className="details__mission-panel">
                <span className="details__label">Verdict</span>
                <strong>{verdictLabel}</strong>
                <p>{verdictLine}</p>
              </div>
              <div className="details__mission-panel">
                <span className="details__label">Next action</span>
                <strong>{summarizeHud(nextStep, 1)}</strong>
                <p>{summarizeText(topRisk, 1)}</p>
              </div>
              <div className="details__mission-panel">
                <span className="details__label">Budget envelope</span>
                <strong>
                  {buildBudget
                    ? `${buildBudget.currency ?? "USD"} ${Math.round(
                        buildBudget.low ?? 0
                      ).toLocaleString()} - ${Math.round(
                        buildBudget.high ?? 0
                      ).toLocaleString()}`
                    : "TBD"}
                </strong>
                <p>{buildBudget?.notes?.[0] ?? "Budget details pending."}</p>
              </div>
              <div className="details__mission-panel details__mission-panel--wide">
                <span className="details__label">Critical path</span>
                {buildTimeline.length ? (
                  <ul>
                    {buildTimeline
                      .filter((item) => item.critical)
                      .slice(0, executiveMode ? 3 : 6)
                      .map((item, index) => (
                        <li key={`${item.label}-${index}`}>
                          {item.label} ({item.durationWeeks ?? "TBD"} wk)
                        </li>
                      ))}
                  </ul>
                ) : (
                  <p className="details__muted">Generate a build roadmap to show critical path.</p>
                )}
              </div>
              <div className="details__mission-panel details__mission-panel--wide">
                <span className="details__label">Immediate steps</span>
                {buildNextSteps.length ? (
                  <ol>
                    {buildNextSteps
                      .slice(0, executiveMode ? 3 : 6)
                      .map((item, index) => (
                        <li key={`${item}-${index}`}>{item}</li>
                      ))}
                  </ol>
                ) : (
                  <p className="details__muted">Run simulation or build roadmap to populate steps.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
);
