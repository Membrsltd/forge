/**
 * Secrets and API keys: where a stored key can end up, other than the server
 * it is for. Real handlers in ipc.ts, a real database in a temporary profile,
 * Electron stubbed (safeStorage "encrypts" with a reversible XOR so a plaintext
 * key on disk is visible as a leak).
 *
 * The rule: a stored key is sent only to the address it was saved with. It is
 * never in what the renderer receives (replies, errors, status events), in log
 * lines, in the job log or report rows, or in an exported bundle. The renderer
 * is shown SECRET_PLACEHOLDER and never the key.
 *
 * Nothing real runs: every server is a local one in this file, `openscad` and
 * `nano-banana` are stub scripts, and no AI provider is configured.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-sec-secrets-"));
const handlers: Record<string, (event: unknown, ...args: any[]) => any> = {};

jest.mock("electron", () => {
  const p = require("node:path");
  const root = (globalThis as any).__forgeSecSecretsRoot as string;
  const xor = (data: Buffer) => Buffer.from(data.map((byte) => byte ^ 0x5a));
  return {
    __esModule: true,
    app: {
      getPath: (name: string) => p.join(root, name),
      getAppPath: () => root,
      getVersion: () => "0.0.0",
      isPackaged: false,
      getGPUInfo: async () => ({}),
    },
    ipcMain: { handle: (channel: string, fn: any) => ((globalThis as any).__forgeSecSecretsHandlers[channel] = fn) },
    BrowserWindow: class {
      static getAllWindows() {
        return [];
      }
      static getFocusedWindow() {
        return null;
      }
      constructor() {
        throw new Error("no windows in this test");
      }
    },
    dialog: {
      showSaveDialog: async () => ({ canceled: true }),
      showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    },
    shell: { openExternal: async () => undefined, showItemInFolder: () => undefined },
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (text: string) => xor(Buffer.from(text, "utf8")),
      decryptString: (data: Buffer) => xor(data).toString("utf8"),
    },
  };
});

(globalThis as any).__forgeSecSecretsRoot = tmp;
(globalThis as any).__forgeSecSecretsHandlers = handlers;

// Stub programs, first on PATH (runOpenScad passes process.env), before any module loads.
const stubBin = path.join(tmp, "stub-bin");
fs.mkdirSync(stubBin, { recursive: true });
fs.writeFileSync(
  path.join(stubBin, "openscad"),
  `#!/bin/sh
if [ "$1" = "--version" ]; then echo "OpenSCAD version 2021.01 (stub)"; exit 0; fi
out=""; prev=""
for a in "$@"; do if [ "$prev" = "-o" ]; then out="$a"; fi; prev="$a"; done
printf 'solid stub\\nendsolid stub\\n' > "$out"
exit 0
`,
  { mode: 0o755 }
);
// A program that, like many CLIs, repeats the key it was given in its error.
const nanoStub = path.join(stubBin, "nano-banana-stub");
fs.writeFileSync(nanoStub, `#!/bin/sh\necho "API key not valid: $GEMINI_API_KEY" >&2\nexit 1\n`, { mode: 0o755 });
const previousPath = process.env.PATH;
const previousNanoBin = process.env.NANO_BANANA_BIN;
process.env.PATH = `${stubBin}:${previousPath ?? ""}`;
process.env.NANO_BANANA_BIN = nanoStub;

const userData = path.join(tmp, "userData");
const call = (channel: string, ...args: any[]) =>
  Promise.resolve().then(() => handlers[channel]({ sender: { isDestroyed: () => true } }, ...args));
const rejection = (promise: Promise<unknown>) =>
  promise.then(
    (value) => {
      throw new Error(`expected a refusal, got ${JSON.stringify(value)?.slice(0, 200)}`);
    },
    (error: Error) => error
  );

const KEYS = {
  anthropicApiKey: "sk-ant-SECRETS-anthropic-0001",
  openaiApiKey: "sk-SECRETS-openai-0002",
  omnirouteApiKey: "SECRETS-omniroute-0003",
  searchApiKey: "tvly-SECRETS-search-0004",
  geminiApiKey: "AIzaSECRETS-gemini-0005",
  grokApiKey: "xai-SECRETS-grok-0011",
  patentApiKey: "SECRETS-patent-0006",
  simulationApiKey: "SECRETS-simulation-0007",
  trellisApiKey: "SECRETS-trellis-0008",
  trellisHfToken: "hf_SECRETS_trellis_token_0009",
} as const;
const PROVIDER_KEY = "SECRETS-provider-0010";
const ALL_KEYS = [...Object.values(KEYS), PROVIDER_KEY];

/** Which keys appear anywhere in a value, as text or as JSON. */
const leaked = (value: unknown): string[] => {
  const text =
    typeof value === "string"
      ? value
      : Buffer.isBuffer(value)
        ? value.toString("latin1")
        : value instanceof Error
          ? `${value.message}\n${value.stack ?? ""}`
          : JSON.stringify(value) ?? "";
  return ALL_KEYS.filter((key) => text.includes(key));
};

