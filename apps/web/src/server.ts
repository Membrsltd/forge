import Fastify, { LogController, type FastifyReply, type FastifyRequest } from "fastify";
import fastifyStatic from "@fastify/static";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { mediaRoots, resolveMediaAbsPath } from "../../desktop-main/src/media-roots.js";
import { createDownloadGrants } from "./download-grants.js";
import {
  app as electronApp,
  setIpcRouteRegistrar,
  setSsePush,
} from "./shims/electron.js";

// Path to the renderer build (Vite dist)
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RENDERER_DIST = path.resolve(
  __dirname,
  "..",
  "..",
  "desktop-renderer",
  "dist"
);
const MEDIA_ROOT = path.join(electronApp.getPath("userData"), "media");
const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? "127.0.0.1";
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SESSION_COOKIE = "forge_session";
const sessionToken = crypto.randomBytes(32).toString("base64url");
const csrfToken = crypto.randomBytes(32).toString("base64url");
/**
 * Proof that a browser was opened from this process's own launch address.
 *
 * The session cookie used to be handed to anything that asked for it. That is
 * fine against a web page, which cannot read the reply cross-origin, but not
 * against another program or another account on the same machine: one request
 * yielded the cookie and request token, and with those every handler and the
 * download route, which can read the configuration file holding the API keys.
 * Binding to loopback keeps other machines out, not other processes.
 *
 * So the first session now has to present this key. It travels in the URL
 * fragment printed at startup, which browsers never send to a server and never
 * expose to other origins. FORGE_WEB_LAUNCH_KEY pins it for scripted runs.
 */
const launchKey =
  process.env.FORGE_WEB_LAUNCH_KEY?.trim() || crypto.randomBytes(24).toString("base64url");
const LAUNCH_HEADER = "x-forge-launch";
const LAUNCH_NOTICE =
  "Open Forge from the address printed when it started. That address carries a key " +
  "that proves the browser was opened from this computer's own Forge.";

/**
 * All a browser without a session is given: no app shell, no app code, no app
 * files. Opening the printed address loads this page too, as a browser never
 * sends the fragment that carries the key. Its one script trades the key in
 * the address for the session cookie, then takes the key out of the address
 * and reloads, and the reload is served the app. The key stays in the address
 * until the session is given, so a failed request can be retried by reloading.
 * It also listens for the address's fragment changing: pasting the printed
 * address into a tab already showing this page changes only the fragment,
 * which does not reload the page. Its content security policy lets that
 * script, and nothing else, run, and lets it talk only to this server.
 */
const NOTICE_SCRIPT =
  "(function(){function go(){var f=new URLSearchParams(location.hash.replace(/^#/,\"\"));var k=f.get(\"k\");if(!k)return;" +
  'fetch("/api/session",{credentials:"same-origin",cache:"no-store",headers:{"X-Forge-Launch":k}})' +
  '.then(function(s){if(!s.ok)return;f.delete("k");var r=f.toString();' +
  'history.replaceState(null,"",location.pathname+location.search+(r?"#"+r:""));location.reload();},function(){});}' +
  'if(typeof addEventListener==="function")addEventListener("hashchange",go);go();})();';
const NOTICE_PAGE =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Forge</title>' +
  '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  "<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;" +
  "padding:24px;font:16px/1.5 system-ui,sans-serif;text-align:center}main{max-width:520px}" +
  "strong{display:block;font-size:20px;margin-bottom:10px}</style></head><body>" +
  `<main role="alert"><strong>Open Forge from its own address</strong><p>${LAUNCH_NOTICE}</p></main>` +
  `<script>${NOTICE_SCRIPT}</script></body></html>`;
const NOTICE_CSP =
  `default-src 'none'; script-src 'sha256-${crypto.createHash("sha256").update(NOTICE_SCRIPT).digest("base64")}'; ` +
  "style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

if (!LOOPBACK_HOSTS.has(HOST.toLowerCase())) {
  throw new Error("Forge web must bind to a loopback host.");
}

