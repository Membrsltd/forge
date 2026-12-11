type RetryOptions = {
  retries?: number;
  timeoutMs?: number;
  backoffMs?: number;
  maxBackoffMs?: number;
  retryOn?: (status: number) => boolean;
  signal?: AbortSignal;
};

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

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
  const retryOn = options.retryOn ?? defaultRetryStatus;
  const externalSignal = options.signal;

  const createAbortError = () =>
    new DOMException("The operation was aborted.", "AbortError");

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
    await delay(backoff + jitter);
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
