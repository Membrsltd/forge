/**
 * The main window's preload must be found in the app as it is really built and run.
 *
 * The sandbox, context isolation and the IPC sender check all assume the main
 * window has its preload. If the path is wrong, Electron just skips the
 * preload: the window still opens, window.forge never exists, and the app does
 * nothing. Jest cannot see this, because it loads main.ts as CommonJS, where
 * the module's folder is found a different way from the ESM build. So this
 * test does not import main.ts. It builds the project with the real tsconfig
 * (ESM, NodeNext), runs the compiled main.js in plain Node with Electron
 * stubbed, and reads back the preload path the window was given.
 *
 * It is run from a different working directory on purpose, so that a path
 * worked out from process.cwd() cannot pass by accident.
 *
 * SECURITY_REVIEW.md: the regression found after SR-12 (see SR-12's row).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const projectDir = path.resolve(__dirname, "..", "..");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "forge-sec-preload-"));
const outDir = path.join(work, "build");
const cwdElsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "forge-sec-cwd-"));

// main.ts's local modules that start the database, IPC and lab runtimes. They
// are irrelevant to where the preload is, so they are replaced with stubs.
const LOCAL_STUBS = [
  "./research-browser.js",
  "./integrations/claude-signin.js",
  "./db.js",
  "./integrations/codex.js",
  "./ipc.js",
  "./labs/gpu-runtime.js",
  "./labs/lab-runner.js",
  "./userdata-migration.js",
];

const writeHarness = () => {
  const localStub = path.join(work, "local-stub.mjs");
  fs.writeFileSync(
    localStub,
    `export const disposeResearchBrowser = () => {};
export const disposeClaudeGateway = () => {};
export const createDatabase = () => ({ prepare: () => ({ get: () => undefined }) });
export const disposeCodexAppServer = async () => {};
export const registerIpcHandlers = () => {};
export const readRuntimeState = async () => null;
export const registerManagedPython = () => {};
export const migratePreviousUserData = () => ({ migrated: false });
`
  );
  const electronStub = path.join(work, "electron-stub.mjs");
  fs.writeFileSync(
    electronStub,
    `const anything = new Proxy(function () {}, {
  get: (_t, key) => (key === "then" ? undefined : anything),
  apply: () => anything,
  construct: () => anything,
});
const withDefaults = (overrides) => new Proxy(overrides, { get: (t, k) => (k in t ? t[k] : anything) });
const userData = ${JSON.stringify(path.join(work, "userData"))};
export const app = withDefaults({
  getPath: () => userData,
  getAppPath: () => userData,
  getVersion: () => "0.0.0",
  whenReady: () => Promise.resolve(),
  requestSingleInstanceLock: () => true,
  commandLine: { appendSwitch() {}, hasSwitch: () => false },
  on() {},
});
export class BrowserWindow {
  constructor(options) {
    // The one thing this harness is for.
    process.stdout.write("PRELOAD=" + options.webPreferences.preload + "\\n");
    process.exit(0);
  }
  static getAllWindows() { return []; }
}
export const ipcMain = { handle() {}, on() {} };
export const protocol = { registerSchemesAsPrivileged() {}, registerFileProtocol() {} };
export const screen = { getAllDisplays: () => [] };
export const nativeTheme = { themeSource: "system", shouldUseDarkColors: false };
export const Menu = { buildFromTemplate: () => anything, setApplicationMenu() {} };
export const Notification = withDefaults({ isSupported: () => false });
export const shell = anything;
export const clipboard = anything;
export default { app, BrowserWindow, ipcMain, protocol, screen, nativeTheme, Menu, Notification, shell, clipboard };
`
  );
  const hooks = path.join(work, "hooks.mjs");
  fs.writeFileSync(
    hooks,
    `const ELECTRON = ${JSON.stringify(pathToFileURL(electronStub).href)};
const LOCAL = ${JSON.stringify(pathToFileURL(localStub).href)};
const STUBBED = new Set(${JSON.stringify(LOCAL_STUBS)});
export async function resolve(specifier, context, next) {
  if (specifier === "electron") return { url: ELECTRON, shortCircuit: true };
  if (STUBBED.has(specifier) && context.parentURL?.endsWith("/main.js")) return { url: LOCAL, shortCircuit: true };
  return next(specifier, context);
}
`
  );
  const register = path.join(work, "register.mjs");
  fs.writeFileSync(
    register,
    `import { register } from "node:module";
register(${JSON.stringify(pathToFileURL(hooks).href)});
`
  );
  return register;
};

afterAll(() => {
  fs.rmSync(work, { recursive: true, force: true });
  fs.rmSync(cwdElsewhere, { recursive: true, force: true });
});

describe("main window preload path in the built ESM app", () => {
  it("points at the compiled preload.cjs next to main.js, wherever the app is started from", () => {
    const tsc = require.resolve("typescript/bin/tsc");
    const build = spawnSync(process.execPath, [tsc, "-p", path.join(projectDir, "tsconfig.json"), "--outDir", outDir], {
      encoding: "utf8",
    });
    expect(build.stdout + build.stderr).toBe("");
    expect(build.status).toBe(0);
    // The ESM build is what ships: package.json "type": "module".
    expect(JSON.parse(fs.readFileSync(path.join(projectDir, "package.json"), "utf8")).type).toBe("module");
    // The build output has no package.json of its own, so give it the same module type.
    fs.writeFileSync(path.join(outDir, "package.json"), JSON.stringify({ type: "module" }));
    const preload = path.join(outDir, "preload.cjs");
    expect(fs.existsSync(preload)).toBe(true);

    const run = spawnSync(process.execPath, ["--import", writeHarness(), path.join(outDir, "main.js")], {
      cwd: cwdElsewhere,
      encoding: "utf8",
      timeout: 60_000,
    });
    const line = run.stdout.split("\n").find((l) => l.startsWith("PRELOAD="));
    expect({ stderr: run.stderr, found: Boolean(line) }).toEqual({ stderr: "", found: true });
    const given = line!.slice("PRELOAD=".length);
    expect(given).toBe(preload);
    expect(fs.existsSync(given)).toBe(true);
  }, 120_000);
});
