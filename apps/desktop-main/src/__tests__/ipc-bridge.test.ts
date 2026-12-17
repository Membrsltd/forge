import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";

/**
 * The bridge between the renderer and the main process: what the preload
 * exposes, and what the real handlers in ipc.ts do with what they are sent.
 * Electron is mocked; the handlers, the database and the config file are real,
 * in a fresh temp directory per test. The pipeline and the Codex app server are
 * mocked at their module boundary, so a test can see exactly what reaches them.
 */

let mockUserDataDir = "";
const mockHandlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
const mockOpenExternal = jest.fn(async (_url: string) => undefined);
const mockShowItemInFolder = jest.fn((_path: string) => undefined);
const mockShowOpenDialog = jest.fn();
const mockShowSaveDialog = jest.fn();
const mockExecute = jest.fn();
const mockStartChatGptLogin = jest.fn();
const mockCancelLogin = jest.fn(async (_id: string) => undefined);

jest.mock("electron", () => ({
  app: {
    getPath: (name: string) => (name === "userData" ? mockUserDataDir : `${mockUserDataDir}/${name}`),
    getAppPath: () => mockUserDataDir,
    getVersion: () => "0.0.0-test",
    isPackaged: false,
    commandLine: { hasSwitch: () => false },
    getGPUInfo: async () => ({}),
    getGPUFeatureStatus: () => ({}),
  },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      mockHandlers.set(channel, handler);
    },
    on: (channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
      mockHandlers.set(channel, handler);
    },
    removeHandler: (channel: string) => mockHandlers.delete(channel),
  },
  dialog: {
    showOpenDialog: (...args: unknown[]) => mockShowOpenDialog(...args),
    showSaveDialog: (...args: unknown[]) => mockShowSaveDialog(...args),
  },
  shell: {
    openExternal: (url: string) => mockOpenExternal(url),
    showItemInFolder: (target: string) => mockShowItemInFolder(target),
  },
  BrowserWindow: {
    getFocusedWindow: () => null,
    getAllWindows: () => [],
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  },
}));

jest.mock("../pipeline.js", () => ({
  runAnalysisPipeline: {
    stages: ["parse", "evidence", "technical", "scoring"],
    execute: (...args: unknown[]) => mockExecute(...args),
  },
}));

jest.mock("../integrations/codex.js", () => ({
  ...jest.requireActual("../integrations/codex.js"),
  getCodexAppServer: () => ({
    startChatGptLogin: () => mockStartChatGptLogin(),
    cancelLogin: (id: string) => mockCancelLogin(id),
    getStatus: async () => ({ installed: false, signedIn: false }),
    logout: async () => undefined,
  }),
}));

import { registerIpcHandlers } from "../ipc.js";
import { createDatabase, createJob, createProject, getJob, listJobs, listProjects, saveReport } from "../db.js";
import type { ReportPayload } from "../db.js";

let db: ReturnType<typeof createDatabase> | null = null;

beforeEach(() => {
  mockUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "forge-ipc-"));
  mockHandlers.clear();
  mockExecute.mockReset();
  mockExecute.mockImplementation(() => new Promise(() => undefined)); // a run that is still going
  db = createDatabase();
  registerIpcHandlers(db);
});

afterEach(() => {
  db?.close();
  db = null;
  fs.rmSync(mockUserDataDir, { recursive: true, force: true });
  jest.clearAllMocks();
});

/** What the renderer gets back from ipcRenderer.invoke: the handler's result, or its error. */
const invoke = async (channel: string, ...args: unknown[]) => {
  const handler = mockHandlers.get(channel);
  if (!handler) throw new Error(`No handler registered for '${channel}'`);
  return handler({ sender: { isDestroyed: () => true, send: () => undefined } }, ...args);
};

/* ------------------------------------------------------------------------ */
/* 1. The preload exposes only allow-listed channels                         */
/* ------------------------------------------------------------------------ */