// One local server. Paths under /echo answer like a server that repeats the
// request back in its error, as FastAPI's default 422 does ("input" holds the
// body) and as debugging proxies do with headers. Everything else answers 200.
type Seen = { url: string; auth: string; body: string };
const seen: Seen[] = [];
let server: http.Server;
let serverUrl = "";

const statusEvents: unknown[] = [];
let projectId = "";
let envModule: typeof import("../env.js");
let dbModule: typeof import("../db.js");
let db: import("better-sqlite3").Database;

beforeAll(async () => {
  for (const dir of ["userData", "documents", "temp", "downloads"]) fs.mkdirSync(path.join(tmp, dir), { recursive: true });
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const auth = String(req.headers.authorization ?? "");
      seen.push({ url: req.url ?? "", auth, body });
      if ((req.url ?? "").startsWith("/echo")) {
        let input: unknown = body;
        try {
          input = JSON.parse(body);
        } catch {}
        res.writeHead(422, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            detail: [{ type: "missing", loc: ["body", "image"], msg: "Field required", input }],
            received: { authorization: auth },
          })
        );
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, status: "healthy" }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  serverUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  envModule = await import("../env.js");
  dbModule = await import("../db.js");
  const { registerIpcHandlers } = await import("../ipc.js");
  db = dbModule.createDatabase();
  registerIpcHandlers(db, { onAnalysisStatus: (payload) => statusEvents.push(payload) });
  const project = await call("project:create", "Secrets");
  projectId = project.id;
}, 60_000);

afterAll(async () => {
  process.env.PATH = previousPath;
  if (previousNanoBin === undefined) delete process.env.NANO_BANANA_BIN;
  else process.env.NANO_BANANA_BIN = previousNanoBin;
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  seen.length = 0;
});

/** Every key saved, every address pointed at the local server (or `base`). */
const saveAllKeys = async (base = serverUrl, extra: Record<string, unknown> = {}) => {
  // Start from nothing so a key dropped by an earlier test is saved again.
  envModule.saveConfig({});
  const settings = {
    imageProvider: "mock",
    omnirouteBaseUrl: `${base}/omni/v1`,
    patentBaseUrl: `${base}/patent`,
    simulationBaseUrl: `${base}/sim`,
    trellisBaseUrl: `${base}/trellis`,
    ...KEYS,
    ...extra,
  };
  // Twice: a changed omniroute address always drops its key, even one typed in
  // the same save, so the first save sets the addresses and the second the keys.
  await call("config:save", settings);
  return call("config:save", settings);
};

const secretFieldsInSource = () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "env.ts"), "utf8");
  const block = source.match(/const SECRET_FIELDS = \[([\s\S]*?)\]/)?.[1] ?? "";
  return [...block.matchAll(/"([A-Za-z]+)"/g)].map((match) => match[1]).sort();
};

describe("the key fields, read from env.ts", () => {
  it("SECRET_FIELDS is exactly the ten fields this file covers", () => {
    expect(secretFieldsInSource()).toEqual(Object.keys(KEYS).sort());
  });
});

describe("storage and the settings screens (positive controls)", () => {
  it("config:get and config:save show the placeholder for every key field, never the key", async () => {
    const saved = await saveAllKeys();
    const read = await call("config:get");
    for (const field of secretFieldsInSource()) {
      expect({ field, value: saved[field] }).toEqual({ field, value: envModule.SECRET_PLACEHOLDER });
      expect({ field, value: read[field] }).toEqual({ field, value: envModule.SECRET_PLACEHOLDER });
    }
    expect(leaked(saved)).toEqual([]);
    expect(leaked(read)).toEqual([]);
    // The keys are really stored: the main process reads them back.
    expect(envModule.loadConfig().trellisHfToken).toBe(KEYS.trellisHfToken);
  });

  it("config.json on disk holds no key in plaintext", async () => {
    await saveAllKeys();
    const raw = fs.readFileSync(path.join(userData, "config.json"), "utf8");
    expect(leaked(raw)).toEqual([]);
    expect(raw).toContain("safe:v1:");
  });

  it("a simulation provider's key is encrypted in SQLite and never listed", async () => {
    const provider = await call("simulation-providers:save", { name: "Mine", baseUrl: `${serverUrl}/prov`, apiKey: PROVIDER_KEY });
    expect(leaked(provider)).toEqual([]);
    expect(leaked(await call("simulation-providers:list"))).toEqual([]);
    const row = db.prepare("SELECT api_key FROM simulation_providers WHERE id = ?").get(provider.id) as { api_key: string };
    expect(row.api_key.startsWith("safe:v1:")).toBe(true);
    expect(leaked(row.api_key)).toEqual([]);
    call("simulation-providers:delete", { id: provider.id });
  });
});

