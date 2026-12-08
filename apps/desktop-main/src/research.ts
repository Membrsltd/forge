// Online research: look up what already exists so the analysis is grounded in
// real sources instead of the AI's memory alone.
//
// Only short search phrases leave the computer, never the full idea text.
// "basic" uses free public sources with no account (Wikipedia, Crossref).
// "browser" adds web search through the app's own built-in research browser (desktop app only).
// "web" adds a general web search through Tavily with the person's own key.

import crypto from "node:crypto";

export type ResearchMode = "off" | "basic" | "browser" | "web";

/**
 * Online research is on unless the person turned it off: an analysis that never
 * looks at what already exists is the weaker default. Built-in web search is used
 * when nothing was chosen.
 */
export const effectiveResearchMode = (config: { researchMode?: string }): ResearchMode =>
  config.researchMode === "off" || config.researchMode === "basic" || config.researchMode === "web"
    ? config.researchMode
    : "browser";

export type ResearchHit = {
  id: string;
  title: string;
  snippet: string;
  url?: string;
  score: number;
};

export type ResearchResult = {
  hits: ResearchHit[];
  /** Names of the sources that answered. */
  sources: string[];
  /** Plain-English notes about sources that failed. */
  problems: string[];
};

type FetchLike = typeof fetch;

const USER_AGENT = "FeasibilityAI (desktop app; research lookup)";
const MAX_HITS = 12;

const clean = (value: unknown, limit = 320): string =>
  String(value ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, limit);

const hitId = (url: string, title: string) =>
  crypto.createHash("sha1").update(`${url}|${title}`).digest("hex").slice(0, 16);

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 3);

