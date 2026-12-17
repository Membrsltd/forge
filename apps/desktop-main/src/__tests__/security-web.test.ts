/**
 * The web adapter (apps/web/src/server.ts), attacked over HTTP.
 *
 * The real server is started with tsx in a throwaway HOME (so its profile is
 * new), on 127.0.0.1 and a free port, with stub programs first on PATH. Each
 * test plays a web page on another origin, a page that rebinds its DNS name to
 * 127.0.0.1, another local program without the launch key, or a script running
 * inside the app's own page (renderer XSS), which holds a valid session.
 *
 * What must hold: only a loopback Host is served (DNS rebinding); the IPC
 * bridge needs the session cookie, the request token, the page's own Origin and
 * JSON; no CORS or WebSocket access; no file outside the renderer build or the
 * media folder is served, and /api/download serves only files the app itself
 * just exported, never config.json (plaintext keys in the web build) or the
 * database; request bodies are bounded.
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const repoRoot = path.resolve(__dirname, "..", "..", "..", "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-sec-web-"));
const webHome = path.join(tmp, "home");
const userData = path.join(webHome, ".config", "@forge", "web");
const fakeBin = path.join(tmp, "bin");
const launchKey = "web-launch-key-for-security-web-test-0123456789";
const KEY = "sk-WEB-plaintext-key-0001";

let web: ChildProcess | null = null;
let webLog = "";
let port = 0;
let host = "";
let cookie = "";
let csrf = "";

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port: free } = server.address() as net.AddressInfo;
      server.close(() => resolve(free));
    });
  });

type Reply = { status: number; headers: http.IncomingHttpHeaders; body: string };

/** A raw HTTP request, so Host, Origin and Upgrade can be anything. */
const request = (
  method: string,
  rawPath: string,
  headers: Record<string, string> = {},
  body?: string | Buffer
): Promise<Reply> =>
  new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, method, path: rawPath, headers: { host, ...headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("latin1") }));
      }
    );
    req.on("upgrade", (res, socket) => {
      socket.destroy();
      resolve({ status: res.statusCode ?? 0, headers: res.headers, body: "" });
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });

/** What the app's own page sends: cookie, token, its own Origin, JSON. */
const session = () => ({ cookie, "x-forge-csrf": csrf, origin: `http://${host}`, "content-type": "application/json" });
const ipc = (channel: string, args: unknown[] = [], headers: Record<string, string> = session()) =>
  request("POST", `/api/ipc/${encodeURIComponent(channel)}`, headers, JSON.stringify({ args }));
const download = (file: string, headers: Record<string, string> = { cookie, "x-forge-csrf": csrf }) =>
  request("GET", `/api/download?path=${encodeURIComponent(file)}`, headers);