const hostnameFromHostHeader = (value?: string) => {
  if (!value) return "";
  try {
    return new URL(`http://${value}`).hostname.toLowerCase();
  } catch {
    return "";
  }
};

const tokensMatch = (actual: string | undefined, expected: string) => {
  if (!actual) return false;
  const actualBuffer = Buffer.from(actual);
  const expectedBuffer = Buffer.from(expected);
  return (
    actualBuffer.length === expectedBuffer.length &&
    crypto.timingSafeEqual(actualBuffer, expectedBuffer)
  );
};

const hasValidSession = (request: FastifyRequest) => {
  const cookieHeader = request.headers.cookie ?? "";
  const cookie = cookieHeader
    .split(";")
    .map((entry) => entry.trim().split("="))
    .find(([name]) => name === SESSION_COOKIE)?.slice(1).join("=");
  return tokensMatch(cookie, sessionToken);
};

const isPathWithin = (root: string, candidate: string) => {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
};

const resolveContainedFile = (root: string, candidate: string) => {
  if (!isPathWithin(root, candidate) || !fs.existsSync(candidate)) {
    return null;
  }
  try {
    const realRoot = fs.realpathSync(root);
    const realCandidate = fs.realpathSync(candidate);
    if (!isPathWithin(realRoot, realCandidate) || !fs.statSync(realCandidate).isFile()) {
      return null;
    }
    return { path: realCandidate, root: realRoot };
  } catch {
    return null;
  }
};

const fastify = Fastify({
  logger: { level: "info" },
  logController: new LogController({ disableRequestLogging: true }),
  // SR-73: nothing is uploaded; the largest request is IPC JSON, whose
  // arguments are capped by ipc-validate.ts (200 000 characters for the longest
  // text). 8 MB leaves room for that and refuses anything far beyond it.
  bodyLimit: 8 * 1024 * 1024,
});

fastify.addHook("onRequest", async (request, reply) => {
  const requestHost = hostnameFromHostHeader(request.headers.host);
  if (!LOOPBACK_HOSTS.has(requestHost)) {
    return reply.code(403).send({ error: "loopback host required" });
  }

  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("Referrer-Policy", "no-referrer");
  reply.header("X-Frame-Options", "DENY");

  /**
   * Decide what a request is from the route it MATCHED, never from the raw URL.
   *
   * The router percent-decodes a path before matching, so "/%61pi/ipc/x" is
   * served by the "/api/ipc/:name" route. Testing the raw string for an "/api/"
   * prefix therefore let an encoded path reach every handler with no session,
   * no request token and no origin check. The matched pattern cannot be
   * disguised that way. A request that matched nothing has no pattern and falls
   * through to the not-found handler, which serves only the static shell.
   */
  const route = request.routeOptions?.url ?? "";
  const rawPath = request.raw.url?.split("?", 1)[0] ?? "";
  const isProtected =
    (route.startsWith("/api/") && route !== "/api/session") || route.startsWith("/media");
  // Everything else is the app itself (its shell, its code and files, and any
  // path the app's router handles): none of it without a session.
  const isAppFile = !route.startsWith("/api/") && !route.startsWith("/media");
  if (isAppFile && !hasValidSession(request)) {
    reply.header("Cache-Control", "no-store");
    reply.header("Content-Security-Policy", NOTICE_CSP);
    return reply.code(401).type("text/html; charset=utf-8").send(NOTICE_PAGE);
  }
  if (isProtected || route === "/api/session") {
    // The fixed part of a protected route, or of the session route, is never
    // legitimately encoded. Refuse rather than guess, so no later check can be
    // handed a disguised path.
    const literalPrefix = route.split(/[:*]/, 1)[0];
    if (!rawPath.startsWith(literalPrefix)) {
      return reply.code(400).send({ error: "encoded route path refused" });
    }
  }
  if (isProtected && !hasValidSession(request)) {
    return reply.code(401).send({ error: "local session required" });
  }
  if (!isProtected) return;

  const csrfHeader =
    typeof request.headers["x-forge-csrf"] === "string"
      ? request.headers["x-forge-csrf"]
      : undefined;
  if (route === "/api/ipc/:name") {
    const expectedOrigin = `http://${request.headers.host}`;
    const contentType = request.headers["content-type"]?.split(";", 1)[0].trim();
    if (
      request.headers.origin !== expectedOrigin ||
      contentType !== "application/json" ||
      !tokensMatch(csrfHeader, csrfToken)
    ) {
      return reply.code(403).send({ error: "same-origin JSON request required" });
    }
    return;
  }
  if (route === "/api/events") {
    // Browsers omit Origin on same-origin GETs (which is how EventSource
    // connects), so require Sec-Fetch-Site and only compare Origin when present.
    const eventOrigin = request.headers.origin;
    if (
      (eventOrigin !== undefined && eventOrigin !== `http://${request.headers.host}`) ||
      request.headers["sec-fetch-site"] !== "same-origin"
    ) {
      return reply.code(403).send({ error: "same-origin event stream required" });
    }
    return;
  }
  if (route.startsWith("/media")) {
    if (request.headers["sec-fetch-site"] !== "same-origin") {
      return reply.code(403).send({ error: "same-origin media request required" });
    }
    return;
  }
  if (!tokensMatch(csrfHeader, csrfToken)) {
    return reply.code(403).send({ error: "local request token required" });
  }
});

