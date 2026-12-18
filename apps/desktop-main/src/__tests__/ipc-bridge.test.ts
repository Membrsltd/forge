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

import childProcess from "node:child_process";
import * as cadEngine from "../cad-engine.js";
import * as llmModule from "../integrations/llm.js";
import { MAX_VIDEO_BYTES, registerIpcHandlers } from "../ipc.js";
import { openWebLink, toWebUrl } from "../shell.js";
import { createDatabase, createJob, createProject, getJob, getLatestReport, listJobs, listProjects, saveReport, saveReportMedia } from "../db.js";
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
  "analysis:start", "app:check-update", "cad:check-trellis", "cad:check-trellis-auth",
  // The real-world CAD exports, exposed by preload.cts beside the STL export.
  "cad:export-animation", "cad:export-blueprint-pdf", "cad:export-blueprint-svg", "cad:export-gltf",
  "cad:export-stl",
  "cad:generate-blueprint", "cad:generate-preview", "cad:generate-trellis", "claude:status", "codex:login",
  "codex:logout", "codex:status", "config:get", "config:save", "decisions:add", "decisions:list",
  "dialog:pick-export-destination", "draft:get", "draft:save", "evidence:list", "experiments:list",
  "experiments:save", "gpu:cancel", "gpu:detect", "gpu:download-weights", "gpu:install", "gpu:remove",
  "gpu:weights-status",
  // Grok Imagine: the connection status in Settings and concept videos in the Media tab.
  "grok:status",
  "labs:probe", "local:list-models", "media:generate-image", "media:generate-video", "media:list",
  "media:list-by-project", "media:load-model", "media:save-video", "openai:list-models", "parsed:get",
  "parsed:save", "project:create", "project:delete", "project:list", "project:rename", "report:by-job",
  "report:export-bundle", "report:export-compliance-pack", "report:export-exec-pdf",
  "report:export-exec-reel", "report:export-pitch-pack", "report:export-rfq-pack",
  "report:generate-assumption-map", "report:latest", "report:list-bundles", "research:browser",
  "research:open", "research:test", "roadmap:generate-sop", "run:record", "settings:accept-disclaimer",
  "settings:get", "setup:connect", "setup:detect", "shell:set-theme", "shell:show-export",
  "simulation-providers:delete", "simulation-providers:list", "simulation-providers:save",
  // The Simulator Lab: a long run the person can pause, resume and stop.
  "simlab:get", "simlab:list", "simlab:pause", "simlab:resume", "simlab:start", "simlab:stop",
  "simulation:check-external", "simulation:export-bom", "simulation:generate-build-plan",
  "simulation:generate-infographic", "simulation:run", "system:get-gpu-info", "system:get-openscad",
];
const ALLOWED_LISTEN = ["analysis:status", "gpu:progress", "shell:command", "shell:focus", "simlab:events"];
/** Registered in ipc.ts but deliberately not exposed: the renderer cannot reach it. */
/*
 * cad:export-source is registered but not exposed by preload.cts: the report
 * viewer's buttons invoke the four file exports, and the renderer has no way
 * to reach this one. Listing it here keeps that true -- exposing it later
 * fails the check above until it is moved to ALLOWED_INVOKE deliberately.
 */
const REGISTERED_NOT_EXPOSED = ["cad:export-source", "idea:parse-freetext"];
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

  it("has no live licence key, and the one old builds stored is only ever dropped", () => {
    // Corrected after the review of 7fa6497: this said "no licence key
    // anywhere", but builds before 1b31a2f stored licenseKey in config.json and
    // such files still exist. The only mention allowed is env.ts's list of
    // retired fields, which are dropped before config reaches the renderer
    // (QA-022 checks that at run time). A licence key anywhere else, or a new
    // licence field, fails here and must be made a secret field.
    for (const file of ["ipc.ts", "db.ts"]) {
      expect(fs.readFileSync(path.resolve(__dirname, "..", file), "utf8")).not.toMatch(/licen[cs]e_?key/i);
    }
    const env = fs.readFileSync(path.resolve(__dirname, "..", "env.ts"), "utf8");
    const mentions = env.split("\n").filter((line) => /licen[cs]e_?key/i.test(line));
    expect(mentions.filter((line) => !/^const RETIRED_SECRET_FIELDS = \["licenseKey"\] as const;$/.test(line) && !/^ \* /.test(line))).toEqual([]);
    expect(env).toMatch(/for \(const field of RETIRED_SECRET_FIELDS\) delete redacted\[field\];/);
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
      ).rejects.toThrow(/parsed idea|parsed\.[a-zA-Z]+ must be/i);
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
      await expect(invoke("project:create", HUGE)).rejects.toThrow(/too large|is too long/i);
      expect(listProjects(db!)).toEqual([]);
    });

    it("rejects a 2 MB draft field, and stores nothing", async () => {
      const project = createProject(db!, "Kettle");
      const draft = { title: "t", summary: "s", description: HUGE, constraints: "", assumptions: "", targetUsers: "", environment: "" };
      await expect(invoke("draft:save", project.id, draft)).rejects.toThrow(/too large|is too long/i);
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
      ]) {
        expect(await invoke("shell:show-export", hostile)).toBe(false);
      }
      await expect((async () => invoke("shell:show-export", 42))()).rejects.toThrow(/filePath must be text/);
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

    /*
     * QA-028 (fixed, QA_FINDINGS.md): media:load-model used to check the path
     * by name only, not where the file really is, so a link inside the app's
     * folder read a file outside it. It now calls isRealPathInside, the check
     * shell:show-export already used, so the link is refused. The it.failing
     * pin is gone with the finding.
     */
    it("QA-028: refuses a model whose link inside the app's folder leads to a file outside it", async () => {
      const outside = fs.mkdtempSync(path.join(os.tmpdir(), "forge-outside-"));
      try {
        fs.writeFileSync(path.join(outside, "secret.obj"), "v 9 9 9 outside-data");
        fs.mkdirSync(path.join(mockUserDataDir, "media"), { recursive: true });
        const link = path.join(mockUserDataDir, "media", "link.obj");
        fs.symlinkSync(path.join(outside, "secret.obj"), link);
        await expect(invoke("media:load-model", { filePath: link })).rejects.toThrow(/outside the app data/);
      } finally {
        fs.rmSync(outside, { recursive: true, force: true });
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
    await expect(invoke("analysis:cancel", "")).rejects.toThrow(/Job id is required|jobId is not a valid id/);
    expect(getJob(db!, job.id).logs.length).toBe(logsBefore);

    finish();
    await new Promise((resolve) => setImmediate(resolve));
    await expect(invoke("analysis:cancel", job.id)).resolves.toEqual({ status: "not-running" });
  });
});