/** Every channel the renderer may use: invoked, or listened to. */
const ALLOWED_INVOKE = [
  "analysis:cancel", "analysis:export-pdf", "analysis:get", "analysis:latest", "analysis:list",
  "analysis:start", "app:check-update", "cad:check-trellis", "cad:check-trellis-auth", "cad:export-stl",
  "cad:generate-blueprint", "cad:generate-preview", "cad:generate-trellis", "claude:status", "codex:login",
  "codex:logout", "codex:status", "config:get", "config:save", "decisions:add", "decisions:list",
  "dialog:pick-export-destination", "draft:get", "draft:save", "evidence:list", "experiments:list",
  "experiments:save", "gpu:cancel", "gpu:detect", "gpu:download-weights", "gpu:install", "gpu:remove",
  "gpu:weights-status", "labs:probe", "local:list-models", "media:generate-image", "media:list",
  "media:list-by-project", "media:load-model", "media:save-video", "openai:list-models", "parsed:get",
  "parsed:save", "project:create", "project:delete", "project:list", "project:rename", "report:by-job",
  "report:export-bundle", "report:export-compliance-pack", "report:export-exec-pdf",
  "report:export-exec-reel", "report:export-pitch-pack", "report:export-rfq-pack",
  "report:generate-assumption-map", "report:latest", "report:list-bundles", "research:browser",
  "research:open", "research:test", "roadmap:generate-sop", "run:record", "settings:accept-disclaimer",
  "settings:get", "setup:connect", "setup:detect", "shell:set-theme", "shell:show-export",
  "simulation-providers:delete", "simulation-providers:list", "simulation-providers:save",
  "simulation:check-external", "simulation:export-bom", "simulation:generate-build-plan",
  "simulation:generate-infographic", "simulation:run", "system:get-gpu-info", "system:get-openscad",
];
const ALLOWED_LISTEN = ["analysis:status", "gpu:progress", "shell:command", "shell:focus"];
/** Registered in ipc.ts but deliberately not exposed: the renderer cannot reach it. */
const REGISTERED_NOT_EXPOSED = ["idea:parse-freetext"];
/** Registered in main.ts, not ipc.ts. */
const REGISTERED_IN_MAIN = ["shell:set-theme"];

type Exposed = Record<string, unknown>;
type PreloadRun = {
  api: Exposed;
  calls: { kind: "invoke" | "on" | "send" | "removeListener"; channel: string; args: unknown[] }[];
};

