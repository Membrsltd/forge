/**
 * Electron hardening, tested by attack rather than by reading the source.
 *
 * Electron is replaced with fakes that record every handler the app installs
 * (navigation, window-open, permissions, protocols, IPC). Each test then plays
 * the part of the attacker against the real main.ts / research-browser.ts code
 * and asserts the attempt is refused.
 *
 * SECURITY_REVIEW.md: SR-12 (IPC sender not checked), SR-16 (research browser
 * follows redirects and sub-frame navigations to this computer or the LAN), and
 * the SR-14 positive controls for the main window and the two protocols.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

type Listener = (...args: any[]) => unknown;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-sec-electron-"));
const appRoot = path.join(tmp, "app");
const userData = path.join(tmp, "userData");
const rendererDist = path.join(appRoot, "apps", "desktop-renderer", "dist");
const mediaRoot = path.join(userData, "media");
fs.mkdirSync(rendererDist, { recursive: true });
fs.mkdirSync(mediaRoot, { recursive: true });
fs.writeFileSync(path.join(rendererDist, "index.html"), "<!doctype html>");
fs.writeFileSync(path.join(appRoot, "package.json"), JSON.stringify({ version: "1.0.0" }));
fs.writeFileSync(path.join(mediaRoot, "render.png"), "png");
// Targets an attacker would aim at.
fs.writeFileSync(path.join(userData, "config.json"), '{"openaiApiKey":"sk-secret"}');
fs.mkdirSync(`${mediaRoot}-evil`, { recursive: true });
fs.writeFileSync(path.join(`${mediaRoot}-evil`, "x.png"), "evil");

class FakeEmitter {
  listeners: Record<string, Listener[]> = {};
  on(name: string, fn: Listener) {
    (this.listeners[name] ||= []).push(fn);
    return this;
  }
  once(name: string, fn: Listener) {
    return this.on(name, fn);
  }
  /** Fire an event the way Electron would; returns whether any listener called preventDefault. */
  fire(name: string, ...args: unknown[]) {
    let prevented = false;
    const event = { preventDefault: () => (prevented = true), ...((args[0] as object) ?? {}) };
    for (const fn of this.listeners[name] ?? []) fn(event, ...args.slice(1));
    return prevented;
  }
}

class FakeSession extends FakeEmitter {
  permissionRequest: Listener | null = null;
  permissionCheck: Listener | null = null;
  setPermissionRequestHandler(fn: Listener) {
    this.permissionRequest = fn;
  }
  setPermissionCheckHandler(fn: Listener) {
    this.permissionCheck = fn;
  }
  proxy: { proxyRules?: string; proxyBypassRules?: string } | null = null;
  setProxy = jest.fn(async (config: { proxyRules?: string; proxyBypassRules?: string }) => {
    this.proxy = config;
  });
  addWordToSpellCheckerDictionary() {}
}

class FakeWebContents extends FakeEmitter {
  session = new FakeSession();
  windowOpen: Listener | null = null;
  url = "";
  setWindowOpenHandler(fn: Listener) {
    this.windowOpen = fn;
  }
  loadURL = jest.fn(async (url: string) => {
    this.url = url;
  });
  send() {}
  openDevTools() {}
  isDestroyed() {
    return false;
  }
  setUserAgent() {}
  getUserAgent() {
    return "Mozilla/5.0 Chrome/140 Electron/41";
  }
  setAudioMuted() {}
  webRtcPolicy: string | null = null;
  setWebRTCIPHandlingPolicy(policy: string) {
    this.webRtcPolicy = policy;
  }
  executeJavaScript = jest.fn(async () => undefined);
  close() {}
}

