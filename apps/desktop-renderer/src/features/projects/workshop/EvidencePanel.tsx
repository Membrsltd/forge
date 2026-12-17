import React from "react";
import { Details } from "../../common/Details";
import { InfinityLoader } from "../../common/InfinityLoader";
import type { EvidenceHit, EvidenceSnapshot, Project } from "../ProjectDetails";

export type EvidencePanelProps = {
  activeEvidence: EvidenceSnapshot;
  evidence: EvidenceSnapshot[];
  evidenceError: string | null;
  evidenceLoading: boolean;
  evidenceMinScore: number;
  evidenceQuery: string;
  filteredEvidenceHits: EvidenceHit[];
  latestEvidence: EvidenceSnapshot | null;
  project: Project;
  setEvidence: React.Dispatch<React.SetStateAction<EvidenceSnapshot[]>>;
  setEvidenceError: React.Dispatch<React.SetStateAction<string | null>>;
  setEvidenceLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setEvidenceMinScore: React.Dispatch<React.SetStateAction<number>>;
  setEvidenceQuery: React.Dispatch<React.SetStateAction<string>>;
  setSelectedEvidenceId: React.Dispatch<React.SetStateAction<string | null>>;
};

/**
 * The evidence snapshots and their search filters.
 * Moved out of ProjectDetails as it was: the page owns the state and passes
 * it in, so this only renders.
 */
export const EvidencePanel = ({
  activeEvidence, evidence, evidenceError, evidenceLoading, evidenceMinScore, evidenceQuery,
  filteredEvidenceHits, latestEvidence, project, setEvidence, setEvidenceError, setEvidenceLoading,
  setEvidenceMinScore, setEvidenceQuery, setSelectedEvidenceId,
}: EvidencePanelProps) => (
    <div
      className="details__panel details__panel--secondary details__panel--wide"
      id="section-evidence"
    >
      <div className="details__section-header">
        <h2>Evidence snapshots</h2>
        <button
          type="button"
          className="ghost"
          onClick={() => {
            setEvidenceLoading(true);
            setEvidenceError(null);
            void (async () => {
              if (!window.forge?.listEvidence) {
                setEvidenceError("Evidence isn't available here.");
                setEvidenceLoading(false);
                return;
              }
              try {
                const items = await window.forge.listEvidence(project.id);
                setEvidence(items);
                if (items.length > 0) {
                  setSelectedEvidenceId((current) => current ?? items[0].id);
                }
              } catch {
                setEvidenceError("Unable to load evidence.");
              } finally {
                setEvidenceLoading(false);
              }
            })();
          }}
        >
          Refresh
        </button>
      </div>
      <Details className="details__fold" label="Evidence snapshots" hint={`${evidence.length} snapshot${evidence.length === 1 ? "" : "s"}`}>
        {evidenceLoading ? (
          <div className="details__loader">
            <InfinityLoader label="Loading evidence" />
          </div>
        ) : evidenceError ? (
          <div className="details__error">{evidenceError}</div>
        ) : !latestEvidence ? (
          <p className="details__muted">No evidence snapshots yet.</p>
        ) : (
          <div className="details__evidence">
            <div className="details__evidence-controls">
              <label>
                <span className="details__label">Snapshot</span>
                <select
                  value={activeEvidence?.id ?? ""}
                  onChange={(event) => setSelectedEvidenceId(event.target.value)}
                >
                  {evidence.map((snapshot) => (
                    <option key={snapshot.id} value={snapshot.id}>
                      {new Date(snapshot.createdAt).toLocaleString()} •{" "}
                      {snapshot.hits.length} hits
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="details__label">Search</span>
                <input
                  type="text"
                  placeholder="Filter by title or snippet"
                  value={evidenceQuery}
                  onChange={(event) => setEvidenceQuery(event.target.value)}
                />
              </label>
              <label>
                <span className="details__label">Min score</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={evidenceMinScore}
                  onChange={(event) => setEvidenceMinScore(Number(event.target.value))}
                />
                <span className="details__slider-value">{evidenceMinScore}</span>
              </label>
            </div>
            {filteredEvidenceHits.length === 0 ? (
              <p className="details__muted">No evidence hits match your filters.</p>
            ) : (
              <div className="details__evidence-list">
                {filteredEvidenceHits.map((hit) => (
                  <div key={hit.id} className="details__evidence-item">
                    <div>
                      <strong>{hit.title}</strong>
                      <p>{hit.snippet || "No summary available."}</p>
                      <div className="details__evidence-meta">
                        <span>Score: {Math.round(hit.score)}</span>
                        <span>ID: {hit.id}</span>
                      </div>
                    </div>
                    {hit.url ? (
                      <a href={hit.url} target="_blank" rel="noreferrer">
                        Open
                      </a>
                    ) : (
                      <span className="details__muted">No link</span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Details>
    </div>
);
