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
