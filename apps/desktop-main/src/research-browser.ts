// The built-in research browser: web search and page reading with no account or key.
//
// The app drives a real browser engine the way a person would: it opens a
// search engine's results page, reads the results, then opens the most
// promising pages and reads those too.
//
//  - In the desktop app it uses a window of the app's own engine, on screen
//    so the person can watch. When a site asks to check for a human, the
//    browser waits for the check to clear and, if it wants an answer, brings
//    the window forward for the person to give it (research-challenge.ts).
//  - In the browser version it drives a copy of Chrome, Edge or Chromium that
//    is already installed, without showing a window.
//
// Either way the browser has its own separate profile, cannot download files,
// open pop-ups or use any device permission, and runs one request at a time
// with pauses, like a person.

import * as electron from "electron";
import { app } from "electron";
import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import type { ResearchHit } from "./research.js";
import { extractPageText, looksLikeChallenge, normUrl, parseSearchHtml, type ParsedResult } from "./research-parse.js";
import { PERSON_WAIT_MS, SELF_CLEAR_MS, createPersonPolicy, waitForClear } from "./research-challenge.js";

type LoadOptions = { ready?: (html: string) => boolean; settleMs?: number; signal?: AbortSignal };
type PageLoader = {
  kind: "desktop" | "chrome";
  html: (url: string, options?: LoadOptions) => Promise<string>;
  dispose: () => void;
  /** The page as it stands now, without loading it again. */
  current: () => Promise<string>;
  /** Desktop only: bring the window forward and say what the person is being asked to do. */
  askPerson?: (text: string, url: string) => void;
  /** Desktop only: the person pressed "Skip this site", or closed the window. */
  skipPressed?: () => boolean;
  doneAsking?: () => void;
  /** Desktop only: say in the browser's top bar what is being done. */
  status?: (text: string, url?: string) => void;
  idle?: (text: string) => void;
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
    // "localhost." and "box.local." are the same names as without the dot.
    const host = url.hostname.toLowerCase().replace(/\.+$/, "");
    // Never let a search result steer the browser at this computer or the local network.
    // The URL parser has already turned 2130706433, 0x7f.1, 127.1 and the like into
    // dotted IPv4, so these prefixes see every spelling of an address.
    return !(
      host === "" ||
      host === "localhost" ||
      // Chromium sends every *.localhost name to this computer without asking DNS.
      host.endsWith(".localhost") ||
      // A single-label name ("nas", "intranet") is answered by a home router or a
      // company resolver, never by the public web.
      !host.includes(".") ||
      // Suffixes used only inside local networks; none is a public top-level domain.
      /\.(local|internal|home\.arpa|lan|corp|home|localdomain|intranet|private)$/.test(host) ||
      /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) ||
      // 100.64.0.0/10, carrier-grade NAT: the private side of someone else's network.
      /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
      // 192.0.0.0/24 (protocol assignments) and 198.18.0.0/15 (benchmarking networks).
      /^(192\.0\.0\.|198\.1[89]\.)/.test(host) ||
      // 224.0.0.0/4 multicast, and 240.0.0.0/4 reserved, which holds the broadcast address.
      /^(22[4-9]|2[3-5]\d)\./.test(host) ||
      host.startsWith("[")
    );
  } catch {
    return false;
  }
};

/**
 * The address a request may be sent to, or null when it must be refused.
 *
 * The name is checked first, then every IPv4 address it resolves to. The
 * caller connects to the address returned here, not to the name, so a name
 * cannot resolve to a public address for the check and a private one for the
 * connection (DNS rebinding).
 */
const publicAddressFor = async (hostname: string): Promise<string | null> => {
  const literal = hostname.replace(/^\[|\]$/g, "");
  const asUrl = net.isIPv6(literal) ? `http://[${literal}]/` : `http://${hostname}/`;
  if (!isPublicWebAddress(asUrl)) return null;
  if (net.isIP(literal)) return literal;
  try {
    const found = await dns.promises.lookup(hostname, { all: true, family: 4 });
    if (found.length === 0) return null;
    return found.every((entry) => isPublicWebAddress(`http://${entry.address}/`)) ? found[0].address : null;
  } catch {
    return null;
  }
};

