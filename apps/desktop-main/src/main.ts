import { disposeResearchBrowser } from "./research-browser.js";
import { disposeClaudeGateway } from "./integrations/claude-signin.js";
import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeTheme, Notification, protocol, screen, shell } from "electron";
import type { MenuItemConstructorOptions } from "electron";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDatabase } from "./db.js";
import { disposeCodexAppServer } from "./integrations/codex.js";
import { registerIpcHandlers } from "./ipc.js";
import { readRuntimeState } from "./labs/gpu-runtime.js";
import { registerManagedPython } from "./labs/lab-runner.js";
import { migratePreviousUserData } from "./userdata-migration.js";
import { resolveForgeMediaUrl } from "./media-roots.js";
import { resolveForgeAppPath } from "./safe-paths.js";
import { installWebContentsGuards } from "./web-guards.js";
import { externalHttpUrl } from "./exec-guards.js";
import {
  MIN_SIZE,
  contextMenuTemplate,
  menuTemplate,
  overallProgress,
  readShellState,
  restoreBounds,
  startupBackground,
  writeShellState,
  type ShellCommand,
  type ShellState,
  type ThemeChoice,
  openWebLink,
} from "./shell.js";

// This module's own folder: the preload sits next to it in the build. Jest runs
// this file as CommonJS, and jest/import-meta-transform.cjs rewrites the
// expression for it; the shipped ESM build uses it as written.
const mainDir = path.dirname(fileURLToPath(import.meta.url));
// SR-23: only an unpackaged (development) run may load a dev server. In a
// packaged app this variable would let anyone who can set its environment
// load their own loopback page with the preload bridge and IPC access.
const rawDevServerUrl = app.isPackaged ? undefined : process.env.VITE_DEV_SERVER_URL?.trim();

const resolveDevServerUrl = () => {
  if (!rawDevServerUrl) {
    return null;
  }
  const url = new URL(rawDevServerUrl);
  const isLoopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!isLoopback || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw new Error("VITE_DEV_SERVER_URL must use HTTP(S) on a loopback host.");
  }
  return url.toString();
};

const devServerUrl = resolveDevServerUrl();
const isDev = Boolean(devServerUrl);

/**
 * Only the app's own page may call into the main process.
 *
 * The preload bridge is exposed to whatever the main window shows, so without
 * a check here a page the window ended up on, or a frame inside the app, could
 * reach every handler. The window already refuses to navigate away, and
 * webviews are blocked. This is the check that still holds if either of those
 * ever fails. A call is answered only from the top-level frame, and only when
 * that frame is serving the app itself (forge-app://renderer, or the
 * loopback dev server in development).
 */
const isTrustedIpcSender = (event: { senderFrame?: { url?: string; parent?: unknown } | null }) => {
  const frame = event.senderFrame;
  if (!frame || frame.parent) return false;
  try {
    const url = new URL(String(frame.url ?? ""));
    if (devServerUrl) return url.origin === new URL(devServerUrl).origin;
    return url.protocol === "forge-app:" && url.host === "renderer";
  } catch {
    return false;
  }
};

// Every handler goes through ipcMain.handle, both main.ts's own and the ones
// registerIpcHandlers adds, so the check is applied once, here, before any of
// them is registered.
const registerHandle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = ((channel: string, listener: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => unknown) =>
  registerHandle(channel, (event, ...args) => {
    if (!isTrustedIpcSender(event)) {
      throw new Error(`Refused "${channel}": the IPC sender is not Forge's own page.`);
    }
    return listener(event, ...args);
  })) as typeof ipcMain.handle;

protocol.registerSchemesAsPrivileged([
  {
    scheme: "forge-app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: false,
    },
  },
]);

/*
 * Links from the page, new-window requests and menu items: web pages only.
 * Both guards are kept, and both are pinned by a test. externalHttpUrl
 * (exec-guards.ts) is what security-exec.test.ts requires this file to call,
 * and openWebLink (shell.ts) is what opens the result and reports an opener
 * that failed, as ipc-bridge.test.ts checks. Each refuses anything but
 * http(s), so nothing else reaches the operating system (SR-64).
 *
 * The local copy of the containment check that arrived with this is gone:
 * that check belongs to media-roots.ts, and security-paths.test.ts refuses a
 * copy of it here. Nothing else referred to it.
 */