class FakeWindow extends FakeEmitter {
  static all: FakeWindow[] = [];
  webContents = new FakeWebContents();
  contentView = { addChildView: () => undefined };
  constructor(public options: any) {
    super();
    FakeWindow.all.push(this);
  }
  static getAllWindows() {
    return FakeWindow.all;
  }
  static getFocusedWindow() {
    return null;
  }
  loadURL(url: string) {
    return this.webContents.loadURL(url);
  }
  isDestroyed() {
    return false;
  }
  isMinimized() {
    return false;
  }
  isVisible() {
    return true;
  }
  isFocused() {
    return true;
  }
  isMaximized() {
    return false;
  }
  isFullScreen() {
    return false;
  }
  getNormalBounds() {
    return { x: 0, y: 0, width: 1200, height: 800 };
  }
  getContentBounds() {
    return { x: 0, y: 0, width: 1200, height: 800 };
  }
  show() {}
  showInactive() {}
  focus() {}
  restore() {}
  maximize() {}
  close() {}
  removeMenu() {}
  setBackgroundColor() {}
  setTitleBarOverlay() {}
  setProgressBar() {}
  flashFrame() {}
}

class FakeView {
  static all: FakeView[] = [];
  webContents = new FakeWebContents();
  constructor(public options: any) {
    FakeView.all.push(this);
  }
  setBounds() {}
}

const ipcHandlers = new Map<string, Listener>();
const protocols = new Map<string, Listener>();
const openExternal = jest.fn(async () => undefined);
/** What app.isPackaged answers: false for the main load, as in development and tests. */
let packaged = false;
/** Handlers main.ts adds with app.on, by event name, and the order of the startup calls that matter. */
const appEvents: Record<string, Listener[]> = {};
const startupOrder: string[] = [];

jest.mock("electron", () => {
  const app = {
    commandLine: { appendSwitch: () => undefined, hasSwitch: () => false },
    getPath: (name: string) => (name === "userData" ? userData : path.join(tmp, name)),
    getAppPath: () => appRoot,
    getVersion: () => "1.0.0",
    requestSingleInstanceLock: () => true,
    on: (name: string, fn: Listener) => {
      (appEvents[name] ||= []).push(fn);
    },
    quit: () => undefined,
    enableSandbox: () => {
      startupOrder.push("enableSandbox");
    },
    whenReady: () => {
      startupOrder.push("whenReady");
      return Promise.resolve();
    },
    setAboutPanelOptions: () => undefined,
    showAboutPanel: () => undefined,
    setAppUserModelId: () => undefined,
    get isPackaged() {
      return packaged;
    },
  };
  return {
    __esModule: true,
    app,
    BrowserWindow: FakeWindow,
    BaseWindow: FakeWindow,
    WebContentsView: FakeView,
    ipcMain: { handle: (channel: string, fn: Listener) => ipcHandlers.set(channel, fn), on: () => undefined },
    protocol: {
      registerSchemesAsPrivileged: () => undefined,
      registerFileProtocol: (scheme: string, fn: Listener) => protocols.set(scheme, fn),
    },
    shell: { openExternal },
    clipboard: { writeText: () => undefined },
    Menu: { buildFromTemplate: () => ({ popup: () => undefined }), setApplicationMenu: () => undefined },
    nativeTheme: { themeSource: "system", shouldUseDarkColors: false },
    Notification: Object.assign(function () {}, { isSupported: () => false }),
    screen: { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }] },
    safeStorage: { isEncryptionAvailable: () => false },
  };
});

// Everything main.ts starts that is not window or IPC security is stubbed out.
// registerIpcHandlers registers one ordinary handler, so the test can check
// that handlers ipc.ts adds get the same sender check as main.ts's own.
jest.mock("../ipc.js", () => ({
  registerIpcHandlers: () => {
    const { ipcMain } = jest.requireMock("electron");
    ipcMain.handle("project:list", () => ["a project"]);
  },
}));
jest.mock("../db.js", () => ({ createDatabase: () => ({ prepare: () => ({ get: () => undefined }) }) }));
jest.mock("../labs/gpu-runtime.js", () => ({ readRuntimeState: () => Promise.resolve(null) }));
jest.mock("../labs/lab-runner.js", () => ({ registerManagedPython: () => undefined }));
jest.mock("../userdata-migration.js", () => ({ migratePreviousUserData: () => ({ migrated: false }) }));
jest.mock("../integrations/codex.js", () => ({ disposeCodexAppServer: () => Promise.resolve() }));
jest.mock("../integrations/claude-signin.js", () => ({ disposeClaudeGateway: () => undefined }));

