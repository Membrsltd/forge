import { mergeConfigSecrets, redactConfigSecrets } from "../env.js";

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