/* ------------------------------------------------------------------------ */
/* Review of 7fa6497: ids used in file names, more wrong types, legacy keys  */
/* ------------------------------------------------------------------------ */

describe("ids sent by the renderer never steer a file outside the app's folders (QA-020)", () => {
  const escapeDir = () => `${mockUserDataDir}-escape`;
  const hostileIds = () => [
    `x/${"../".repeat(12)}${escapeDir().slice(1)}/pwn`, // ../ out to an absolute place
    path.join(escapeDir(), "pwn"), // an absolute path
    "a/b",
    "a\\b",
    "C:\\Windows\\System32\\pwn", // a drive letter
    "",
    42,
    null,
    {},
    ["id"],
  ];
  const payloadFor = (channel: string, projectId: unknown, jobId: unknown) =>
    channel === "media:save-video"
      ? { projectId, jobId, mime: "video/webm", data: new Uint8Array([1, 2, 3]).buffer }
      : channel === "report:export-bundle"
        ? { projectId, jobId, format: "zip", includePdf: false }
        // Only media:generate-image and media:generate-video take a prompt. Sending one to a CAD
        // channel is refused as an unexpected field, which would have passed
        // this test for the wrong reason: the hostile id is what it checks.
        : channel === "media:generate-image" || channel === "media:generate-video"
          ? { projectId, jobId, prompt: "p", label: "l" }
          : channel === "cad:export-stl"
            ? { projectId, jobId }
            : { projectId, jobId, label: "l" };
  const filesUnder = (dir: string): string[] =>
    fs.existsSync(dir)
      ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
          entry.isDirectory() ? filesUnder(path.join(dir, entry.name)) : [path.join(dir, entry.name)]
        )
      : [];

  afterEach(() => fs.rmSync(escapeDir(), { recursive: true, force: true }));

  it.each([
    "media:save-video",
    "media:generate-image",
    "media:generate-video",
    "cad:export-stl",
    "cad:generate-blueprint",
    "cad:generate-preview",
    "report:export-bundle",
  ])("%s refuses a hostile or mismatched project or job id, and writes nothing outside", async (channel) => {
    const { project, job } = seedReport();
    const other = createProject(db!, "Other");
    for (const hostile of hostileIds()) {
      await expect(invoke(channel, payloadFor(channel, project.id, hostile))).rejects.toThrow(/project|job/i);
      await expect(invoke(channel, payloadFor(channel, hostile, job.id))).rejects.toThrow(/project|job/i);
    }
    // Both real, but the job belongs to another project.
    await expect(invoke(channel, payloadFor(channel, other.id, job.id))).rejects.toThrow(/project|job/i);
    expect(filesUnder(escapeDir())).toEqual([]);
    // Nothing named after the hostile id anywhere it could land: the app's folder and its siblings.
    const siblings = fs
      .readdirSync(path.dirname(mockUserDataDir))
      .filter((name) => name.startsWith(path.basename(mockUserDataDir)))
      .map((name) => path.join(path.dirname(mockUserDataDir), name));
    expect(siblings.flatMap(filesUnder).filter((file) => /pwn/.test(file))).toEqual([]);
  }, 30_000);

  it("does not follow a symbolic link planted where an export is written", async () => {
    const { project, job } = seedReport();
    fs.mkdirSync(escapeDir(), { recursive: true });
    const victim = path.join(escapeDir(), "victim.txt");
    fs.writeFileSync(victim, "keep me");
    const exportsDir = path.join(mockUserDataDir, "exports");
    fs.mkdirSync(exportsDir, { recursive: true });
    fs.symlinkSync(victim, path.join(exportsDir, `prototype-${job.id}.stl`));

    await expect(invoke("cad:export-stl", { projectId: project.id, jobId: job.id })).rejects.toThrow(/link|outside/i);
    expect(fs.readFileSync(victim, "utf8")).toBe("keep me");
  });

  it("still saves a video and exports a model for a real project and job", async () => {
    const { project, job } = seedReport();
    const video = (await invoke("media:save-video", payloadFor("media:save-video", project.id, job.id))) as { filePath: string };
    expect(video.filePath.startsWith(path.join(mockUserDataDir, "media"))).toBe(true);
    const stl = (await invoke("cad:export-stl", { projectId: project.id, jobId: job.id })) as { filePath?: string; stlPath?: string };
    expect(JSON.stringify(stl)).toContain(path.join(mockUserDataDir, "exports"));
  });
});