const flush = () => new Promise((resolve) => setImmediate(resolve));

let mainWindow: FakeWindow;

beforeAll(async () => {
  Object.defineProperty(process.versions, "electron", { value: "41.10.7", configurable: true });
  await import("../main.js");
  await flush();
  mainWindow = FakeWindow.all[0];
});

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  // npm test runs every file in one process; later files must not see a fake Electron version.
  delete (process.versions as Record<string, string | undefined>).electron;
});

/** A page in the main window calling an IPC channel. */
const fromApp = () => ({
  sender: mainWindow.webContents,
  senderFrame: { url: "forge-app://renderer/index.html", parent: null },
});
/** The same call, but from a frame that is not the app: an injected iframe, or a page navigated away. */
const fromFrame = (url: string, parent: unknown = null) => ({
  sender: mainWindow.webContents,
  senderFrame: { url, parent },
});

const requestProtocol = (scheme: string, url: string) =>
  new Promise<any>((resolve) => protocols.get(scheme)!({ url }, resolve));

describe("main window (SR-14 positive controls)", () => {
  it("is sandboxed, context-isolated and has no Node integration", () => {
    const prefs = mainWindow.options.webPreferences;
    expect(prefs).toMatchObject({
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    });
    expect(mainWindow.webContents.loadURL).toHaveBeenCalledWith("forge-app://renderer/index.html");
  });

  it("refuses to navigate away from the app and hands only http(s) to the system browser", async () => {
    openExternal.mockClear();
    for (const target of ["file:///etc/passwd", "javascript:alert(1)", "smb://attacker/share", "forge-media:///etc/passwd"]) {
      expect(mainWindow.webContents.fire("will-navigate", {}, target)).toBe(true);
    }
    await flush();
    expect(openExternal).not.toHaveBeenCalled();
    expect(mainWindow.webContents.fire("will-navigate", {}, "https://example.com/")).toBe(true);
    await flush();
    expect(openExternal).toHaveBeenCalledWith("https://example.com/");
  });

  it("denies every window.open, and never opens a non-web scheme externally", async () => {
    openExternal.mockClear();
    for (const url of ["file:///C:/Windows/System32/calc.exe", "ms-msdt:/id", "vbscript:x", "http://example.com/"]) {
      expect(mainWindow.webContents.windowOpen!({ url })).toEqual({ action: "deny" });
    }
    await flush();
    expect(openExternal).toHaveBeenCalledTimes(1);
    expect(openExternal).toHaveBeenCalledWith("http://example.com/");
  });

  it("refuses every permission request and every <webview>", () => {
    for (const permission of ["media", "geolocation", "notifications", "openExternal", "clipboard-read"]) {
      const callback = jest.fn();
      mainWindow.webContents.session.permissionRequest!(mainWindow.webContents, permission, callback);
      expect(callback).toHaveBeenCalledWith(false);
    }
    expect(mainWindow.webContents.fire("will-attach-webview", {}, {}, {})).toBe(true);
  });

  // Permission checks are a separate path from requests: Electron asks the check
  // handler when a page queries a permission without prompting (for example
  // navigator.permissions.query, or enumerateDevices device labels), and with no
  // handler it answers "granted" for many of them.
  it("answers every permission check with no (SR-18)", () => {
    const check = mainWindow.webContents.session.permissionCheck;
    expect(check).toEqual(expect.any(Function));
    for (const permission of ["media", "geolocation", "notifications", "clipboard-read", "clipboard-sanitized-write", "hid", "serial", "usb"]) {
      expect(check!(mainWindow.webContents, permission, "forge-app://renderer", {})).toBe(false);
    }
  });
});

