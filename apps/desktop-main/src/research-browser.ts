// The built-in research browser: web search and page reading with no account or key.
//
// The app drives a real browser engine the way a person would: it opens a
// search engine's results page, reads the results, then opens the most
// promising pages and reads those too.
//
//  - In the desktop app it uses a hidden window of the app's own engine.
//  - In the browser version it drives a copy of Chrome, Edge or Chromium that
//    is already installed, without showing a window.
//
// Either way the browser has its own separate profile, cannot download files,
// open pop-ups or use any device permission, and runs one request at a time
// with pauses, like a person. The idea comes from the Lily Browser project.

import { BrowserWindow, app } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { ResearchHit } from "./research.js";
import { lilyAvailable, lilyReadPage, lilySearch } from "./research-lily.js";
import { extractPageText, looksLikeChallenge, normUrl, parseSearchHtml, type ParsedResult } from "./research-parse.js";

type LoadOptions = { ready?: (html: string) => boolean; settleMs?: number; signal?: AbortSignal };
type PageLoader = {
  kind: "desktop" | "chrome";
  html: (url: string, options?: LoadOptions) => Promise<string>;
  dispose: () => void;
  /** Desktop only: put the window on screen so a person can pass a "prove you are human" check. */
  show?: (url: string) => Promise<void>;
  busyOnScreen?: () => boolean;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const rand = (min: number, max: number) => min + Math.floor(Math.random() * (max - min));

// Search engines tried in order until enough relevant results are found.
// `strict` engines are known to answer automated-looking visits with unrelated
// pages, so their results must match more of the words searched for.
const ENGINES: { name: string; url: (q: string) => string; strict?: boolean }[] = [
  { name: "DuckDuckGo", url: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}&ia=web` },
  { name: "DuckDuckGo (simple page)", url: (q) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}` },
  { name: "Qwant", url: (q) => `https://www.qwant.com/?q=${encodeURIComponent(q)}&t=web` },
  { name: "Brave Search", url: (q) => `https://search.brave.com/search?q=${encodeURIComponent(q)}` },
  { name: "Mojeek", url: (q) => `https://www.mojeek.com/search?q=${encodeURIComponent(q)}` },
  { name: "Bing", url: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}`, strict: true },
];

const isPublicWebAddress = (raw: string) => {
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase();
    // Never let a search result steer the browser at this computer or the local network.
    return !(
      host === "localhost" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) ||
      host.startsWith("[")
    );
  } catch {
    return false;
  }
};

// ---------------------------------------------------------------- desktop app

type ResearchWindow = InstanceType<typeof BrowserWindow>;

const createDesktopLoader = (): PageLoader => {
  let win: ResearchWindow | null = null;
  const getWindow = () => {
    if (win && !win.isDestroyed()) return win;
    win = new BrowserWindow({
      show: false,
      width: 1100,
      height: 800,
      title: "FeasibilityAI research browser — the AI is researching your idea",
      webPreferences: { partition: "persist:research", sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    const contents = win.webContents;
    // Look like the ordinary browser engine it is, without the app's own name tokens.
    contents.setUserAgent(contents.getUserAgent().replace(/\s(?:feasibilityai|Electron)\/\S+/gi, ""));
    contents.setAudioMuted(true);
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    contents.session.on("will-download", (event) => event.preventDefault());
    contents.on("will-navigate", (event, url) => {
      if (!isPublicWebAddress(url)) event.preventDefault();
    });
    win.on("closed", () => {
      win = null;
    });
    // A headed browser: the person can watch what the AI looks at. It never takes focus.
    if (headed) win.showInactive();
    return win;
  };
  return {
    kind: "desktop",
    html: async (url, options) => {
      const target = getWindow();
      await Promise.race([
        target.loadURL(url).catch(() => undefined),
        sleep(15_000),
      ]);
      await sleep(options?.settleMs ?? 400);
      let html = "";
      for (let attempt = 0; attempt < 9; attempt += 1) {
        html = String(
          await target.webContents.executeJavaScriptInIsolatedWorld(999, [
            { code: "document.documentElement ? document.documentElement.outerHTML : ''" },
          ])
        );
        if (!options?.ready || options.ready(html) || options.signal?.aborted) break;
        await sleep(700);
      }
      return html;
    },
    show: async (url) => {
      const target = getWindow();
      target.show();
      await target.loadURL(url).catch(() => undefined);
    },
    busyOnScreen: () => Boolean(win && !win.isDestroyed() && win.isVisible()),
    dispose: () => {
      if (win && !win.isDestroyed()) win.destroy();
      win = null;
    },
  };
};

// ------------------------------------------------- installed Chrome (no window)

export const findInstalledBrowser = (env: NodeJS.ProcessEnv = process.env): string | null => {
  const candidates: string[] = [];
  if (env.FEASIBILITY_BROWSER) candidates.push(env.FEASIBILITY_BROWSER);
  if (process.platform === "win32") {
    for (const root of [env["PROGRAMFILES"], env["PROGRAMFILES(X86)"], env["LOCALAPPDATA"]]) {
      if (!root) continue;
      candidates.push(
        path.join(root, "Google", "Chrome", "Application", "chrome.exe"),
        path.join(root, "Microsoft", "Edge", "Application", "msedge.exe"),
        path.join(root, "Chromium", "Application", "chrome.exe")
      );
    }
  } else if (process.platform === "darwin") {
    candidates.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      "/Applications/Chromium.app/Contents/MacOS/Chromium"
    );
  } else {
    for (const dir of (env.PATH ?? "").split(":").concat(["/usr/bin", "/usr/local/bin", "/snap/bin"])) {
      for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge"]) {
        if (dir) candidates.push(path.join(dir, name));
      }
    }
  }
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
};

const createChromeLoader = (executable: string): PageLoader => {
  let child: ChildProcess | null = null;
  let nextId = 1;
  let buffer = "";
  let session: string | null = null;
  const waiting = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();

  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<any> =>
    new Promise((resolve, reject) => {
      const pipe = child?.stdio[3] as NodeJS.WritableStream | undefined;
      if (!child || child.exitCode !== null || !pipe) return reject(new Error("browser is not running"));
      const id = nextId++;
      waiting.set(id, { resolve, reject });
      setTimeout(() => {
        if (waiting.delete(id)) reject(new Error("browser did not answer"));
      }, 20_000);
      pipe.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });

  const start = async () => {
    if (child && child.exitCode === null && session) return;
    const profile = path.join(app.getPath("userData"), "research-browser");
    fs.mkdirSync(profile, { recursive: true });
    child = spawn(
      executable,
      [
        "--headless=new",
        "--remote-debugging-pipe",
        `--user-data-dir=${profile}`,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-gpu",
        "--mute-audio",
        "--disable-extensions",
        "--window-size=1200,900",
      ],
      { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"], windowsHide: true }
    );
    buffer = "";
    session = null;
    const reader = child.stdio[4] as NodeJS.ReadableStream;
    reader.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let end: number;
      while ((end = buffer.indexOf("\0")) !== -1) {
        const raw = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        try {
          const message = JSON.parse(raw);
          const pending = message.id ? waiting.get(message.id) : undefined;
          if (!pending) continue;
          waiting.delete(message.id);
          if (message.error) pending.reject(new Error(String(message.error.message ?? "browser error")));
          else pending.resolve(message.result);
        } catch {
          // Not a complete message; ignore.
        }
      }
    });
    const stopped = () => {
      for (const pending of waiting.values()) pending.reject(new Error("browser closed"));
      waiting.clear();
      child = null;
      session = null;
    };
    child.on("exit", stopped);
    child.on("error", stopped);

    const version = await send("Browser.getVersion");
    await send("Browser.setDownloadBehavior", { behavior: "deny" }).catch(() => undefined);
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const attached = await send("Target.attachToTarget", { targetId, flatten: true });
    session = attached.sessionId;
    await send("Page.enable", {}, session!);
    await send(
      "Network.setUserAgentOverride",
      { userAgent: String(version.userAgent ?? "").replace("HeadlessChrome", "Chrome") },
      session!
    );
  };

  return {
    kind: "chrome",
    html: async (url, options) => {
      await start();
      await send("Page.navigate", { url }, session!);
      await sleep(900 + (options?.settleMs ?? 400));
      let html = "";
      for (let attempt = 0; attempt < 9; attempt += 1) {
        const result = await send(
          "Runtime.evaluate",
          { expression: "document.documentElement ? document.documentElement.outerHTML : ''", returnByValue: true },
          session!
        ).catch(() => null);
        html = String(result?.result?.value ?? "");
        if (!options?.ready || options.ready(html) || options.signal?.aborted) break;
        await sleep(700);
      }
      return html;
    },
    dispose: () => {
      if (child && child.exitCode === null) child.kill();
      child = null;
      session = null;
    },
  };
};

// ------------------------------------------------------------------- shared

let headed = true;

/** Whether the desktop research browser shows its window while it works (on unless switched off). */
export const setResearchBrowserHeaded = (value: boolean) => {
  headed = value;
};

/** Which browser did the last piece of research: "lily", "desktop" or "chrome". */
let lastUsed: "lily" | "desktop" | "chrome" | null = null;
export const lastResearchBrowser = () => lastUsed;

let loader: PageLoader | null = null;
let closeTimer: NodeJS.Timeout | null = null;
let lastAt = 0;
let queue: Promise<unknown> = Promise.resolve();

const getLoader = (): PageLoader | null => {
  if (loader) return loader;
  if (process.versions.electron) {
    loader = createDesktopLoader();
  } else {
    const executable = findInstalledBrowser();
    loader = executable ? createChromeLoader(executable) : null;
  }
  return loader;
};

/** "desktop", "chrome" (an installed browser will be used) or null (nothing to search with). */
export const researchBrowserKind = (): "desktop" | "chrome" | null =>
  process.versions.electron ? "desktop" : findInstalledBrowser() ? "chrome" : null;

export const browserSearchAvailable = () => researchBrowserKind() !== null;

/** What research will use right now, checking for Lily Browser first. */
export const currentResearchBrowser = async (): Promise<"lily" | "desktop" | "chrome" | null> =>
  (await lilyAvailable()) ? "lily" : researchBrowserKind();

const serial = <T>(task: (active: PageLoader) => Promise<T>): Promise<T> => {
  const run = queue.then(async () => {
    const active = getLoader();
    if (!active) throw new Error("No browser is available for research.");
    if (closeTimer) clearTimeout(closeTimer);
    try {
      return await task(active);
    } finally {
      closeTimer = setTimeout(() => {
        // Leave it alone while a person is looking at it.
        if (!loader?.busyOnScreen?.()) disposeResearchBrowser();
      }, 60_000);
    }
  });
  queue = run.catch(() => undefined);
  return run;
};

export const browserSearch = (
  query: string,
  options?: { limit?: number; signal?: AbortSignal }
): Promise<{ hits: ResearchHit[]; engines: string[]; blocked: string[] }> =>
  viaLily(
    () => lilySearch(query, options?.limit ?? 6),
    (found) => found.hits.length > 0,
    () => builtInSearch(query, options)
  );

const viaLily = async <T>(lily: () => Promise<T>, good: (value: T) => boolean, fallback: () => Promise<T>): Promise<T> => {
  // Prefer Lily Browser when it is running; fall back to the built-in browser if it is not, or finds nothing.
  if (await lilyAvailable()) {
    try {
      const value = await lily();
      if (good(value)) {
        lastUsed = "lily";
        return value;
      }
    } catch {
      // Fall through to the built-in browser.
    }
  }
  return fallback();
};

const builtInSearch = (
  query: string,
  options?: { limit?: number; signal?: AbortSignal }
): Promise<{ hits: ResearchHit[]; engines: string[]; blocked: string[] }> =>
  serial(async (active) => {
    lastUsed = active.kind;
    const limit = options?.limit ?? 6;
    const wait = 1500 - (Date.now() - lastAt);
    if (wait > 0) await sleep(wait + rand(0, 600));

    const merged = new Map<string, ParsedResult & { score: number }>();
    const engines: string[] = [];
    const blocked: string[] = [];
    for (const engine of ENGINES) {
      if (options?.signal?.aborted) break;
      try {
        const html = await active.html(engine.url(query), {
          signal: options?.signal,
          ready: (page) => looksLikeChallenge(page) || parseSearchHtml(page, query).results.length > 0,
        });
        const parsed = parseSearchHtml(html, query, 10, engine.strict ? 3 : 2);
        if (parsed.results.length === 0) {
          blocked.push(engine.name);
        } else {
          engines.push(engine.name);
          parsed.results.forEach((row, index) => {
            if (!isPublicWebAddress(row.url)) return;
            const key = normUrl(row.url);
            const existing = merged.get(key);
            if (existing) existing.score += 1 / (index + 1);
            else merged.set(key, { ...row, score: 1 / (index + 1) });
          });
        }
      } catch {
        blocked.push(engine.name);
      }
      lastAt = Date.now();
      if (merged.size >= Math.min(limit, 4)) break;
      await sleep(rand(500, 1100));
    }

    const ranked = [...merged.values()].sort((a, b) => b.score - a.score).slice(0, limit);
    return {
      hits: ranked.map((row, index) => ({
        id: crypto.createHash("sha1").update(row.url).digest("hex").slice(0, 16),
        title: row.title,
        snippet: row.snippet,
        url: row.url,
        score: Math.max(55, 95 - index * 5),
      })),
      engines,
      blocked,
    };
  });

/** Opens a page and returns its readable text ("" if it cannot be read). */
export const browserReadPage = (url: string, options?: { maxChars?: number; signal?: AbortSignal }): Promise<string> =>
  viaLily(
    () => (isPublicWebAddress(url) ? lilyReadPage(url, options?.maxChars ?? 900) : Promise.resolve("")),
    (text) => text.length >= 120,
    () => builtInReadPage(url, options)
  );

const builtInReadPage = (url: string, options?: { maxChars?: number; signal?: AbortSignal }): Promise<string> =>
  serial(async (active) => {
    if (!isPublicWebAddress(url) || /\.(pdf|zip|docx?|xlsx?|pptx?|exe|dmg)(\?|$)/i.test(url)) return "";
    await sleep(rand(300, 700));
    try {
      const html = await active.html(url, { settleMs: 1200, signal: options?.signal });
      if (looksLikeChallenge(html) && extractPageText(html, 400).length < 200) return "";
      return extractPageText(html, options?.maxChars ?? 900);
    } catch {
      return "";
    }
  });

/** Desktop app: show the research browser so a person can pass a "prove you are human" check once. */
export const showResearchBrowser = async (): Promise<boolean> => {
  const active = getLoader();
  if (!active?.show) return false;
  if (closeTimer) clearTimeout(closeTimer);
  await active.show("https://duckduckgo.com/?q=bicycle+tyre+pressure+sensor&ia=web");
  return true;
};

export const disposeResearchBrowser = () => {
  if (closeTimer) clearTimeout(closeTimer);
  closeTimer = null;
  loader?.dispose();
  loader = null;
};