const ipcHandlers = new Map<
  string,
  (event: any, ...args: any[]) => any
>();

setIpcRouteRegistrar((name, handler) => {
  ipcHandlers.set(name, handler);
});

// SSE clients
type SseClient = { reply: FastifyReply };
const sseClients = new Set<SseClient>();

setSsePush((channel, payload) => {
  const data = JSON.stringify({ channel, payload });
  const event = `event: ipc\ndata: ${data}\n\n`;
  for (const client of sseClients) {
    try {
      (client.reply.raw as any).write(event);
    } catch {
      // ignore broken pipe — close handler removes the client
    }
  }
});

// ---------- Boot the desktop-main IPC layer ----------
const bootDesktopHandlers = async () => {
  // Dynamic imports so the electron shim's setIpcRouteRegistrar is set first
  // The browser version keeps its own profile, which moved with the package
  // rename. Carry the previous one over before anything reads configuration.
  const { migratePreviousUserData } = await import(
    "../../desktop-main/src/userdata-migration.js" as any
  );
  const carried = migratePreviousUserData(electronApp.getPath("userData"));
  if (carried.migrated) {
    fastify.log.info(
      `Carried user data over from ${carried.from} (${carried.copied.join(", ")}). ` +
        "The old directory was left in place."
    );
  }
  const { createDatabase } = await import(
    "../../desktop-main/src/db.js" as any
  );
  const { registerIpcHandlers } = await import(
    "../../desktop-main/src/ipc.js" as any
  );
  const db = createDatabase();
  registerIpcHandlers(db);
  fastify.log.info(
    `IPC handlers registered: ${ipcHandlers.size} routes loaded`
  );
};

// ---------- Routes ----------

fastify.get("/api/session", async (request, reply) => {
  // A browser that already holds the cookie may refresh its request token (a
  // page reload has no fragment left to offer). Anything else must show the
  // launch key.
  const offered = request.headers[LAUNCH_HEADER];
  const launched = tokensMatch(typeof offered === "string" ? offered : undefined, launchKey);
  if (!launched && !hasValidSession(request)) {
    reply.header("Cache-Control", "no-store");
    return reply.code(401).send({ error: LAUNCH_NOTICE });
  }
  reply.header(
    "Set-Cookie",
    `${SESSION_COOKIE}=${sessionToken}; Path=/; HttpOnly; SameSite=Strict`
  );
  reply.header("Cache-Control", "no-store");
  return { ok: true, csrfToken };
});

const fakeIpcEvent = () => ({
  sender: {
    send: (channel: string, payload: unknown) => {
      const data = JSON.stringify({ channel, payload });
      const event = `event: ipc\ndata: ${data}\n\n`;
      for (const client of sseClients) {
        try {
          (client.reply.raw as any).write(event);
        } catch {
          /* ignore */
        }
      }
    },
  },
});