describe("forge-app: and forge-media: protocols (SR-14 positive controls)", () => {
  it("forge-app: serves the renderer and nothing outside it", async () => {
    expect(await requestProtocol("forge-app", "forge-app://renderer/index.html")).toEqual({
      path: path.join(rendererDist, "index.html"),
    });
    for (const attack of [
      "forge-app://renderer/..%2f..%2f..%2fpackage.json",
      "forge-app://renderer/%2e%2e/%2e%2e/%2e%2e/package.json",
      `forge-app://renderer/${encodeURIComponent(path.join(userData, "config.json"))}`,
      "forge-app://renderer/%E0%A4%A",
      // NUL, backslash, absolute, drive-letter and UNC spellings.
      "forge-app://renderer/index.html%00.png",
      "forge-app://renderer/..%5C..%5C..%5Cpackage.json",
      `forge-app://renderer/${encodeURIComponent(path.join(appRoot, "package.json"))}`,
      "forge-app://renderer/C:%5CWindows%5Cwin.ini",
      "forge-app://renderer/%5C%5Cserver%5Cshare%5Cx",
    ]) {
      expect(await requestProtocol("forge-app", attack)).toEqual({ error: -6 });
    }
  });

  it("forge-app: refuses a link in the renderer folder that points outside it (SR-36)", async () => {
    fs.mkdirSync(path.join(rendererDist, "assets"), { recursive: true });
    fs.symlinkSync(path.join(userData, "config.json"), path.join(rendererDist, "assets", "leak.js"));
    fs.symlinkSync(userData, path.join(rendererDist, "profile"), "dir");
    for (const attack of ["forge-app://renderer/assets/leak.js", "forge-app://renderer/profile/config.json"]) {
      expect([attack, await requestProtocol("forge-app", attack)]).toEqual([attack, { error: -6 }]);
    }
  });

  it("forge-media: serves media and refuses traversal, sibling prefixes and symlinks out", async () => {
    expect(await requestProtocol("forge-media", `forge-media://${path.join(mediaRoot, "render.png")}`)).toEqual({
      path: fs.realpathSync(path.join(mediaRoot, "render.png")),
    });
    fs.symlinkSync(path.join(userData, "config.json"), path.join(mediaRoot, "link.png"));
    for (const attack of [
      `forge-media://${mediaRoot}/../config.json`,
      `forge-media://${encodeURIComponent(path.join(mediaRoot, "..", "config.json"))}`,
      `forge-media://${mediaRoot}-evil/x.png`,
      `forge-media://${path.join(mediaRoot, "link.png")}`,
      "forge-media://%E0%A4%A",
      // NUL, backslash, drive-letter, UNC and double-encoded spellings.
      `forge-media://${path.join(mediaRoot, "render.png")}%00.txt`,
      `forge-media://${mediaRoot}%5C..%5C..%5Cconfig.json`,
      "forge-media://C:/Windows/win.ini",
      "forge-media://%5C%5Cserver%5Cshare%5Cx.png",
      `forge-media://${encodeURIComponent(encodeURIComponent(path.join(mediaRoot, "..", "config.json")))}`,
      "forge-media://etc/passwd",
    ]) {
      expect(await requestProtocol("forge-media", attack)).toEqual({ error: -6 });
    }
  });
});

describe("IPC sender check (SR-12)", () => {
  it("answers the app's own top-level page", async () => {
    // Electron accepts a value or a promise from a handler, so compare what it resolves to.
    await expect(Promise.resolve(ipcHandlers.get("project:list")!(fromApp()))).resolves.toEqual(["a project"]);
    await expect(Promise.resolve(ipcHandlers.get("shell:set-theme")!(fromApp(), "dark"))).resolves.toBeUndefined();
  });

  it.each([
    ["a web page the window was navigated to", "https://attacker.example/"],
    ["a data: page", "data:text/html,<script>forge.saveConfig({})</script>"],
    ["a file: page", "file:///tmp/evil.html"],
    ["a look-alike scheme", "forge-app://evil/index.html"],
    ["a destroyed frame", null],
  ])("refuses %s, for ipc.ts handlers and main.ts's own", async (_label, url) => {
    const event = url === null ? { sender: mainWindow.webContents, senderFrame: null } : fromFrame(url);
    await expect(Promise.resolve().then(() => ipcHandlers.get("project:list")!(event))).rejects.toThrow(/sender/i);
    await expect(Promise.resolve().then(() => ipcHandlers.get("shell:set-theme")!(event, "dark"))).rejects.toThrow(/sender/i);
  });

  it("refuses an iframe inside the app, even one serving the app's own origin", async () => {
    const event = fromFrame("forge-app://renderer/index.html", { url: "forge-app://renderer/index.html" });
    await expect(Promise.resolve().then(() => ipcHandlers.get("project:list")!(event))).rejects.toThrow(/sender/i);
  });
});

