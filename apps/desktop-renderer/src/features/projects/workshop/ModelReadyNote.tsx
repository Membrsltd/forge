import React from "react";

/**
 * Shown once the AI 3D model has been made from the concept image. `label` is
 * the name the model was stored under (such as "Trellis 2 mesh"): it stays in
 * a tooltip, so the stored data is unchanged.
 */
export const ModelReadyNote = ({ label, onOpen }: { label: string; onOpen: () => void }) => (
  <div className="details__concept-model">
    <div>
      <span className="details__concept-model-label" title="3D mesh ready (Trellis 2 image-to-3D)">
        3D model ready
      </span>
      <p title={label}>AI 3D model</p>
    </div>
    <button type="button" className="ghost" onClick={onOpen}>
      Open 3D viewer
    </button>
  </div>
);
