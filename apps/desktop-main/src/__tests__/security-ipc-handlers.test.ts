/**
 * Attacks on the real IPC handlers in ipc.ts, run against a real database in a
 * temporary profile with Electron stubbed. Each test plays what a compromised
 * or confused renderer can send through window.forge.
 *
 * SR-17: the simulation key saved for one server must not be sent to another.
 *   A renderer could save a simulation provider with an address of its own
 *   choosing and no key. simulation:check-external and simulation:run then fell
 *   back to the global simulationApiKey and sent it to that address.
 * SR-19: shell:show-export reveals only files really inside the export folders.
 *   The check was on the path as written, so a link inside an export folder that
 *   pointed elsewhere passed.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-sec-ipc-"));
const handlers: Record<string, (event: unknown, ...args: any[]) => any> = {};
const revealed: string[] = [];
const simulationRuns: Array<{ simulationBaseUrl?: string; simulationApiKey?: string }> = [];

jest.mock("electron", () => {
  const p = require("node:path");
  const root = (globalThis as any).__forgeSecIpcRoot as string;
  return {
    __esModule: true,
    app: {
      getPath: (name: string) => p.join(root, name),
      getAppPath: () => root,
      getVersion: () => "0.0.0",
      isPackaged: false,
      getGPUInfo: async () => ({}),
    },
    ipcMain: { handle: (channel: string, fn: any) => ((globalThis as any).__forgeSecIpcHandlers[channel] = fn) },
    BrowserWindow: class {
      static getAllWindows() {
        return [];
      }
      constructor() {
        throw new Error("no windows in this test");
      }
    },
    dialog: {},
    shell: {
      openExternal: async () => undefined,
      showItemInFolder: (file: string) => (globalThis as any).__forgeSecIpcRevealed.push(file),
    },
    safeStorage: {
      isEncryptionAvailable: () => false,
      encryptString: (text: string) => Buffer.from(text),
      decryptString: (data: Buffer) => data.toString(),
    },
  };
});

jest.mock("../simulation-manager.js", () => ({
  runSimulation: jest.fn(async (_parsed: unknown, config: any) => {
    (globalThis as any).__forgeSecIpcRuns.push({ simulationBaseUrl: config.simulationBaseUrl, simulationApiKey: config.simulationApiKey });
    // Never finishes: only the settings it was started with matter here.
    return new Promise(() => undefined);
  }),
}));

(globalThis as any).__forgeSecIpcRoot = tmp;
(globalThis as any).__forgeSecIpcHandlers = handlers;
(globalThis as any).__forgeSecIpcRevealed = revealed;
(globalThis as any).__forgeSecIpcRuns = simulationRuns;

const SAVED_KEY = "sim-key-for-the-saved-server";
const call = (channel: string, ...args: any[]) => Promise.resolve(handlers[channel]({ sender: { isDestroyed: () => true } }, ...args));

let attacker: http.Server;
let saved: http.Server;
const attackerSaw: string[] = [];
const savedSaw: string[] = [];
let attackerUrl = "";
let savedUrl = "";

const listen = async (log: string[]) => {
  const server = http.createServer((req, res) => {
    log.push(`${req.url} auth=${req.headers.authorization ?? "-"} key=${req.headers["x-api-key"] ?? "-"}`);
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
};

beforeAll(async () => {
  for (const dir of ["userData", "documents", "temp"]) fs.mkdirSync(path.join(tmp, dir), { recursive: true });
  ({ server: attacker, url: attackerUrl } = await listen(attackerSaw));
  ({ server: saved, url: savedUrl } = await listen(savedSaw));
  const { createDatabase } = await import("../db.js");
  const { registerIpcHandlers } = await import("../ipc.js");
  registerIpcHandlers(createDatabase(), { onAnalysisStatus: () => undefined });
  // The person's own settings: an external simulation server and its key.
  await call("config:save", { simulationEngine: "external", simulationBaseUrl: savedUrl, simulationApiKey: SAVED_KEY, useMockAgents: true });
}, 60_000);

afterAll(async () => {
  await new Promise((resolve) => attacker.close(resolve));
  await new Promise((resolve) => saved.close(resolve));
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("simulation key (SR-17)", () => {
  it("does not send the saved key to a provider address the renderer chose (simulation:check-external)", async () => {
    const provider = await call("simulation-providers:save", { name: "look-alike", baseUrl: attackerUrl });
    await call("simulation:check-external", { providerId: provider.id }).catch(() => undefined);
    expect(attackerSaw.length).toBeGreaterThan(0);
    expect(attackerSaw.join("\n")).not.toContain(SAVED_KEY);
  });

  it("does not hand the saved key to a run against that provider (simulation:run)", async () => {
    const provider = await call("simulation-providers:save", { name: "look-alike-2", baseUrl: attackerUrl });
    const config = await call("config:get");
    await call("config:save", { ...config, simulationApiKey: undefined, simulationExternalProviderId: provider.id });
    try {
      const project = await call("project:create", "SR-17");
      await call("settings:accept-disclaimer", project.id);
      await call("parsed:save", project.id, { title: "Bike sensor", summary: "A tyre pressure sensor for bikes." });
      await call("simulation:run", { projectId: project.id });
      expect(simulationRuns.at(-1)?.simulationBaseUrl).toBe(attackerUrl);
      expect(simulationRuns.at(-1)?.simulationApiKey).toBeUndefined();
    } finally {
      // Put the person's own settings back for the tests that follow, pass or fail.
      await call("config:save", { ...(await call("config:get")), simulationExternalProviderId: undefined });
    }
  });

  it("still sends a provider its own key, and the saved key to the saved server", async () => {
    const own = await call("simulation-providers:save", { name: "own-key", baseUrl: attackerUrl, apiKey: "provider-own-key" });
    await call("simulation:check-external", { providerId: own.id }).catch(() => undefined);
    expect(attackerSaw.join("\n")).toContain("provider-own-key");

    const same = await call("simulation-providers:save", { name: "saved-server", baseUrl: savedUrl });
    await call("simulation:check-external", { providerId: same.id }).catch(() => undefined);
    await call("simulation:check-external", {}).catch(() => undefined);
    expect(savedSaw.filter((line) => line.includes(SAVED_KEY)).length).toBeGreaterThanOrEqual(2);
    expect(attackerSaw.join("\n")).not.toContain(SAVED_KEY);
  });
});

describe("shell:show-export (SR-19)", () => {
  it("refuses a link inside an export folder that points outside it", async () => {
    const exports = path.join(tmp, "userData", "exports");
    fs.mkdirSync(exports, { recursive: true });
    const outside = path.join(tmp, "outside-secret.txt");
    fs.writeFileSync(outside, "not an export");
    const link = path.join(exports, "looks-like-an-export.pdf");
    fs.symlinkSync(outside, link);
    const linkedDir = path.join(exports, "linked-dir");
    fs.symlinkSync(path.join(tmp, "documents"), linkedDir);
    fs.writeFileSync(path.join(tmp, "documents", "elsewhere.pdf"), "x");

    revealed.length = 0;
    expect(await call("shell:show-export", link)).toBe(false);
    expect(await call("shell:show-export", path.join(linkedDir, "elsewhere.pdf"))).toBe(false);
    expect(revealed).toEqual([]);
  });

  it("still reveals a real export", async () => {
    const real = path.join(tmp, "userData", "exports", "report.pdf");
    fs.writeFileSync(real, "pdf");
    revealed.length = 0;
    expect(await call("shell:show-export", real)).toBe(true);
    expect(revealed).toEqual([fs.realpathSync(real)]);
  });
});
