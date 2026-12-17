export type OpenAIConfig = {
  apiKey: string;
  model?: string;
  imageModel?: string;
  baseUrl?: string;
  temperature?: number;
  timeoutMs?: number;
  imageTimeoutMs?: number;
  imageRetries?: number;
  retries?: number;
  signal?: AbortSignal;
  maxTokens?: number;
};

type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

const extractTextFromResponse = (response: unknown) => {
  if (!response || typeof response !== "object") {
    return undefined;
  }
  const record = response as Record<string, unknown>;
  const outputText = record.output_text;
  if (typeof outputText === "string" && outputText.trim()) {
    return outputText.trim();
  }
  const topLevelText = record.text;
  if (typeof topLevelText === "string" && topLevelText.trim()) {
    return topLevelText.trim();
  }
  const output = record.output;
  if (Array.isArray(output)) {
    const parts = output.flatMap((item) => {
      if (!item || typeof item !== "object") {
        return [];
      }
      const record = item as Record<string, unknown>;
      const content = record.content;
      if (Array.isArray(content)) {
        return content
          .map((entry) => {
            if (!entry || typeof entry !== "object") {
              return "";
            }
            const entryRecord = entry as Record<string, unknown>;
            const text = entryRecord.text;
            const outputText = entryRecord.output_text;
            return typeof text === "string"
              ? text
              : typeof outputText === "string"
                ? outputText
                : "";
          })
          .filter(Boolean);
      }
      const text = record.text;
      if (typeof text === "string") {
        return [text];
      }
      const outputText = record.output_text;
      if (typeof outputText === "string") {
        return [outputText];
      }
      const message = record.message;
      if (message && typeof message === "object") {
        const messageRecord = message as Record<string, unknown>;
        if (typeof messageRecord.content === "string") {
          return [messageRecord.content];
        }
      }
      return [];
    });
    const joined = parts.join("\n").trim();
    if (joined) {
      return joined;
    }
  }
  const choices = record.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as Record<string, unknown> | undefined;
    const message = first?.message as Record<string, unknown> | undefined;
    if (typeof message?.content === "string" && message.content.trim()) {
      return message.content.trim();
    }
    if (Array.isArray(message?.content)) {
      const parts = (message.content as unknown[])
        .map((entry) => {
          if (!entry || typeof entry !== "object") {
            return "";
          }
          const text = (entry as Record<string, unknown>).text;
          const outputText = (entry as Record<string, unknown>).output_text;
          return typeof text === "string"
            ? text
            : typeof outputText === "string"
              ? outputText
              : "";
        })
        .filter(Boolean);
      const joined = parts.join("\n").trim();
      if (joined) {
        return joined;
      }
    }
    if (typeof first?.text === "string" && first.text.trim()) {
      return first.text.trim();
    }
    if (typeof message?.refusal === "string" && message.refusal.trim()) {
      return message.refusal.trim();
    }
    if (message?.refusal && typeof message.refusal === "object") {
      const refusalRecord = message.refusal as Record<string, unknown>;
      const refusalText =
        (typeof refusalRecord.text === "string" && refusalRecord.text.trim()) ||
        (typeof refusalRecord.message === "string" && refusalRecord.message.trim()) ||
        (typeof refusalRecord.reason === "string" && refusalRecord.reason.trim()) ||
        "";
      if (refusalText) {
        return refusalText;
      }
    }
  }
  return undefined;
};

/**
 * True when the provider says it stopped because it ran out of room.
 *
 * Checked before the text is used, not only when there is none. A reply cut
 * off at the ceiling used to be returned as if complete, so a simulation model
 * truncated halfway could be parsed, run over 20,000 trials, and reported as a
 * finished result. See TruncatedResponseError in anthropic.ts.
 */
const wasTruncated = (response: unknown): boolean => {
  if (!response || typeof response !== "object") return false;
  const record = response as Record<string, unknown>;
  const choices = record.choices;
  if (Array.isArray(choices) && choices.length > 0) {
    const first = choices[0] as Record<string, unknown> | undefined;
    if (first?.finish_reason === "length") return true;
  }
  // The /responses shape reports it differently.
  if (record.status === "incomplete") {
    const details = record.incomplete_details as Record<string, unknown> | undefined;
    if (!details || details.reason === "max_output_tokens") return true;
  }
  return false;
};