describe("more payloads of the wrong type are refused (QA-021)", () => {
  it("does not start a job for a project id that is not text, even with the disclaimer accepted", async () => {
    await invoke("config:save", { useMockAgents: true });
    const project = (await invoke("project:create", "Kettle")) as { id: string };
    await invoke("settings:accept-disclaimer", project.id);
    for (const bad of [[project.id], { projectId: [project.id] }, { projectId: 7 }]) {
      await expect(invoke("analysis:start", bad)).rejects.toThrow(/project id|projectId is not a valid id|payload must be an object/i);
    }
    expect(mockExecute).not.toHaveBeenCalled();
    expect(listJobs(db!, project.id)).toEqual([]);
  });

  it("refuses a decision with fields of the wrong type or an unknown status, and stores nothing", async () => {
    const { project, job } = seedReport();
    for (const bad of [
      { decision: 42 },
      { decision: { a: 1 } },
      { decision: "Go", owner: ["x"] },
      { decision: "Go", status: "bogus" },
      { decision: "Go", rationale: 5 },
    ]) {
      await expect(invoke("decisions:add", { projectId: project.id, jobId: job.id, ...bad })).rejects.toThrow(/decision|payload(\.[a-zA-Z]+)? (must be|has an unexpected field)/i);
    }
    expect(await invoke("decisions:list", { projectId: project.id })).toEqual([]);
    await expect(
      invoke("decisions:add", { projectId: project.id, jobId: job.id, decision: "Go", owner: "Ana", status: "approved" })
    ).resolves.toMatchObject({ decision: "Go", status: "approved" });
  });

  it("refuses an experiment with fields of the wrong type or an unknown status, and stores nothing", async () => {
    const { project, job } = seedReport();
    const base = { id: "e1", projectId: project.id, jobId: job.id, title: "Drop test", status: "planned" };
    for (const bad of [{ title: 42 }, { status: "bogus" }, { costEstimate: "lots" }, { notes: { a: 1 } }, { title: "" }]) {
      await expect(invoke("experiments:save", { ...base, ...bad })).rejects.toThrow(/experiment|payload(\.[a-zA-Z]+)? (must be|has an unexpected field)/i);
    }
    expect(await invoke("experiments:list", { projectId: project.id })).toEqual([]);
    // What the renderer really sends, timestamps included.
    await expect(
      invoke("experiments:save", { ...base, costEstimate: 120, createdAt: "2026-12-17T00:00:00Z", updatedAt: "2026-12-17T00:00:00Z" })
    ).resolves.toMatchObject({ title: "Drop test", status: "planned", costEstimate: 120 });
  });

  it("refuses a config that is not an object, and keeps the settings as they were", async () => {
    await invoke("config:save", { llmProvider: "openai", openaiModel: "gpt-x", researchMode: "off" });
    const before = await invoke("config:get");
    for (const bad of ["hello", 42, ["a"], null]) {
      await expect(invoke("config:save", bad)).rejects.toThrow(/settings|config must be an object/i);
    }
    expect(await invoke("config:get")).toEqual(before);
  });

  it("refuses to rename a project to something that is not text, and keeps its name", async () => {
    const project = createProject(db!, "Kettle");
    for (const bad of [42, null, { name: "x" }, ["x"]]) {
      await expect(invoke("project:rename", project.id, bad)).rejects.toThrow(/name/i);
    }
    expect(listProjects(db!).find((p) => p.id === project.id)?.name).toBe("Kettle");
  });
});

describe("a licence key left by an old build never reaches the renderer (QA-022)", () => {
  it("does not return a legacy licenseKey from an old config.json", async () => {
    const legacyKey = "FAI1.legacy-licence-key-from-0.2";
    fs.writeFileSync(
      path.join(mockUserDataDir, "config.json"),
      JSON.stringify({ llmProvider: "openai", openaiModel: "gpt-x", licenseKey: legacyKey })
    );
    const read = await invoke("config:get");
    expect(JSON.stringify(read)).not.toContain(legacyKey);
    expect(read).toMatchObject({ llmProvider: "openai", openaiModel: "gpt-x" });
    expect(JSON.stringify(await invoke("config:save", read))).not.toContain(legacyKey);
  });
});