/** SR-04: only files an export channel has just returned may be downloaded. */
const downloadGrants = createDownloadGrants();

const callIpcHandler = async (name: string, args: unknown[]) => {
  const handler = ipcHandlers.get(name);
  if (!handler) {
    const known = Array.from(ipcHandlers.keys()).slice(0, 10).join(", ");
    throw new Error(
      `IPC handler not found: ${name} (known: ${known}${
        ipcHandlers.size > 10 ? "..." : ""
      })`
    );
  }
  return handler(fakeIpcEvent(), ...args);
};

// Generic IPC POST endpoint: /api/ipc/:name (name url-encoded)
fastify.post<{ Params: { name: string }; Body: { args?: unknown[] } }>(
  "/api/ipc/:name",
  async (request, reply) => {
    const name = decodeURIComponent(request.params.name);
    const args = Array.isArray(request.body?.args) ? request.body!.args! : [];
    try {
      const result = await callIpcHandler(name, args);
      downloadGrants.recordExport(name, result);
      return { ok: true, result };
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown error";
      /**
       * Separate "you typed an address that is not there" from "this broke".
       *
       * Every rejection used to be logged at error level with a stack and
       * answered with a 500. Mistyping a local AI address, or probing a server
       * that is not running, is an ordinary and expected outcome that the UI
       * already explains, so it was filling the log with false alarms: four
       * 500s appeared in one pass of simply trying bad addresses. A log where
       * routine input mistakes look identical to real faults is a log nobody
       * reads. Handlers mark these by setting `expected` on the error; the
       * renderer reads the message rather than the status, so the code only
       * affects logs and monitoring.
       */
      const expected = Boolean((error as { expected?: unknown })?.expected);
      if (expected) {
        fastify.log.warn({ ipc: name, reason: message }, "IPC handler refused");
        reply.code(400);
      } else {
        fastify.log.error({ err: error, ipc: name }, "IPC handler error");
        reply.code(500);
      }
      return { ok: false, error: message };
    }
  }
);

// SSE endpoint
fastify.get("/api/events", async (request, reply) => {
  reply.raw.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  reply.raw.write("retry: 5000\n\n");
  reply.raw.write(`event: hello\ndata: {"ok":true}\n\n`);

  const client: SseClient = { reply };
  sseClients.add(client);

  const heartbeat = setInterval(() => {
    try {
      reply.raw.write(`: ping\n\n`);
    } catch {
      /* ignore */
    }
  }, 25000);

  request.raw.on("close", () => {
    clearInterval(heartbeat);
    sseClients.delete(client);
  });
});

// Health
fastify.get("/api/health", async () => ({
  ok: true,
  ipcHandlers: ipcHandlers.size,
  llmProxy: process.env.ANTHROPIC_BASE_URL ?? "http://127.0.0.1:3456",
  userData: electronApp.getPath("userData"),
  rendererDist: RENDERER_DIST,
  rendererDistExists: fs.existsSync(RENDERER_DIST),
}));

// Media (concept renders, blueprint, etc. live under userData/media)
fastify.get<{ Params: { "*": string } }>(
  "/media/*",
  async (request, reply) => {
    reply.header("Content-Security-Policy", "default-src 'none'; sandbox");
    const rel = request.params["*"];
    const fullPath = path.resolve(MEDIA_ROOT, rel);
    if (!isPathWithin(MEDIA_ROOT, fullPath)) {
      reply.code(403);
      return { error: "forbidden" };
    }
    const resolved = resolveContainedFile(MEDIA_ROOT, fullPath);
    if (!resolved) {
      reply.code(404);
      return { error: "not found" };
    }
    return reply.sendFile(path.relative(resolved.root, resolved.path), resolved.root);
  }
);

