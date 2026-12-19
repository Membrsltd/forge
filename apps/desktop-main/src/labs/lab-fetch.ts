/**
 * How the labs call the public databases they read (labs/external-data.ts,
 * labs/biomed.ts).
 *
 * - fetch is looked up when a request is made, not when the module loads, so
 *   whatever fetch is in place then is the one used. A module-level copy made
 *   these lookups invisible to a test's mock, and one review's probe reached
 *   five live services through it.
 * - Each request has a time limit that covers the whole reply, body included.
 *   There was none: a public API that stalled held up the real-world stage
 *   until the person cancelled the analysis.
 * - The body is read here, within that limit, so the caller's json() and
 *   text() cannot stall afterwards.
 *
 * The lookups are best effort: a failure of any kind means "nothing found",
 * which each caller already handles.
 */

/** How long one public-database lookup may take, reply included. */
export const LAB_LOOKUP_TIMEOUT_MS = 15_000;

/**
 * For the lookups that make a service sort a large table before answering.
 *
 * ChEMBL's ordered activity queries are quick on a good day and take a minute
 * or two on a bad one: the same query answered in 6 seconds one morning and 56
 * to 120 seconds the same afternoon. At fifteen seconds those were abandoned
 * silently and the lab ran without any molecules, which looked identical to
 * "this target has no data".
 */
export const LAB_HEAVY_LOOKUP_TIMEOUT_MS = 90_000;

export type LabResponse = {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
  text: () => Promise<string>;
};

export type LabFetch = (
  url: string,
  init?: { signal?: AbortSignal; method?: string; headers?: Record<string, string>; body?: string }
) => Promise<LabResponse>;

/** The fetch to use: the caller's, else the one in place at the moment of the call. */
export const labFetch =
  (
    fetchImpl?: LabFetch | ((url: string, init?: never) => Promise<unknown>),
    options?: { timeoutMs?: number }
  ): LabFetch =>
  async (url, init = {}) => {
    const timeoutMs = options?.timeoutMs ?? LAB_LOOKUP_TIMEOUT_MS;
    // Cancelled already (say, between two lookups of one search): send nothing.
    if (init.signal?.aborted) throw new DOMException("The lookup was stopped.", "AbortError");
    const impl = (fetchImpl ?? ((u: string, i?: RequestInit) => globalThis.fetch(u, i))) as (
      url: string,
      init?: RequestInit
    ) => Promise<{ ok: boolean; status: number; text?: () => Promise<string>; json?: () => Promise<unknown> }>;
    const controller = new AbortController();
    const outer = init.signal;
    let timedOut = false;
    const stop = () => controller.abort();
    if (outer?.aborted) stop();
    outer?.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeoutMs);
    // Ends the moment the request is cancelled or runs out of time, even when
    // the response itself does not listen to the signal.
    const aborted = new Promise<never>((_resolve, reject) => {
      /*
       * Running out of time and being cancelled are different events and the
       * caller needs to tell them apart: a cancel is somebody's choice and is
       * not reported, a timeout is the service being slow and is. Both used to
       * read "The lookup was stopped.", so a slow service looked like nothing.
       */
      const fail = () =>
        reject(
          timedOut
            ? new DOMException(`The service took longer than ${Math.round(timeoutMs / 1000)} seconds to answer.`, "TimeoutError")
            : new DOMException("The lookup was stopped.", "AbortError")
        );
      if (controller.signal.aborted) fail();
      controller.signal.addEventListener("abort", fail, { once: true });
    });
    aborted.catch(() => undefined);
    try {
      const response = await Promise.race([impl(url, { ...init, signal: controller.signal }), aborted]);
      /*
       * One read of the body, within the time limit. text() is preferred
       * because it works for a reply that is not JSON, but a reply that gives
       * an empty text and a real json() is read through json() instead: stubs
       * written against a caller that only ever calls json() look like that,
       * and a real empty body parses to nothing by either route.
       */
      const readText = response.text ? await Promise.race([response.text(), aborted]) : null;
      const body =
        readText !== null && readText !== ""
          ? readText
          : response.json
            ? JSON.stringify(await Promise.race([response.json(), aborted]))
            : (readText ?? "");
      return {
        ok: response.ok,
        status: response.status,
        text: async () => body,
        json: async () => JSON.parse(body) as unknown,
      };
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener("abort", stop);
    }
  };
