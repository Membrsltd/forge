import {
  SECRET_PLACEHOLDER,
  mergeConfigSecrets,
  redactConfigSecrets,
  staleKeyForChangedAddress,
} from "../env.js";

describe("configuration credential boundary", () => {
  it("redacts secrets and preserves them across unrelated renderer saves", () => {
    const current = {
      llmProvider: "codex" as const,
      openaiApiKey: "openai-secret",
      trellisHfToken: "trellis-secret",
      openaiModel: "gpt-5.4",
    };

    const rendererConfig = redactConfigSecrets(current);
    expect(rendererConfig.openaiApiKey).not.toBe(current.openaiApiKey);
    expect(rendererConfig.trellisHfToken).not.toBe(current.trellisHfToken);
    expect(rendererConfig.openaiModel).toBe(current.openaiModel);

    expect(mergeConfigSecrets(rendererConfig, current)).toEqual(current);
  });

  it("allows an explicit empty value to clear a secret", () => {
    const current = { openaiApiKey: "openai-secret" };
    const rendererConfig = redactConfigSecrets(current);

    expect(
      mergeConfigSecrets({ ...rendererConfig, openaiApiKey: "" }, current).openaiApiKey
    ).toBe("");
  });
});

/**
 * A key saved for one server must not be sent to another. The first version of
 * this rule failed in the ordinary case: the settings screens never hold a real
 * key, they hold the masked placeholder and send it back with the edited
 * address, and the placeholder was mistaken for a key the person had typed.
 */
describe("a stored key does not follow a changed address", () => {
  const before = "https://old.example/api";
  const after = "https://new.example/api";

  it("drops the key when the settings screen sends back the masked placeholder", () => {
    const shown = redactConfigSecrets({ simulationApiKey: "real-key" }).simulationApiKey;
    expect(shown).toBe(SECRET_PLACEHOLDER);
    expect(staleKeyForChangedAddress(after, before, shown)).toBe(true);
  });

  it("drops the key when the save leaves the key field out or empty", () => {
    expect(staleKeyForChangedAddress(after, before, undefined)).toBe(true);
    expect(staleKeyForChangedAddress(after, before, "")).toBe(true);
  });

  it("keeps a key typed in the same save as the new address", () => {
    expect(staleKeyForChangedAddress(after, before, "key-for-the-new-server")).toBe(false);
  });

  it("leaves the key alone when the address did not change", () => {
    expect(staleKeyForChangedAddress(before, before, SECRET_PLACEHOLDER)).toBe(false);
    expect(staleKeyForChangedAddress(before, before, undefined)).toBe(false);
  });

  it("treats removing the address as a change", () => {
    expect(staleKeyForChangedAddress(undefined, before, SECRET_PLACEHOLDER)).toBe(true);
  });
});