fastify.get<{ Querystring: { path?: string } }>(
  "/media-abs",
  async (request, reply) => {
    reply.header("Content-Security-Policy", "default-src 'none'; sandbox");
    const queryPath = request.query.path ?? "";
    if (!queryPath) {
      reply.code(400);
      return { error: "path query required" };
    }
    // userData/media and userData/exports (CAD exports are report media too)
    const absolute = path.resolve(queryPath);
    if (!mediaRoots(electronApp.getPath("userData")).some((root) => isPathWithin(root, absolute))) {
      reply.code(403);
      return { error: "forbidden — outside media root" };
    }
    const resolved = resolveMediaAbsPath(queryPath, electronApp.getPath("userData"));
    if (!resolved) {
      reply.code(404);
      return { error: "not found" };
    }
    return reply.sendFile(path.relative(resolved.root, resolved.path), resolved.root);
  }
);

// Download endpoint for export bundles, PDFs, zips, etc.: only a file an export
// channel has just returned (SR-04), and inside userData, temp or Downloads.
fastify.get<{ Querystring: { path?: string; name?: string } }>(
  "/api/download",
  async (request, reply) => {
    const queryPath = request.query.path ?? "";
    if (!queryPath) {
      reply.code(400);
      return { error: "path query required" };
    }
    const absolute = path.resolve(queryPath);
    const userDataRoot = path.resolve(electronApp.getPath("userData"));
    const tmpRoot = path.resolve(electronApp.getPath("temp"));
    const downloadsRoot = path.resolve(electronApp.getPath("downloads"));
    const allowedRoots = [userDataRoot, tmpRoot, downloadsRoot];
    const lexicalRoot = allowedRoots.find((root) => isPathWithin(root, absolute));
    if (!lexicalRoot) {
      reply.code(403);
      return { error: "forbidden — outside allowed roots" };
    }
    const resolved = resolveContainedFile(lexicalRoot, absolute);
    if (!resolved) {
      reply.code(404);
      return { error: "not found" };
    }
    // SR-04: only a file the app has just exported, compared by real path, so a
    // link in exports/ to config.json is the link's target and is refused.
    if (!downloadGrants.isGranted(resolved.path)) {
      reply.code(403);
      return { error: "forbidden — only files this session exported can be downloaded" };
    }
    const filename = request.query.name ?? path.basename(resolved.path);
    reply.header(
      "Content-Disposition",
      `attachment; filename="${filename.replace(/"/g, "")}"`
    );
    return reply.send(fs.createReadStream(resolved.path));
  }
);

// ---------- Static (renderer SPA) ----------

if (fs.existsSync(RENDERER_DIST)) {
  await fastify.register(fastifyStatic, {
    root: RENDERER_DIST,
    prefix: "/",
    decorateReply: true,
  });
  // SPA fallback
  fastify.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
    let decoded = request.url;
    try {
      decoded = decodeURIComponent(request.url);
    } catch {
      reply.code(400);
      return reply.send({ error: "malformed path" });
    }
    if (decoded.startsWith("/api") || decoded.startsWith("/media")) {
      reply.code(404);
      return reply.send({ error: "not found" });
    }
    return reply.sendFile("index.html");
  });
} else {
  fastify.log.warn(
    `Renderer dist not found at ${RENDERER_DIST}. Run: npm --workspace apps/desktop-renderer run build`
  );
  fastify.get("/", async () => ({
    ok: false,
    message: "Renderer not built. Run: npm --workspace apps/desktop-renderer run build",
  }));
}

// ---------- Boot ----------
const main = async () => {
  await bootDesktopHandlers();
  await fastify.listen({ port: PORT, host: HOST });
  fastify.log.info(`Forge web running  ·  ipcHandlers=${ipcHandlers.size}`);
  // Written straight to the terminal, not through the logger: this address
  // carries the launch key, and a log line is the kind of thing that gets
  // pasted into a bug report.
  const shownHost = HOST.includes(":") && !HOST.startsWith("[") ? `[${HOST}]` : HOST;
  process.stdout.write(`\n  Open Forge:  http://${shownHost}:${PORT}/#k=${launchKey}\n\n`);
};

main().catch((error) => {
  fastify.log.error({ err: error }, "Failed to start server");
  process.exit(1);
});