const extractRefusalReason = (response: unknown) => {
  if (!response || typeof response !== "object") {
    return undefined;
  }
  const record = response as Record<string, unknown>;
  const choices = record.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return undefined;
  }
  const first = choices[0] as Record<string, unknown> | undefined;
  const message = first?.message as Record<string, unknown> | undefined;
  const refusal = message?.refusal ?? first?.refusal;
  if (!refusal) {
    return undefined;
  }
  if (typeof refusal === "string") {
    return refusal.trim() || undefined;
  }
  if (refusal && typeof refusal === "object") {
    const refusalRecord = refusal as Record<string, unknown>;
    const reason =
      (typeof refusalRecord.text === "string" && refusalRecord.text.trim()) ||
      (typeof refusalRecord.message === "string" && refusalRecord.message.trim()) ||
      (typeof refusalRecord.reason === "string" && refusalRecord.reason.trim()) ||
      (typeof refusalRecord.type === "string" && refusalRecord.type.trim()) ||
      "";
    return reason || "Model refused to respond.";
  }
  return undefined;
};

const summarizeResponse = (response: unknown) => {
  if (!response || typeof response !== "object") {
    return "response is not an object";
  }
  const record = response as Record<string, unknown>;
  const keys = Object.keys(record);
  const summaryParts = [`keys=[${keys.join(", ")}]`];
  if ("output_text" in record) {
    summaryParts.push(`output_text=${typeof record.output_text}`);
  }
  if (typeof record.text === "string") {
    summaryParts.push(`text=string(${record.text.length})`);
  }
  if (Array.isArray(record.output)) {
    summaryParts.push(`output.length=${record.output.length}`);
  }
    if (Array.isArray(record.choices)) {
      summaryParts.push(`choices.length=${record.choices.length}`);
      const first = record.choices[0] as Record<string, unknown> | undefined;
      if (first?.message && typeof first.message === "object") {
        const message = first.message as Record<string, unknown>;
        if (typeof message.content === "string") {
          summaryParts.push(`message.content=string(${message.content.length})`);
        } else {
          summaryParts.push(
            `message.content=${Array.isArray(message.content) ? "array" : typeof message.content}`
          );
        }
        if ("refusal" in message) {
          summaryParts.push(`message.refusal=${typeof message.refusal}`);
        }
      }
    }
  return summaryParts.join(" ");
};

