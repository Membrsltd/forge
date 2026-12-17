import React from "react";

/** Shown once the AI 3D model has been made from the concept image. */
export const ModelReadyNote = ({ label, onOpen }: { label: string; onOpen: () => void }) => (
  <div className="details__concept-model">
    <div>
      <span className="details__concept-model-label" title="3D mesh ready (Trellis 2 image-to-3D)">
        3D model ready
      </span>
      <p>{label}</p>
    </div>
    <button type="button" className="ghost" onClick={onOpen}>
      Open 3D viewer
    </button>
  </div>
);
