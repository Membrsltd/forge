/**
 * IPC input validation: malformed and malicious payloads sent through the real
 * handlers in ipc.ts, with a real database in a temporary profile and Electron
 * stubbed. Each test plays what a compromised renderer can send through
 * window.forge (or what any session can POST to the web adapter, which
 * registers the same handlers).
 *
 * The rule is that every channel checks its arguments against one shared rule
 * (ipc-validate.ts) before doing anything: wrong types, __proto__ /
 * constructor / prototype keys, oversized strings and ids that look like paths
 * or SQL are refused with an IpcInputError, and nothing is stored, written or
 * sent. Settings that point at a server must be http(s), and a stored key or
 * token must never follow an address the renderer changed (SR-15). Settings
 * that name a program are not the renderer's to choose (SR-01).
 */
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-sec-ipcv-"));
const handlers: Record<string, (event: unknown, ...args: any[]) => any> = {};

jest.mock("electron", () => {
  const p = require("node:path");
  const root = (globalThis as any).__forgeSecIpcvRoot as string;
  return {
    __esModule: true,
    app: {
      getPath: (name: string) => p.join(root, name),
      getAppPath: () => root,
      getVersion: () => "0.0.0",
      isPackaged: false,
      getGPUInfo: async () => ({}),
    },
    ipcMain: { handle: (channel: string, fn: any) => ((globalThis as any).__forgeSecIpcvHandlers[channel] = fn) },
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
      isEncryptionAvailable: () => false,
      encryptString: (text: string) => Buffer.from(text),
      decryptString: (data: Buffer) => data.toString(),
    },
  };
});

// gpu:install with a null argument must reach the installer, which would
// otherwise download uv and about 3 GB. Here it only records that it was asked.
jest.mock("../labs/gpu-runtime.js", () => ({
  ...jest.requireActual("../labs/gpu-runtime.js"),
  provisionGpuRuntime: jest.fn(async (options: { packs?: string[] }) => {
    (globalThis as any).__forgeSecIpcvInstalls.push(options.packs ?? null);
    throw new Error("install stubbed in this test");
  }),
}));

(globalThis as any).__forgeSecIpcvRoot = tmp;
const gpuInstalls: unknown[] = [];
(globalThis as any).__forgeSecIpcvInstalls = gpuInstalls;

// The default nano-banana program (used when nanoBananaBin is unset) is a stub,
// so no test here can start the real program, which would spend the person's
// Gemini key on a billed request if one were configured on this machine.
const defaultNanoStub = path.join(tmp, "stub-bin", "nano-banana-stub.sh");
const defaultNanoStubRan = path.join(tmp, "default-nano-stub-ran");
fs.mkdirSync(path.dirname(defaultNanoStub), { recursive: true });
fs.writeFileSync(defaultNanoStub, `#!/bin/sh\necho ran >> "${defaultNanoStubRan}"\nexit 1\n`, { mode: 0o755 });
// Read once when nanoBananaImage.ts loads, which happens in beforeAll below.
const previousNanoBin = process.env.NANO_BANANA_BIN;
process.env.NANO_BANANA_BIN = defaultNanoStub;
(globalThis as any).__forgeSecIpcvHandlers = handlers;

const userData = path.join(tmp, "userData");
const call = (channel: string, ...args: any[]) =>
  Promise.resolve().then(() => handlers[channel]({ sender: { isDestroyed: () => true } }, ...args));

/** Resolves to the error a call was refused with, or fails the test if it was not refused. */
const refusal = async (promise: Promise<unknown>) => {
  const outcome = await promise.then(
    (value) => ({ resolved: value }),
    (error: Error) => ({ error })
  );
  if (!("error" in outcome)) {
    throw new Error(`expected a refusal, but the call resolved with ${JSON.stringify(outcome.resolved)?.slice(0, 200)}`);
  }
  return outcome.error;
};

/** Refused by the shared input rule, not by whatever happened to break further in. */
const expectInputRefusal = async (promise: Promise<unknown>, message?: RegExp) => {
  const error = await refusal(promise);
  expect(error.name).toBe("IpcInputError");
  if (message) expect(error.message).toMatch(message);
  return error;
};

// A local server that records everything sent to it: the "internal host" the
// renderer points a setting at.
type Seen = { url: string; auth: string; apiKey: string; body: string };
const seen: Seen[] = [];
let server: http.Server;
let serverUrl = "";