describe("research browser (SR-16)", () => {
  let page: FakeWebContents;

  beforeAll(async () => {
    const research = await import("../research-browser.js");
    await research.showResearchBrowser();
    // The page view is the one with the research partition; the other is the status bar.
    page = FakeView.all.find((view) => view.options?.webPreferences?.partition === "persist:research")!.webContents;
  });

  it("is sandboxed, isolated, on its own profile, with pop-ups, permissions and downloads refused", () => {
    const prefs = FakeView.all.map((view) => view.options.webPreferences);
    for (const p of prefs) expect(p).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false });
    expect(page.windowOpen!({ url: "https://example.com/" })).toEqual({ action: "deny" });
    const callback = jest.fn();
    page.session.permissionRequest!(page, "media", callback);
    expect(callback).toHaveBeenCalledWith(false);
    expect(page.session.permissionCheck).toEqual(expect.any(Function));
    for (const permission of ["media", "geolocation", "notifications", "clipboard-read"]) {
      expect(page.session.permissionCheck!(page, permission, "https://example.com", {})).toBe(false);
    }
    expect(page.session.fire("will-download", {})).toBe(true);
  });

  it("sends the page's session through the address-guard proxy and keeps WebRTC off UDP (SR-16, SR-22)", () => {
    expect(page.session.proxy).toEqual({ proxyRules: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+$/), proxyBypassRules: "<-loopback>" });
    expect((page as any).webRtcPolicy).toBe("disable_non_proxied_udp");
  });

  const privateTargets = [
    "http://127.0.0.1:11434/api/tags",
    "http://localhost:3000/api/download?path=/",
    "http://169.254.169.254/latest/meta-data/",
    "http://192.168.1.1/admin",
    "http://10.0.0.5/",
    "http://[::1]:8080/",
    "file:///etc/passwd",
    // Names Chromium sends to this computer without asking DNS, and a
    // trailing-dot form of each local name (SR-16 bypasses found in review).
    "http://foo.localhost:11434/api/tags",
    "http://FOO.LOCALHOST/",
    "http://localhost.:3000/api/download?path=/",
    "http://box.local./",
    "http://router.home.arpa/",
    // Carrier-grade NAT space (100.64.0.0/10): another network's private side.
    "http://100.64.0.1/",
    "http://100.127.255.254/",
    // Other spellings of loopback and link-local that the URL parser normalises.
    "http://2130706433/",
    "http://0x7f000001/",
    "http://0177.0.0.1/",
    "http://127.1/",
    "http://0xa9.0xfe.0xa9.0xfe/",
    "http://[::ffff:127.0.0.1]/",
    "http://[0:0:0:0:0:0:0:1]/",
    "http://[fd00::1]/",
    // Names that only make sense on a local network: single-label names a
    // home router or company resolver answers, and the usual private suffixes.
    "http://nas/",
    "http://nas./",
    "http://intranet:8080/",
    "http://router.lan/",
    "http://printer.corp/",
    "http://git.corp.internal/",
    "http://media.home/",
    "http://box.localdomain/",
    "http://wiki.intranet/",
    "http://files.private/",
    // Addresses that are never a public web server.
    "http://224.0.0.251/", // multicast (mDNS)
    "http://239.255.255.250:1900/", // multicast (SSDP)
    "http://255.255.255.255/", // broadcast
    "http://240.0.0.1/", // reserved 240.0.0.0/4
    "http://198.18.0.1/", // benchmarking 198.18.0.0/15
    "http://198.19.255.254/",
    "http://192.0.0.1/", // IETF protocol assignments 192.0.0.0/24
  ];

  it.each(privateTargets)("refuses a link-click navigation to %s", (target) => {
    expect(page.fire("will-navigate", {}, target)).toBe(true);
  });

  it.each(privateTargets)("refuses a server redirect to %s", (target) => {
    // A public page answering 302 Location: <target>. Electron reports this as
    // will-redirect, not will-navigate, so the link guard alone never sees it.
    expect(page.fire("will-redirect", { url: target, isMainFrame: true }, target)).toBe(true);
  });

  it.each(privateTargets)("refuses an iframe navigating to %s", (target) => {
    // A public page embedding <iframe src=target>. Sub-frame navigations are
    // reported as will-frame-navigate.
    expect(page.fire("will-frame-navigate", { url: target, isMainFrame: false }, target)).toBe(true);
  });

  it("still follows ordinary public addresses, including ones next to the private ranges", () => {
    for (const target of [
      "http://100.63.255.255/",
      "http://100.128.0.1/",
      "http://172.32.0.1/",
      "https://localhost-tools.example.com/",
      "https://local.example.org/",
      "https://corp.example.com/",
      "https://lan.example.org/",
      "https://home.example.net/",
      "http://198.17.255.255/",
      "http://198.20.0.1/",
      "http://192.0.1.1/",
      "http://223.255.255.254/",
    ]) {
      expect(page.fire("will-redirect", { url: target, isMainFrame: true }, target)).toBe(false);
    }
  });

  it("still follows ordinary public redirects and frames", () => {
    expect(page.fire("will-redirect", { url: "https://www.example.com/", isMainFrame: true }, "https://www.example.com/")).toBe(false);
    expect(page.fire("will-frame-navigate", { url: "https://cdn.example.com/x", isMainFrame: false }, "https://cdn.example.com/x")).toBe(false);
  });
});

