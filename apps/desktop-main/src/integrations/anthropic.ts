import { readErrorBody, readJson, requestWithRetry, TruncatedResponseError } from "./http.js";

/** A request is not sent without a key: it would carry the idea to the provider only to be refused. */
const requireKey = (apiKey: string | undefined) => {
  if (!apiKey?.trim()) throw new Error("No Anthropic API key is set. Add one in Settings.");
};

export type AnthropicConfig = {
  apiKey: string;
  model?: string;
  baseUrl?: string;
  temperature?: number;
  timeoutMs?: number;
  retries?: number;
  signal?: AbortSignal;
  maxTokens?: number;
};

type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

const DEFAULT_MODEL = "claude-opus-4-7";
const DEFAULT_MAX_TOKENS = 8192;


/** True when the provider says it stopped because it ran out of room. */
const wasTruncated = (response: unknown): boolean => {
  if (!response || typeof response !== "object") return false;
  const reason = (response as Record<string, unknown>).stop_reason;
  return reason === "max_tokens";
};

const isMeridianBaseUrl = (baseUrl: string) => /127\.0\.0\.1|localhost/.test(baseUrl);

const extractTextFromResponse = (response: unknown) => {
  if (!response || typeof response !== "object") return undefined;
  const record = response as Record<string, unknown>;
  const content = record.content;
  if (Array.isArray(content)) {
    const parts = content
      .map((entry) => {
        if (!entry || typeof entry !== "object") return "";
        const block = entry as Record<string, unknown>;
        if (block.type === "text" && typeof block.text === "string") return block.text;
        return "";
      })
      .filter(Boolean);
    const joined = parts.join("\n").trim();
    if (joined) return joined;
  }
  return undefined;
};

const summarizeResponse = (response: unknown) => {
  if (!response || typeof response !== "object") return "response is not an object";
  const record = response as Record<string, unknown>;
  const keys = Object.keys(record);
  const parts = [`keys=[${keys.join(", ")}]`];
  if (Array.isArray(record.content)) parts.push(`content.length=${record.content.length}`);
  if (record.stop_reason) parts.push(`stop_reason=${String(record.stop_reason)}`);
  return parts.join(" ");
};

export const createAnthropicClient = (config: AnthropicConfig) => {
  const baseUrl = config.baseUrl ?? "https://api.anthropic.com/v1";
  const model = config.model ?? DEFAULT_MODEL;
  const timeoutMs = config.timeoutMs ?? 120000;
  const retries = config.retries ?? 2;

  const request = async (
    path: string,
    body: unknown,
    options?: { timeoutMs?: number; retries?: number; signal?: AbortSignal }
  ) => {
    requireKey(config.apiKey);
    const response = await requestWithRetry(
      `${baseUrl}${path}`,
      {
        method: "POST",
        headers: {
          "x-api-key": config.apiKey,
          "anthropic-version": "2023-06-01",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      },
      {
        timeoutMs: options?.timeoutMs ?? timeoutMs,
        retries: options?.retries ?? retries,
        signal: options?.signal ?? config.signal,
      }
    );

    if (!response.ok) {
      const errorText = await readErrorBody(response, [config.apiKey]);
      throw new Error(`Anthropic error: ${response.status} ${errorText}`);
    }

    return readJson(response, "Anthropic");
  };

  const chat = async (
    messages: ChatMessage[],
    options?: { signal?: AbortSignal; maxTokens?: number; temperature?: number }
  ) => {
    const systemPrompt = messages
      .filter((m) => m.role === "system")
      .map((m) => m.content)
      .join("\n")
      .trim();
    const conversation = messages
      .filter((m) => m.role !== "system")
      .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));

    const payload: Record<string, unknown> = {
      model,
      max_tokens: options?.maxTokens ?? config.maxTokens ?? DEFAULT_MAX_TOKENS,
      messages: conversation,
    };
    if (systemPrompt) payload.system = systemPrompt;
    // Per call first, then the client's setting. A stage whose output is
    // numbers needs to pin this; a stage asked for a spread of ideas must not.
    const temperature = options?.temperature ?? config.temperature;
    if (typeof temperature === "number") payload.temperature = temperature;

    const response = await request("/messages", payload, {
      signal: options?.signal ?? config.signal,
    });
    // Checked before the content is used, not only when it is missing.
    if (wasTruncated(response)) {
      throw new TruncatedResponseError("Anthropic", payload.max_tokens as number | undefined);
    }
    const content = extractTextFromResponse(response);
    if (content) return content;
    throw new Error(`Anthropic response missing content (${summarizeResponse(response)}).`);
  };

  const generateImage = async (): Promise<{ buffer: Buffer; mime: string }> => {
    throw new Error(
      "Image generation is not supported by Anthropic. Configure an OpenAI key or local SD WebUI for image output."
    );
  };

  return { chat, generateImage };
};

export const testAnthropicConnection = async (config: {
  apiKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}) => {
  requireKey(config.apiKey);
  const baseUrl = config.baseUrl ?? "https://api.anthropic.com/v1";
  const probeModel = isMeridianBaseUrl(baseUrl)
    ? "claude-haiku-4-5"
    : "claude-haiku-4-5-20251001";
  const response = await requestWithRetry(
    `${baseUrl}/messages`,
    {
      method: "POST",
      headers: {
        "x-api-key": config.apiKey,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: probeModel,
        max_tokens: 4,
        messages: [{ role: "user", content: "ping" }],
      }),
    },
    {
      timeoutMs: config.timeoutMs ?? 12000,
      retries: 1,
      signal: config.signal,
    }
  );
  if (!response.ok) {
    const errorText = await readErrorBody(response, [config.apiKey]);
    throw new Error(`Anthropic connectivity check failed: ${response.status} ${errorText}`);
  }
  return true;
};

export { TruncatedResponseError } from "./http.js";