const openExternalUrl = async (target: string) => {
  const url = externalHttpUrl(target);
  if (!url) return false;
  return openWebLink(url, (safe) => shell.openExternal(safe));
};

// SR-31: every renderer sandboxed, and every web contents (including any no
// window code set up) refuses window.open, <webview> and non-web navigation.
// Before the app is ready, as enableSandbox requires.
app.enableSandbox();
app.on("web-contents-created", (_event, contents) => installWebContentsGuards(contents));

app.commandLine.appendSwitch("enable-gpu-rasterization");
app.commandLine.appendSwitch("enable-zero-copy");
app.commandLine.appendSwitch("enable-accelerated-video-decode");

// Under WSL, stopping Forge with `pkill`/`killall` (SIGTERM to every Electron
// process at once) kills the zygote and GPU helpers first. The browser process
// then fails to relaunch the GPU process three times and aborts with "GPU
// process isn't usable. Goodbye." WSL turns that abort into a crash dump of the
// whole address space, up to 1 TB on the Windows drive. Without the crash
// limit it keeps retrying and exits cleanly when its own SIGTERM is handled.
// WSL only: elsewhere the limit is what falls back to software rendering on a
// broken GPU driver.
const isWsl =
  process.platform === "linux" &&
  (Boolean(process.env.WSL_DISTRO_NAME) || /microsoft/i.test(os.release()));
if (isWsl) {
  app.commandLine.appendSwitch("disable-gpu-process-crash-limit");
}

const readManifest = (): { homepage?: string; bugs?: { url?: string } } => {
  try {
    return JSON.parse(fs.readFileSync(path.join(app.getAppPath(), "package.json"), "utf8"));
  } catch {
    return {};
  }
};

let mainWindowRef: BrowserWindow | null = null;
let shellState: ShellState = { theme: "system" };

const sendCommand = (command: ShellCommand) => {
  const target = mainWindowRef;
  if (!target || target.isDestroyed()) return;
  if (target.isMinimized()) target.restore();
  target.show();
  target.webContents.send("shell:command", command);
};

// The menu itself is decided in shell.ts; the default Electron one exposes
// developer tools and has no entry for anything Forge does.
const buildMenu = () => {
  const manifest = readManifest();
  const template = menuTemplate({
    platform: process.platform,
    isDev,
    version: app.getVersion(),
    homepage: manifest.homepage,
    bugsUrl: manifest.bugs?.url,
    send: sendCommand,
    openUrl: (url) => void openExternalUrl(url),
    showAbout: () => app.showAboutPanel(),
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template as MenuItemConstructorOptions[]));
};

/** The caption buttons Windows draws over the page: clear behind, coloured to be seen on the theme. */
const captionOverlay = () => ({
  color: "#00000000",
  symbolColor: nativeTheme.shouldUseDarkColors ? "#e8ebf0" : "#1b2130",
  height: 32,
});

const applyTheme = (theme: ThemeChoice) => {
  // Everything the system draws follows this: menus, dialogs, the frame, and
  // what the page sees as the system's light or dark preference.
  nativeTheme.themeSource = theme;
  const target = mainWindowRef;
  if (!target || target.isDestroyed()) return;
  target.setBackgroundColor(startupBackground(theme, nativeTheme.shouldUseDarkColors));
  if (process.platform === "win32") target.setTitleBarOverlay(captionOverlay());
};