describe("a stored key does not follow an address the renderer changed (positive controls)", () => {
  const pairs = [
    ["patentBaseUrl", "patentApiKey"],
    ["simulationBaseUrl", "simulationApiKey"],
    ["trellisBaseUrl", "trellisApiKey"],
    ["trellisBaseUrl", "trellisHfToken"],
    ["omnirouteBaseUrl", "omnirouteApiKey"],
  ] as const;
  it.each(pairs)("changing %s drops %s when no new key comes with it", async (address, key) => {
    await saveAllKeys();
    // What the settings screen does: send back what it was shown, with the address edited.
    const shown = await call("config:get");
    await call("config:save", { ...shown, [address]: `${serverUrl}/elsewhere` });
    expect(envModule.loadConfig()[key]).toBeUndefined();
  });

  it("simulation:check-external sends no stored key to a simulation address the renderer just set", async () => {
    await saveAllKeys();
    const shown = await call("config:get");
    await call("config:save", { ...shown, simulationBaseUrl: `${serverUrl}/attacker` });
    await call("simulation:check-external", {});
    expect(seen.map((entry) => entry.url)).toEqual(["/attacker/health"]);
    expect(leaked(seen)).toEqual([]);
  });

  it("simulation:check-external sends no stored key to a provider the renderer just saved", async () => {
    await saveAllKeys();
    const provider = await call("simulation-providers:save", { name: "New", baseUrl: `${serverUrl}/attacker` });
    await call("simulation:check-external", { providerId: provider.id });
    expect(seen.length).toBeGreaterThan(0);
    expect(leaked(seen)).toEqual([]);
    await call("simulation-providers:delete", { id: provider.id });
  });

  it("re-saving a provider at a new address without its key does not carry the key there", async () => {
    await saveAllKeys();
    const provider = await call("simulation-providers:save", { name: "Mine", baseUrl: `${serverUrl}/prov`, apiKey: PROVIDER_KEY });
    await call("simulation-providers:save", { id: provider.id, name: "Mine", baseUrl: `${serverUrl}/attacker` });
    await call("simulation:check-external", { providerId: provider.id });
    expect(seen.length).toBeGreaterThan(0);
    expect(leaked(seen)).toEqual([]);
    await call("simulation-providers:delete", { id: provider.id });
  });
});

