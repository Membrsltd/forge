// Guided AI setup: look for connections that already exist on this computer,
// and prove a chosen one works with a real reply before it is saved.
// Nothing here ever switches provider on its own.

import { createLLMClient, type LLMProvider } from "./integrations/llm.js";
import { CLAUDE_GATEWAY_URL, type ClaudeSigninStatus } from "./integrations/claude-signin.js";

export type DetectedConnection = {
  /** What the renderer sends back to choose this connection. */
  id: "codex" | "claude-signin" | "openai-env" | "anthropic-env" | "ollama" | "lmstudio";
  label: string;
  detail: string;
  /** Local servers only: models that are installed and ready. */
  models?: string[];
  baseUrl?: string;
};

export type SetupCandidate = {
  kind: "codex" | "claude-signin" | "openai" | "anthropic" | "local";
  /** Typed by the user. Ignored when `useEnvKey` is set. */
  apiKey?: string;
  /** Use the key from OPENAI_API_KEY / ANTHROPIC_API_KEY instead of a typed one. */
  useEnvKey?: boolean;
  baseUrl?: string;
  model?: string;
};

export type SetupTestResult =
  | { ok: true; ms: number; reply: string }
  | { ok: false; message: string; detail?: string };

type FetchLike = typeof fetch;

const OLLAMA_URL = "http://127.0.0.1:11434";
const LMSTUDIO_URL = "http://127.0.0.1:1234";

const getJson = async (fetchImpl: FetchLike, url: string, timeoutMs: number): Promise<unknown> => {
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
};

const names = (value: unknown, key: "name" | "id"): string[] =>
  Array.isArray(value)
    ? value
        .map((item) => (item && typeof item === "object" ? (item as Record<string, unknown>)[key] : null))
        .filter((item): item is string => typeof item === "string" && item.length > 0)
        // Embedding models cannot hold a conversation.
        .filter((item) => !/embed/i.test(item))
        .slice(0, 30)
    : [];

/** A read-only scan. It never downloads, installs or signs in to anything. */
export const detectConnections = async (input: {
  codexStatus: () => Promise<{ installed?: boolean; authenticated?: boolean; accountLabel?: string | null }>;
  env: Record<string, string | undefined>;
  fetchImpl?: FetchLike;
  claudeStatus?: () => Promise<ClaudeSigninStatus>;
}): Promise<DetectedConnection[]> => {
  const fetchImpl = input.fetchImpl ?? fetch;
  const found: DetectedConnection[] = [];

  const [codex, ollama, lmstudio, claude] = await Promise.allSettled([
    input.codexStatus(),
    getJson(fetchImpl, `${OLLAMA_URL}/api/tags`, 1500),
    getJson(fetchImpl, `${LMSTUDIO_URL}/v1/models`, 1500),
    input.claudeStatus ? input.claudeStatus() : Promise.reject(new Error("not checked")),
  ]);

  if (codex.status === "fulfilled" && codex.value.installed && codex.value.authenticated) {
    found.push({
      id: "codex",
      label: "ChatGPT sign-in",
      detail: codex.value.accountLabel
        ? `Already signed in as ${codex.value.accountLabel}. Uses your ChatGPT plan.`
        : "Already signed in on this computer. Uses your ChatGPT plan.",
    });
  }
  // Usable when the gateway is already answering, or can be started and a sign-in exists.
  if (
    claude.status === "fulfilled" &&
    (claude.value.running || (claude.value.gatewayInstalled && claude.value.signedIn !== false))
  ) {
    found.push({
      id: "claude-signin",
      label: "Claude sign-in",
      detail: "Uses the Claude plan you already pay for, through Claude Code on this computer. No API key.",
    });
  }
  if (ollama.status === "fulfilled") {
    const models = names((ollama.value as { models?: unknown })?.models, "name");
    if (models.length > 0) {
      found.push({
        id: "ollama",
        label: "Ollama",
        detail: `Running on this computer with ${models.length} ${models.length === 1 ? "model" : "models"}. Nothing leaves your machine.`,
        models,
        baseUrl: `${OLLAMA_URL}/v1`,
      });
    }
  }
  if (lmstudio.status === "fulfilled") {
    const models = names((lmstudio.value as { data?: unknown })?.data, "id");
    if (models.length > 0) {
      found.push({
        id: "lmstudio",
        label: "LM Studio",
        detail: `Running on this computer with ${models.length} ${models.length === 1 ? "model" : "models"}. Nothing leaves your machine.`,
        models,
        baseUrl: `${LMSTUDIO_URL}/v1`,
      });
    }
  }
  if (input.env.OPENAI_API_KEY?.trim()) {
    found.push({
      id: "openai-env",
      label: "OpenAI API key",
      detail: "Found in this computer's OPENAI_API_KEY setting. You pay OpenAI per use.",
    });
  }
  if (input.env.ANTHROPIC_API_KEY?.trim()) {
    found.push({
      id: "anthropic-env",
      label: "Claude (Anthropic) API key",
      detail: "Found in this computer's ANTHROPIC_API_KEY setting. You pay Anthropic per use.",
    });
  }
  return found;
};