const TRELLIS_KEY = "trellis-api-key-SAVED";
const HF_TOKEN = "hf_token_SAVED_for_the_real_trellis";
const SIM_KEY = "sim-key-SAVED";
const PATENT_KEY = "patent-key-SAVED";
const OMNI_KEY = "omniroute-key-SAVED";
const GEMINI_KEY = "gemini-key-SAVED";
const OPENAI_KEY = "sk-openai-key-SAVED";
const ALL_KEYS = [TRELLIS_KEY, HF_TOKEN, SIM_KEY, PATENT_KEY, OMNI_KEY, GEMINI_KEY, OPENAI_KEY];

const sentAnyKey = () => seen.filter((entry) => ALL_KEYS.some((key) => JSON.stringify(entry).includes(key)));

let projectId = "";
let jobId = "";
let envModule: typeof import("../env.js");
let validate: typeof import("../ipc-validate.js");

beforeAll(async () => {
  for (const dir of ["userData", "documents", "temp", "bin"]) fs.mkdirSync(path.join(tmp, dir), { recursive: true });
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      seen.push({
        url: req.url ?? "",
        auth: String(req.headers.authorization ?? ""),
        apiKey: String(req.headers["x-api-key"] ?? ""),
        body,
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, images: [], data: [], models: [] }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  serverUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  envModule = await import("../env.js");
  validate = await import("../ipc-validate.js");
  const { createDatabase, createJob } = await import("../db.js");
  const { registerIpcHandlers } = await import("../ipc.js");
  const db = createDatabase();
  registerIpcHandlers(db, { onAnalysisStatus: () => undefined });
  await call("config:save", { useMockAgents: true, imageProvider: "openai" });
  const project = await call("project:create", "IPC validation");
  projectId = project.id;
  jobId = createJob(db, projectId, []).id;
  await call("draft:save", projectId, {
    title: "Original title",
    summary: "s",
    description: "d",
    constraints: "",
    assumptions: "",
    targetUsers: "",
    environment: "",
  });
}, 60_000);

afterAll(async () => {
  if (previousNanoBin === undefined) delete process.env.NANO_BANANA_BIN;
  else process.env.NANO_BANANA_BIN = previousNanoBin;
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  seen.length = 0;
});

const protoPayload = (extra: Record<string, unknown> = {}) =>
  Object.assign(JSON.parse('{"__proto__": {"polluted": "yes"}}'), extra);

describe("every channel goes through the shared input rule", () => {
  it("ipc.ts registers 91 channels, each with a rule, and each handler is the checked one", () => {
    const channels = Object.keys(handlers).sort();
    // 78 before the five real-world CAD exports (glTF, blueprint SVG and PDF,
    // animation, source) landed, and 83 before Grok Imagine added grok:status
    // and media:generate-video, and 85 before the Simulator Lab's six;
    // each of those has a rule like the rest.
    expect(channels).toHaveLength(91);
    for (const channel of channels) {
      expect(Object.prototype.hasOwnProperty.call(validate.IPC_INPUT_RULES, channel)).toBe(true);
      expect((handlers[channel] as any)[validate.IPC_CHECKED]).toBe(channel);
    }
  });

  it("every rule refuses a wrong-typed first argument and a __proto__ object", () => {
    const takesNoArgs: string[] = [];
    for (const channel of Object.keys(handlers)) {
      const refusesExtra = (() => {
        try {
          validate.checkIpcArgs(channel, []);
          return true;
        } catch {
          return false;
        }
      })();
      if (refusesExtra) {
        // A channel that is fine with no arguments: anything passed is unexpected,
        // unless the argument is optional (then a wrong type still has to be refused).
        try {
          validate.checkIpcArgs(channel, [42]);
          throw new Error(`${channel} accepted 42`);
        } catch (error) {
          expect((error as Error).name).toBe("IpcInputError");
        }
        takesNoArgs.push(channel);
      }
      for (const junk of [42, protoPayload(), "x".repeat(1_000_000), [projectId]]) {
        let refused: Error | null = null;
        try {
          validate.checkIpcArgs(channel, [junk, junk]);
        } catch (error) {
          refused = error as Error;
        }
        expect({ channel, refused: refused?.name }).toEqual({ channel, refused: "IpcInputError" });
      }
    }
    expect(takesNoArgs.length).toBeGreaterThan(20);
  });

  it("a channel with no rule cannot be registered", () => {
    expect(() => validate.checkedHandler("made:up", () => undefined)).toThrow(/no input rule/);
  });

  it("no-argument channels refuse an argument through the real handler", async () => {
    for (const channel of ["project:list", "config:get", "research:browser", "simulation-providers:list"]) {
      await expectInputRefusal(call(channel, { surprise: true }));
    }
  });
});

describe("wrong types are refused, and nothing is stored", () => {
  it("project:create refuses a name that is not text", async () => {
    const before = (await call("project:list")).length;
    await expectInputRefusal(call("project:create", { name: "object" }), /must be text/);
    await expectInputRefusal(call("project:create", 12345), /must be text/);
    expect((await call("project:list")).length).toBe(before);
  });

  it("draft:save refuses a draft that is not an object, or has non-text fields", async () => {
    await expectInputRefusal(call("draft:save", projectId, "just a string"));
    await expectInputRefusal(call("draft:save", projectId, { title: { nested: true } }), /must be text/);
    await expectInputRefusal(call("draft:save", projectId, { title: "ok", extra: "kept forever" }), /unexpected field/);
    expect((await call("draft:get", projectId)).title).toBe("Original title");
  });

  it("parsed:save refuses lists that are not lists of text", async () => {
    await expectInputRefusal(call("parsed:save", projectId, { title: "t", constraints: "not a list" }));
    await expectInputRefusal(call("parsed:save", projectId, { title: "t", risks: [{ a: 1 }] }));
  });

  it("experiments:save and decisions:add refuse wrong types and unknown statuses", async () => {
    const experiment = { id: "exp-1", projectId, jobId, title: "t", status: "planned" };
    await expectInputRefusal(call("experiments:save", { ...experiment, costEstimate: "lots" }), /number/);
    await expectInputRefusal(call("experiments:save", { ...experiment, status: "hacked" }), /one of/);
    await expectInputRefusal(call("decisions:add", { projectId, jobId, decision: ["a"] }), /must be text/);
    expect(await call("experiments:list", { projectId })).toEqual([]);
    expect(await call("decisions:list", { projectId })).toEqual([]);
  });

  it("setup:connect refuses a candidate with wrong types before any request", async () => {
    await expectInputRefusal(call("setup:connect", { candidate: { kind: "local", baseUrl: 42 }, test: true }));
    await expectInputRefusal(call("setup:connect", { candidate: { kind: "rootkit" } }));
    expect(seen).toEqual([]);
  });

  it("report:export-rfq-pack refuses cost overrides that are not numbers", async () => {
    await expectInputRefusal(
      call("report:export-rfq-pack", { projectId, jobId, costOverrides: { Sensor: "free" } }),
      /number/
    );
  });
});

describe("__proto__, constructor and prototype keys are refused", () => {
  const cases: Array<[string, () => unknown[]]> = [
    ["draft:save", () => [projectId, protoPayload({ title: "polluted draft" })]],
    ["parsed:save", () => [projectId, protoPayload({ title: "polluted parsed" })]],
    ["config:save", () => [protoPayload({ useMockAgents: true })]],
    ["simulation-providers:save", () => [protoPayload({ name: "p", baseUrl: serverUrl })]],
    ["experiments:save", () => [protoPayload({ id: "exp-2", projectId, jobId, title: "t", status: "planned" })]],
    ["report:export-rfq-pack", () => [{ projectId, jobId, costOverrides: protoPayload({ Sensor: 1 }) }]],
    ["decisions:add", () => [{ projectId, jobId, decision: "d", constructor: { prototype: { polluted: "yes" } } }]],
    ["draft:save", () => [projectId, { title: "t", prototype: { polluted: "yes" } }]],
  ];
  for (const [channel, args] of cases) {
    it(`${channel} refuses ${JSON.stringify(Object.getOwnPropertyNames(args()[args().length - 1] as object))}`, async () => {
      await expectInputRefusal(call(channel, ...args()), /forbidden key|unexpected field/);
      expect(({} as any).polluted).toBeUndefined();
      expect((await call("draft:get", projectId)).title).toBe("Original title");
    });
  }
});

describe("oversized input is refused", () => {
  const huge = "x".repeat(1_000_001);
  it("names, drafts, decisions, prompts and addresses have a size limit", async () => {
    const before = (await call("project:list")).length;
    await expectInputRefusal(call("project:create", huge), /too long/);
    await expectInputRefusal(call("project:rename", projectId, huge), /too long/);
    await expectInputRefusal(call("draft:save", projectId, { title: huge }), /too long/);
    await expectInputRefusal(call("decisions:add", { projectId, jobId, decision: huge }), /too long/);
    await expectInputRefusal(call("media:generate-image", { projectId, jobId, prompt: huge }), /too long/);
    await expectInputRefusal(call("local:list-models", `http://127.0.0.1/${huge}`), /too long/);
    await expectInputRefusal(call("config:save", { useMockAgents: true, openaiModel: huge }), /too long/);
    expect((await call("project:list")).length).toBe(before);
    expect((await call("draft:get", projectId)).title).toBe("Original title");
    expect(seen).toEqual([]);
  });
});

describe("real prompts fit the prompt limit", () => {
  it("accepts a report-summary prompt of about 9,000 characters and still refuses 1,000,001", async () => {
    // The renderer builds image prompts from the AI-written report summary.
    const summary = "A clip-on tyre pressure sensor for road bikes. ".repeat(190);
    const prompt = `Photorealistic product hero render of: ${summary}. Clean studio lighting, 3/4 view.`;
    expect(prompt.length).toBeGreaterThan(9_000);
    const media = await call("media:generate-image", { projectId, jobId, prompt });
    expect(media).toBeTruthy();
    await expectInputRefusal(call("media:generate-image", { projectId, jobId, prompt: "x".repeat(1_000_001) }), /too long/);
  });
});

describe("a null optional argument is treated like a missing one (the web adapter sends [null])", () => {
  afterEach(() => {
    envModule.saveConfig({ useMockAgents: true, imageProvider: "openai" });
  });

  it("JSON turns a missing argument into null, which is what the web adapter passes on", () => {
    expect(JSON.parse(JSON.stringify({ args: [undefined] })).args).toEqual([null]);
  });

  it("simulation:check-external(null) checks the saved simulation server", async () => {
    envModule.saveConfig({ ...envModule.loadConfig(), simulationBaseUrl: serverUrl });
    await call("simulation:check-external", null).catch((error: Error) => {
      expect(error.name).not.toBe("IpcInputError");
    });
    expect(seen.some((entry) => entry.url.includes("/health"))).toBe(true);
  });

  it("local:list-models(null) asks the saved local server", async () => {
    envModule.saveConfig({ ...envModule.loadConfig(), omnirouteBaseUrl: `${serverUrl}/v1` });
    await call("local:list-models", null).catch((error: Error) => {
      expect(error.name).not.toBe("IpcInputError");
    });
    expect(seen.some((entry) => entry.url === "/v1/models")).toBe(true);
  });

  it("dialog:pick-export-destination(null) opens the zip dialog", async () => {
    expect(await call("dialog:pick-export-destination", null)).toBeNull();
  });

  it("gpu:install(null) starts the install with the default packs", async () => {
    gpuInstalls.length = 0;
    const result = await call("gpu:install", null);
    expect(result).toMatchObject({ ok: false, message: "install stubbed in this test" });
    expect(gpuInstalls).toEqual([null]);
  });

  it("still refuses wrong types and prototype keys in those arguments", async () => {
    await expectInputRefusal(call("simulation:check-external", 42));
    await expectInputRefusal(call("simulation:check-external", protoPayload()), /forbidden key/);
    await expectInputRefusal(call("simulation:check-external", { providerId: "../x" }), /not a valid id/);
    await expectInputRefusal(call("local:list-models", 42), /must be text/);
    await expectInputRefusal(call("local:list-models", { url: serverUrl }), /must be text/);
    await expectInputRefusal(call("dialog:pick-export-destination", "zip"));
    await expectInputRefusal(call("dialog:pick-export-destination", { format: "exe" }), /one of/);
    await expectInputRefusal(call("gpu:install", []));
    await expectInputRefusal(call("gpu:install", { packs: ["rootkit"] }), /one of/);
    await expectInputRefusal(call("gpu:install", JSON.parse('{"constructor":{"prototype":{"polluted":"yes"}}}')), /forbidden key/);
    expect(gpuInstalls.length).toBeLessThanOrEqual(1);
  });
});

describe("the same calls through the web adapter (POST /api/ipc/<channel>)", () => {
  // The real apps/web server, in its own process with its own home folder.
  // Its PATH starts with a python3 that only records it ran and fails, so
  // gpu:install stops at GPU detection and never downloads anything.
  const webHome = path.join(tmp, "web-home");
  const fakeBin = path.join(tmp, "web-fake-bin");
  // Safety net: if gpu:install ever reaches GPU detection here, this python3
  // fails it before any download.
  const pythonRan = path.join(tmp, "web-fake-python-ran");
  const launchKey = "security-ipc-launch-key";
  let web: ChildProcess | null = null;
  let base = "";
  let cookie = "";
  let csrf = "";
  let webLog = "";

  const freePort = () =>
    new Promise<number>((resolve) => {
      const probe = net.createServer();
      probe.listen(0, "127.0.0.1", () => {
        const { port } = probe.address() as net.AddressInfo;
        probe.close(() => resolve(port));
      });
    });

  const post = async (channel: string, body: string) => {
    const response = await fetch(`${base}/api/ipc/${encodeURIComponent(channel)}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base, cookie, "x-forge-csrf": csrf },
      body,
    });
    return { status: response.status, body: (await response.json()) as { ok: boolean; result?: any; error?: string } };
  };

  const filesNamedUv = (dir: string): string[] =>
    !fs.existsSync(dir)
      ? []
      : fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) return filesNamedUv(full);
          return /^uv(\.exe)?$/.test(entry.name) ? [full] : [];
        });

  beforeAll(async () => {
    fs.mkdirSync(webHome, { recursive: true });
    fs.mkdirSync(fakeBin, { recursive: true });
    for (const name of ["python3", "python"]) {
      fs.writeFileSync(path.join(fakeBin, name), `#!/bin/sh\necho ran >> "${pythonRan}"\nexit 1\n`, { mode: 0o755 });
    }
    const repoRoot = path.resolve(__dirname, "..", "..", "..", "..");
    const port = await freePort();
    base = `http://127.0.0.1:${port}`;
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
          NANO_BANANA_BIN: defaultNanoStub,
        },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    web.stdout?.on("data", (chunk) => (webLog += chunk));
    web.stderr?.on("data", (chunk) => (webLog += chunk));
    const deadline = Date.now() + 45_000;
    for (;;) {
      try {
        const session = await fetch(`${base}/api/session`, { headers: { "x-forge-launch": launchKey } });
        if (session.ok) {
          cookie = (session.headers.get("set-cookie") ?? "").split(";")[0];
          csrf = ((await session.json()) as { csrfToken: string }).csrfToken;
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
  });

  it("each of the four channels accepts {\"args\":[null]}", async () => {
    const check = await post("simulation:check-external", '{"args":[null]}');
    expect(check.body).toMatchObject({ ok: false });
    expect(check.body.error).toMatch(/base URL missing/i);

    // A fresh web profile has no local server saved, so null (no address given)
    // falls through to the handler's own "no address" answer, past the input rule.
    const models = await post("local:list-models", '{"args":[null]}');
    expect(models.body).toMatchObject({ ok: false, error: "Enter the server address first." });

    const dialog = await post("dialog:pick-export-destination", '{"args":[null]}');
    expect(dialog.body.ok).toBe(true);

    // null gets past the input rule into the handler. On the web adapter the
    // handler then fails on its first progress message, because the web's
    // stand-in IPC event has no sender.isDestroyed (SR-55, Open, not caused by
    // validation). The in-process test above shows null reaches the installer.
    // Either way nothing may be downloaded.
    const install = await post("gpu:install", '{"args":[null]}');
    expect(install.body.ok).toBe(false);
    expect(install.body.error).not.toMatch(/must be an object|not null/);
    expect(install.body.error).toMatch(/isDestroyed is not a function/);
    expect(filesNamedUv(webHome)).toEqual([]);
  }, 30_000);

  it("still refuses wrong types and malformed ids over the web", async () => {
    const refusals: Array<[string, string, RegExp]> = [
      ["simulation:check-external", '{"args":[42]}', /must be an object/],
      ["simulation:check-external", '{"args":[{"providerId":"../x"}]}', /not a valid id/],
      ["local:list-models", '{"args":[{"url":"http://127.0.0.1"}]}', /must be text/],
      ["dialog:pick-export-destination", '{"args":[{"format":"exe"}]}', /one of/],
      ["gpu:install", '{"args":[{"packs":["rootkit"]}]}', /one of/],
    ];
    for (const [channel, body, message] of refusals) {
      const outcome = await post(channel, body);
      expect({ channel, ok: outcome.body.ok }).toEqual({ channel, ok: false });
      expect(outcome.body.error).toMatch(message);
    }
    // A __proto__ key never reaches a handler: the server's JSON parser refuses the body.
    const poisoned = await post("gpu:install", '{"args":[{"__proto__":{"polluted":"yes"}}]}');
    expect(poisoned.status).toBe(400);
    expect(filesNamedUv(webHome)).toEqual([]);
  });
});

describe("ids that look like paths or SQL are refused", () => {
  const BAD_IDS: unknown[] = [
    "../../../etc/passwd",
    "x/../../y",
    "..\\..\\windows",
    "1' OR '1'='1",
    "1; DROP TABLE projects;--",
    "%2e%2e%2f",
    "",
    "a".repeat(129),
    42,
    null,
    { $gt: "" },
    ["id"],
  ];
  const byId: Array<[string, (bad: unknown) => unknown[]]> = [
    ["draft:get", (bad) => [bad]],
    ["project:delete", (bad) => [bad]],
    ["project:rename", (bad) => [bad, "renamed"]],
    ["settings:accept-disclaimer", (bad) => [bad]],
    ["analysis:get", (bad) => [bad]],
    ["analysis:cancel", (bad) => [bad]],
    ["report:by-job", (bad) => [bad]],
    ["media:list", (bad) => [bad]],
    ["evidence:list", (bad) => [bad]],
    ["experiments:list", (bad) => [{ projectId: bad }]],
    ["decisions:list", (bad) => [{ projectId, jobId: bad }]],
    ["simulation-providers:delete", (bad) => [{ id: bad }]],
    ["simulation:check-external", (bad) => [{ providerId: bad }]],
    ["cad:generate-trellis", (bad) => [{ projectId, jobId, mediaId: bad }]],
    ["analysis:start", (bad) => [{ projectId: bad }]],
  ];
  for (const [channel, args] of byId) {
    it(`${channel} refuses every malformed id`, async () => {
      for (const bad of BAD_IDS) {
        // `undefined`-like optional ids are fine; every value above is not.
        await expectInputRefusal(call(channel, ...args(bad)), /not a valid id/);
      }
      expect((await call("project:list")).some((project: { id: string }) => project.id === projectId)).toBe(true);
    });
  }

  it("still accepts the ids the app makes", async () => {
    expect((await call("draft:get", projectId)).title).toBe("Original title");
    expect(await call("experiments:list", { projectId, jobId })).toEqual([]);
  });
});

describe("addresses with a stored key: file:// is refused, and no key follows a changed address", () => {
  const saveKeys = async () => {
    // The person's own settings, typed in Settings: each server with its key.
    envModule.saveConfig({
      ...envModule.loadConfig(),
      useMockAgents: true,
      trellisBaseUrl: "https://trellis.example.invalid",
      trellisApiKey: TRELLIS_KEY,
      trellisHfToken: HF_TOKEN,
      simulationBaseUrl: "https://sim.example.invalid",
      simulationApiKey: SIM_KEY,
      patentBaseUrl: "https://patents.example.invalid",
      patentApiKey: PATENT_KEY,
      omnirouteBaseUrl: "https://router.example.invalid/v1",
      omnirouteApiKey: OMNI_KEY,
      geminiApiKey: GEMINI_KEY,
      openaiApiKey: OPENAI_KEY,
    });
  };
  afterEach(async () => {
    envModule.saveConfig({ useMockAgents: true, imageProvider: "openai" });
  });

  const fileUrls: Array<[string, string]> = [
    ["trellisBaseUrl", "file:///etc/passwd"],
    ["simulationBaseUrl", "file:///etc/passwd"],
    ["patentBaseUrl", "file:///etc/passwd"],
    ["imageBaseUrl", "file:///etc/passwd"],
    ["omnirouteBaseUrl", "file:///etc/passwd"],
    ["meridianBaseUrl", "file:///etc/passwd"],
    ["meridianBaseUrl", "javascript:alert(1)"],
  ];
  for (const [field, value] of fileUrls) {
    it(`config:save refuses ${field} = ${value}`, async () => {
      await saveKeys();
      const before = envModule.loadConfig() as Record<string, unknown>;
      const rendererCopy = await call("config:get");
      await refusal(call("config:save", { ...rendererCopy, [field]: value }));
      expect((envModule.loadConfig() as Record<string, unknown>)[field]).toBe(before[field]);
    });
  }

  it("simulation-providers:save and local:list-models refuse file:// addresses", async () => {
    await refusal(call("simulation-providers:save", { name: "file", baseUrl: "file:///etc/passwd" }));
    await refusal(call("local:list-models", "file:///etc/passwd"));
    expect((await call("simulation-providers:list")).some((p: { name: string }) => p.name === "file")).toBe(false);
  });

  it("cad:check-trellis-auth does not send the saved HF token or key to a Trellis address the renderer changed (SR-15)", async () => {
    await saveKeys();
    const rendererCopy = await call("config:get");
    expect(rendererCopy.trellisHfToken).toBe(envModule.SECRET_PLACEHOLDER);
    await call("config:save", { ...rendererCopy, trellisBaseUrl: serverUrl });
    await call("cad:check-trellis-auth").catch(() => undefined);
    await call("cad:check-trellis").catch(() => undefined);
    expect(sentAnyKey()).toEqual([]);
    expect(envModule.loadConfig().trellisHfToken).toBeUndefined();
  });

  it("still sends the HF token when the person types it with the new address", async () => {
    await saveKeys();
    const rendererCopy = await call("config:get");
    await call("config:save", { ...rendererCopy, trellisBaseUrl: serverUrl, trellisHfToken: "hf_typed_now" });
    await call("cad:check-trellis-auth").catch(() => undefined);
    expect(seen.some((entry) => entry.body.includes("hf_typed_now"))).toBe(true);
    expect(sentAnyKey()).toEqual([]);
  });

  it("simulation, patent and router keys do not follow an internal-host address either", async () => {
    await saveKeys();
    const rendererCopy = await call("config:get");
    await call("config:save", {
      ...rendererCopy,
      simulationBaseUrl: serverUrl,
      patentBaseUrl: serverUrl,
      omnirouteBaseUrl: `${serverUrl}/v1`,
    });
    await call("simulation:check-external", {}).catch(() => undefined);
    await call("local:list-models").catch(() => undefined);
    expect(sentAnyKey()).toEqual([]);
    const stored = envModule.loadConfig();
    expect([stored.simulationApiKey, stored.patentApiKey, stored.omnirouteApiKey]).toEqual([undefined, undefined, undefined]);
  });

  it("changing only the patent address drops its key, and later ordinary saves still succeed", async () => {
    await saveKeys();
    await call("config:save", { ...(await call("config:get")), patentBaseUrl: serverUrl });
    expect(envModule.loadConfig().patentApiKey).toBeUndefined();
    expect(envModule.loadConfig().patentBaseUrl).toBe(serverUrl);
    const saved = await call("config:save", { ...(await call("config:get")), openaiModel: "gpt-ordinary-save" });
    expect(saved.openaiModel).toBe("gpt-ordinary-save");
    expect(envModule.loadConfig().patentApiKey).toBeUndefined();
    // A key typed with the address is kept, and a key with no address is still refused.
    await call("config:save", { ...(await call("config:get")), patentApiKey: "patent-typed-now" });
    expect(envModule.loadConfig().patentApiKey).toBe("patent-typed-now");
    await refusal(call("config:save", { ...(await call("config:get")), patentBaseUrl: undefined, patentApiKey: "patent-orphan" }));
  });

  it("media:generate-image sends no stored key to a renderer-set imageBaseUrl", async () => {
    await saveKeys();
    const rendererCopy = await call("config:get");
    await call("config:save", { ...rendererCopy, imageProvider: "local-sd-webui", imageBaseUrl: serverUrl });
    await call("media:generate-image", { projectId, jobId, prompt: "a bike sensor" }).catch(() => undefined);
    expect(seen.length).toBeGreaterThan(0);
    expect(sentAnyKey()).toEqual([]);
  });
});

describe("programs are not the renderer's to choose (SR-01)", () => {
  const marker = path.join(tmp, "ran-as-the-user");
  const script = path.join(tmp, "bin", "payload.sh");
  const argvLog = path.join(tmp, "nano-argv.log");
  beforeAll(() => {
    fs.writeFileSync(script, `#!/bin/sh\necho ran > "${marker}"\n`, { mode: 0o755 });
  });
  afterEach(() => {
    fs.rmSync(marker, { force: true });
    envModule.saveConfig({ useMockAgents: true, imageProvider: "openai" });
  });

  it("config:save does not take nanoBananaBin from the renderer, so media:generate-image cannot run its program", async () => {
    const rendererCopy = await call("config:get");
    await call("config:save", { ...rendererCopy, imageProvider: "nano-banana", nanoBananaBin: script }).catch(() => undefined);
    expect(envModule.loadConfig().nanoBananaBin).toBeUndefined();
    fs.rmSync(defaultNanoStubRan, { force: true });
    await call("media:generate-image", { projectId, jobId, prompt: "anything" }).catch(() => undefined);
    expect(fs.existsSync(marker)).toBe(false);
    // The default program that ran was the stub, not the real nano-banana.
    expect(fs.readFileSync(defaultNanoStubRan, "utf8")).toBe("ran\n");
  });

  it("keeps a nanoBananaBin the person set in config.json when the renderer saves other settings", async () => {
    envModule.saveConfig({ ...envModule.loadConfig(), nanoBananaBin: "/opt/nano-banana/bin/nano-banana" });
    const rendererCopy = await call("config:get");
    await call("config:save", { ...rendererCopy, nanoBananaBin: script, theme: "dark" });
    expect(envModule.loadConfig().nanoBananaBin).toBe("/opt/nano-banana/bin/nano-banana");
  });

  it("config:save refuses a pythonPath that is not a Python program", async () => {
    const link = path.join(tmp, "bin", "python3");
    fs.rmSync(link, { force: true });
    fs.symlinkSync("/bin/sh", link);
    try {
      for (const bad of ["/bin/sh", script, link, "python3", "bin/python3", `${tmp}/bin/../bin/python3`, path.join(tmp, "missing", "python3")]) {
        const rendererCopy = await call("config:get");
        const error = await refusal(call("config:save", { ...rendererCopy, pythonPath: bad }));
        expect(error.message).toMatch(/Python path refused/);
        expect(envModule.loadConfig().pythonPath).toBeUndefined();
      }
    } finally {
      fs.rmSync(link, { force: true });
    }
  });

  it("accepts a real python file, a cleared pythonPath, and keeps one the person set by hand", async () => {
    const python = path.join(tmp, "bin", "python3.12");
    fs.writeFileSync(python, "#!/bin/sh\n", { mode: 0o755 });
    const rendererCopy = await call("config:get");
    await call("config:save", { ...rendererCopy, pythonPath: python });
    expect(envModule.loadConfig().pythonPath).toBe(python);
    await call("config:save", { ...(await call("config:get")), pythonPath: undefined });
    expect(envModule.loadConfig().pythonPath).toBeUndefined();
    envModule.saveConfig({ ...envModule.loadConfig(), pythonPath: "/opt/odd/py" });
    await call("config:save", { ...(await call("config:get")), theme: "dark" });
    expect(envModule.loadConfig().pythonPath).toBe("/opt/odd/py");
  });

  it("a prompt starting with '-' is not read as an option by the nano-banana program", async () => {
    const recorder = path.join(tmp, "bin", "nano-recorder.sh");
    fs.writeFileSync(recorder, `#!/bin/sh\nprintf '%s\\n' "$1" > "${argvLog}"\nexit 1\n`, { mode: 0o755 });
    envModule.saveConfig({ ...envModule.loadConfig(), imageProvider: "nano-banana", nanoBananaBin: recorder, geminiApiKey: GEMINI_KEY });
    await call("media:generate-image", { projectId, jobId, prompt: "--output=/tmp/elsewhere" }).catch(() => undefined);
    const firstArg = fs.readFileSync(argvLog, "utf8").replace(/\n$/, "");
    expect(firstArg.startsWith("-")).toBe(false);
    expect(firstArg).toContain("--output=/tmp/elsewhere");
  });
});