/** Runs the real preload against a mocked contextBridge and ipcRenderer, and returns what it exposed. */
const loadPreload = (): PreloadRun => {
  const source = fs.readFileSync(path.resolve(__dirname, "..", "preload.cts"), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  const run: PreloadRun = { api: {}, calls: [] };
  let exposedName = "";
  const electron = {
    contextBridge: {
      exposeInMainWorld: (name: string, api: Exposed) => {
        exposedName = name;
        run.api = api;
      },
    },
    ipcRenderer: {
      invoke: (channel: string, ...args: unknown[]) => {
        run.calls.push({ kind: "invoke", channel, args });
        return Promise.resolve(undefined);
      },
      send: (channel: string, ...args: unknown[]) => run.calls.push({ kind: "send", channel, args }),
      on: (channel: string, listener: unknown) => run.calls.push({ kind: "on", channel, args: [listener] }),
      removeListener: (channel: string, listener: unknown) =>
        run.calls.push({ kind: "removeListener", channel, args: [listener] }),
    },
  };
  const module = { exports: {} };
  vm.runInNewContext(outputText, {
    require: (id: string) => {
      if (id === "electron") return electron;
      throw new Error(`preload required '${id}'`);
    },
    module,
    exports: module.exports,
    process: { argv: ["electron", "--forge-platform=linux"] },
    Promise,
    Error,
    String,
  });
  expect(exposedName).toBe("forge");
  return run;
};

/** Calls every exposed function with the given arguments and returns the channels each reached. */
const channelsReached = (run: PreloadRun, args: unknown[]) => {
  const byMethod = new Map<string, string[]>();
  for (const [name, value] of Object.entries(run.api)) {
    if (typeof value !== "function") continue;
    const before = run.calls.length;
    const result = (value as (...a: unknown[]) => unknown)(...args);
    if (result && typeof (result as Promise<unknown>).catch === "function") {
      (result as Promise<unknown>).catch(() => undefined);
    }
    if (typeof result === "function") (result as () => void)(); // an unsubscribe
    byMethod.set(
      name,
      run.calls.slice(before).filter((call) => call.kind !== "removeListener").map((call) => call.channel)
    );
  }
  return byMethod;
};

describe("the preload exposes only allow-listed channels", () => {
  it("reaches every allowed channel and nothing else, from the methods it exposes", () => {
    const run = loadPreload();
    const reached = channelsReached(run, [{ projectId: "p", jobId: "j" }]);
    const invoked = new Set(run.calls.filter((c) => c.kind === "invoke").map((c) => c.channel));
    const listened = new Set(run.calls.filter((c) => c.kind === "on").map((c) => c.channel));

    expect([...invoked].sort()).toEqual([...ALLOWED_INVOKE].sort());
    expect([...listened].sort()).toEqual([...ALLOWED_LISTEN].sort());
    expect(run.calls.filter((c) => c.kind === "send")).toEqual([]);
    for (const [method, channels] of reached) {
      expect(`${method}: ${channels.length}`).toBe(`${method}: ${method === "ping" ? 0 : 1}`);
    }
  });

  it("refuses any other channel: no exposed method lets the caller name one", () => {
    const run = loadPreload();
    // Only functions and the platform string; nothing that hands out ipcRenderer itself.
    for (const [name, value] of Object.entries(run.api)) {
      expect(`${name}: ${typeof value}`).toBe(`${name}: ${name === "platform" ? "string" : "function"}`);
    }
    for (const generic of ["invoke", "send", "on", "ipcRenderer", "sendSync", "postMessage"]) {
      expect(Object.keys(run.api)).not.toContain(generic);
    }
    // Hostile arguments shaped like channels change nothing: each method keeps its own channel.
    const normal = channelsReached(loadPreload(), [{ projectId: "p", jobId: "j" }]);
    const hostile = channelsReached(loadPreload(), ["config:save", "gpu:remove", { channel: "project:delete" }]);
    expect(Object.fromEntries(hostile)).toEqual(Object.fromEntries(normal));
  });

  it("registers a handler for every allowed channel, and none the renderer could reach unlisted", async () => {
    const registered = [...mockHandlers.keys()];
    const allowedHere = ALLOWED_INVOKE.filter((channel) => !REGISTERED_IN_MAIN.includes(channel));
    expect(allowedHere.filter((channel) => !registered.includes(channel))).toEqual([]);
    expect(registered.filter((channel) => !ALLOWED_INVOKE.includes(channel)).sort()).toEqual(REGISTERED_NOT_EXPOSED);
    await expect(invoke("fs:read", "/etc/passwd")).rejects.toThrow(/No handler registered/);
  });
});

/* ------------------------------------------------------------------------ */
/* 2. Config and settings responses never carry a secret                     */
/* ------------------------------------------------------------------------ */

const ALL_SECRETS = {
  anthropicApiKey: "sk-ant-bridge-secret-1",
  openaiApiKey: "sk-openai-bridge-secret-2",
  omnirouteApiKey: "omniroute-bridge-secret-3",
  searchApiKey: "tvly-bridge-secret-4",
  geminiApiKey: "gemini-bridge-secret-5",
  patentApiKey: "patent-bridge-secret-6",
  simulationApiKey: "simulation-bridge-secret-7",
  trellisApiKey: "trellis-bridge-secret-8",
  trellisHfToken: "hf_bridge-token-9",
};
const PROVIDER_KEY = "sk-provider-bridge-secret-10";
const ENV_KEYS = { OPENAI_API_KEY: "sk-env-openai-secret-11", ANTHROPIC_API_KEY: "sk-ant-env-secret-12" };

const leakedIn = (response: unknown) => {
  const text = JSON.stringify(response) ?? "";
  return [...Object.values(ALL_SECRETS), PROVIDER_KEY, ...Object.values(ENV_KEYS)].filter((secret) =>
    text.includes(secret)
  );
};

describe("config and settings responses redact every key", () => {
  it("redacts all nine keys from config:save and config:get, and still keeps them", async () => {
    // A patent key is only accepted with the patent server's address (config:save's own rule).
    const saved = await invoke("config:save", {
      ...ALL_SECRETS,
      patentBaseUrl: "https://patents.example.com",
      llmProvider: "openai",
      useMockAgents: true,
    });
    expect(leakedIn(saved)).toEqual([]);
    const read = await invoke("config:get");
    expect(leakedIn(read)).toEqual([]);
    for (const field of Object.keys(ALL_SECRETS)) {
      expect(`${field}: ${(read as Record<string, unknown>)[field]}`).toBe(`${field}: ••••••••`);
    }
    // Sending the placeholder back unchanged keeps the stored key.
    await invoke("config:save", read);
    const onDisk = fs.readFileSync(path.join(mockUserDataDir, "config.json"), "utf8");
    for (const secret of Object.values(ALL_SECRETS)) expect(onDisk).toContain(secret);
  });

  it("never returns a simulation provider's key, from saving or listing", async () => {
    const saved = await invoke("simulation-providers:save", {
      name: "Sim",
      baseUrl: "https://sim.example.com",
      apiKey: PROVIDER_KEY,
    });
    expect(leakedIn(saved)).toEqual([]);
    expect(saved).toMatchObject({ apiKeyConfigured: true });
    const listed = await invoke("simulation-providers:list");
    expect(leakedIn(listed)).toEqual([]);
  });

  it("does not echo keys found in the environment, or a key it just saved, from setup", async () => {
    const before = { ...process.env };
    Object.assign(process.env, ENV_KEYS);
    try {
      expect(leakedIn(await invoke("setup:detect"))).toEqual([]);
      const connected = await invoke("setup:connect", {
        candidate: { kind: "openai", apiKey: ALL_SECRETS.openaiApiKey },
        test: false,
        save: true,
      });
      expect(leakedIn(connected)).toEqual([]);
      expect(leakedIn(await invoke("config:get"))).toEqual([]);
    } finally {
      for (const key of Object.keys(ENV_KEYS)) {
        if (before[key] === undefined) delete process.env[key];
        else process.env[key] = before[key];
      }
    }
  });

  it("has no licence key anywhere to redact", () => {
    // Checked, not assumed: the config type and the handlers hold no licence
    // key, so there is nothing of that kind to leak. If one is added, this fails
    // and it must join SECRET_FIELDS.
    const sources = ["env.ts", "ipc.ts", "db.ts"].map((file) =>
      fs.readFileSync(path.resolve(__dirname, "..", file), "utf8")
    );
    for (const source of sources) expect(source).not.toMatch(/licen[cs]e_?key/i);
  });
});

/* ------------------------------------------------------------------------ */
/* 3. Malformed or hostile payloads are rejected                             */
/* ------------------------------------------------------------------------ */

const HUGE = "x".repeat(2_000_000);

const seedReport = () => {
  const project = createProject(db!, "Kettle");
  const job = createJob(db!, project.id, ["parse"]);
  saveReport(db!, project.id, job.id, { reportVersion: 1, summary: "s" } as unknown as ReportPayload);
  return { project, job };
};

describe("malformed or hostile payloads are rejected", () => {
  describe("wrong types", () => {
    it("rejects a draft whose fields are not text, and stores nothing", async () => {
      const project = createProject(db!, "Kettle");
      await expect(
        invoke("draft:save", project.id, { title: 42, summary: { nested: true }, description: ["a"] })
      ).rejects.toThrow(/draft/i);
      expect(await invoke("draft:get", project.id)).toBeNull();
    });

    it("rejects a parsed idea whose lists are not lists of text, and stores nothing", async () => {
      const project = createProject(db!, "Kettle");
      await expect(
        invoke("parsed:save", project.id, {
          title: "t",
          summary: "s",
          constraints: "not a list",
          assumptions: [1, 2],
          targetUsers: [],
          environment: [],
          risks: [],
        })
      ).rejects.toThrow(/parsed idea/i);
      expect(await invoke("parsed:get", project.id)).toBeNull();
    });

    it("refuses ids and payloads of the wrong type without touching the database", async () => {
      createProject(db!, "Keep me");
      const before = listProjects(db!);
      for (const bad of [42, null, undefined, ["p"], { projectId: { $ne: null } }, true]) {
        await expect(invoke("analysis:start", bad)).rejects.toThrow();
        // Either refused or a no-op: it must never remove or change another project.
        await invoke("project:delete", bad).catch(() => undefined);
      }
      expect(listProjects(db!)).toEqual(before);
      await expect(invoke("simulation-providers:save", { name: 5, baseUrl: ["https://x"] })).rejects.toThrow();
      expect(listProjects(db!)).toEqual(before);
      expect(mockExecute).not.toHaveBeenCalled();
    });
  });

  describe("huge strings", () => {
    it("rejects a 2 MB project name, and creates no project", async () => {
      await expect(invoke("project:create", HUGE)).rejects.toThrow(/too large/i);
      expect(listProjects(db!)).toEqual([]);
    });

    it("rejects a 2 MB draft field, and stores nothing", async () => {
      const project = createProject(db!, "Kettle");
      const draft = { title: "t", summary: "s", description: HUGE, constraints: "", assumptions: "", targetUsers: "", environment: "" };
      await expect(invoke("draft:save", project.id, draft)).rejects.toThrow(/too large/i);
      expect(await invoke("draft:get", project.id)).toBeNull();
    });
  });

  describe("path traversal in export and open paths", () => {
    it("reveals only files inside the export folders", async () => {
      const inside = path.join(mockUserDataDir, "exports", "bundles", "report.zip");
      fs.mkdirSync(path.dirname(inside), { recursive: true });
      fs.writeFileSync(inside, "zip");
      const outside = path.join(mockUserDataDir, "secret.txt");
      fs.writeFileSync(outside, "s");

      expect(await invoke("shell:show-export", inside)).toBe(true);
      for (const hostile of [
        outside,
        path.join(mockUserDataDir, "exports", "..", "secret.txt"),
        `${mockUserDataDir}/exports/../../../etc/passwd`,
        "/etc/passwd",
        42,
      ]) {
        expect(await invoke("shell:show-export", hostile)).toBe(false);
      }
      expect(mockShowItemInFolder.mock.calls).toEqual([[inside]]);
    });

    it("loads a model only from inside the app's data folder, not a sibling whose name starts the same", async () => {
      const inside = path.join(mockUserDataDir, "media", "model.obj");
      fs.mkdirSync(path.dirname(inside), { recursive: true });
      fs.writeFileSync(inside, "v 0 0 0");
      await expect(invoke("media:load-model", { filePath: inside })).resolves.toMatchObject({ format: "obj" });

      const sibling = `${mockUserDataDir}-other`;
      fs.mkdirSync(sibling, { recursive: true });
      fs.writeFileSync(path.join(sibling, "model.obj"), "v 1 1 1 sibling-data");
      try {
        for (const hostile of [
          path.join(sibling, "model.obj"),
          path.join(mockUserDataDir, "..", `${path.basename(mockUserDataDir)}-other`, "model.obj"),
          path.join(mockUserDataDir, "..", "..", "etc", "passwd.obj"),
        ]) {
          await expect(invoke("media:load-model", { filePath: hostile })).rejects.toThrow(/outside the app data/);
        }
      } finally {
        fs.rmSync(sibling, { recursive: true, force: true });
      }
    });

    it("writes a bundle only where the person chose in the save dialog, never to a path the renderer made up", async () => {
      const { project, job } = seedReport();
      const victim = path.join(mockUserDataDir, "victim.txt");
      fs.writeFileSync(victim, "important");
      const elsewhere = path.join(mockUserDataDir, "..", `${path.basename(mockUserDataDir)}-planted`, "x.zip");

      for (const destination of [victim, elsewhere, `${mockUserDataDir}/exports/../../evil.zip`]) {
        await expect(
          invoke("report:export-bundle", { projectId: project.id, jobId: job.id, format: "zip", destination, includePdf: false })
        ).rejects.toThrow(/destination/i);
      }
      expect(fs.readFileSync(victim, "utf8")).toBe("important");
      expect(fs.existsSync(elsewhere)).toBe(false);

      // The real flow: the person picks a place, and the export goes there.
      const chosen = path.join(mockUserDataDir, "chosen", "bundle.zip");
      fs.mkdirSync(path.dirname(chosen), { recursive: true });
      mockShowSaveDialog.mockResolvedValueOnce({ canceled: false, filePath: chosen });
      expect(await invoke("dialog:pick-export-destination", { format: "zip" })).toBe(chosen);
      const result = await invoke("report:export-bundle", {
        projectId: project.id,
        jobId: job.id,
        format: "zip",
        destination: chosen,
        includePdf: false,
      });
      expect(result).toMatchObject({ bundlePath: chosen });
      expect(fs.existsSync(chosen)).toBe(true);

      // No destination still exports to the app's own folder.
      const own = (await invoke("report:export-bundle", { projectId: project.id, jobId: job.id, format: "zip", includePdf: false })) as {
        bundlePath: string;
      };
      expect(own.bundlePath.startsWith(path.join(mockUserDataDir, "exports", "bundles"))).toBe(true);
    });
  });

  describe("non-http(s) URLs to shell.openExternal", () => {
    const login = (authUrl: string) =>
      mockStartChatGptLogin.mockResolvedValueOnce({ loginId: "login-1", authUrl, completion: Promise.resolve() });

    it.each([
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "forge-app://index.html",
      "smb://attacker.example/share",
      "ms-settings:",
      "not a url",
    ])("never opens %s, and cancels the login", async (authUrl) => {
      login(authUrl);
      await expect(invoke("codex:login")).rejects.toThrow(/http/i);
      expect(mockOpenExternal).not.toHaveBeenCalled();
      expect(mockCancelLogin).toHaveBeenCalledWith("login-1");
    });

    it("opens an https sign-in page", async () => {
      login("https://auth.openai.com/oauth/authorize?client_id=x");
      await expect(invoke("codex:login")).resolves.toMatchObject({ started: true });
      expect(mockOpenExternal).toHaveBeenCalledWith("https://auth.openai.com/oauth/authorize?client_id=x");
    });
  });
});

/* ------------------------------------------------------------------------ */
/* 4. Start and cancel go through to the pipeline                            */
/* ------------------------------------------------------------------------ */

describe("starting and cancelling an analysis reaches the pipeline", () => {
  const readyProject = async () => {
    await invoke("config:save", { useMockAgents: true });
    const project = (await invoke("project:create", "Kettle")) as { id: string };
    await invoke("settings:accept-disclaimer", project.id);
    return project;
  };

  it("refuses to start before the disclaimer is accepted, and never calls the pipeline", async () => {
    await invoke("config:save", { useMockAgents: true });
    const project = (await invoke("project:create", "Kettle")) as { id: string };
    await expect(invoke("analysis:start", { projectId: project.id })).rejects.toThrow(/Disclaimers/);
    expect(mockExecute).not.toHaveBeenCalled();
    expect(listJobs(db!, project.id)).toEqual([]);
  });

  it("starts a job and hands the pipeline that job, project and options", async () => {
    const project = await readyProject();
    const job = (await invoke("analysis:start", { projectId: project.id, forceReparse: true })) as { id: string; status: string };
    expect(job.status).toBe("running");
    expect(mockExecute).toHaveBeenCalledTimes(1);
    const context = mockExecute.mock.calls[0][0] as { jobId: string; projectId: string; forceReparse: boolean; abortSignal: AbortSignal };
    expect(context).toMatchObject({ jobId: job.id, projectId: project.id, forceReparse: true });
    expect(context.abortSignal.aborted).toBe(false);
    // The string form the renderer also sends.
    await invoke("analysis:start", project.id);
    expect(mockExecute.mock.calls[1][0]).toMatchObject({ projectId: project.id, forceReparse: false });
  });

  it("cancels a running job through to the pipeline's abort signal", async () => {
    const project = await readyProject();
    const job = (await invoke("analysis:start", { projectId: project.id })) as { id: string };
    const context = mockExecute.mock.calls[0][0] as { abortSignal: AbortSignal; isCancelled: () => boolean };

    await expect(invoke("analysis:cancel", job.id)).resolves.toEqual({ status: "cancelling" });
    expect(context.abortSignal.aborted).toBe(true);
    expect(context.isCancelled()).toBe(true);
    expect(getJob(db!, job.id).logs.at(-1)).toMatchObject({ status: "cancelled", message: "Cancellation requested by user." });
  });

  it("answers a cancel for an unknown or finished job without error or side effects", async () => {
    const project = await readyProject();
    let finish: () => void = () => undefined;
    mockExecute.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));
    const job = (await invoke("analysis:start", { projectId: project.id })) as { id: string };
    const logsBefore = getJob(db!, job.id).logs.length;

    await expect(invoke("analysis:cancel", "no-such-job")).resolves.toEqual({ status: "not-running" });
    await expect(invoke("analysis:cancel", "")).rejects.toThrow(/Job id is required/);
    expect(getJob(db!, job.id).logs.length).toBe(logsBefore);

    finish();
    await new Promise((resolve) => setImmediate(resolve));
    await expect(invoke("analysis:cancel", job.id)).resolves.toEqual({ status: "not-running" });
  });
});