const isHttpUrl = (value: string) => {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && !/\s/.test(value);
  } catch {
    return false;
  }
};

/** Turns a candidate into the settings that would be saved. Throws a plain-English Error if incomplete. */
export const resolveCandidate = (
  candidate: SetupCandidate,
  env: Record<string, string | undefined>
): { provider: LLMProvider; apiKey: string; baseUrl?: string; model?: string } => {
  const model = candidate.model?.trim() || undefined;
  if (candidate.kind === "codex") return { provider: "codex", apiKey: "", model };
  if (candidate.kind === "claude-signin") {
    return { provider: "meridian", apiKey: "meridian", baseUrl: CLAUDE_GATEWAY_URL, model };
  }
  if (candidate.kind === "openai" || candidate.kind === "anthropic") {
    const envName = candidate.kind === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY";
    const apiKey = (candidate.useEnvKey ? env[envName] : candidate.apiKey)?.trim() ?? "";
    if (!apiKey) throw new Error("Enter an API key first.");
    return { provider: candidate.kind, apiKey, model };
  }
  const baseUrl = candidate.baseUrl?.trim().replace(/\/$/, "") ?? "";
  if (!isHttpUrl(baseUrl)) {
    throw new Error("Enter the address your AI server listens on, for example http://127.0.0.1:11434/v1");
  }
  return { provider: "omniroute", apiKey: candidate.apiKey?.trim() || "local", baseUrl, model: model ?? "auto" };
};

const explain = (raw: string): string => {
  const text = raw.toLowerCase();
  if (/401|403|unauthori|invalid api key|incorrect api key|authentication|not connected|sign in/.test(text)) {
    return "The sign-in or API key was rejected. Check it and try again.";
  }
  if (/429|rate limit|quota|insufficient|billing|credit/.test(text)) {
    return "The provider says your usage limit or credit has run out.";
  }
  if (/404|model.*not|not found|does not exist|unknown model/.test(text)) {
    return "The provider did not recognise that model name. Pick another model.";
  }
  if (/econnrefused|enotfound|fetch failed|network|timed? ?out|aborted|socket/.test(text)) {
    return "No answer from that address. Check that the AI is running and the address is right.";
  }
  return "The AI did not reply as expected.";
};

/** Sends one tiny real request. Never saves anything. */
export const testCandidate = async (
  candidate: SetupCandidate,
  env: Record<string, string | undefined>,
  options?: { timeoutMs?: number; createClient?: typeof createLLMClient; prepare?: () => Promise<void> }
): Promise<SetupTestResult> => {
  let resolved: ReturnType<typeof resolveCandidate>;
  try {
    resolved = resolveCandidate(candidate, env);
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "That connection is incomplete." };
  }
  try {
    await options?.prepare?.();
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "The connection could not be started." };
  }
  const startedAt = Date.now();
  try {
    const client = (options?.createClient ?? createLLMClient)({
      ...resolved,
      signal: AbortSignal.timeout(options?.timeoutMs ?? 90_000),
    });
    const reply = await client.chat([{ role: "user", content: "Reply with the single word: ready" }], {
      maxTokens: 256,
    });
    const text = String(reply ?? "").trim();
    if (!text) return { ok: false, message: "The AI answered with nothing. Try another model." };
    return { ok: true, ms: Date.now() - startedAt, reply: text.slice(0, 80) };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, message: explain(detail), detail: detail.slice(0, 300) };
  }
};