const createWindow = () => {
  const iconPath = path.join(app.getAppPath(), "build", "icon.png");
  const bounds = restoreBounds(
    shellState.bounds,
    screen.getAllDisplays().map((display) => display.workArea)
  );
  const mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    title: "Forge",
    // Match the page background so the window never flashes the wrong colour.
    backgroundColor: startupBackground(shellState.theme, nativeTheme.shouldUseDarkColors),
    autoHideMenuBar: true,
    // The page runs to the top of the window and the system draws only its
    // own buttons over it: the traffic lights on a Mac, the caption buttons on
    // Windows. Linux keeps its ordinary frame, where window decorations vary
    // too much between desktops to take over safely.
    ...(process.platform === "darwin" ? { titleBarStyle: "hiddenInset" as const } : {}),
    ...(process.platform === "win32" ? { titleBarStyle: "hidden" as const, titleBarOverlay: captionOverlay() } : {}),
    ...(process.platform === "linux" && fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    show: false,
    webPreferences: {
      preload: path.join(mainDir, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      // Tells the page which system it is on before any of it runs, so it can
      // leave room for that system's window buttons and use its text sizes.
      additionalArguments: [`--forge-platform=${process.platform}`],
    },
  });

  mainWindow.webContents.session.setPermissionRequestHandler(
    (_webContents, _permission, callback) => callback(false)
  );
  // Electron asks this separately from requests, when a page queries a
  // permission without prompting (navigator.permissions.query, device labels).
  // With no handler many of those answer "granted". Forge's page needs none.
  mainWindow.webContents.session.setPermissionCheckHandler(() => false);
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void openExternalUrl(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    event.preventDefault();
    void openExternalUrl(url);
  });
  mainWindow.webContents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });

  mainWindow.webContents.on("context-menu", (_event, params) => {
    const contents = mainWindow.webContents;
    const template = contextMenuTemplate(
      {
        isEditable: params.isEditable,
        selectionText: params.selectionText,
        misspelledWord: params.misspelledWord,
        dictionarySuggestions: params.dictionarySuggestions,
        linkURL: /^https?:/i.test(params.linkURL) ? params.linkURL : "",
        editFlags: params.editFlags,
      },
      {
        replaceMisspelling: (word) => contents.replaceMisspelling(word),
        addToDictionary: (word) => contents.session.addWordToSpellCheckerDictionary(word),
        copyLink: (url) => clipboard.writeText(url),
      }
    );
    if (template.length === 0) return;
    Menu.buildFromTemplate(template as MenuItemConstructorOptions[]).popup({ window: mainWindow });
  });

  // Remember where the window was. getNormalBounds is the size it returns to
  // when un-maximised, which is the one worth keeping.
  let saveTimer: NodeJS.Timeout | null = null;
  // Some Linux window managers report a window a title bar's height away from
  // where it was asked to open. Saving that would walk the window down the
  // screen a little on every launch, so the place it settled is noted, and
  // the saved position only changes once the window has really been moved.
  let settled: string | null = null;
  const rememberWindow = () => {
    if (mainWindow.isDestroyed() || mainWindow.isMinimized() || mainWindow.isFullScreen()) return;
    const now = mainWindow.getNormalBounds();
    const moved = settled !== null && JSON.stringify(now) !== settled;
    shellState = {
      ...shellState,
      bounds: moved || !shellState.bounds ? now : shellState.bounds,
      maximized: mainWindow.isMaximized(),
    };
    writeShellState(app.getPath("userData"), shellState);
  };
  const rememberSoon = () => {
    if (settled === null) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(rememberWindow, 600);
  };
  mainWindow.on("resize", rememberSoon);
  mainWindow.on("move", rememberSoon);
  mainWindow.on("close", () => {
    if (saveTimer) clearTimeout(saveTimer);
    rememberWindow();
  });

  // The page dims its sidebar and title area while another window has focus,
  // as both systems expect of a window that is not the active one.
  const tellFocus = (focused: boolean) => {
    if (!mainWindow.isDestroyed()) mainWindow.webContents.send("shell:focus", focused);
  };
  mainWindow.on("focus", () => {
    tellFocus(true);
    mainWindow.flashFrame(false);
  });
  mainWindow.on("blur", () => tellFocus(false));

  mainWindow.once("ready-to-show", () => {
    if (shellState.maximized) mainWindow.maximize();
    mainWindow.show();
    setTimeout(() => {
      if (!mainWindow.isDestroyed()) settled = JSON.stringify(mainWindow.getNormalBounds());
    }, 1000);
  });
  mainWindowRef = mainWindow;
  mainWindow.on("closed", () => {
    if (mainWindowRef === mainWindow) mainWindowRef = null;
  });

  if (isDev) {
    mainWindow.loadURL(devServerUrl as string);
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadURL("forge-app://renderer/index.html");
  }
};

// What is running, by job, so the taskbar or Dock can show how far along it is.
const runningStages = new Map<string, Record<string, string>>();