export const createOpenAIClient = (config: OpenAIConfig) => {
  const baseUrl = config.baseUrl ?? "https://api.openai.com/v1";
  const model = config.model ?? "gpt-4o-mini";
  const imageModel = config.imageModel ?? "gpt-image-1";
  const timeoutMs = config.timeoutMs ?? 45000;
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
          Authorization: `Bearer ${config.apiKey}`,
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
      throw new Error(`OpenAI error: ${response.status} ${errorText}`);
    }

    return readJson(response, "OpenAI");
  };

  const chat = async (
    messages: ChatMessage[],
    options?: { signal?: AbortSignal; maxTokens?: number; temperature?: number }
  ) => {
    /**
     * The completion budget, which a context-length refusal can lower.
     *
     * Forge asks for up to 9000 tokens for the numerical model, sized for a
     * frontier model. A local model is usually far smaller: Ollama and
     * llama.cpp default to a 4096-token context, and asking for more than the
     * context is a hard 400 rather than a silent clamp. Measured against a
     * server that refuses the way they do, the request failed outright and took
     * the whole quantitative half of the analysis with it. So a refusal now
     * lowers the budget and tries again instead of giving up, which is the same
     * shape as the existing retry on the token field name just below.
     */
    let budgetOverride: number | undefined;
    const resolveMaxTokens = () => {
      if (typeof budgetOverride === "number") {
        return budgetOverride;
      }
      if (typeof options?.maxTokens === "number") {
        return options.maxTokens;
      }
      if (typeof config.maxTokens === "number") {
        return config.maxTokens;
      }
      return undefined;
    };

    /**
     * Pull the usable context out of a refusal when the server names it.
     * "requested 9000 tokens but this model's context is 4096" gives the real
     * ceiling, which beats guessing. Room is left for the prompt itself, since
     * the context has to hold both sides.
     */
    const budgetFromRefusal = (message: string, current: number | undefined): number | undefined => {
      // Only a figure the server names as its context limit. Taking the
      // smallest number in the message took the HTTP status ("OpenAI error:
      // 400 ..."), so every refusal lowered the ask to the 512 floor.
      const labelled = [
        /maximum context length is\s*(\d{3,7})/i,
        /context (?:length|window|size)[^0-9]{0,24}?(\d{3,7})\s*tokens/i,
        /"n_ctx"\s*:\s*(\d{3,7})/i,
        /\bn_ctx\b[^0-9]{0,12}(\d{3,7})/i,
      ];
      const numbers = labelled
        .map((pattern) => pattern.exec(message)?.[1])
        .filter((value): value is string => Boolean(value))
        .map(Number)
        .filter((value) => value >= 256);
      if (numbers.length === 0) return undefined;
      const ceiling = Math.min(...numbers);
      if (current !== undefined && ceiling >= current) return undefined;
      // Two thirds, so the prompt still fits alongside the completion.
      return Math.max(512, Math.floor(ceiling * 0.66));
    };

    const isContextRefusal = (message: string) =>
      /context_length_exceeded|context length|context window|maximum context|too many tokens|n_ctx|exceeds? the context/i.test(
        message
      );

    const buildPayload = (tokenField: "max_tokens" | "max_completion_tokens") => {
      const payload: Record<string, unknown> = {
        model,
        messages,
      };
      const temperature = options?.temperature ?? config.temperature;
      if (typeof temperature === "number") {
        payload.temperature = temperature;
      }
      const maxTokensValue = resolveMaxTokens();
      if (typeof maxTokensValue === "number") {
        payload[tokenField] = maxTokensValue;
      }
      return payload;
    };

    const send = async (tokenField: "max_tokens" | "max_completion_tokens") => {
      return (await request("/chat/completions", buildPayload(tokenField), {
        signal: options?.signal ?? config.signal,
      })) as {
        choices?: { message?: { content?: string } }[];
      };
    };

    const buildResponsesPayload = (includeMaxTokens: boolean) => {
      const systemInstructions = messages
        .filter((message) => message.role === "system")
        .map((message) => message.content)
        .join("\n");
      const input = messages
        .filter((message) => message.role !== "system")
        .map((message) => `${message.role.toUpperCase()}: ${message.content}`)
        .join("\n\n");
      const payload: Record<string, unknown> = {
        model,
        input,
      };
      if (systemInstructions.trim()) {
        payload.instructions = systemInstructions.trim();
      }
      const temperature = options?.temperature ?? config.temperature;
      if (typeof temperature === "number") {
        payload.temperature = temperature;
      }
      const maxTokensValue = resolveMaxTokens();
      if (includeMaxTokens && typeof maxTokensValue === "number") {
        payload.max_output_tokens = maxTokensValue;
      }
      return payload;
    };

    let response;
    let responseSummary = "";
    try {
      response = await send("max_completion_tokens");
      responseSummary = summarizeResponse(response);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (
        message.includes("max_completion_tokens") ||
        message.includes("Unknown parameter: 'max_completion_tokens'") ||
        message.includes("unsupported_parameter")
      ) {
        response = await send("max_tokens");
        responseSummary = summarizeResponse(response);
      } else if (isContextRefusal(message)) {
        // A local model whose context is smaller than the budget Forge asked
        // for. Lower the ask to what the server says it can take, rather than
        // failing the stage.
        const lowered = budgetFromRefusal(message, resolveMaxTokens());
        if (lowered === undefined) throw error;
        budgetOverride = lowered;
        try {
          response = await send("max_completion_tokens");
        } catch {
          response = await send("max_tokens");
        }
        responseSummary = summarizeResponse(response);
      } else {
        throw error;
      }
    }

    if (wasTruncated(response)) {
      throw new TruncatedResponseError("OpenAI", options?.maxTokens ?? config.maxTokens);
    }
    const content = extractTextFromResponse(response);
    if (content) {
      return content;
    }

    try {
      const fallbackResponse = await request("/responses", buildResponsesPayload(true), {
        signal: options?.signal ?? config.signal,
      });
      const fallbackSummary = summarizeResponse(fallbackResponse);
      // A /responses reply that stopped at its limit is half an answer too.
      if (wasTruncated(fallbackResponse)) {
        throw new TruncatedResponseError("OpenAI", options?.maxTokens ?? config.maxTokens);
      }
      const fallbackContent = extractTextFromResponse(fallbackResponse);
      if (fallbackContent) {
        return fallbackContent;
      }
      responseSummary = `${responseSummary} | responses:${fallbackSummary}`;
    } catch (error) {
      if (error instanceof TruncatedResponseError) throw error;
      const message = error instanceof Error ? error.message : "";
      if (message.includes("max_output_tokens") || message.includes("unsupported_parameter")) {
        const fallbackResponse = await request("/responses", buildResponsesPayload(false), {
          signal: options?.signal ?? config.signal,
        });
        const fallbackSummary = summarizeResponse(fallbackResponse);
        if (wasTruncated(fallbackResponse)) {
          throw new TruncatedResponseError("OpenAI", options?.maxTokens ?? config.maxTokens);
        }
        const fallbackContent = extractTextFromResponse(fallbackResponse);
        if (fallbackContent) {
          return fallbackContent;
        }
        responseSummary = `${responseSummary} | responses:${fallbackSummary}`;
      } else {
        throw error;
      }
    }

    const refusalReason = extractRefusalReason(response);
    if (refusalReason) {
      throw new Error(`OpenAI refused response: ${refusalReason}`);
    }
    throw new Error(`OpenAI response missing content (${responseSummary}).`);
  };

  const generateImage = async (
    prompt: string,
    options?: { size?: "1024x1024" | "512x512"; signal?: AbortSignal }
  ) => {
    const basePayload = {
      model: imageModel,
      prompt,
      size: options?.size ?? "1024x1024",
    };
    const imageTimeoutMs = config.imageTimeoutMs ?? 120000;
    const imageRetries = config.imageRetries ?? 1;
    const signal = options?.signal ?? config.signal;

    const tryRequest = async (withResponseFormat: boolean) => {
      const payload = withResponseFormat
        ? { ...basePayload, response_format: "b64_json" }
        : basePayload;
      return (await request("/images/generations", payload, {
        timeoutMs: imageTimeoutMs,
        retries: imageRetries,
        signal,
      })) as {
        data?: { b64_json?: string; url?: string }[];
      };
    };

    let response: { data?: { b64_json?: string; url?: string }[] };
    try {
      response = await tryRequest(true);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      if (message.includes("response_format")) {
        response = await tryRequest(false);
      } else {
        throw error;
      }
    }

    const item = response.data?.[0];
    if (!item) {
      throw new Error("OpenAI image response missing data");
    }

    if (item.b64_json) {
      return {
        buffer: Buffer.from(item.b64_json, "base64"),
        mime: "image/png",
      };
    }

    if (item.url) {
      // Under the same time limit, retries and cancel as the image request:
      // a bare fetch here had no time limit, so a stalled download hung.
      // No key is sent: the image lives at another address.
      const imageResponse = await requestWithRetry(
        item.url,
        { method: "GET" },
        { timeoutMs: imageTimeoutMs, retries: imageRetries, signal }
      );
      if (!imageResponse.ok) {
        throw new Error(`Image download failed: ${imageResponse.status}`);
      }
      const arrayBuffer = await imageResponse.arrayBuffer();
      const contentType = imageResponse.headers.get("content-type");
      return {
        buffer: Buffer.from(arrayBuffer),
        mime: contentType ?? "image/png",
      };
    }

    throw new Error("OpenAI image response missing image data");
  };

  return { chat, generateImage };
};
import { readErrorBody, readJson, requestWithRetry, TruncatedResponseError } from "./http.js";

/** A request is not sent without a key: it would carry the idea to the provider only to be refused. */
const requireKey = (apiKey: string | undefined) => {
  if (!apiKey?.trim()) throw new Error("No OpenAI API key is set. Add one in Settings.");
};

export const testOpenAIConnection = async (config: {
  apiKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}) => {
  requireKey(config.apiKey);
  const baseUrl = config.baseUrl ?? "https://api.openai.com/v1";
  const response = await requestWithRetry(
    `${baseUrl}/models`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
      },
    },
    {
      timeoutMs: config.timeoutMs ?? 12000,
      retries: 1,
      signal: config.signal,
    }
  );
  if (!response.ok) {
    const errorText = await readErrorBody(response, [config.apiKey]);
    throw new Error(`OpenAI connectivity check failed: ${response.status} ${errorText}`);
  }
  return true;
};