/** Keeps phrases short and free of anything that looks like personal detail. */
export const tidyQueries = (queries: string[], limit = 3): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of queries) {
    const query = clean(raw, 120).replace(/["“”]/g, "");
    const key = query.toLowerCase();
    if (query.length < 4 || seen.has(key)) continue;
    seen.add(key);
    out.push(query);
    if (out.length >= limit) break;
  }
  return out;
};

const getJson = async (
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  signal?: AbortSignal
): Promise<any> => {
  const timeout = AbortSignal.timeout(12_000);
  const response = await fetchImpl(url, {
    ...init,
    headers: { "User-Agent": USER_AGENT, Accept: "application/json", ...(init.headers ?? {}) },
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
};

const searchWikipedia = async (fetchImpl: FetchLike, query: string, signal?: AbortSignal): Promise<ResearchHit[]> => {
  const url = `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=3&srsearch=${encodeURIComponent(query)}`;
  const data = await getJson(fetchImpl, url, {}, signal);
  const rows: any[] = Array.isArray(data?.query?.search) ? data.query.search : [];
  return rows.map((row) => {
    const link = `https://en.wikipedia.org/?curid=${row.pageid}`;
    const title = clean(row.title, 160);
    return { id: hitId(link, title), title: `${title} (Wikipedia)`, snippet: clean(row.snippet), url: link, score: 50 };
  });
};

const searchCrossref = async (fetchImpl: FetchLike, query: string, signal?: AbortSignal): Promise<ResearchHit[]> => {
  const url = `https://api.crossref.org/works?rows=6&select=title,DOI,container-title,published,abstract&query.bibliographic=${encodeURIComponent(query)}`;
  const data = await getJson(fetchImpl, url, {}, signal);
  const rows: any[] = Array.isArray(data?.message?.items) ? data.message.items : [];
  const wanted = words(query);
  return rows
    .map((row) => {
      const title = clean(Array.isArray(row.title) ? row.title[0] : row.title, 200);
      const journal = clean(Array.isArray(row["container-title"]) ? row["container-title"][0] : "", 120);
      const year = row?.published?.["date-parts"]?.[0]?.[0];
      const link = row.DOI ? `https://doi.org/${row.DOI}` : "";
      const abstract = clean(row.abstract, 260);
      const snippet = [abstract, [journal, year].filter(Boolean).join(", ")].filter(Boolean).join(" — ");
      return { id: hitId(link, title), title, snippet: snippet || "Published research.", url: link || undefined, score: 40 };
    })
    // Crossref matches loosely; keep papers whose title shares at least two words with the search.
    .filter((hit) => hit.title && words(hit.title).filter((word) => wanted.includes(word)).length >= Math.min(2, wanted.length))
    .slice(0, 3);
};

const searchTavily = async (
  fetchImpl: FetchLike,
  query: string,
  apiKey: string,
  signal?: AbortSignal
): Promise<ResearchHit[]> => {
  const data = await getJson(
    fetchImpl,
    "https://api.tavily.com/search",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ query, max_results: 5, search_depth: "basic" }),
    },
    signal
  );
  const rows: any[] = Array.isArray(data?.results) ? data.results : [];
  return rows
    .filter((row) => typeof row?.url === "string" && /^https?:\/\//.test(row.url))
    .map((row) => ({
      id: hitId(row.url, String(row.title ?? "")),
      title: clean(row.title, 200) || row.url,
      snippet: clean(row.content),
      url: row.url,
      score: typeof row.score === "number" ? Math.round(Math.max(0.5, Math.min(1, row.score)) * 100) : 70,
    }));
};

const explainFailure = (source: string, error: unknown) => {
  const text = error instanceof Error ? error.message : String(error);
  if (/401|403/.test(text)) return `${source} rejected the search key.`;
  if (/blocked/.test(text)) return `${source} was blocked by the search engines this time.`;
  if (/429|432|433/.test(text)) return `${source} says the search allowance has run out.`;
  return `${source} could not be reached.`;
};

export const researchOnline = async (input: {
  queries: string[];
  mode: ResearchMode;
  searchApiKey?: string;
  fetchImpl?: FetchLike;
  signal?: AbortSignal;
  /** The built-in research browser, when running in the desktop app. */
  browserSearch?: (query: string) => Promise<{ hits: ResearchHit[]; engines: string[]; blocked: string[] }>;
  /** Opens a found page and returns its readable text, to give the AI more than a one-line snippet. */
  readPage?: (url: string) => Promise<string>;
  /** Skip the free reference sources (used for follow-up searches). */
  webOnly?: boolean;
}): Promise<ResearchResult> => {
  const queries = tidyQueries(input.queries);
  if (input.mode === "off" || queries.length === 0) return { hits: [], sources: [], problems: [] };
  const fetchImpl = input.fetchImpl ?? fetch;
  const key = input.searchApiKey?.trim();

  const jobs: { source: string; run: Promise<ResearchHit[]> }[] = [];
  if (input.mode === "web" && key) {
    for (const query of queries) jobs.push({ source: "Web search", run: searchTavily(fetchImpl, query, key, input.signal) });
  }
  const extraProblems: string[] = [];
  if (input.mode === "browser") {
    if (input.browserSearch) {
      const search = input.browserSearch;
      // The browser queues these itself and runs them one at a time.
      for (const query of queries) {
        jobs.push({
          source: "Web search",
          run: search(query).then((found) => {
            if (found.hits.length === 0 && found.blocked.length > 0) {
              throw new Error("blocked");
            }
            return found.hits;
          }),
        });
      }
    } else {
      extraProblems.push("Built-in web search needs the desktop app, or Chrome, Edge or Chromium installed, so only the free sources were used.");
    }
  }
  if (!input.webOnly) {
    jobs.push({ source: "Wikipedia", run: searchWikipedia(fetchImpl, queries[0], input.signal) });
    for (const query of queries.slice(0, 2)) {
      jobs.push({ source: "Published research", run: searchCrossref(fetchImpl, query, input.signal) });
    }
  }

  const settled = await Promise.allSettled(jobs.map((job) => job.run));
  const hits: ResearchHit[] = [];
  const sources = new Set<string>();
  const problems = new Set<string>(extraProblems);
  const seen = new Set<string>();
  const webIds = new Set<string>();
  settled.forEach((outcome, index) => {
    const source = jobs[index].source;
    if (outcome.status === "rejected") {
      problems.add(explainFailure(source, outcome.reason));
      return;
    }
    if (outcome.value.length > 0) sources.add(source);
    if (source === "Web search") outcome.value.forEach((hit) => webIds.add(hit.id));
    for (const hit of outcome.value) {
      const byUrl = (hit.url ?? "").toLowerCase();
      const byTitle = hit.title.toLowerCase();
      if ((byUrl && seen.has(byUrl)) || seen.has(byTitle)) continue;
      if (byUrl) seen.add(byUrl);
      seen.add(byTitle);
      hits.push(hit);
    }
  });
  hits.sort((a, b) => b.score - a.score);
  const top = hits.slice(0, MAX_HITS);
  // Open the most promising web pages and read them, one at a time.
  if (input.readPage) {
    let read = 0;
    for (const hit of top) {
      if (read >= 4 || input.signal?.aborted) break;
      if (!hit.url || !webIds.has(hit.id)) continue;
      const page = await input.readPage(hit.url).catch(() => "");
      if (page.length >= 120) {
        hit.snippet = `${hit.snippet} — From the page: ${page}`.slice(0, 1300);
        read += 1;
      }
    }
  }
  return { hits: top, sources: [...sources], problems: [...problems] };
};
