import React from "react";

/** What the AI 3D model is made with, for tooltips. */
export const MODEL_TECH_NOTE = "Trellis 2 image-to-3D conversion (mesh output)";

/**
 * The steps shown while the AI 3D model is made, in plain words. The
 * technical name of each stays in `term`, shown as a tooltip. `until` is the
 * percent at which the step ends, unchanged from before.
 */
export type ModelStep = { label: string; term: string; until: number };
export const MODEL_STEPS: ModelStep[] = [
  { label: "Preparing the image", term: "Prep concept input (Trellis 2)", until: 12 },
  { label: "Reading its shape", term: "Encode image conditioning (Trellis 2)", until: 28 },
  { label: "Sketching the rough form", term: "Sample sparse structure (Trellis 2)", until: 55 },
  { label: "Refining the shape", term: "Refine shape latents (Trellis 2)", until: 78 },
  { label: "Adding surface and colour", term: "Extract mesh + textures (Trellis 2)", until: 92 },
  { label: "Saving the files", term: "Write output files (Trellis 2 mesh)", until: 100 },
];

/** The step a given percent falls in; past the end, the last step. */
export const modelStepAt = (percent: number): ModelStep =>
  MODEL_STEPS.find((step) => percent < step.until) ?? MODEL_STEPS[MODEL_STEPS.length - 1];

/** The phase line under the progress bar. */
export const modelPhase = (percent: number) => modelStepAt(percent).label;

export const MODEL_MESSAGES = {
  unavailable: "The AI 3D model service isn't available.",
  saved: (path: string) => `3D model saved: ${path}`,
  made: "3D model made.",
  failed: "Making the 3D model failed. The app's logs have the details.",
  failedNote: "Trellis 2 conversion failed: review the adapter logs.",
  noConcept: "there is no concept image to make it from",
};

/** A message about the AI 3D model, with the technical name in a tooltip. */
export const ModelMessage = ({ message }: { message: string }) => (
  <div className="details__build-message" title={MODEL_TECH_NOTE}>
    {message}
  </div>
);