describe("what the review found untested (item 5)", () => {
  it("saves and reads back a valid draft and a valid parsed idea through the handlers", async () => {
    const project = createProject(db!, "Kettle");
    const draft = {
      title: "Kettle",
      summary: "A kettle that boils faster",
      /*
       * Long, but a real brief. The other half of this work caps one field at
       * 200,000 characters and has its own test that a larger one is refused
       * (ipc-validate.ts, "rejects a 2 MB draft field"), so the two disagreed
       * on whether 280,000 is a valid brief. The cap is kept, because refusing
       * an absurd field is the stronger claim, and this still round-trips a
       * description far longer than any brief written by hand.
       */
      description: "d".repeat(199_000),
      constraints: "Under 2 kW",
      assumptions: "Mains power",
      targetUsers: "Home cooks",
      environment: "Kitchen",
    };
    await invoke("draft:save", project.id, draft);
    expect(await invoke("draft:get", project.id)).toMatchObject(draft);

    const parsed = {
      title: "Kettle",
      summary: "A kettle that boils faster",
      constraints: ["Under 2 kW"],
      assumptions: ["Mains power"],
      targetUsers: ["Home cooks"],
      environment: ["Kitchen"],
      risks: ["Scale build-up"],
    };
    await invoke("parsed:save", project.id, parsed);
    expect(await invoke("parsed:get", project.id)).toMatchObject(parsed);
  });

  it("refuses an oversized text field on every registered channel, before its handler runs", async () => {
    const channels = [...mockHandlers.keys()];
    expect(channels.length).toBeGreaterThan(70);
    const notRefused: string[] = [];
    for (const channel of channels) {
      for (const args of [[HUGE], [{ projectId: "p", nested: { note: HUGE } }]]) {
        /*
         * What this asks is that no channel lets an oversized field reach its
         * handler. The channel's own rule runs before the request-wide cap, so
         * for many channels the probe is refused even earlier -- the wrong
         * arity, the wrong type, an id that is not an id -- and the message
         * then names that instead of the size. An IpcInputError is raised only
         * by the input checking, before any handler body runs, so the error's
         * type is what proves the claim; "nothing ran" is asserted below.
         */
        const outcome = await invoke(channel, ...args).then(
          () => "resolved",
          (error: Error) =>
            error.name === "IpcInputError" || /too large|is too long/.test(error.message)
              ? "refused"
              : `other (${error.name}): ${error.message.slice(0, 60)}`
        );
        if (outcome !== "refused") notRefused.push(`${channel}: ${outcome}`);
      }
    }
    expect(notRefused).toEqual([]);
    expect(listProjects(db!)).toEqual([]); // nothing ran
    expect(mockOpenExternal).not.toHaveBeenCalled();
  });

  describe("links the window opens (main.ts, through shell.ts)", () => {
    it.each([
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "forge-app://index.html",
      "forge-media:///etc/passwd",
      "smb://attacker.example/share",
      "vscode://file/etc/passwd",
      "ms-settings:",
      "not a url",
      "",
    ])("never opens %s", async (target) => {
      const open = jest.fn(async (_url: string) => undefined);
      await expect(openWebLink(target, open)).resolves.toBe(false);
      expect(open).not.toHaveBeenCalled();
      expect(toWebUrl(target)).toBeNull();
    });

    it("opens http and https pages, and reports an opener that fails", async () => {
      const open = jest.fn(async (_url: string) => undefined);
      await expect(openWebLink("https://forge.example/docs", open)).resolves.toBe(true);
      await expect(openWebLink("http://localhost:3000/", open)).resolves.toBe(true);
      expect(open.mock.calls).toEqual([["https://forge.example/docs"], ["http://localhost:3000/"]]);
      await expect(openWebLink("https://x.example", async () => Promise.reject(new Error("no")))).resolves.toBe(false);
    });

    it("is what main.ts uses for page links, new windows and menu items", () => {
      const main = fs.readFileSync(path.resolve(__dirname, "..", "main.ts"), "utf8");
      /*
       * Both halves of this work guarded this, each with its own helper and
       * each with a test naming it, so openExternalUrl calls both: the URL is
       * first narrowed to http(s) by externalHttpUrl (exec-guards.ts), then
       * opened through openWebLink (shell.ts), which reports an opener that
       * failed. This checks both are on the path to openExternal.
       */
      expect(main).toMatch(/const openExternalUrl = async \(target: string\)/);
      expect(main).toMatch(/externalHttpUrl\(target\)/);
      expect(main).toMatch(/openWebLink\(url, \(safe\) => shell\.openExternal\(safe\)\)/);
      // Every openExternal in main.ts goes through that one helper.
      expect(main.match(/shell\.openExternal\(/g)).toHaveLength(1);
      expect(main.match(/openExternalUrl\(url\)/g)?.length).toBeGreaterThanOrEqual(3);
    });
  });
});

/* ------------------------------------------------------------------------ */
/* Review of 553e422: three more export channels, more types, total size     */
/* ------------------------------------------------------------------------ */

describe("review of 553e422", () => {
  const escapeDir = () => `${mockUserDataDir}-escape`;
  const filesUnder = (dir: string): string[] =>
    fs.existsSync(dir)
      ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
          entry.isDirectory() ? filesUnder(path.join(dir, entry.name)) : [path.join(dir, entry.name)]
        )
      : [];
  const strayFiles = () =>
    fs
      .readdirSync(path.dirname(mockUserDataDir))
      .filter((name) => name.startsWith(path.basename(mockUserDataDir)))
      .map((name) => path.join(path.dirname(mockUserDataDir), name))
      .flatMap(filesUnder)
      .filter((file) => /pwn/.test(file));
  const hostileIds = () => [
    `x/${"../".repeat(12)}${escapeDir().slice(1)}/pwn`,
    path.join(escapeDir(), "pwn"),
    "a/b",
    "a\\b",
    "C:\\Windows\\System32\\pwn",
    "",
    42,
    null,
    {},
    ["id"],
  ];
  // A finished job whose report has a simulation, so every export has something to write.
  const seedSimulation = () => {
    const project = createProject(db!, "Kettle");
    const job = createJob(db!, project.id, ["parse"]);
    saveReport(db!, project.id, job.id, {
      reportVersion: 1,
      summary: "A faster kettle",
      simulation: {
        summary: "Boils in 90 s",
        confidence: 80,
        findings: [],
        materials: [{ item: "Steel shell", quantity: "1", criticality: "high", notes: "" }],
      },
    } as unknown as ReportPayload);
    return { project, job };
  };
  // Trellis needs a server address, a concept image and an answer from the server.
  const prepareTrellis = async (projectId: string, jobId: string) => {
    await invoke("config:save", { trellisBaseUrl: "http://127.0.0.1:9" });
    const mediaDir = path.join(mockUserDataDir, "media");
    fs.mkdirSync(mediaDir, { recursive: true });
    const image = path.join(mediaDir, "concept.png");
    fs.writeFileSync(image, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    saveReportMedia(db!, { projectId, jobId, kind: "image", label: "Concept render", mime: "image/png", filePath: image });
    return jest.spyOn(globalThis, "fetch").mockImplementation(async () =>
      new Response(JSON.stringify({ meshBase64: Buffer.from("o mesh").toString("base64"), meshMime: "model/obj" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
  };
  const payloadFor = (channel: string, projectId: unknown, jobId: unknown) =>
    channel === "simulation:export-bom" ? { projectId, jobId, format: "csv" } : { projectId, jobId, label: "l" };

  afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(escapeDir(), { recursive: true, force: true });
  });

  describe("the three later channels, twice in one millisecond", () => {
    const channels = ["simulation:export-bom", "simulation:generate-infographic", "cad:generate-trellis"];
    const fileOf = (result: unknown): string => {
      const record = result as { filePath?: string; meshPath?: string } | string;
      return typeof record === "string" ? record : (record.meshPath ?? record.filePath ?? "");
    };

    // QA-075 (open, QA_FINDINGS.md): the bill of materials, the infographic and
    // the Trellis mesh are named with the time in milliseconds alone, so a
    // second one in the same millisecond collides with the first (QA-025 gave
    // videos a random part; these three were not asked for then). Pinned with
    // it.failing: it fails while the finding is open; once fixed, make it an it.
    it.failing.each(channels)("QA-075: %s gives two results in the same millisecond different files", async (channel) => {
      const { project, job } = seedSimulation();
      await prepareTrellis(project.id, job.id);
      jest.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
      const first = fileOf(await invoke(channel, payloadFor(channel, project.id, job.id)));
      const second = fileOf(await invoke(channel, payloadFor(channel, project.id, job.id)));
      expect(first).not.toBe("");
      expect(second).not.toBe(first);
      expect(fs.existsSync(first) && fs.existsSync(second)).toBe(true);
    }, 30_000);
  });

  describe("QA-020, the three channels it missed", () => {
    const channels = ["simulation:export-bom", "simulation:generate-infographic", "cad:generate-trellis"];

    it.each(channels)("%s refuses a hostile or mismatched project or job id, and writes nothing outside", async (channel) => {
      const { project, job } = seedSimulation();
      await prepareTrellis(project.id, job.id);
      const other = createProject(db!, "Other");
      for (const hostile of hostileIds()) {
        await expect(invoke(channel, payloadFor(channel, project.id, hostile))).rejects.toThrow(/project|job/i);
        await expect(invoke(channel, payloadFor(channel, hostile, job.id))).rejects.toThrow(/project|job/i);
      }
      await expect(invoke(channel, payloadFor(channel, other.id, job.id))).rejects.toThrow(/project|job/i);
      expect(filesUnder(escapeDir())).toEqual([]);
      expect(strayFiles()).toEqual([]);
    }, 30_000);

    it.each(channels)("%s does not write through a symbolic link planted at its file name", async (channel) => {
      const { project, job } = seedSimulation();
      await prepareTrellis(project.id, job.id);
      const now = 1_800_000_000_000;
      jest.spyOn(Date, "now").mockReturnValue(now);
      fs.mkdirSync(escapeDir(), { recursive: true });
      const victim = path.join(escapeDir(), "victim.txt");
      fs.writeFileSync(victim, "keep me");
      const planted = {
        "simulation:export-bom": path.join(mockUserDataDir, "exports", `bom-${job.id}-${now}.csv`),
        "simulation:generate-infographic": path.join(mockUserDataDir, "media", `simulation-infographic-${job.id}-${now}.svg`),
        "cad:generate-trellis": path.join(mockUserDataDir, "exports", "trellis", `trellis-${job.id}-${now}.obj`),
      }[channel]!;
      fs.mkdirSync(path.dirname(planted), { recursive: true });
      fs.symlinkSync(victim, planted);
      await expect(invoke(channel, payloadFor(channel, project.id, job.id))).rejects.toThrow(/link|outside/i);
      expect(fs.readFileSync(victim, "utf8")).toBe("keep me");
    });

    it("still exports a bill of materials, an infographic and a Trellis mesh for a real project and job", async () => {
      const { project, job } = seedSimulation();
      const fetchMock = await prepareTrellis(project.id, job.id);
      const bom = (await invoke("simulation:export-bom", payloadFor("simulation:export-bom", project.id, job.id))) as string;
      expect(fs.readFileSync(bom, "utf8")).toContain("Steel shell");
      const info = (await invoke("simulation:generate-infographic", { projectId: project.id, jobId: job.id })) as { filePath: string };
      expect(info.filePath.startsWith(path.join(mockUserDataDir, "media"))).toBe(true);
      const mesh = (await invoke("cad:generate-trellis", { projectId: project.id, jobId: job.id })) as { meshPath: string };
      expect(fs.readFileSync(mesh.meshPath, "utf8")).toBe("o mesh");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  it("does not reveal a link in the export folder that points outside it", async () => {
    fs.mkdirSync(escapeDir(), { recursive: true });
    const secret = path.join(escapeDir(), "secret.txt");
    fs.writeFileSync(secret, "x");
    const exportsDir = path.join(mockUserDataDir, "exports");
    fs.mkdirSync(exportsDir, { recursive: true });
    const link = path.join(exportsDir, "report.zip");
    fs.symlinkSync(secret, link);
    expect(await invoke("shell:show-export", link)).toBe(false);
    // A link folder leading out is refused the same way.
    fs.symlinkSync(escapeDir(), path.join(exportsDir, "linked"));
    expect(await invoke("shell:show-export", path.join(exportsDir, "linked", "secret.txt"))).toBe(false);
    expect(mockShowItemInFolder).not.toHaveBeenCalled();
    // A real export is still revealed.
    const real = path.join(exportsDir, "real.zip");
    fs.writeFileSync(real, "zip");
    expect(await invoke("shell:show-export", real)).toBe(true);
  });

  describe("QA-023: more payloads of the wrong type", () => {
    it("saves a video only from real bytes of a sane size, and writes nothing otherwise", async () => {
      const { project, job } = seedReport();
      const video = (data: unknown) => ({ projectId: project.id, jobId: job.id, mime: "video/webm", data });
      for (const bad of [300_000_000, 3, { length: 3 }, [1, 2, 3], "", "not base64!", new ArrayBuffer(0), true]) {
        await expect(invoke("media:save-video", video(bad))).rejects.toThrow(/video|payload\.data must be binary data or base64 text/i);
      }
      await expect(invoke("media:save-video", video(new ArrayBuffer(MAX_VIDEO_BYTES + 1)))).rejects.toThrow(/video|payload\.data must be binary data or base64 text/i);
      expect(filesUnder(path.join(mockUserDataDir, "media"))).toEqual([]);
      // What the renderer sends, and the same bytes as text (base64).
      const saved = (await invoke("media:save-video", video(new Uint8Array([1, 2, 3]).buffer))) as { filePath: string };
      expect([...fs.readFileSync(saved.filePath)]).toEqual([1, 2, 3]);
      const fromText = (await invoke("media:save-video", video(Buffer.from([4, 5]).toString("base64")))) as { filePath: string };
      expect([...fs.readFileSync(fromText.filePath)]).toEqual([4, 5]);
    });

    it("records a run only with a status the pipeline uses", async () => {
      const project = createProject(db!, "Kettle");
      for (const bad of [42, "bogus", null, ["completed"]]) {
        await expect(invoke("run:record", project.id, bad)).rejects.toThrow(/status/i);
      }
      expect(db!.prepare("SELECT COUNT(*) AS n FROM analysis_runs").get()).toEqual({ n: 0 });
      await expect(invoke("run:record", project.id, "completed")).resolves.toMatchObject({ status: "completed" });
    });

    it("accepts the disclaimer only for a project id that is text", async () => {
      const project = createProject(db!, "Kettle");
      for (const bad of [[project.id], { projectId: project.id }, 42]) {
        await expect(invoke("settings:accept-disclaimer", bad)).rejects.toThrow(/project id|projectId is not a valid id|payload must be an object/i);
      }
      expect(await invoke("settings:get", project.id)).toMatchObject({ disclaimerAcceptedAt: null });
      await invoke("settings:accept-disclaimer", project.id);
      expect(await invoke("settings:get", project.id)).not.toMatchObject({ disclaimerAcceptedAt: null });
    });

    it("names the setting when a value has the wrong type, and keeps the settings as they were", async () => {
      await invoke("config:save", { openaiModel: "gpt-x" });
      const before = await invoke("config:get");
      for (const [field, value] of [
        ["anthropicApiKey", 42],
        ["openaiModel", { a: 1 }],
        ["trellisBaseUrl", ["http://x"]],
        ["omnirouteBaseUrl", 7],
        ["simulationTimeBudgetMinutes", { n: 5 }],
      ] as const) {
        const error = await invoke("config:save", { [field]: value }).catch((e: Error) => e);
        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toContain(field);
        expect((error as Error).message).not.toMatch(/is not a function/);
      }
      expect(await invoke("config:get")).toEqual(before);
    });
  });

  it("refuses a request whose text adds up to too much, even with every field under the limit (QA-024)", async () => {
    const project = createProject(db!, "Kettle");
    const field = "d".repeat(999_999);
    const sevenMb = {
      title: field,
      summary: field,
      description: field,
      constraints: field,
      assumptions: field,
      targetUsers: field,
      environment: field,
    };
    await expect(invoke("draft:save", project.id, sevenMb)).rejects.toThrow(/too large|is too long/);
    expect(await invoke("draft:get", project.id)).toBeNull();
    // A long but real brief is still fine: every field at its own limit.
    await invoke("draft:save", project.id, {
      title: "x".repeat(500),
      summary: "x".repeat(50_000),
      description: "x".repeat(200_000),
      constraints: "x".repeat(50_000),
      assumptions: "x".repeat(50_000),
      targetUsers: "x".repeat(50_000),
      environment: "x".repeat(50_000),
    });
    expect(await invoke("draft:get", project.id)).not.toBeNull();
  });

  it("gives two videos saved in the same millisecond different files (QA-025)", async () => {
    const { project, job } = seedReport();
    jest.spyOn(Date, "now").mockReturnValue(1_800_000_000_000);
    const save = (byte: number) =>
      invoke("media:save-video", { projectId: project.id, jobId: job.id, data: new Uint8Array([byte]).buffer }) as Promise<{ filePath: string }>;
    const first = await save(1);
    const second = await save(2);
    expect(first.filePath).not.toBe(second.filePath);
    expect([...fs.readFileSync(first.filePath)]).toEqual([1]);
    expect([...fs.readFileSync(second.filePath)]).toEqual([2]);
  });

  it("type-checks ipc.ts for the web build too", () => {
    // The web build compiles ipc.ts against its Electron shim, which has no
    // Electron types. Compile it with the web build's settings and require no
    // errors in ipc.ts (errors elsewhere belong to other work).
    const webConfigPath = path.resolve(__dirname, "..", "..", "..", "web", "tsconfig.json");
    const parsed = ts.parseJsonConfigFileContent(
      ts.readConfigFile(webConfigPath, ts.sys.readFile).config,
      ts.sys,
      path.dirname(webConfigPath)
    );
    const program = ts.createProgram(parsed.fileNames, { ...parsed.options, noEmit: true });
    const ipcFile = path.resolve(__dirname, "..", "ipc.ts");
    const source = program.getSourceFile(ipcFile);
    expect(source).toBeDefined();
    const errors = [...program.getSemanticDiagnostics(source), ...program.getSyntacticDiagnostics(source)].map(
      (d) => ts.flattenDiagnosticMessageText(d.messageText, "\n")
    );
    expect(errors).toEqual([]);
  }, 120_000);
});

/* ------------------------------------------------------------------------ */
/* Run simulation again: a cancel during the CAD summary                     */
/* ------------------------------------------------------------------------ */

describe("simulation:run (Run simulation again) cancelled while the CAD summary is built", () => {
  /**
   * Starts a re-run with mock agents and cancels it while the CAD summary is
   * being built. Nothing is started: the CAD summary waits for the cancel,
   * and any program the job would run afterwards (OpenSCAD) is refused here.
   */
  const cancelDuringCad = async (before?: (projectId: string) => void) => {
    const spawn = jest.spyOn(childProcess, "spawnSync").mockImplementation(
      () => ({ pid: 0, status: 1, signal: null, output: [], stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), error: new Error("not run in tests") }) as never
    );
    const cad = jest.spyOn(cadEngine, "buildCadSummary").mockImplementation(
      (_parsed, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
        })
    );
    try {
      await invoke("config:save", { useMockAgents: true });
      const project = (await invoke("project:create", "Kettle")) as { id: string };
      await invoke("settings:accept-disclaimer", project.id);
      await invoke("parsed:save", project.id, {
        title: "Kettle",
        summary: "A kettle that boils faster",
        constraints: ["Under 2 kW"],
        assumptions: ["Mains power"],
        targetUsers: ["Home cooks"],
        environment: ["Kitchen"],
        risks: ["Scale build-up"],
      });
      before?.(project.id);
      const job = (await invoke("simulation:run", { projectId: project.id })) as { id: string };
      const until = async (done: () => boolean) => {
        for (let i = 0; i < 400 && !done(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
        expect(done()).toBe(true);
      };
      await until(() => cad.mock.calls.length === 1); // the simulation is done; the CAD summary is being built
      await expect(invoke("analysis:cancel", job.id)).resolves.not.toMatchObject({ status: "not-running" });
      await until(() => getJob(db!, job.id)?.status !== "running");
      // Let anything the job would still do after finishing run its course.
      await new Promise((resolve) => setTimeout(resolve, 50));
      const runs = (db!.prepare("SELECT status FROM analysis_runs WHERE project_id = ?").all(project.id) as { status: string }[]).map((run) => run.status);
      const attempts = db!.prepare("SELECT COUNT(*) AS n FROM simulation_attempts WHERE project_id = ?").get(project.id) as { n: number };
      return { project, job: getJob(db!, job.id)!, runs, attemptsSaved: attempts.n, spawned: spawn.mock.calls.length };
    } finally {
      cad.mockRestore();
      spawn.mockRestore();
    }
  };

  it("ends cancelled: no report saved over the last one, the run recorded as cancelled", async () => {
    const { project, job: after, runs, attemptsSaved, spawned } = await cancelDuringCad();
    expect(after.status).toBe("cancelled");
    expect(after.stages.simulation).toBe("cancelled");
    expect(getLatestReport(db!, project.id)).toBeNull();
    expect(after.logs.map((log) => log.message)).toContain("Simulation cancelled.");
    expect(after.logs.map((log) => log.message)).not.toContain("Simulation generated with Mock (offline).");
    expect(runs).toEqual(["cancelled"]);
    // A cancelled run's attempts are not kept: the next run would treat them as already tried.
    expect(attemptsSaved).toBe(0);
    expect(spawned).toBe(0);
  });

  it("with an earlier report: that report is left as it was", async () => {
    let earlierJob = "";
    const { project, job: after, runs } = await cancelDuringCad((projectId) => {
      earlierJob = createJob(db!, projectId, ["simulation"]).id;
      saveReport(db!, projectId, earlierJob, {
        reportVersion: 1,
        summary: "Earlier report",
        simulation: { summary: "EARLIER SIMULATION", findings: ["kept"], confidence: 64 },
      } as unknown as ReportPayload);
    });
    expect(after.status).toBe("cancelled");
    expect(runs).toEqual(["cancelled"]);
    const latest = getLatestReport(db!, project.id)!;
    expect(latest.jobId).toBe(earlierJob);
    expect(latest.payload.simulation).toEqual({ summary: "EARLIER SIMULATION", findings: ["kept"], confidence: 64 });
  });
});

describe("simulation:run (Run simulation again) cancelled after it has completed", () => {
  it("answers that the run is no longer running, logs nothing on it, and leaves it completed (QA-067)", async () => {
    const spawn = jest.spyOn(childProcess, "spawnSync").mockImplementation(
      () => ({ pid: 0, status: 1, signal: null, output: [], stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), error: new Error("not run in tests") }) as never
    );
    // The blueprint, the first step after the job completes, asks the AI: held
    // here, so the cancel arrives while the job is completed and still working.
    let release: (error: Error) => void = () => undefined;
    const held = new Promise<never>((_resolve, reject) => (release = reject));
    held.catch(() => undefined);
    const chat = jest.fn(() => held);
    jest.spyOn(llmModule, "resolveLlm").mockReturnValue({ provider: "openai", apiKey: "sk-test-held", model: "m" } as never);
    jest.spyOn(llmModule, "createLLMClient").mockReturnValue({ chat } as never);
    try {
      await invoke("config:save", { useMockAgents: true });
      const project = (await invoke("project:create", "Kettle")) as { id: string };
      await invoke("settings:accept-disclaimer", project.id);
      await invoke("parsed:save", project.id, {
        title: "Kettle",
        summary: "A kettle that boils faster",
        constraints: ["Under 2 kW"],
        assumptions: ["Mains power"],
        targetUsers: ["Home cooks"],
        environment: ["Kitchen"],
        risks: ["Scale build-up"],
      });
      const job = (await invoke("simulation:run", { projectId: project.id })) as { id: string };
      const until = async (done: () => boolean) => {
        for (let i = 0; i < 400 && !done(); i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
        expect(done()).toBe(true);
      };
      await until(() => chat.mock.calls.length > 0);
      expect(getJob(db!, job.id)?.status).toBe("completed");

      await expect(invoke("analysis:cancel", job.id)).resolves.toEqual({ status: "not-running" });
      release(new Error("blueprint held by the test"));
      await new Promise((resolve) => setTimeout(resolve, 50));

      const after = getJob(db!, job.id)!;
      expect(after.status).toBe("completed");
      expect(after.stages.simulation).toBe("completed");
      expect(after.logs.map((log) => log.message)).not.toContain("Cancellation requested by user.");
      const runs = (db!.prepare("SELECT status FROM analysis_runs WHERE project_id = ?").all(project.id) as { status: string }[]).map((run) => run.status);
      expect(runs).toEqual(["completed"]);
    } finally {
      release(new Error("blueprint held by the test"));
      jest.restoreAllMocks();
      spawn.mockRestore();
    }
  });
});

describe("idea:parse-freetext (free text to a structured draft)", () => {
  const FIELDS = { title: "", summary: "", description: "", constraints: "", assumptions: "", targetUsers: "", environment: "" };
  /** An OpenAI connection whose replies the test chooses; every request is recorded. */
  const withAi = async (reply: (body: { messages: { content: string }[] }) => Response | Error) => {
    await invoke("config:save", { llmProvider: "openai", openaiApiKey: "sk-test-parse", openaiModel: "gpt-4o-mini" });
    const sent: { url: string; body: { messages: { content: string }[] } }[] = [];
    jest.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const body = JSON.parse(String(init?.body ?? "{}"));
      sent.push({ url, body });
      const answer = reply(body);
      if (answer instanceof Error) throw answer;
      return answer;
    });
    return sent;
  };
  const says = (content: string) =>
    new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });

  afterEach(() => jest.restoreAllMocks());

  it("refuses empty or blank text before asking the AI", async () => {
    const sent = await withAi(() => says("{}"));
    for (const text of ["", "   \n\t ", undefined, 42]) {
      // The channel's input rule refuses a missing or non-text value first,
      // naming the field; the handler's own message covers blank text.
      await expect(
        (async () => invoke("idea:parse-freetext", text))()
      ).rejects.toThrow(/Free-text input is required\.|freetext is required\.|freetext must be text/);
    }
    expect(sent).toEqual([]);
  });

  it("sends very long text whole and returns the fields the AI found", async () => {
    const long = `A kettle that boils faster. ${"It has a wide base and a thin wall. ".repeat(2000)}END-OF-TEXT`;
    const sent = await withAi(() =>
      says('Here it is: {"title": "  Fast kettle ", "summary": "Boils faster.", "description": "Wide base.", "constraints": "Under 2 kW", "assumptions": "", "targetUsers": "Home cooks", "environment": "Kitchen"}')
    );
    await expect(invoke("idea:parse-freetext", long)).resolves.toEqual({
      ...FIELDS, title: "Fast kettle", summary: "Boils faster.", description: "Wide base.", constraints: "Under 2 kW", targetUsers: "Home cooks", environment: "Kitchen",
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].body.messages.at(-1)!.content).toContain(long.trim());
  });

  it("leaves a field the AI left out empty", async () => {
    await withAi(() => says('{"title": "Fast kettle", "summary": "Boils faster."}'));
    await expect(invoke("idea:parse-freetext", "A kettle that boils faster")).resolves.toEqual({ ...FIELDS, title: "Fast kettle", summary: "Boils faster." });
  });

  it("says it could not read the idea when the reply has no JSON in it", async () => {
    await withAi(() => says("Sorry, I can only help with kettles on Tuesdays."));
    await expect(invoke("idea:parse-freetext", "A kettle that boils faster")).rejects.toThrow("Failed to parse idea from free text. Please try again.");
  });

  it("says the same, not a raw parser error, when the reply's JSON is broken", async () => {
    await withAi(() => says('{"title": "Fast kettle", "summary": "Boils faster",}'));
    await expect(invoke("idea:parse-freetext", "A kettle that boils faster")).rejects.toThrow("Failed to parse idea from free text. Please try again.");
  });

  it("takes a list where the AI gave one instead of comma-separated text, and ignores values that are not text", async () => {
    await withAi(() =>
      says('{"title": "Fast kettle", "summary": 42, "constraints": ["Under 2 kW", " Under 30 GBP "], "targetUsers": ["Home cooks", 7], "environment": {"room": "kitchen"}}')
    );
    await expect(invoke("idea:parse-freetext", "A kettle that boils faster")).resolves.toEqual({
      ...FIELDS, title: "Fast kettle", constraints: "Under 2 kW, Under 30 GBP", targetUsers: "Home cooks",
    });
  });

  it("passes on the failure when the AI connection fails mid-parse, and returns nothing", async () => {
    await withAi(() => new TypeError("fetch failed"));
    await expect(invoke("idea:parse-freetext", "A kettle that boils faster")).rejects.toThrow("Network error: fetch failed");
    jest.restoreAllMocks();
    await withAi(() => new Response(JSON.stringify({ error: { message: "The server had an error" } }), { status: 500 }));
    await expect(invoke("idea:parse-freetext", "A kettle that boils faster")).rejects.toThrow("OpenAI error: 500");
  });
});