/**
 * SR-16: a proxy on this computer that every request from the headless Chrome
 * goes through, whatever made it: the page, an iframe, a dedicated, shared or
 * service worker, a WebSocket, a prefetch. CDP's Fetch interception sees only
 * some of these, so this is the check that covers all of them. Requests to
 * this computer or the local network are refused.
 *
 * Chrome is started with --proxy-bypass-list=<-loopback>, so even 127.0.0.1
 * and localhost go to the proxy instead of straight to the address.
 */
const startAddressGuardProxy = async (): Promise<http.Server> => {
  const refuse = (socket: net.Socket) => {
    if (!socket.destroyed) socket.end("HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
  };
  const tunnel = async (target: URL, client: net.Socket, onOpen: (upstream: net.Socket) => void) => {
    const address = await publicAddressFor(target.hostname);
    if (!address) return refuse(client);
    const port = Number(target.port || (target.protocol === "https:" ? 443 : 80));
    const upstream = net.connect({ host: address, port }, () => {
      onOpen(upstream);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
    client.on("close", () => upstream.destroy());
  };

  const server = http.createServer((req, res) => {
    void (async () => {
      let target: URL;
      try {
        target = new URL(req.url ?? "");
      } catch {
        res.writeHead(400).end();
        return;
      }
      const address = target.protocol === "http:" ? await publicAddressFor(target.hostname) : null;
      if (!address) {
        res.writeHead(403, { connection: "close" }).end();
        return;
      }
      const headers = { ...req.headers };
      delete headers["proxy-connection"];
      delete headers["proxy-authorization"];
      const upstream = http.request(
        {
          method: req.method,
          path: `${target.pathname}${target.search}`,
          headers,
          setHost: false,
          createConnection: () => net.connect({ host: address, port: Number(target.port || 80) }),
        },
        (reply) => {
          res.writeHead(reply.statusCode ?? 502, reply.headers);
          reply.pipe(res);
        }
      );
      upstream.on("error", () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      req.pipe(upstream);
    })();
  });
  // https://, wss:// and (through an HTTP proxy) ws:// arrive as CONNECT host:port.
  server.on("connect", (req: http.IncomingMessage, client: net.Socket, head: Buffer) => {
    let target: URL;
    try {
      target = new URL(`https://${req.url ?? ""}`);
    } catch {
      return refuse(client);
    }
    void tunnel(target, client, (upstream) => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      if (head.length) upstream.write(head);
    });
  });
  // A ws:// upgrade sent to the proxy as an absolute URL.
  server.on("upgrade", (req: http.IncomingMessage, client: net.Socket, head: Buffer) => {
    let target: URL;
    try {
      target = new URL(req.url ?? "");
    } catch {
      return refuse(client);
    }
    if (target.protocol !== "http:" && target.protocol !== "ws:") return refuse(client);
    void tunnel(new URL(`http://${target.host}${target.pathname}${target.search}`), client, (upstream) => {
      const lines = [`${req.method} ${target.pathname}${target.search} HTTP/1.1`];
      for (let i = 0; i < req.rawHeaders.length; i += 2) {
        if (!/^proxy-/i.test(req.rawHeaders[i])) lines.push(`${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}`);
      }
      upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
      if (head.length) upstream.write(head);
    });
  });
  server.on("clientError", (_error, socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  return server;
};

// ---------------------------------------------------------------- desktop app

// SR-21, desktop: a page's remote ICE candidate named <uuid>.local made
// Chromium send a multicast DNS query to the LAN (224.0.0.251:5353). Turning
// this feature off stops that resolution. It has to be set before Electron is
// ready, which holds because main.ts imports this module at startup. It
// applies to the whole app; the main window uses no WebRTC.
if (process.versions.electron) {
  electron.app?.commandLine?.appendSwitch?.("disable-features", "WebRtcHideLocalIpsWithMdns");
}

// The bar across the top of the research browser: what the AI is doing and which page is open.
const BAR_HEIGHT = 56;
const BAR_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;height:100%;font:13px/1.3 system-ui,-apple-system,"Segoe UI",sans-serif;background:#11141a;color:#e8ebf0;overflow:hidden}
  .bar{display:flex;align-items:center;gap:12px;height:100%;padding:0 14px;box-sizing:border-box}
  .dot{flex:none;width:9px;height:9px;border-radius:50%;background:#2fb6a3}
  .dot.busy{animation:pulse 1s ease-in-out infinite}
  @keyframes pulse{50%{opacity:.25}}
  .text{min-width:0;flex:1}
  #status{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #url{color:#9aa3b2;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .tag{flex:none;color:#9aa3b2;font-size:12px}
  #skip{flex:none;display:none;font:inherit;font-weight:600;color:#11141a;background:#e8ebf0;border:0;border-radius:6px;padding:7px 12px;cursor:pointer}
  #skip.on{display:block}
</style></head><body><div class="bar"><span id="dot" class="dot"></span>
  <div class="text"><div id="status">Research browser ready</div><div id="url"></div></div>
  <button id="skip" type="button" onclick="location.hash='skip-'+Date.now()">Skip this site</button>
  <span class="tag">Forge research browser</span></div></body></html>`;

const createDesktopLoader = (): PageLoader => {
  // SR-16 and SR-22, desktop: the research page's whole session goes through
  // the address-guard proxy, so images, fetch(), WebSockets and workers are
  // refused private addresses as in the headless browser, and WebRTC may use
  // only proxied traffic, so it sends no UDP.
  let guardServer: http.Server | null = null;
  let guardReady: Promise<void> | null = null;
  const routeThroughGuard = (contents: any): Promise<void> => {
    if (!guardReady) {
      guardReady = (async () => {
        guardServer = await startAddressGuardProxy();
        // It must not keep the app (or a test run) alive on its own; dispose() closes it.
        guardServer.unref();
        const port = (guardServer.address() as net.AddressInfo).port;
        await contents.session.setProxy({ proxyRules: `http://127.0.0.1:${port}`, proxyBypassRules: "<-loopback>" });
      })();
    }
    return guardReady;
  };
  const closeGuard = () => {
    guardServer?.close();
    guardServer?.closeAllConnections?.();
    guardServer = null;
    guardReady = null;
  };

  // BaseWindow and WebContentsView exist only in the desktop app's engine.
  const { BaseWindow, WebContentsView } = electron as any;
  let win: any = null;
  let bar: any = null;
  let page: any = null;
  // Set when a person opened the window themselves; it is then left open.
  let pinned = false;

  const layout = () => {
    if (!win || win.isDestroyed()) return;
    const { width, height } = win.getContentBounds();
    bar?.setBounds({ x: 0, y: 0, width, height: BAR_HEIGHT });
    page?.setBounds({ x: 0, y: BAR_HEIGHT, width, height: Math.max(0, height - BAR_HEIGHT) });
  };

  // Set when the person presses "Skip this site" in the bar.
  let skipPressed = false;
  let skipOffered = false;

  const setStatus = (status: string, url = "", busy = false) => {
    if (!bar || bar.webContents.isDestroyed()) return;
    void bar.webContents
      .executeJavaScript(
        `document.getElementById('skip').className=${JSON.stringify(skipOffered ? "on" : "")};` +
        `document.getElementById('status').textContent=${JSON.stringify(status)};` +
          `document.getElementById('url').textContent=${JSON.stringify(url)};` +
          `document.getElementById('dot').className=${JSON.stringify(busy ? "dot busy" : "dot")};`
      )
      .catch(() => undefined);
  };

  const getPage = () => {
    if (win && !win.isDestroyed() && page) {
      if (headed && !win.isVisible()) win.showInactive();
      return page.webContents;
    }
    win = new BaseWindow({
      show: false,
      width: 1100,
      height: 820,
      minWidth: 520,
      minHeight: 360,
      title: "Forge research browser",
      backgroundColor: "#11141a",
    });
    // The app's own menu does not belong on this window.
    win.removeMenu?.();
    bar = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    page = new WebContentsView({
      // Its own profile: nothing is shared with the app's main window or any other browser.
      webPreferences: { partition: "persist:research", sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win.contentView.addChildView(bar);
    win.contentView.addChildView(page);
    void bar.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(BAR_HTML)}`);
    bar.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    // The bar is a sandboxed page with no bridge to the app. Its one button
    // changes the page's own #fragment, and that is all this listens for.
    bar.webContents.on("did-navigate-in-page", (_event: unknown, url: string) => {
      if (/#skip-\d+$/.test(url)) skipPressed = true;
    });

    const contents = page.webContents;
    // Look like the ordinary browser engine it is, without the app's own name tokens.
    contents.setUserAgent(contents.getUserAgent().replace(/\s(?:forge|Electron)\/\S+/gi, ""));
    contents.setAudioMuted(true);
    // SR-22: STUN/TURN only through the proxy, which means none, since it speaks HTTP.
    contents.setWebRTCIPHandlingPolicy?.("disable_non_proxied_udp");
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.session.setPermissionRequestHandler((_contents: unknown, _permission: unknown, callback: (ok: boolean) => void) =>
      callback(false)
    );
    // Checks are asked separately from requests, without a prompt; answer them no as well.
    contents.session.setPermissionCheckHandler(() => false);
    contents.session.on("will-download", (event: { preventDefault: () => void }) => event.preventDefault());
    contents.on("will-navigate", (event: { preventDefault: () => void }, url: string) => {
      if (!isPublicWebAddress(url)) event.preventDefault();
    });
    // A server redirect (a 30x Location) and a navigation inside an iframe
    // never raise will-navigate, so each gets the same check. Without them any
    // public page could steer this browser at this computer or the local
    // network, by redirecting or by embedding a frame, and what it found there
    // would be read back into the report.
    contents.on("will-redirect", (event: { url?: string; preventDefault: () => void }, url?: string) => {
      if (!isPublicWebAddress(event.url ?? url ?? "")) event.preventDefault();
    });
    contents.on("will-frame-navigate", (event: { url?: string; isMainFrame?: boolean; preventDefault: () => void }) => {
      const target = event.url ?? "";
      // Frames that fetch nothing over the network are left alone; pages build ads and widgets from them.
      if (!event.isMainFrame && /^(about|blob|data):/i.test(target)) return;
      if (!isPublicWebAddress(target)) event.preventDefault();
    });
    layout();
    win.on("resize", layout);
    win.on("closed", () => {
      win = null;
      bar = null;
      page = null;
      pinned = false;
    });
    // A headed browser: the person can watch what the AI looks at. It never takes focus.
    if (headed) win.showInactive();
    return contents;
  };

  return {
    kind: "desktop",
    status: (text, url) => {
      getPage();
      setStatus(text, url ?? "", true);
    },
    idle: (text) => setStatus(text, "", false),
    html: async (url, options) => {
      const contents = getPage();
      await routeThroughGuard(contents);
      await Promise.race([contents.loadURL(url).catch(() => undefined), sleep(15_000)]);
      await sleep(options?.settleMs ?? 400);
      let html = "";
      for (let attempt = 0; attempt < 9; attempt += 1) {
        if (contents.isDestroyed()) break;
        html = String(
          await contents.executeJavaScriptInIsolatedWorld(999, [
            { code: "document.documentElement ? document.documentElement.outerHTML : ''" },
          ])
        );
        if (!options?.ready || options.ready(html) || options.signal?.aborted) break;
        await sleep(700);
      }
      return html;
    },
    current: async () => {
      const contents = getPage();
      if (contents.isDestroyed()) return "";
      return String(
        await contents.executeJavaScriptInIsolatedWorld(999, [
          { code: "document.documentElement ? document.documentElement.outerHTML : ''" },
        ])
      );
    },
    askPerson: (text, url) => {
      getPage();
      // Forward and focused this once: the person has to see it to answer it.
      if (win.isMinimized?.()) win.restore();
      win.show();
      win.focus?.();
      skipPressed = false;
      skipOffered = true;
      setStatus(text, url, true);
    },
    skipPressed: () => skipPressed || !win || win.isDestroyed(),
    doneAsking: () => {
      skipOffered = false;
      skipPressed = false;
    },
    show: async (url) => {
      const contents = getPage();
      pinned = true;
      win.show();
      setStatus("Opened for you. Close this window when you are done.", url);
      await routeThroughGuard(contents);
      await contents.loadURL(url).catch(() => undefined);
    },
    busyOnScreen: () => Boolean(pinned && win && !win.isDestroyed() && win.isVisible()),
    dispose: () => {
      if (win && !win.isDestroyed()) win.destroy();
      win = null;
      bar = null;
      page = null;
      closeGuard();
    },
  };
};

// ------------------------------------------------- installed Chrome (no window)

export const findInstalledBrowser = (env: NodeJS.ProcessEnv = process.env): string | null => {
  const candidates: string[] = [];
  if (env.FORGE_BROWSER) candidates.push(env.FORGE_BROWSER);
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
  let proxy: http.Server | null = null;
  const closeProxy = () => {
    proxy?.close();
    proxy?.closeAllConnections?.();
    proxy = null;
  };
  const waiting = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();

  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<any> =>
    new Promise((resolve, reject) => {
      const pipe = child?.stdio[3] as NodeJS.WritableStream | undefined;
      if (!child || child.exitCode !== null || !pipe) return reject(new Error("browser is not running"));
      const id = nextId++;
      // Cleared as soon as the browser answers, so a finished command leaves nothing running.
      const timer = setTimeout(() => {
        if (waiting.delete(id)) reject(new Error("browser did not answer"));
      }, 20_000);
      waiting.set(id, { resolve, reject, timer });
      pipe.write(`${JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    });

  // SR-16: every request the page makes, not only the first address, is
  // checked. A 30x redirect, an iframe, an image or a fetch() to this computer
  // or the local network is failed before it leaves the browser. Cross-site
  // iframes run as their own targets, so each is attached as it appears,
  // held paused until its own interception is on, and only then released.
  const intercept = (sessionId: string) =>
    send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] }, sessionId);
  const onEvent = (message: { method: string; sessionId?: string; params?: any }) => {
    if (message.method === "Fetch.requestPaused" && message.sessionId) {
      const { requestId, request } = message.params ?? {};
      const url = String(request?.url ?? "");
      const allowed = /^(data|blob|about):/i.test(url) || isPublicWebAddress(url);
      void send(
        allowed ? "Fetch.continueRequest" : "Fetch.failRequest",
        allowed ? { requestId } : { requestId, errorReason: "BlockedByClient" },
        message.sessionId
      ).catch(() => undefined);
    } else if (message.method === "Target.attachedToTarget") {
      const frameSession = message.params?.sessionId as string | undefined;
      if (!frameSession) return;
      void (async () => {
        try {
          await intercept(frameSession);
          await send(
            "Target.setAutoAttach",
            { autoAttach: true, waitForDebuggerOnStart: true, flatten: true },
            frameSession
          ).catch(() => undefined);
        } finally {
          await send("Runtime.runIfWaitingForDebugger", {}, frameSession).catch(() => undefined);
        }
      })().catch(() => undefined);
    }
  };

  const start = async () => {
    if (child && child.exitCode === null && session) return;
    const profile = path.join(app.getPath("userData"), "research-browser");
    fs.mkdirSync(profile, { recursive: true });
    closeProxy();
    proxy = await startAddressGuardProxy();
    const proxyPort = (proxy.address() as net.AddressInfo).port;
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
        // SR-16: every request goes through the address guard, loopback included.
        `--proxy-server=http://127.0.0.1:${proxyPort}`,
        "--proxy-bypass-list=<-loopback>",
        // WebRTC sends STUN/TURN over UDP, which no HTTP proxy sees. This policy
        // allows it only through the proxy, so no UDP leaves at all. The
        // "--force-" spelling of the same switch is ignored by current Chrome:
        // with only that one, STUN still reached 127.0.0.1 and the LAN
        // (security-research-chrome-live.test.ts).
        "--webrtc-ip-handling-policy=disable_non_proxied_udp",
        // SR-21: a remote ICE candidate named <uuid>.local made Chrome send a
        // multicast DNS query for it to the LAN (224.0.0.251:5353), outside the
        // proxy. Turning this feature off stops that resolution. It does not
        // expose local addresses instead: with the policy above no host
        // candidates are gathered (security-research-chrome-live.test.ts).
        "--disable-features=WebRtcHideLocalIpsWithMdns",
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
          if (!message.id && message.method) {
            onEvent(message);
            continue;
          }
          const pending = message.id ? waiting.get(message.id) : undefined;
          if (!pending) continue;
          waiting.delete(message.id);
          clearTimeout(pending.timer);
          if (message.error) pending.reject(new Error(String(message.error.message ?? "browser error")));
          else pending.resolve(message.result);
        } catch {
          // Not a complete message; ignore.
        }
      }
    });
    const stopped = () => {
      for (const pending of waiting.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error("browser closed"));
      }
      waiting.clear();
      child = null;
      session = null;
      closeProxy();
    };
    child.on("exit", stopped);
    child.on("error", stopped);

    const version = await send("Browser.getVersion");
    await send("Browser.setDownloadBehavior", { behavior: "deny" }).catch(() => undefined);
    const { targetId } = await send("Target.createTarget", { url: "about:blank" });
    const attached = await send("Target.attachToTarget", { targetId, flatten: true });
    session = attached.sessionId;
    await intercept(session!);
    await send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, session!);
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
    current: async () => {
      const result = await send(
        "Runtime.evaluate",
        { expression: "document.documentElement ? document.documentElement.outerHTML : ''", returnByValue: true },
        session!
      ).catch(() => null);
      return String(result?.result?.value ?? "");
    },
    dispose: () => {
      if (child && child.exitCode === null) child.kill();
      closeProxy();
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

const person = createPersonPolicy();

/**
 * Given a page that came back as a "prove you are human" check, waits for it
 * to clear by itself and, in the desktop app, brings the window forward so the
 * person can answer it. Returns the page once the check is gone, or the page
 * it was given if it never went.
 */
const passCheck = async (
  active: PageLoader,
  url: string,
  html: string,
  stuck: (page: string) => boolean,
  options: { askPerson: boolean; signal?: AbortSignal }
): Promise<string> => {
  if (!stuck(html)) return html;
  const site = (() => {
    try {
      return new URL(url).hostname;
    } catch {
      return "this site";
    }
  })();
  active.status?.(`${site} is checking the browser. Waiting for it to finish`, url);
  const cleared = await waitForClear({ read: active.current, stuck, timeoutMs: SELF_CLEAR_MS, signal: options.signal });
  if (cleared) return cleared;
  if (!options.askPerson || !active.askPerson || options.signal?.aborted || !person.mayAsk(url)) return html;
  active.askPerson(
    `${site} wants to check you are a person. Answer it below, or press Skip this site. Skipping by itself in ${Math.round(PERSON_WAIT_MS / 1000)} seconds.`,
    url
  );
  const answered = await waitForClear({
    read: active.current,
    stuck,
    timeoutMs: PERSON_WAIT_MS,
    signal: options.signal,
    skip: active.skipPressed,
  });
  const pressedSkip = Boolean(active.skipPressed?.());
  active.doneAsking?.();
  if (answered) {
    person.answered();
    active.status?.("Thank you. Carrying on with the research", url);
    return answered;
  }
  if (pressedSkip) {
    person.skipped(url);
    active.idle?.(`Skipped ${site}, as you asked. Moving on to the next source`);
  } else {
    person.unanswered(url);
    active.idle?.(`Skipped ${site}: its check was not answered. Moving on to the next source`);
  }
  return html;
};

export const browserSearch = (
  query: string,
  options?: { limit?: number; signal?: AbortSignal }
): Promise<{ hits: ResearchHit[]; engines: string[]; blocked: string[] }> =>
  serial(async (active) => {
    const limit = options?.limit ?? 6;
    const wait = 1500 - (Date.now() - lastAt);
    if (wait > 0) await sleep(wait + rand(0, 600));

    const merged = new Map<string, ParsedResult & { score: number }>();
    const engines: string[] = [];
    const blocked: string[] = [];
    // The first engine that answered with a check. A person is asked about it
    // only if every engine came back empty: while any of them works, there is
    // nothing to interrupt anyone for.
    let challenged: (typeof ENGINES)[number] | null = null;
    for (const engine of ENGINES) {
      if (options?.signal?.aborted) break;
      try {
        active.status?.(`Searching the web for “${query}”`, engine.name);
        const html = await active.html(engine.url(query), {
          signal: options?.signal,
          ready: (page) => looksLikeChallenge(page) || parseSearchHtml(page, query).results.length > 0,
        });
        const searchStuck = (page: string) => looksLikeChallenge(page) && parseSearchHtml(page, query).results.length === 0;
        const settled = await passCheck(active, engine.url(query), html, searchStuck, { askPerson: false, signal: options?.signal });
        const parsed = parseSearchHtml(settled, query, 10, engine.strict ? 3 : 2);
        if (parsed.results.length === 0) {
          blocked.push(engine.name);
          if (!challenged && searchStuck(settled)) challenged = engine;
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

    if (merged.size === 0 && challenged && !options?.signal?.aborted) {
      const engine = challenged;
      try {
        const searchStuck = (page: string) => looksLikeChallenge(page) && parseSearchHtml(page, query).results.length === 0;
        const html = await active.html(engine.url(query), { signal: options?.signal, ready: (page) => looksLikeChallenge(page) || parseSearchHtml(page, query).results.length > 0 });
        const settled = await passCheck(active, engine.url(query), html, searchStuck, { askPerson: true, signal: options?.signal });
        const parsed = parseSearchHtml(settled, query, 10, engine.strict ? 3 : 2);
        if (parsed.results.length > 0) {
          engines.push(engine.name);
          blocked.splice(blocked.indexOf(engine.name), 1);
          parsed.results.forEach((row, index) => {
            if (!isPublicWebAddress(row.url)) return;
            const key = normUrl(row.url);
            if (!merged.has(key)) merged.set(key, { ...row, score: 1 / (index + 1) });
          });
        }
      } catch {
        // Still blocked; reported as such below.
      }
      lastAt = Date.now();
    }

    const ranked = [...merged.values()].sort((a, b) => b.score - a.score).slice(0, limit);
    active.idle?.(
      ranked.length > 0 ? `Found ${ranked.length} relevant results for “${query}”` : `Nothing relevant found for “${query}”`
    );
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
  serial(async (active) => {
    if (!isPublicWebAddress(url) || /\.(pdf|zip|docx?|xlsx?|pptx?|exe|dmg)(\?|$)/i.test(url)) return "";
    await sleep(rand(300, 700));
    try {
      active.status?.("Reading this page", url);
      const pageStuck = (page: string) => looksLikeChallenge(page) && extractPageText(page, 400).length < 200;
      const loaded = await active.html(url, { settleMs: 1200, signal: options?.signal });
      const html = await passCheck(active, url, loaded, pageStuck, { askPerson: true, signal: options?.signal });
      if (pageStuck(html)) return "";
      active.idle?.("Finished reading this page");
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
