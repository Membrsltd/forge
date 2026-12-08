import { createLLMClient, hasLlm, resolveLlm } from "../integrations/llm.js";

describe("AI provider resolution", () => {
  it("uses nothing when no provider is chosen and no key is saved", () => {
    expect(resolveLlm({})).toBeNull();
    expect(hasLlm({})).toBe(false);
    expect(resolveLlm({ llmProvider: "openai" })).toBeNull();
  });

  it("keeps the local server address for a local provider", () => {
    const llm = resolveLlm({ llmProvider: "omniroute", omnirouteBaseUrl: "http://127.0.0.1:11434/v1/" });
    expect(llm).toMatchObject({ provider: "omniroute", baseUrl: "http://127.0.0.1:11434/v1" });
    expect(
      resolveLlm({ llmProvider: "omniroute", omnirouteBaseUrl: "https://example.test/v1", omnirouteApiKey: " k1 " })
    ).toMatchObject({ apiKey: "k1" });
  });

  it("refuses to build a local client without an address", () => {
    expect(() => createLLMClient({ provider: "omniroute", apiKey: "omniroute" })).toThrow(/server address/);
  });

  it("prefers the explicitly chosen provider over other saved keys", () => {
    const config = { anthropicApiKey: "a-key", openaiApiKey: "o-key" };
    expect(resolveLlm({ ...config, llmProvider: "openai" })?.provider).toBe("openai");
    expect(resolveLlm({ ...config, llmProvider: "anthropic" })?.provider).toBe("anthropic");
  });
});
