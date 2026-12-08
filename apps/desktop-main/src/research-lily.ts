// Lily Browser: a headed browser built for an AI to drive, with a local API.
// When it is running on this computer the app uses it for research instead of
// its own built-in research browser, so the person can watch the AI browse in
// a real window and take over a tab if they want.
//
// The API is on 127.0.0.1 only and needs the key Lily Browser writes to
// data/browser/api_key.txt. The key is read when needed and never stored.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import type { ResearchHit } from "./research.js";
import { isRelevant, normUrl } from "./research-parse.js";

const DEFAULT_URL = "http://127.0.0.1:8096";
const WINDOWS_CURL = "/mnt/c/Windows/System32/curl.exe";

const baseUrl = (env: NodeJS.ProcessEnv = process.env) => (env.LILY_BROWSER_URL?.trim() || DEFAULT_URL).replace(/\/$/, "");

const isWsl = () => {
  try {
    return process.platform === "linux" && /microsoft/i.test(fs.readFileSync("/proc/version", "utf8"));
  } catch {
    return false;
  }
};

/** Looks for Lily Browser's key in the places it is normally kept. */
export const findLilyKey = (env: NodeJS.ProcessEnv = process.env): string | null => {
  if (env.LILY_BROWSER_KEY?.trim()) return env.LILY_BROWSER_KEY.trim();
  const files: string[] = [];
  if (env.LILY_BROWSER_KEY_FILE) files.push(env.LILY_BROWSER_KEY_FILE);
  files.push(path.join(os.homedir(), "JARVIS-PC", "data", "browser", "api_key.txt"));
  if (isWsl()) {
    try {
      for (const user of fs.readdirSync("/mnt/c/Users")) {
        files.push(path.join("/mnt/c/Users", user, "JARVIS-PC", "data", "browser", "api_key.txt"));
      }
    } catch {
      // No Windows drive mounted.
    }
  }
  for (const file of files) {
    try {
      const key = fs.readFileSync(file, "utf8").trim();
      if (/^[A-Za-z0-9_-]{16,}$/.test(key)) return key;
    } catch {
      // Not there; try the next place.
    }
  }
  return null;
};

// Under WSL the Windows side's 127.0.0.1 is usually not reachable directly, so the
// request is handed to Windows' own curl. Everything goes in on standard input so
// the key never appears in a command line.
const viaWindowsCurl = (url: string, key: string, body: unknown | undefined, timeoutMs: number): Promise<any> =>
  new Promise((resolve, reject) => {
    const quote = (value: string) => `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
    const config = [
      `url = ${quote(url)}`,
      `header = ${quote(`Authorization: Bearer ${key}`)}`,
      "silent",
      `max-time = ${Math.ceil(timeoutMs / 1000)}`,
      ...(body === undefined
        ? []
        : [`header = "Content-Type: application/json"`, `data-binary = ${quote(JSON.stringify(body))}`]),
    ].join("\n");
    const child = spawn(WINDOWS_CURL, ["-K", "-"], { stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("error", reject);
    child.on("close", () => {
      try {
        resolve(JSON.parse(out));
      } catch {
        reject(new Error("Lily Browser did not answer."));
      }
    });
    child.stdin.end(config);
  });

let bridge: "direct" | "windows" | null = null;

const call = async (route: string, body?: unknown, timeoutMs = 60_000): Promise<any> => {
  const key = findLilyKey();
  if (!key) throw new Error("Lily Browser's key was not found.");
  const url = `${baseUrl()}${route}`;
  if (bridge !== "windows") {
    try {
      const response = await fetch(url, {
        method: body === undefined ? "GET" : "POST",
        headers: { Authorization: `Bearer ${key}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(bridge === "direct" ? timeoutMs : 2500),
      });
      const data = await response.json();
      bridge = "direct";
      return data;
    } catch (error) {
      if (bridge === "direct" || !isWsl() || !fs.existsSync(WINDOWS_CURL)) throw error;
    }
  }
  const data = await viaWindowsCurl(url, key, body, timeoutMs);
  bridge = "windows";
  return data;
};

let checkedAt = 0;
let lastOk = false;

/** True when Lily Browser is running and its key is available. Checked at most every 20 seconds. */
export const lilyAvailable = async (): Promise<boolean> => {
  if (Date.now() - checkedAt < 20_000) return lastOk;
  checkedAt = Date.now();
  try {
    if (!findLilyKey()) return (lastOk = false);
    const health = await call("/health", undefined, 4000);
    lastOk = health?.ok === true && health?.name === "lily-browser";
  } catch {
    lastOk = false;
  }
  return lastOk;
};

// The app keeps one visible tab of its own in Lily Browser and never touches the others.
let ownTab: number | null = null;

/** Shows a page in the app's own tab so the person can watch. Returns false if it could not be shown. */
const showInTab = async (url: string): Promise<boolean> => {
  const open = (body: Record<string, unknown>) => call("/open", { url, snapshot: false, ...body }, 40_000);
  try {
    let result = ownTab === null ? null : await open({ tab: ownTab });
    if (!result?.ok) result = await open({ new_tab: true });
    if (!result?.ok) return false;
    ownTab = typeof result.tab === "number" ? result.tab : null;
    return ownTab !== null;
  } catch {
    ownTab = null;
    return false;
  }
};

export const lilySearch = async (
  query: string,
  limit = 6
): Promise<{ hits: ResearchHit[]; engines: string[]; blocked: string[] }> => {
  // Put the search on screen first, then collect the results.
  await showInTab(`https://duckduckgo.com/?q=${encodeURIComponent(query)}&ia=web`);
  const data = await call("/search", { q: query, n: Math.max(limit + 4, 10) });
  const rows: any[] = Array.isArray(data?.results) ? data.results : [];
  const seen = new Set<string>();
  const hits: ResearchHit[] = [];
  for (const row of rows) {
    const url = String(row?.url ?? "");
    const title = String(row?.title ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
    const snippet = String(row?.snippet ?? "").replace(/\s+/g, " ").trim().slice(0, 320);
    if (!/^https?:\/\//i.test(url) || !title) continue;
    // Search engines sometimes answer with unrelated pages; keep only real matches.
    if (!isRelevant(query, `${title} ${snippet}`)) continue;
    const key = normUrl(url);
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push({
      id: crypto.createHash("sha1").update(url).digest("hex").slice(0, 16),
      title,
      snippet,
      url,
      score: Math.max(55, 95 - hits.length * 5),
    });
    if (hits.length >= limit) break;
  }
  const engines = (Array.isArray(data?.engines) ? data.engines : []).map((entry: unknown) => String(entry).split(":")[0]);
  const blocked = Array.isArray(data?.challenged) ? data.challenged.map(String) : [];
  return { hits, engines, blocked: hits.length === 0 ? (blocked.length ? blocked : ["Lily Browser"]) : blocked };
};

/** Reads a page in a background tab of Lily Browser and returns its article text. */
export const lilyReadPage = async (url: string, maxChars = 900): Promise<string> => {
  // Read it in the visible tab; fall back to a background read if that tab cannot be used.
  let data: any = null;
  if (await showInTab(url)) {
    data = await call("/read", { tab: ownTab, max_chars: maxChars }, 30_000).catch(() => null);
  }
  if (!data?.text) data = await call("/fetch", { url, max_chars: maxChars }, 45_000);
  if (data?.error || data?.downloaded) return "";
  return String(data?.text ?? "").replace(/\s+/g, " ").trim().slice(0, maxChars);
};
