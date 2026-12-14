// What the research browser does when a site answers with a "prove you are
// human" page instead of its content.
//
// It used to give up at once and record the site as blocked. That threw away
// two things a real, visible browser has going for it. Most of these pages are
// a short script that clears by itself in a few seconds if the browser simply
// waits. And when one does want a click, there is a person sitting at the
// computer who can give it: the window comes forward, they pass the check, the
// site remembers this browser, and the research carries on from where it was.
//
// Nothing here solves or sidesteps a check. The browser waits, or a person
// answers it themselves.

export type ClearOptions = {
  /** Reads the page as it stands now, without loading it again. */
  read: () => Promise<string>;
  /** True while the page is still the check rather than the content. */
  stuck: (html: string) => boolean;
  timeoutMs: number;
  intervalMs?: number;
  signal?: AbortSignal;
  /** True once the person has said to leave this site and move on. */
  skip?: () => boolean;
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
};

/** Waits for a check to clear. Returns the page once it has, or null if it did not in time. */
export const waitForClear = async (options: ClearOptions): Promise<string | null> => {
  const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const now = options.now ?? Date.now;
  const deadline = now() + options.timeoutMs;
  while (now() < deadline) {
    if (options.signal?.aborted || options.skip?.()) return null;
    await sleep(options.intervalMs ?? 1000);
    const html = await options.read().catch(() => "");
    if (html && !options.stuck(html)) return html;
  }
  return null;
};

export const hostOf = (url: string): string => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
};

/** How long a site's check is given to clear by itself before anyone is asked. */
export const SELF_CLEAR_MS = 12_000;
/** How long the window stays forward waiting for a person. */
export const PERSON_WAIT_MS = 90_000;
/** After a request goes unanswered, nobody is asked again for this long. */
export const AWAY_MS = 10 * 60_000;

/**
 * Decides whether to bring the window forward and ask.
 *
 * Asking is worth it once. Asking about every page in a run while the person
 * is making tea would stall the analysis ninety seconds at a time, so one
 * unanswered request means they are away: the rest of the run skips blocked
 * pages as before, and a site they declined is not raised again.
 */
export const createPersonPolicy = (now: () => number = Date.now) => {
  const declined = new Set<string>();
  let awayUntil = 0;
  return {
    mayAsk: (url: string) => {
      const host = hostOf(url);
      return Boolean(host) && !declined.has(host) && now() >= awayUntil;
    },
    answered: () => {
      awayUntil = 0;
    },
    /** They pressed "Skip this site": they are here, they just do not want this one. */
    skipped: (url: string) => {
      declined.add(hostOf(url));
      awayUntil = 0;
    },
    unanswered: (url: string) => {
      declined.add(hostOf(url));
      awayUntil = now() + AWAY_MS;
    },
  };
};