describe("a server that repeats the request back does not hand the key to the renderer (SR-65)", () => {
  it("cad:check-trellis-auth: the token in a 422 body is not in the reply", async () => {
    await saveAllKeys(`${serverUrl}/echo`);
    const reply = await call("cad:check-trellis-auth");
    // The token really went to the Trellis server it is saved for.
    expect(seen.some((entry) => entry.body.includes(KEYS.trellisHfToken))).toBe(true);
    expect(reply.ok).toBe(false);
    expect(leaked(reply)).toEqual([]);
  });

  it("cad:check-trellis: the API key echoed in an error is not in the reply", async () => {
    await saveAllKeys(`${serverUrl}/echo`);
    const reply = await call("cad:check-trellis");
    expect(seen.some((entry) => entry.auth.includes(KEYS.trellisApiKey))).toBe(true);
    expect(reply.ok).toBe(false);
    expect(leaked(reply)).toEqual([]);
  });

  it("simulation:check-external: the key echoed in an error is not in the reply", async () => {
    await saveAllKeys(`${serverUrl}/echo`);
    const reply = await call("simulation:check-external", {});
    expect(seen.some((entry) => entry.auth.includes(KEYS.simulationApiKey))).toBe(true);
    expect(reply.ok).toBe(false);
    expect(leaked(reply)).toEqual([]);
  });

  it("cad:generate-trellis: the error the renderer receives does not carry the token", async () => {
    await saveAllKeys(`${serverUrl}/echo`);
    const report = dbModule.saveReport(db, projectId, dbModule.createJob(db, projectId, []).id, {
      reportVersion: 1,
      generatedAt: new Date().toISOString(),
      summary: "Trellis source",
    } as any);
    const imagePath = path.join(userData, "media", "concept-secrets.png");
    fs.mkdirSync(path.dirname(imagePath), { recursive: true });
    fs.writeFileSync(imagePath, Buffer.from("png"));
    dbModule.saveReportMedia(db, {
      projectId,
      jobId: report.jobId,
      kind: "image",
      label: "Concept render",
      mime: "image/png",
      filePath: imagePath,
    });
    const error = await rejection(call("cad:generate-trellis", { projectId, jobId: report.jobId, label: "Trellis" }));
    expect(seen.some((entry) => entry.body.includes(KEYS.trellisHfToken))).toBe(true);
    expect(error.message).toMatch(/Trellis error: 422/);
    expect(leaked(error)).toEqual([]);
  });

  it("simulation:run: the key is not in the job log, status events, the report, or an exported bundle", async () => {
    await saveAllKeys(`${serverUrl}/echo`, { simulationEngine: "external", useMockAgents: false });
    await call("settings:accept-disclaimer", projectId);
    await call("parsed:save", projectId, { title: "Bike sensor", summary: "A tyre pressure sensor for bikes." });
    statusEvents.length = 0;
    const started = await call("simulation:run", { projectId });
    const jobId: string = started.jobId ?? started.id;
    const deadline = Date.now() + 30_000;
    let job: { status: string; logs: unknown[] } | undefined;
    while (Date.now() < deadline) {
      job = (await call("analysis:list", projectId)).find((entry: { id: string }) => entry.id === jobId);
      if (job && !["running", "queued"].includes(job.status)) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(job?.status).toBe("completed");
    // The external engine really was asked, with its key, at its own address.
    expect(seen.some((entry) => entry.url.startsWith("/echo/sim/simulate") && entry.auth.includes(KEYS.simulationApiKey))).toBe(true);
    const report = await call("report:latest", projectId);
    expect(JSON.stringify(report)).toMatch(/External simulation error: 422/);

    expect(leaked(job)).toEqual([]);
    expect(leaked(statusEvents)).toEqual([]);
    expect(leaked(report)).toEqual([]);
    const stored = db.prepare("SELECT logs_json FROM analysis_jobs WHERE id = ?").get(jobId) as { logs_json: string };
    expect(leaked(stored.logs_json)).toEqual([]);
    const reportRows = db.prepare("SELECT data_json FROM analysis_reports WHERE project_id = ?").all(projectId) as { data_json: string }[];
    expect(leaked(reportRows)).toEqual([]);

    const bundle = await call("report:export-bundle", { projectId, jobId, format: "zip", includePdf: false });
    expect(leaked(fs.readFileSync(bundle.bundlePath))).toEqual([]);
    const folder = await call("report:export-bundle", { projectId, jobId, format: "folder", includePdf: false });
    expect(leaked(fs.readFileSync(path.join(folder.bundlePath, "report.json"), "utf8"))).toEqual([]);
  }, 60_000);

  it("an export written from rows stored before the fix still leaves the key out", async () => {
    await saveAllKeys();
    const jobId = dbModule.createJob(db, projectId, ["simulation"]).id;
    // A row written by an older build, straight into the database.
    db.prepare("UPDATE analysis_jobs SET logs_json = ? WHERE id = ?").run(
      JSON.stringify([{ timestamp: new Date().toISOString(), stage: "simulation", status: "failed", message: `old: ${KEYS.simulationApiKey}` }]),
      jobId
    );
    const report = { reportVersion: 1, generatedAt: new Date().toISOString(), summary: `Simulation failed: ${KEYS.trellisHfToken}` };
    db.prepare("INSERT INTO analysis_reports (id, project_id, job_id, data_json, created_at) VALUES (?, ?, ?, ?, ?)").run(
      `old-${jobId}`,
      projectId,
      jobId,
      JSON.stringify(report),
      new Date().toISOString()
    );
    const bundle = await call("report:export-bundle", { projectId, jobId, format: "zip", includePdf: false });
    expect(leaked(fs.readFileSync(bundle.bundlePath))).toEqual([]);
    expect(leaked(await call("analysis:list", projectId))).toEqual([]);
  });
});

describe("log lines (SR-65)", () => {
  it("a program's error that repeats the Gemini key is logged without it", async () => {
    await saveAllKeys(serverUrl, { imageProvider: "nano-banana" });
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const jobId = dbModule.createJob(db, projectId, []).id;
      await call("media:generate-image", { projectId, jobId, prompt: "a bracket", label: "Concept render" });
      const logged = warn.mock.calls.map((args) => args.map(String).join(" ")).join("\n");
      expect(logged).toMatch(/API key not valid/);
      expect(leaked(logged)).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });
});
