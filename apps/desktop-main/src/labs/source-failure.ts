// Why a public data source returned nothing.
//
// The fetchers in biomed.ts and external-data.ts return null (or an empty
// list) both when a service has no record and when the request failed. Their
// callers rely on that, so the return values stay as they are; a caller that
// wants to know which it was passes `onFailure` and gets one of these.

export type SourceFailure = {
  /** The service, as a person would name it: "ChEMBL", "openFDA", "arXiv". */
  source: string;
  /**
   * network: the request never got an answer (DNS, refused, reset, timeout).
   * http: the service answered with a non-2xx status.
   * parse: the service answered, but not with something this code could read.
   */
  kind: "network" | "http" | "parse";
  /** Set for kind "http". */
  status?: number;
  /**
   * True when the service simply did not answer in time. A slow service and a
   * missing one used to be indistinguishable: both came back as "no data".
   */
  timedOut?: boolean;
  message: string;
};

export type OnSourceFailure = (failure: SourceFailure) => void;

/** Thrown inside a guarded request for a non-2xx reply; never escapes guardedRequest. */
export class HttpStatusError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
    this.name = "HttpStatusError";
  }
}

const classify = (source: string, error: unknown): SourceFailure => {
  if (error instanceof HttpStatusError) return { source, kind: "http", status: error.status, message: error.message };
  const message = error instanceof Error ? error.message.slice(0, 160) : String(error).slice(0, 160);
  /*
   * By name, not by instanceof. A DOMException made in another realm (a worker,
   * a frame, a test sandbox) is not an instance of this one's Error, so an
   * instanceof check read a timeout as an ordinary network failure and the
   * panel could not say the service was merely slow.
   */
  const name = typeof error === "object" && error !== null ? (error as { name?: unknown }).name : undefined;
  if (name === "TimeoutError") {
    const said = (error as { message?: unknown }).message;
    return { source, kind: "network", timedOut: true, message: typeof said === "string" ? said.slice(0, 160) : message };
  }
  // response.json() and JSON.parse throw SyntaxError on a body that is not JSON.
  return { source, kind: error instanceof SyntaxError ? "parse" : "network", message };
};

/**
 * Run one request, returning `fallback` if it throws -- exactly what the old
 * bare-catch `safe` helper did -- and telling `onFailure` why.
 *
 * A request stopped by its own signal is not a failure of the source, so it is
 * not reported: the caller asked for it to stop.
 */
export const guardedRequest = async <T>(
  source: string,
  fn: () => Promise<T>,
  fallback: T,
  options?: { signal?: AbortSignal; onFailure?: OnSourceFailure }
): Promise<T> => {
  try {
    return await fn();
  } catch (error) {
    if (!options?.signal?.aborted) options?.onFailure?.(classify(source, error));
    return fallback;
  }
};

/** One line for a report's "skipped" list. */
export const describeSourceFailure = (failure: SourceFailure): string =>
  failure.kind === "http"
    ? `${failure.source}: the service answered HTTP ${failure.status}.`
    : failure.kind === "parse"
      ? `${failure.source}: the reply could not be read (${failure.message}).`
      : `${failure.source}: could not be reached (${failure.message}).`;
