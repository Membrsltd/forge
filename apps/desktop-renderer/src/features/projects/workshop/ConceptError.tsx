import React from "react";

/** Shown when concept images need an OpenAI key that is not set. */
export const CONCEPT_NEEDS_KEY = "Add an OpenAI key to make concept images.";

/**
 * A problem with the concept images, in plain words. When it is the missing
 * key, the tooltip names the credential: an OpenAI API key, set in Settings.
 */
export const ConceptError = ({ message }: { message: string }) => (
  <p
    className="details__error"
    title={message === CONCEPT_NEEDS_KEY ? "Needs an OpenAI API key, added in Settings" : undefined}
  >
    {message}
  </p>
);
