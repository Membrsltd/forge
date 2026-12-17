type RetryOptions = {
  retries?: number;
  timeoutMs?: number;
  backoffMs?: number;
  maxBackoffMs?: number;
  /** The longest Retry-After this call will sit out; asked for longer, it answers with the response at once. */
  maxRetryAfterMs?: number;
  retryOn?: (status: number) => boolean;
  signal?: AbortSignal;
};

const createAbortError = () => new DOMException("The operation was aborted.", "AbortError");

/** Waits, but stops the moment the signal aborts: a cancel must not sit out a backoff. */
const delay = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

/** Retry-After in milliseconds, from seconds or an HTTP date; undefined when absent or unreadable. */
const retryAfterMs = (response: Response): number | undefined => {
  const value = response.headers.get("retry-after")?.trim();
  if (!value) return undefined;
  if (/^\d+(\.\d+)?$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
};

const MASK = "••••••••";

/**
 * Text from a server with the given secrets masked. Some servers (proxies,
 * local gateways, self-hosted engines) echo the key they were sent in their
 * error, and those errors reach logs and the renderer.
 */
/**
 * What the app sends in place of a key to local servers that need none
 * (integrations/llm.ts, setup.ts). They are not secrets, and masking them hid
 * ordinary words such as "local" in every error those servers sent back.
 */
export const PLACEHOLDER_KEYS: ReadonlySet<string> = new Set(["meridian", "omniroute", "local"]);

export const redactSecrets = (text: string, secrets: Array<string | undefined>) =>
  secrets
    .map((secret) => secret?.trim())
    .filter((secret): secret is string => Boolean(secret && secret.length >= 4 && !PLACEHOLDER_KEYS.has(secret.toLowerCase())))
    .sort((a, b) => b.length - a.length)
    .reduce((masked, secret) => masked.split(secret).join(MASK), text);

/** The body of a failed response, safe to put in an error: secrets masked. */
export const readErrorBody = async (response: Response, secrets: Array<string | undefined>) => {
  let body = "";
  try {
    body = await response.text();
  } catch {
    body = "";
  }
  return redactSecrets(body, secrets);
};

/**
 * The JSON body of a successful response, or an error that names the service.
 * A bare "Unexpected token '<'" told nobody which of several services had
 * answered with an error page.
 */
export const readJson = async <T = unknown>(response: Response, service: string): Promise<T> => {
  const body = await response.text();
  try {
    return JSON.parse(body) as T;
  } catch {
    const kind = body.trim() ? "is not valid JSON" : "was empty";
    throw new Error(`${service} sent a reply that could not be read: it ${kind} (status ${response.status}).`);
  }
};

const defaultRetryStatus = (status: number) =>
  [408, 409, 425, 429, 500, 502, 503, 504].includes(status);

export const requestWithRetry = async (
  url: string,
  init: RequestInit,
  options: RetryOptions = {}
) => {
  const retries = options.retries ?? 2;
  const timeoutMs = options.timeoutMs ?? 15000;
  const backoffMs = options.backoffMs ?? 600;
  const maxBackoffMs = options.maxBackoffMs ?? 4000;
  const maxRetryAfterMs = options.maxRetryAfterMs ?? 30_000;
  const retryOn = options.retryOn ?? defaultRetryStatus;
  const externalSignal = options.signal;
  let serverAskedMs: number | undefined;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    if (externalSignal?.aborted) {
      throw createAbortError();
    }
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    externalSignal?.addEventListener("abort", onAbort, { once: true });
    let timeoutFired = false;
    const timeout = setTimeout(() => {
      timeoutFired = true;
      controller.abort();
    }, timeoutMs);
    try {
      const response = await fetch(url, {
        ...init,
        signal: controller.signal,
      });
      if (response.ok) {
        clearTimeout(timeout);
        externalSignal?.removeEventListener("abort", onAbort);
        return response;
      }
      if (attempt === retries || !retryOn(response.status)) {
        clearTimeout(timeout);
        externalSignal?.removeEventListener("abort", onAbort);
        return response;
      }
      // A server that says when to come back is believed, within reason.
      serverAskedMs = retryAfterMs(response);
      if (serverAskedMs !== undefined && serverAskedMs > maxRetryAfterMs) {
        clearTimeout(timeout);
        externalSignal?.removeEventListener("abort", onAbort);
        return response;
      }
      // Not read: let the connection go. Not awaited, since a body that is
      // shared (a cloned response) finishes cancelling only with its twin.
      void response.body?.cancel().catch(() => undefined);
    } catch (error) {
      if (externalSignal?.aborted) {
        clearTimeout(timeout);
        externalSignal?.removeEventListener("abort", onAbort);
        throw error;
      }
      if (timeoutFired && attempt === retries) {
        const timeoutError = new Error(`Request timed out after ${timeoutMs}ms`);
        timeoutError.name = "TimeoutError";
        clearTimeout(timeout);
        externalSignal?.removeEventListener("abort", onAbort);
        throw timeoutError;
      }
      if (attempt === retries) {
        const message = error instanceof Error ? error.message : "Unknown network error";
        const networkError = new Error(`Network error: ${message}`);
        networkError.name = "NetworkError";
        clearTimeout(timeout);
        externalSignal?.removeEventListener("abort", onAbort);
        throw networkError;
      }
    } finally {
      clearTimeout(timeout);
      externalSignal?.removeEventListener("abort", onAbort);
    }
    if (externalSignal?.aborted) {
      throw createAbortError();
    }
    const backoff = Math.min(maxBackoffMs, backoffMs * 2 ** attempt);
    const jitter = Math.random() * backoff * 0.25;
    await delay(Math.max(backoff + jitter, serverAskedMs ?? 0), externalSignal);
    serverAskedMs = undefined;
  }

  throw new Error("Request failed after retries.");
};

/**
 * A reply the provider cut short because it reached the token ceiling.
 *
 * stop_reason was only ever read when the response had no content at all, for
 * the error message. On the success path a truncated reply was returned as if
 * complete, so a simulation model cut off halfway could be parsed, run over
 * 20,000 trials, and reported as a finished result. Real models measured here
 * run to 900-1450 tokens against a 2500 ceiling, so this is reachable rather
 * than theoretical: the doorbell model already used 58% of it.
 *
 * Throwing is deliberate. A half-written JSON model is not a degraded answer,
 * it is a different answer, and silently analysing one is the exact failure
 * this codebase is meant not to have. The message names the ceiling so it can
 * be raised.
 */
export class TruncatedResponseError extends Error {
  readonly limit?: number;
  constructor(provider: string, limit?: number) {
    super(
      `${provider} stopped at the ${limit ?? "configured"}-token ceiling, so the reply is incomplete. ` +
        `Nothing was analysed, because a truncated answer is not a partial answer — it is a wrong one. ` +
        `Raise maxTokens for this call and run it again.`
    );
    this.name = "TruncatedResponseError";
    this.limit = limit;
  }
}
