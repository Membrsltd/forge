import React from "react";
import { MODEL_MESSAGES, modelStepAt, type ModelStep } from "./modelConversion";
import { FuiOverlay } from "../../common/FuiOverlay";

export type ModelConversionDialogProps = {
  formatEta: (ms: number) => string;
  setTrellisProgress: React.Dispatch<React.SetStateAction<{ percent: number; phase: string; etaMs: number; status: "running" | "success" | "error"; } | null>>;
  trellisMessage: string | null;
  trellisProgress: { percent: number; phase: string; etaMs: number; status: "running" | "success" | "error"; } | null;
  trellisSteps: ModelStep[];
};

/**
 * Progress while the AI 3D model is made from the concept image.
 * Moved out of ProjectDetails as it was: the page owns the state and passes
 * it in, so this only renders.
 */
export const ModelConversionDialog = ({
  formatEta, setTrellisProgress, trellisMessage, trellisProgress, trellisSteps,
}: ModelConversionDialogProps) => (
    <>
      {trellisProgress && (
        <div className="details__trellis-modal">
          <div className="details__trellis-modal-content">
            <FuiOverlay active />
            <div className="details__trellis-modal-header">
              <div>
                <p className="details__trellis-modal-title" title="Trellis 2 image-to-3D conversion">
                  Making the 3D model
                </p>
                <p className="details__trellis-modal-subtitle">
                  Generating 3D geometry from concept image
                </p>
              </div>
              {trellisProgress.status !== "running" && (
                <button
                  type="button"
                  className="ghost details__trellis-modal-close"
                  onClick={() => setTrellisProgress(null)}
                >
                  Close
                </button>
              )}
            </div>
            <div className="details__trellis-progress">
              <div
                className="details__trellis-progress-bar"
                style={{ width: `${trellisProgress.percent}%` }}
              />
            </div>
            <div className="details__trellis-progress-meta">
              <span title={trellisProgress.status === "running" ? modelStepAt(trellisProgress.percent).term : undefined}>
                {trellisProgress.phase}
              </span>
              <span>
                {trellisProgress.status === "running"
                  ? `ETA ${formatEta(trellisProgress.etaMs)}`
                  : trellisProgress.status === "success"
                    ? "Complete"
                    : "Failed"}
              </span>
            </div>
            <div className="details__trellis-progress-percent">
              {trellisProgress.percent}%
            </div>
            <div className="details__trellis-steps">
              {trellisSteps.map((step, index) => {
                const prevUntil = index === 0 ? 0 : trellisSteps[index - 1].until;
                const isDone = trellisProgress.percent >= step.until;
                const isActive =
                  trellisProgress.percent >= prevUntil && trellisProgress.percent < step.until;
                return (
                  <div
                    key={step.label}
                    className={`details__trellis-step ${
                      isDone ? "is-done" : isActive ? "is-active" : ""
                    }`}
                  >
                    <span className="details__trellis-step-dot" />
                    <span title={step.term}>{step.label}</span>
                    <span>{isDone ? "Done" : isActive ? "Active" : "Pending"}</span>
                  </div>
                );
              })}
            </div>
            {trellisProgress.status === "error" && (
              <div className="details__trellis-progress-error" title={MODEL_MESSAGES.failedNote}>
                {trellisMessage ?? MODEL_MESSAGES.failed}
              </div>
            )}
          </div>
        </div>
      )}
    </>
);
