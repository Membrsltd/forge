import React from "react";
import type { RoadmapDetail, RoadmapMeta } from "../ProjectDetails";

export type RoadmapStepDialogProps = {
  handleGenerateSop: (detail: RoadmapDetail) => Promise<void>;
  roadmapDetail: RoadmapDetail | null;
  roadmapMeta: Record<string, RoadmapMeta>;
  setRoadmapDetail: React.Dispatch<React.SetStateAction<RoadmapDetail | null>>;
  sopGenerating: boolean;
  updateRoadmapMeta: (label: string, patch: Partial<RoadmapMeta>) => void;
};

/**
 * One roadmap step in detail, with its notes and status.
 * Moved out of ProjectDetails as it was: the page owns the state and passes
 * it in, so this only renders.
 */
export const RoadmapStepDialog = ({
  handleGenerateSop, roadmapDetail, roadmapMeta, setRoadmapDetail, sopGenerating, updateRoadmapMeta,
}: RoadmapStepDialogProps) => (
    <>
      {roadmapDetail && (
        <div
          className="details__roadmap-modal"
          role="dialog"
          aria-modal="true"
          onClick={() => setRoadmapDetail(null)}
        >
          <div
            className="details__roadmap-modal-content"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="details__roadmap-modal-header">
              <div>
                <span className="details__kicker">Roadmap detail</span>
                <h3>{roadmapDetail.title}</h3>
              </div>
              <button
                type="button"
                className="ghost"
                onClick={() => setRoadmapDetail(null)}
              >
                Close
              </button>
            </div>
            <p className="details__muted">{roadmapDetail.summary}</p>
            <div className="details__roadmap-grid">
              <div className="details__roadmap-panel">
                <span className="details__label">Duration</span>
                <strong>
                  {roadmapDetail.durationWeeks
                    ? `${roadmapDetail.durationWeeks} weeks`
                    : "TBD"}
                </strong>
                <p>
                  {roadmapDetail.critical ? "Critical path stage" : "Standard milestone"}
                </p>
              </div>
              <div className="details__roadmap-panel">
                <span className="details__label">Deliverable</span>
                <strong>{roadmapDetail.deliverable ?? "Outcome to be defined"}</strong>
                {roadmapDetail.dependsOn?.length ? (
                  <p>Depends on: {roadmapDetail.dependsOn.join(" • ")}</p>
                ) : (
                  <p>No dependencies captured.</p>
                )}
              </div>
              <div className="details__roadmap-panel">
                <span className="details__label">Owner</span>
                <input
                  type="text"
                  value={roadmapMeta[roadmapDetail.title]?.owner ?? ""}
                  onChange={(event) =>
                    updateRoadmapMeta(roadmapDetail.title, { owner: event.target.value })
                  }
                  placeholder="Assign owner"
                  className="details__roadmap-input"
                />
                <label className="details__roadmap-field">
                  <span>Due date</span>
                  <input
                    type="date"
                    value={roadmapMeta[roadmapDetail.title]?.dueDate ?? ""}
                    onChange={(event) =>
                      updateRoadmapMeta(roadmapDetail.title, { dueDate: event.target.value })
                    }
                  />
                </label>
              </div>
              <div className="details__roadmap-panel">
                <span className="details__label">Budget & status</span>
                <label className="details__roadmap-field">
                  <span>Budget estimate</span>
                  <input
                    type="number"
                    min={0}
                    value={roadmapMeta[roadmapDetail.title]?.budget ?? ""}
                    onChange={(event) =>
                      updateRoadmapMeta(roadmapDetail.title, {
                        budget: event.target.value ? Number(event.target.value) : undefined,
                      })
                    }
                  />
                </label>
                <label className="details__roadmap-field">
                  <span>Status</span>
                  <select
                    value={roadmapMeta[roadmapDetail.title]?.status ?? "planned"}
                    onChange={(event) =>
                      updateRoadmapMeta(roadmapDetail.title, {
                        status: event.target.value as RoadmapMeta["status"],
                      })
                    }
                  >
                    <option value="planned">Planned</option>
                    <option value="in_progress">In progress</option>
                    <option value="blocked">Blocked</option>
                    <option value="done">Done</option>
                  </select>
                </label>
              </div>
              <div className="details__roadmap-panel">
                <span className="details__label">Inputs</span>
                {roadmapDetail.inputs.length ? (
                  <ul>
                    {roadmapDetail.inputs.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p>Capture constraints, materials, or requirements.</p>
                )}
              </div>
              <div className="details__roadmap-panel">
                <span className="details__label">Risks</span>
                {roadmapDetail.risks.length ? (
                  <ul>
                    {roadmapDetail.risks.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p>No risks captured.</p>
                )}
              </div>
              <div className="details__roadmap-panel details__roadmap-panel--wide">
                <span className="details__label">Starter checklist</span>
                <ul>
                  {roadmapDetail.checklist.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
              <div className="details__roadmap-panel details__roadmap-panel--wide">
                <span className="details__label">Notes</span>
                <textarea
                  rows={4}
                  value={roadmapMeta[roadmapDetail.title]?.notes ?? ""}
                  onChange={(event) =>
                    updateRoadmapMeta(roadmapDetail.title, { notes: event.target.value })
                  }
                  placeholder="Add notes, context, or decision points."
                />
              </div>
              <div className="details__roadmap-panel details__roadmap-panel--wide">
                <div className="details__roadmap-sop-header">
                  <span className="details__label" title="Standard operating procedure (SOP)">
                    Step-by-step guide
                  </span>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => handleGenerateSop(roadmapDetail)}
                    disabled={sopGenerating}
                    title="Generate the SOP for this step"
                  >
                    {sopGenerating ? "Writing..." : "Write the step-by-step guide"}
                  </button>
                </div>
                {roadmapMeta[roadmapDetail.title]?.sop?.steps?.length ? (
                  <ul>
                    {roadmapMeta[roadmapDetail.title]?.sop?.steps?.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="details__muted">Write the guide to see this step done in order.</p>
                )}
                {roadmapMeta[roadmapDetail.title]?.sop?.tools?.length ? (
                  <>
                    <span className="details__label">Tools</span>
                    <ul>
                      {roadmapMeta[roadmapDetail.title]?.sop?.tools?.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
                {roadmapMeta[roadmapDetail.title]?.sop?.deliverables?.length ? (
                  <>
                    <span className="details__label">Deliverables</span>
                    <ul>
                      {roadmapMeta[roadmapDetail.title]?.sop?.deliverables?.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
                {roadmapMeta[roadmapDetail.title]?.sop?.qaChecks?.length ? (
                  <>
                    <span className="details__label">QA checks</span>
                    <ul>
                      {roadmapMeta[roadmapDetail.title]?.sop?.qaChecks?.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
                {roadmapMeta[roadmapDetail.title]?.sop?.marketActions?.length ? (
                  <>
                    <span className="details__label">Go-to-market actions</span>
                    <ul>
                      {roadmapMeta[roadmapDetail.title]?.sop?.marketActions?.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </div>
              <div className="details__roadmap-panel details__roadmap-panel--wide">
                <span className="details__label">Expected outputs</span>
                <ul>
                  {roadmapDetail.outputs.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
);