describe("app-level guard for every web contents (SR-31)", () => {
  const NON_WEB = [
    "file:///etc/passwd",
    "FILE:///C:/Windows/win.ini",
    "javascript:alert(1)",
    " JaVaScRiPt:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "ms-msdt:/id PCWDiagnostic",
    "smb://attacker/share",
    "vscode://extension/x",
    "forge-media:///etc/passwd",
    "\\\\server\\share\\x",
    "",
  ];
  /** A web contents created after startup, as Electron reports it to the app. */
  const created = () => {
    const contents = new FakeWebContents();
    for (const fn of appEvents["web-contents-created"] ?? []) fn({}, contents);
    return contents;
  };

  it("turns on the sandbox for every renderer before the app is ready", () => {
    expect(startupOrder).toContain("enableSandbox");
    expect(startupOrder.indexOf("enableSandbox")).toBeLessThan(startupOrder.indexOf("whenReady"));
  });

  it("denies window.open and <webview> in any web contents, including ones no window code set up", () => {
    expect(appEvents["web-contents-created"]?.length ?? 0).toBeGreaterThan(0);
    const contents = created();
    expect(contents.windowOpen?.({ url: "https://example.com/" })).toEqual({ action: "deny" });
    expect(contents.windowOpen?.({ url: "file:///etc/passwd" })).toEqual({ action: "deny" });
    expect(contents.fire("will-attach-webview", {})).toBe(true);
  });

  it("refuses navigations and redirects to file:, data: and custom schemes, and allows the web (javascript: payloads exercise the rule only; real Electron fires no event for them)", () => {
    const contents = created();
    for (const url of NON_WEB) {
      expect([url, contents.fire("will-navigate", {}, url)]).toEqual([url, true]);
      expect([url, contents.fire("will-redirect", { url }, url)]).toEqual([url, true]);
      expect([url, contents.fire("will-frame-navigate", { url, isMainFrame: true })]).toEqual([url, true]);
    }
    for (const url of ["https://example.com/", "http://127.0.0.1:5173/", "HTTPS://EXAMPLE.COM/x"]) {
      expect([url, contents.fire("will-navigate", {}, url)]).toEqual([url, false]);
      expect([url, contents.fire("will-redirect", { url }, url)]).toEqual([url, false]);
    }
  });

  it("refuses non-web schemes in sub-frames but leaves about:, blob: and data: frames alone", () => {
    const contents = created();
    for (const url of ["file:///etc/passwd", "javascript:alert(1)", "ms-msdt:/id", "smb://attacker/share", "forge-app://renderer/index.html"]) {
      expect([url, contents.fire("will-frame-navigate", { url, isMainFrame: false })]).toEqual([url, true]);
    }
    for (const url of ["about:blank", "about:srcdoc", "blob:https://example.com/1", "data:text/html,<p>ad</p>", "https://example.com/frame"]) {
      expect([url, contents.fire("will-frame-navigate", { url, isMainFrame: false })]).toEqual([url, false]);
    }
  });

  it("navigationAllowed, the pure rule behind it, answers the same for each payload", () => {
    const { navigationAllowed } = require("../web-guards.js") as typeof import("../web-guards.js");
    for (const url of NON_WEB) {
      expect([url, navigationAllowed(url, { mainFrame: true })]).toEqual([url, false]);
    }
    expect(navigationAllowed("https://example.com/", { mainFrame: true })).toBe(true);
    expect(navigationAllowed("data:text/html,x", { mainFrame: false })).toBe(true);
    expect(navigationAllowed("javascript:alert(1)", { mainFrame: false })).toBe(false);
    expect(navigationAllowed(undefined as unknown as string, { mainFrame: true })).toBe(false);
  });
});

