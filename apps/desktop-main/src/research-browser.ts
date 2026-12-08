// The built-in research browser: web search with no account or key.
//
// The desktop app is a real browser engine, so it can do what a person does:
// open a search engine's results page in a window of its own and read the
// results off it. The window is hidden, has its own separate profile, and can
// only load pages and be read; it cannot download, open pop-ups or use any
// device permission. Searches run one at a time with pauses, like a person.
//
// The approach comes from the Lily Browser project (lib/search.js).

import { BrowserWindow } from "electron";
import type { ResearchHit } from "./research.js";
import crypto from "node:crypto";

type Parsed = { challenge?: boolean; results?: { title?: unknown; url?: unknown; snippet?: unknown }[] };

const ENGINES: { name: string; url: (q: string) => string; parse: string }[] = [
  {
    // The full site draws its results with scripts, so they are polled for after loading.
    name: "DuckDuckGo",
    url: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}&ia=web`,
    parse: `(() => {
      if (document.querySelector('form#challenge-form, .anomaly-modal__title')) return { challenge: true };
      const out = [];
      document.querySelectorAll('article[data-testid="result"], li[data-layout="organic"] article').forEach((r) => {
        const a = r.querySelector('a[data-testid="result-title-a"], h2 a'); if (!a) return;
        const s = r.querySelector('[data-result="snippet"]');
        out.push({ title: a.textContent.trim(), url: a.href, snippet: s ? s.textContent.trim() : '' });
      });
      return { results: out };
    })()`,
  },
  {
    name: "DuckDuckGo (simple page)",
    url: (q) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`,
    parse: `(() => {
      if (document.querySelector('form#challenge-form, .anomaly-modal__title')) return { challenge: true };
      const out = [];
      document.querySelectorAll('#links .web-result, #links .result').forEach((r) => {
        const a = r.querySelector('h2 a, a.result__a'); if (!a) return;
        let url = a.href;
        try { const u = new URL(url); const real = u.searchParams.get('uddg'); if (real) url = real; } catch (e) {}
        if (/duckduckgo\\.com\\/y\\.js/.test(url)) return;
        const s = r.querySelector('a.result__snippet, .result__snippet');
        out.push({ title: a.textContent.trim(), url, snippet: s ? s.textContent.trim() : '' });
      });
      return { results: out };
    })()`,
  },
  {
    name: "Bing",
    url: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}`,
    parse: `(() => {
      if (document.querySelector('#b_captcha, .captcha, #turnstile-widget')) return { challenge: true };
      const out = [];
      document.querySelectorAll('ol#b_results > li.b_algo').forEach((r) => {
        const a = r.querySelector('h2 a'); if (!a) return;
        let url = a.href;
        try {
          const u = new URL(url);
          const enc = u.hostname.endsWith('bing.com') && u.pathname.startsWith('/ck/') ? u.searchParams.get('u') : null;
          if (enc && enc.startsWith('a1')) {
            let b = enc.slice(2).replace(/-/g, '+').replace(/_/g, '/'); while (b.length % 4) b += '=';
            url = atob(b);
          }
        } catch (e) {}
        const s = r.querySelector('.b_caption p, p.b_lineclamp2, p');
        out.push({ title: a.textContent.trim(), url, snippet: s ? s.textContent.trim() : '' });
      });
      return { results: out };
    })()`,
  },
];

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const rand = (min: number, max: number) => min + Math.floor(Math.random() * (max - min));
const text = (value: unknown, limit: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);
const normUrl = (url: string) => {
  try {
    const parsed = new URL(url);
    return (parsed.hostname.replace(/^www\./, "") + parsed.pathname).replace(/\/$/, "").toLowerCase();
  } catch {
    return url;
  }
};

type ResearchWindow = InstanceType<typeof BrowserWindow>;

const queryWords = (value: string) =>
  value
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 3);

export const isRelevant = (query: string, resultText: string) => {
  const wanted = [...new Set(queryWords(query))];
  if (wanted.length === 0) return true;
  const have = new Set(queryWords(resultText));
  // Count a word as present if the result has it or a close form of it (sensor / sensors).
  const matches = wanted.filter((word) => [...have].some((other) => other.startsWith(word) || word.startsWith(other)));
  return matches.length >= Math.min(2, wanted.length);
};

let win: ResearchWindow | null = null;
let closeTimer: NodeJS.Timeout | null = null;
let lastAt = 0;
let queue: Promise<unknown> = Promise.resolve();

/** True only inside the desktop app; the browser version has no engine to search with. */
export const browserSearchAvailable = () => Boolean(process.versions.electron);

const getWindow = () => {
  if (win && !win.isDestroyed()) return win;
  win = new BrowserWindow({
    show: false,
    width: 1200,
    height: 900,
    webPreferences: {
      partition: "persist:research",
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const contents = win.webContents;
  // Look like the ordinary browser engine it is, without the app's own name tokens.
  contents.setUserAgent(contents.getUserAgent().replace(/\s(?:feasibilityai|Electron)\/\S+/gi, ""));
  contents.setAudioMuted(true);
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  contents.session.on("will-download", (event) => event.preventDefault());
  win.on("closed", () => {
    win = null;
  });
  return win;
};

const load = async (target: ResearchWindow, url: string) => {
  const timeout = sleep(15_000).then(() => {
    throw new Error("timed out");
  });
  await Promise.race([target.loadURL(url), timeout]);
  await sleep(rand(250, 500));
};

const searchOnce = async (
  query: string,
  limit: number,
  signal?: AbortSignal
): Promise<{ hits: ResearchHit[]; engines: string[]; blocked: string[] }> => {
  const wait = 1500 - (Date.now() - lastAt);
  if (wait > 0) await sleep(wait + rand(0, 600));

  const target = getWindow();
  const merged = new Map<string, { title: string; url: string; snippet: string; score: number }>();
  const engines: string[] = [];
  const blocked: string[] = [];
  for (const engine of ENGINES) {
    if (signal?.aborted) break;
    try {
      await load(target, engine.url(query));
      let parsed: Parsed = {};
      // Script-drawn pages need a moment; look a few times before giving up.
      for (let attempt = 0; attempt < 8; attempt += 1) {
        parsed = (await target.webContents.executeJavaScriptInIsolatedWorld(999, [
          { code: engine.parse },
        ])) as Parsed;
        if (parsed?.challenge || (parsed?.results?.length ?? 0) > 0 || signal?.aborted) break;
        await sleep(700);
      }
      if (parsed?.challenge) {
        blocked.push(engine.name);
        continue;
      }
      // Some engines answer automated-looking visits with unrelated pages; keep only
      // results that actually mention at least two of the words searched for.
      const rows = (Array.isArray(parsed?.results) ? parsed.results : []).filter((row) =>
        isRelevant(query, `${text(row.title, 200)} ${text(row.snippet, 320)}`)
      );
      if (rows.length === 0 && (parsed?.results?.length ?? 0) > 0) {
        blocked.push(engine.name);
        continue;
      }
      if (rows.length > 0) engines.push(engine.name);
      rows.slice(0, 12).forEach((row, index) => {
        const url = text(row.url, 600);
        if (!/^https?:\/\//i.test(url)) return;
        const key = normUrl(url);
        const existing = merged.get(key);
        if (existing) {
          existing.score += 1 / (index + 1);
          return;
        }
        merged.set(key, { title: text(row.title, 200) || url, url, snippet: text(row.snippet, 320), score: 1 / (index + 1) });
      });
    } catch {
      blocked.push(engine.name);
    }
    lastAt = Date.now();
    if (merged.size >= limit) break;
    await sleep(rand(500, 1100));
  }

  const ranked = [...merged.values()].sort((a, b) => b.score - a.score).slice(0, limit);
  return {
    hits: ranked.map((row, index) => ({
      id: crypto.createHash("sha1").update(row.url).digest("hex").slice(0, 16),
      title: row.title,
      snippet: row.snippet,
      url: row.url,
      score: Math.max(0.55, 0.95 - index * 0.05),
    })),
    engines,
    blocked,
  };
};

/** One search at a time. Closes its window after a minute of not being used. */
export const browserSearch = (
  query: string,
  options?: { limit?: number; signal?: AbortSignal }
): Promise<{ hits: ResearchHit[]; engines: string[]; blocked: string[] }> => {
  if (!browserSearchAvailable()) return Promise.reject(new Error("The research browser only works in the desktop app."));
  const run = queue.then(async () => {
    if (closeTimer) clearTimeout(closeTimer);
    try {
      return await searchOnce(query, options?.limit ?? 6, options?.signal);
    } finally {
      closeTimer = setTimeout(disposeResearchBrowser, 60_000);
    }
  });
  queue = run.catch(() => undefined);
  return run;
};

export const disposeResearchBrowser = () => {
  if (closeTimer) clearTimeout(closeTimer);
  closeTimer = null;
  if (win && !win.isDestroyed()) win.destroy();
  win = null;
};
