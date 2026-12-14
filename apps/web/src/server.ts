import Fastify, { LogController, type FastifyReply, type FastifyRequest } from "fastify";
import fastifyStatic from "@fastify/static";
import path from "node:path";
import fs from "node:fs";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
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
const SESSION_COOKIE = "feasibility_session";
const sessionToken = crypto.randomBytes(32).toString("base64url");
const csrfToken = crypto.randomBytes(32).toString("base64url");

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
  bodyLimit: 50 * 1024 * 1024, // 50 MB for media uploads
});

fastify.addHook("onRequest", async (request, reply) => {
  const requestHost = hostnameFromHostHeader(request.headers.host);
  if (!LOOPBACK_HOSTS.has(requestHost)) {
    return reply.code(403).send({ error: "loopback host required" });
  }

  reply.header("X-Content-Type-Options", "nosniff");
  reply.header("Referrer-Policy", "no-referrer");
  reply.header("X-Frame-Options", "DENY");

  const requestPath = request.raw.url?.split("?", 1)[0] ?? "";
  const isProtected =
    (requestPath.startsWith("/api/") && requestPath !== "/api/session") ||
    requestPath.startsWith("/media");
  if (isProtected && !hasValidSession(request)) {
    return reply.code(401).send({ error: "local session required" });
  }
  if (!isProtected) return;

  const csrfHeader =
    typeof request.headers["x-feasibility-csrf"] === "string"
      ? request.headers["x-feasibility-csrf"]
      : undefined;
  if (requestPath.startsWith("/api/ipc/")) {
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
  if (requestPath === "/api/events") {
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
  if (requestPath.startsWith("/media")) {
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

fastify.get("/api/session", async (_request, reply) => {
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
    const absolute = path.resolve(queryPath);
    const mediaRoot = path.resolve(MEDIA_ROOT);
    if (!isPathWithin(mediaRoot, absolute)) {
      reply.code(403);
      return { error: "forbidden — outside media root" };
    }
    const resolved = resolveContainedFile(mediaRoot, absolute);
    if (!resolved) {
      reply.code(404);
      return { error: "not found" };
    }
    return reply.sendFile(path.relative(resolved.root, resolved.path), resolved.root);
  }
);

// Download endpoint for export bundles, PDFs, zips, etc.
// Constrained to userData root and tmpdir for safety.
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
    if (request.url.startsWith("/api") || request.url.startsWith("/media")) {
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
  fastify.log.info(
    `Forge web running at http://${HOST}:${PORT}  ·  ipcHandlers=${ipcHandlers.size}`
  );
};

main().catch((error) => {
  fastify.log.error({ err: error }, "Failed to start server");
  process.exit(1);
});