/** Called for every analysis update: progress on the taskbar, and a word when one finishes unseen. */
const onAnalysisStatus = (
  payload: { jobId: string; projectId: string; jobStatus: string; stages: Record<string, string> },
  projectName: (projectId: string) => string
) => {
  const running = payload.jobStatus === "running" || payload.jobStatus === "queued";
  if (running) runningStages.set(payload.jobId, payload.stages);
  const justFinished = !running && runningStages.delete(payload.jobId);
  const target = mainWindowRef;
  if (!target || target.isDestroyed()) return;
  target.setProgressBar(overallProgress(runningStages.values()));
  if (!justFinished || target.isFocused()) return;
  if (payload.jobStatus !== "completed" && payload.jobStatus !== "failed") return;
  // They were looking at something else: say so where the system says things.
  target.flashFrame(true);
  if (!Notification.isSupported()) return;
  const name = projectName(payload.projectId);
  const notice = new Notification({
    title: payload.jobStatus === "completed" ? "Analysis finished" : "Analysis stopped",
    body: payload.jobStatus === "completed" ? `${name} is ready to review.` : `${name} did not finish. Open Forge to see why.`,
  });
  notice.on("click", () => {
    if (target.isDestroyed()) return;
    if (target.isMinimized()) target.restore();
    target.show();
    target.focus();
  });
  notice.show();
};

// One copy at a time: two windows writing the same database would conflict.
if (!app.requestSingleInstanceLock()) {
  app.quit();
}
app.on("second-instance", () => {
  if (!mainWindowRef) return;
  if (mainWindowRef.isMinimized()) mainWindowRef.restore();
  mainWindowRef.focus();
});

// Before anything opens the database or reads the configuration. Setting
// productName to "Forge" moved the user-data directory, so a build from before
// the rename has its data under the old name; this carries it across once.
const userDataMigration = migratePreviousUserData(app.getPath("userData"));
if (userDataMigration.migrated) {
  console.log(
    `Carried user data over from ${userDataMigration.from} ` +
      `(${userDataMigration.copied.join(", ")}). The old directory was left in place.`
  );
}

// Windows groups taskbar buttons and attributes notifications by this id. It
// has to match the appId the installer writes into the Start menu shortcut.
if (process.platform === "win32") app.setAppUserModelId("com.forge.app");

// The theme chosen in Settings, read before the window exists so that it and
// everything the system draws open in the right colour.
shellState = readShellState(app.getPath("userData"));
nativeTheme.themeSource = shellState.theme ?? "system";

app.whenReady().then(() => {
  buildMenu();
  app.setAboutPanelOptions({
    applicationName: "Forge",
    applicationVersion: app.getVersion(),
    copyright: "Tests invention ideas against reality with real scientific tools.",
  });
  ipcMain.handle("shell:set-theme", (_event, theme: unknown) => {
    const choice: ThemeChoice = theme === "light" || theme === "dark" ? theme : "system";
    shellState = { ...shellState, theme: choice };
    writeShellState(app.getPath("userData"), shellState);
    applyTheme(choice);
  });
  const rendererRoot = path.join(
    app.getAppPath(),
    "apps",
    "desktop-renderer",
    "dist"
  );
  // SR-14, SR-36: resolveForgeAppPath (safe-paths.ts) keeps every request
  // inside the renderer folder, with links followed.
  protocol.registerFileProtocol("forge-app", (request, callback) => {
    const resolvedPath = resolveForgeAppPath(rendererRoot, request.url);
    callback(resolvedPath ? { path: resolvedPath } : { error: -6 });
  });

  // Serves report media from userData/media and userData/exports (CAD exports).
  protocol.registerFileProtocol("forge-media", (request, callback) => {
    const filePath = resolveForgeMediaUrl(request.url, app.getPath("userData"));
    callback(filePath ? { path: filePath } : { error: -6 });
  });

  const db = createDatabase();
  const nameOf = db.prepare("SELECT name FROM projects WHERE id = ?");
  registerIpcHandlers(db, {
    onAnalysisStatus: (payload) =>
      onAnalysisStatus(payload, (projectId) => {
        try {
          return String((nameOf.get(projectId) as { name?: string } | undefined)?.name ?? "Your idea");
        } catch {
          return "Your idea";
        }
      }),
  });

  // Pick up a GPU runtime the user provisioned in an earlier session, so the
  // deep-learning labs are available immediately rather than after a visit to
  // Settings. Failure here is harmless: the classical labs do not need it.
  void readRuntimeState(app.getPath("userData"))
    .then((state) => registerManagedPython(state?.pythonPath ?? null))
    .catch(() => registerManagedPython(null));

  createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", () => {
  void disposeCodexAppServer();
  disposeClaudeGateway();
  disposeResearchBrowser();
});
