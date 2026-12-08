import { createOpenAIClient, type OpenAIConfig, testOpenAIConnection } from "./openai.js";
import { createAnthropicClient, type AnthropicConfig, testAnthropicConnection } from "./anthropic.js";
import { createCodexClient, testCodexConnection } from "./codex.js";

export type LLMProvider = "meridian" | "anthropic" | "openai" | "codex" | "omniroute";

export type LLMResolution = {
  provider: LLMProvider;
  apiKey: string;
  model?: string;
  baseUrl?: string;
};

type ConfigShape = {
  llmProvider?: LLMProvider | string;
  meridianBaseUrl?: string;
  meridianModel?: string;
  anthropicApiKey?: string;
  anthropicModel?: string;
  openaiApiKey?: string;
  openaiModel?: string;
  codexModel?: string;
  omnirouteBaseUrl?: string;
  omnirouteApiKey?: string;
  omnirouteModel?: string;
  simulationModel?: string;
};

const DEFAULT_MERIDIAN_URL = "http://127.0.0.1:3456";
const DEFAULT_MERIDIAN_MODEL = "claude-opus-4-7";

const meridianResolution = (
  config: ConfigShape,
  overrides?: { model?: string }
): LLMResolution => ({
  provider: "meridian",
  apiKey: "meridian",
  model: overrides?.model ?? config.meridianModel ?? DEFAULT_MERIDIAN_MODEL,
  baseUrl: (config.meridianBaseUrl?.trim() || DEFAULT_MERIDIAN_URL).replace(/\/$/, ""),
});

export const resolveLlm = (
  config: ConfigShape,
  overrides?: { model?: string }
): LLMResolution | null => {
  const explicit = config.llmProvider as LLMProvider | undefined;
  const anthropicKey = (config.anthropicApiKey ?? "").trim();
  const openaiKey = (config.openaiApiKey ?? "").trim();

  if (explicit === "meridian") {
    return meridianResolution(config, overrides);
  }
  if (explicit === "anthropic" && anthropicKey) {
    return {
      provider: "anthropic",
      apiKey: anthropicKey,
      model: overrides?.model ?? config.anthropicModel,
    };
  }
  if (explicit === "openai" && openaiKey) {
    return {
      provider: "openai",
      apiKey: openaiKey,
      model: overrides?.model ?? config.openaiModel,
    };
  }
  if (explicit === "codex") {
    return {
      provider: "codex",
      apiKey: "",
      model: overrides?.model ?? config.codexModel,
    };
  }
  if (explicit === "omniroute") {
    return {
      provider: "omniroute",
      apiKey: config.omnirouteApiKey?.trim() || "omniroute",
      model: overrides?.model ?? config.omnirouteModel ?? "auto",
      baseUrl: (config.omnirouteBaseUrl?.trim() || "http://127.0.0.1:20128/v1").replace(/\/$/, ""),
    };
  }
  if (anthropicKey) {
    return {
      provider: "anthropic",
      apiKey: anthropicKey,
      model: overrides?.model ?? config.anthropicModel,
    };
  }
  if (openaiKey) {
    return {
      provider: "openai",
      apiKey: openaiKey,
      model: overrides?.model ?? config.openaiModel,
    };
  }
  // Nothing chosen and no key saved: there is no AI to use. We never guess at
  // a local gateway, because sending an idea somewhere the user did not pick
  // would break the privacy promise.
  return null;
};

export const hasLlm = (config: ConfigShape): boolean => resolveLlm(config) !== null;

/**
 * A different AI from the one doing the analysis, for an independent critical
 * review. Only used when the person switched "second opinion" on, and only from
 * providers they have saved a key for.
 */
export const resolveSecondOpinionLlm = (
  config: ConfigShape & { reviewWithSecondAi?: boolean }
): LLMResolution | null => {
  if (!config.reviewWithSecondAi) return null;
  const primary = resolveLlm(config);
  if (!primary) return null;
  const anthropicKey = (config.anthropicApiKey ?? "").trim();
  const openaiKey = (config.openaiApiKey ?? "").trim();
  const usesClaude = primary.provider === "anthropic" || primary.provider === "meridian";
  const usesOpenAi = primary.provider === "openai" || primary.provider === "codex";
  if (!usesOpenAi && openaiKey) return { provider: "openai", apiKey: openaiKey, model: config.openaiModel };
  if (!usesClaude && anthropicKey) return { provider: "anthropic", apiKey: anthropicKey, model: config.anthropicModel };
  return null;
};

type ClientOptions = OpenAIConfig & AnthropicConfig & {
  provider?: LLMProvider;
};

export const createLLMClient = (options: ClientOptions) => {
  const provider: LLMProvider = options.provider ?? "meridian";
  if (provider === "meridian") {
    return createAnthropicClient({
      ...options,
      apiKey: options.apiKey || "meridian",
      baseUrl: options.baseUrl ?? DEFAULT_MERIDIAN_URL,
    });
  }
  if (provider === "anthropic") {
    return createAnthropicClient(options);
  }
  if (provider === "codex") {
    return createCodexClient(options);
  }
  if (provider === "omniroute" && !options.baseUrl?.trim()) {
    // A local provider must never fall through to the public OpenAI address.
    throw new Error("Local AI is selected but no server address is set. Add it in Settings.");
  }
  return createOpenAIClient(options);
};

export const testLLMConnection = async (
  provider: LLMProvider,
  options: { apiKey: string; baseUrl?: string; timeoutMs?: number; signal?: AbortSignal }
) => {
  if (provider === "meridian") {
    return testAnthropicConnection({
      apiKey: options.apiKey || "meridian",
      baseUrl: options.baseUrl ?? DEFAULT_MERIDIAN_URL,
      timeoutMs: options.timeoutMs,
      signal: options.signal,
    });
  }
  if (provider === "anthropic") return testAnthropicConnection(options);
  if (provider === "codex") return testCodexConnection(options.signal);
  return testOpenAIConnection(options);
};
