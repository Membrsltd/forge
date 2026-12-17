// What the idea brief's actions do, kept apart from the form so each outcome
// can be checked without rendering it.
import type { ConnectionState } from "../../lib/connection";

/** Switches the app to demo mode. Returns a message for the reader if it could not. */
export const switchToDemo = async (onUseDemo: () => Promise<void>): Promise<string | null> => {
  try {
    await onUseDemo();
    return null;
  } catch {
    return "Couldn't switch to demo mode. Try again.";
  }
};

/**
 * Whether to autosave the draft. Never after the stored draft failed to load:
 * the form is empty then, and saving it would overwrite the real idea.
 */
export const canAutosave = (state: { loading: boolean; dirty: boolean; loadFailed: boolean; canSave: boolean }) =>
  !state.loading && state.dirty && !state.loadFailed && state.canSave;

const KEY_NAME: Record<string, string> = { openai: "OpenAI", anthropic: "Anthropic" };

/** The "not connected" note, in plain words; the technical wording goes in a tooltip. */
export const connectionNote = (connection: ConnectionState): { text: string; title?: string } => {
  const name = connection.provider ? KEY_NAME[connection.provider] : undefined;
  if (connection.kind === "none" && name) {
    return { text: `Add your ${name} key in Settings to run this.`, title: connection.detail };
  }
  return { text: connection.detail };
};