beforeAll(async () => {
  fs.mkdirSync(fakeBin, { recursive: true });
  for (const name of ["python3", "python", "openscad", "nano-banana", "uv"]) {
    fs.writeFileSync(path.join(fakeBin, name), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  }
  fs.mkdirSync(userData, { recursive: true });
  // What a person who saved a key in the web build has on disk: the shim cannot
  // encrypt, so it is stored as typed.
  fs.writeFileSync(path.join(userData, "config.json"), JSON.stringify({ openaiApiKey: KEY, useMockAgents: true }), { mode: 0o600 });
  port = await freePort();
  host = `127.0.0.1:${port}`;
  web = spawn(
    process.execPath,
    [path.join(repoRoot, "node_modules", "tsx", "dist", "cli.mjs"), "--tsconfig", "apps/web/tsconfig.json", "apps/web/src/server.ts"],
    {
      cwd: repoRoot,
      env: {
        PATH: `${fakeBin}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
        HOME: webHome,
        PORT: String(port),
        HOST: "127.0.0.1",
        FORGE_WEB_LAUNCH_KEY: launchKey,
        NANO_BANANA_BIN: path.join(fakeBin, "nano-banana"),
      },
      stdio: ["ignore", "pipe", "pipe"],
    }
  );
  web.stdout?.on("data", (chunk) => (webLog += chunk));
  web.stderr?.on("data", (chunk) => (webLog += chunk));
  const deadline = Date.now() + 45_000;
  for (;;) {
    try {
      const reply = await request("GET", "/api/session", { "x-forge-launch": launchKey });
      if (reply.status === 200) {
        cookie = String(reply.headers["set-cookie"]?.[0] ?? "").split(";")[0];
        csrf = (JSON.parse(reply.body) as { csrfToken: string }).csrfToken;
        break;
      }
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) throw new Error(`web adapter did not start:\n${webLog.slice(-2000)}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}, 60_000);

afterAll(async () => {
  if (web && web.exitCode === null) {
    const exited = new Promise((resolve) => web!.once("exit", resolve));
    web.kill("SIGTERM");
    await exited;
  }
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("binding and DNS rebinding (positive controls)", () => {
  it("refuses to start on an address other machines can reach", async () => {
    const child = spawn(
      process.execPath,
      [path.join(repoRoot, "node_modules", "tsx", "dist", "cli.mjs"), "--tsconfig", "apps/web/tsconfig.json", "apps/web/src/server.ts"],
      {
        cwd: repoRoot,
        env: { PATH: `${fakeBin}:${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: path.join(tmp, "home-bind"), HOST: "0.0.0.0", PORT: "0" },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    let output = "";
    child.stdout?.on("data", (chunk) => (output += chunk));
    child.stderr?.on("data", (chunk) => (output += chunk));
    const code = await new Promise<number | null>((resolve) => child.once("exit", resolve));
    expect(code).not.toBe(0);
    expect(output).toMatch(/must bind to a loopback host/);
  }, 60_000);

  it.each(["evil.example", `evil.example:${0}`, "127.0.0.1.evil.example", "localhost.evil.example", "0.0.0.0"])(
    "a request whose Host is %s (a rebound DNS name) is refused, even with the launch key",
    async (badHost) => {
      const reply = await request("GET", "/api/session", { host: badHost.replace(":0", `:${port}`), "x-forge-launch": launchKey });
      expect(reply.status).toBe(403);
      expect(reply.headers["set-cookie"]).toBeUndefined();
      const bridged = await ipc("config:get", [], { ...session(), host: badHost.replace(":0", `:${port}`) });
      expect(bridged.status).toBe(403);
    }
  );
});

describe("the IPC bridge needs the session, the token, the page's own Origin and JSON (positive controls)", () => {
  it("the app's own page reaches a channel", async () => {
    const reply = await ipc("config:get");
    expect(reply.status).toBe(200);
    expect(JSON.parse(reply.body).ok).toBe(true);
  });

  it.each([
    ["no cookie", () => ({ ...session(), cookie: "" }), 401],
    ["a wrong cookie", () => ({ ...session(), cookie: "forge_session=forged" }), 401],
    ["no request token", () => ({ ...session(), "x-forge-csrf": "" }), 403],
    ["a wrong request token", () => ({ ...session(), "x-forge-csrf": "forged" }), 403],
    ["a foreign Origin", () => ({ ...session(), origin: "https://evil.example" }), 403],
    ["Origin null (sandboxed frame, file:)", () => ({ ...session(), origin: "null" }), 403],
    ["another port on localhost", () => ({ ...session(), origin: "http://127.0.0.1:1" }), 403],
    ["no Origin", () => ({ ...session(), origin: "" }), 403],
    ["a form content type", () => ({ ...session(), "content-type": "text/plain" }), 403],
  ])("with %s it is refused", async (_name, headers, status) => {
    const sent = Object.fromEntries(Object.entries(headers()).filter(([, value]) => value !== ""));
    const reply = await ipc("config:get", [], sent);
    expect(reply.status).toBe(status);
    expect(reply.body).not.toContain("openaiApiKey");
  });

  it("a privileged channel without a session changes nothing and starts nothing", async () => {
    for (const [channel, args] of [
      ["config:save", [{ openaiApiKey: "attacker", useMockAgents: false }]],
      ["gpu:install", [{ packs: ["boltz"] }]],
      ["project:delete", ["x"]],
      ["research:open", ["https://evil.example"]],
    ] as const) {
      const reply = await ipc(channel, [...args], { origin: "https://evil.example", "content-type": "application/json" });
      expect({ channel, status: reply.status }).toEqual({ channel, status: 401 });
    }
    expect(JSON.parse(fs.readFileSync(path.join(userData, "config.json"), "utf8")).openaiApiKey).toBe(KEY);
  });

  it("an encoded route path cannot slip past the checks", async () => {
    const reply = await request("POST", "/%61pi/ipc/config:get", { "content-type": "application/json" }, '{"args":[]}');
    expect([400, 401, 404]).toContain(reply.status);
    expect(reply.body).not.toContain("openaiApiKey");
  });

  it("another program without the launch key gets no session", async () => {
    for (const offered of [undefined, "", "wrong-key", launchKey.slice(0, -1)]) {
      const reply = await request("GET", "/api/session", offered === undefined ? {} : { "x-forge-launch": offered });
      expect(reply.status).toBe(401);
      expect(reply.headers["set-cookie"]).toBeUndefined();
    }
  });
});

describe("no CORS and no WebSocket (positive controls)", () => {
  it("a preflight from another origin is not granted", async () => {
    const reply = await request("OPTIONS", "/api/ipc/config:get", {
      origin: "https://evil.example",
      "access-control-request-method": "POST",
      "access-control-request-headers": "x-forge-csrf,content-type",
    });
    expect(reply.headers["access-control-allow-origin"]).toBeUndefined();
    expect(reply.headers["access-control-allow-credentials"]).toBeUndefined();
  });

  it("responses carry no Access-Control-Allow-Origin, even to the app's own page", async () => {
    const reply = await ipc("config:get", [], { ...session(), origin: `http://${host}` });
    expect(reply.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it.each(["/api/events", "/api/ipc/config:get", "/"])("a WebSocket upgrade to %s from another origin is not accepted", async (target) => {
    const reply = await request("GET", target, {
      origin: "https://evil.example",
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-version": "13",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      cookie,
    });
    expect(reply.status).not.toBe(101);
  });

  it("the event stream refuses another origin", async () => {
    const reply = await request("GET", "/api/events", { cookie, origin: "https://evil.example", "sec-fetch-site": "cross-site" });
    expect(reply.status).toBe(403);
  });
});

describe("static files and media: no path out (positive controls)", () => {
  it.each([
    "/../../package.json",
    "/%2e%2e/%2e%2e/package.json",
    "/..%2f..%2f..%2f..%2fpackage.json",
    "/assets/..%2f..%2f..%2f..%2f..%2fpackage.json",
    "/%2e%2e%2f%2e%2e%2f%2e%2e%2f%2e%2e%2fapps/web/src/server.ts",
  ])("GET %s serves no file from outside the renderer build", async (target) => {
    const reply = await request("GET", target, { cookie });
    expect(reply.body).not.toMatch(/"name": "forge"|fastify\.addHook/);
  });

  it.each(["/media/../config.json", "/media/..%2fconfig.json", "/media/%2e%2e/config.json", "/media/..%2f..%2f..%2f..%2fetc/passwd"])(
    "GET %s with a session serves neither config.json nor a system file",
    async (target) => {
      const reply = await request("GET", target, { cookie, "sec-fetch-site": "same-origin" });
      expect(reply.status).not.toBe(200);
      expect(reply.body).not.toContain(KEY);
    }
  );

  it("/media-abs refuses config.json", async () => {
    const reply = await request("GET", `/media-abs?path=${encodeURIComponent(path.join(userData, "config.json"))}`, {
      cookie,
      "sec-fetch-site": "same-origin",
    });
    expect(reply.status).toBe(403);
    expect(reply.body).not.toContain(KEY);
  });
});

describe("/api/download serves only what the app just exported (SR-04)", () => {
  it.each([
    ["config.json, with the plaintext key", () => path.join(userData, "config.json")],
    ["the database", () => path.join(userData, "forge.db")],
    ["any file in the temp folder", () => {
      const file = path.join(os.tmpdir(), `not-forge-${process.pid}-${Date.now()}.txt`);
      fs.writeFileSync(file, "PRIVATE-TMP");
      return file;
    }],
    ["any file in Downloads", () => {
      const file = path.join(webHome, "Downloads", "bank-statement.txt");
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, "PRIVATE-DOWNLOADS");
      return file;
    }],
    ["a link in exports/ pointing at config.json", () => {
      const link = path.join(userData, "exports", "looks-like-a-bundle.zip");
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.rmSync(link, { force: true });
      fs.symlinkSync(path.join(userData, "config.json"), link);
      return link;
    }],
  ])("a session (renderer XSS) cannot download %s", async (_name, file) => {
    const target = file();
    const reply = await download(target);
    expect(reply.status).toBe(403);
    expect(reply.body).not.toMatch(new RegExp(`${KEY}|PRIVATE-|SQLite format`));
  });

  it("a bundle the app just exported is still downloaded", async () => {
    const project = JSON.parse((await ipc("project:create", ["Web export"])).body).result as { id: string };
    // A finished report, as an analysis leaves it, written straight into the database.
    const Database = require("better-sqlite3");
    const db = new Database(path.join(userData, "forge.db"));
    const jobId = `job-${Date.now()}`;
    db.prepare(
      "INSERT INTO analysis_jobs (id, project_id, status, started_at, ended_at, logs_json, stages_json) VALUES (?, ?, 'completed', ?, ?, '[]', '{}')"
    ).run(jobId, project.id, new Date().toISOString(), new Date().toISOString());
    db.prepare("INSERT INTO analysis_reports (id, project_id, job_id, data_json, created_at) VALUES (?, ?, ?, ?, ?)").run(
      `report-${jobId}`,
      project.id,
      jobId,
      JSON.stringify({ reportVersion: 1, generatedAt: new Date().toISOString(), summary: "Exported in the web build" }),
      new Date().toISOString()
    );
    db.close();
    const exported = JSON.parse((await ipc("report:export-bundle", [{ projectId: project.id, jobId, format: "zip", includePdf: false }])).body);
    expect(exported.ok).toBe(true);
    const reply = await download(exported.result.bundlePath);
    expect(reply.status).toBe(200);
    expect(reply.body.startsWith("PK")).toBe(true);
    expect(reply.body).toContain("Exported in the web build");
    // The token is still needed for it.
    expect((await download(exported.result.bundlePath, { cookie })).status).toBe(403);
    expect((await download(exported.result.bundlePath, { "x-forge-csrf": csrf })).status).toBe(401);
  }, 30_000);
});

describe("request bodies are bounded (SR-73)", () => {
  it("a 9 MB request to the IPC bridge is refused before any handler sees it", async () => {
    const big = JSON.stringify({ args: ["x".repeat(9 * 1024 * 1024)] });
    const reply = await request("POST", "/api/ipc/project:create", session(), big);
    expect(reply.status).toBe(413);
  }, 30_000);

  it("a request without a session is refused before its body is read (positive control)", async () => {
    const reply = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        { host: "127.0.0.1", port, method: "POST", path: "/api/ipc/config:save", headers: { host, "content-type": "application/json", "content-length": String(60 * 1024 * 1024) } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
          req.destroy();
        }
      );
      req.on("error", reject);
      req.write("{");
    });
    expect(reply).toBe(401);
  });
});