describe("dev-server address in a packaged build (SR-23)", () => {
  const mainLoadHandlers = new Map(ipcHandlers);
  beforeAll(() => {
    mainLoadHandlers.clear();
    for (const [channel, fn] of ipcHandlers) mainLoadHandlers.set(channel, fn);
  });
  afterAll(() => {
    ipcHandlers.clear();
    for (const [channel, fn] of mainLoadHandlers) ipcHandlers.set(channel, fn);
  });
  const DEV = "http://127.0.0.1:5173/";
  const fromDev = () => ({ senderFrame: { url: `${DEV}index.html`, parent: null } });

  /** Load a fresh main.ts with VITE_DEV_SERVER_URL set, as a packaged or unpackaged app. */
  const loadWithDevServer = async (isPackaged: boolean) => {
    const before = process.env.VITE_DEV_SERVER_URL;
    process.env.VITE_DEV_SERVER_URL = DEV;
    packaged = isPackaged;
    const firstNew = FakeWindow.all.length;
    // The electron mock is shared by every load, and each main.ts wraps
    // ipcMain.handle. Give this load the bare registration, so only its own
    // sender check applies, and put the main load's back afterwards.
    const { ipcMain } = jest.requireMock("electron");
    const mainLoadHandle = ipcMain.handle;
    ipcMain.handle = (channel: string, fn: Listener) => ipcHandlers.set(channel, fn);
    try {
      await jest.isolateModulesAsync(async () => {
        await import("../main.js");
      });
      await flush();
    } finally {
      ipcMain.handle = mainLoadHandle;
      packaged = false;
      if (before === undefined) delete process.env.VITE_DEV_SERVER_URL;
      else process.env.VITE_DEV_SERVER_URL = before;
    }
    return FakeWindow.all[firstNew];
  };

  it("ignores VITE_DEV_SERVER_URL once packaged: loads the app itself and gives the loopback page no IPC", async () => {
    // Anyone who can set the app's environment (a launcher, a shortcut, another
    // program running as the user) could otherwise point the shipped app at a
    // page they serve on loopback and have it treated as Forge's own page.
    const window = await loadWithDevServer(true);
    expect(window.webContents.loadURL).toHaveBeenCalledWith("forge-app://renderer/index.html");
    expect(window.webContents.loadURL).not.toHaveBeenCalledWith(DEV);
    await expect(Promise.resolve().then(() => ipcHandlers.get("project:list")!(fromDev()))).rejects.toThrow(/Refused/);
    expect(await ipcHandlers.get("project:list")!(fromApp())).toEqual(["a project"]);
  });

  it("still uses the dev server when not packaged (development keeps working)", async () => {
    const window = await loadWithDevServer(false);
    expect(window.webContents.loadURL).toHaveBeenCalledWith(DEV);
    expect(await ipcHandlers.get("project:list")!(fromDev())).toEqual(["a project"]);
  });
});
