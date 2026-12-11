import { disposeResearchBrowser } from "./research-browser.js";
import { disposeClaudeGateway } from "./integrations/claude-signin.js";
import { app, BrowserWindow, Menu, nativeTheme, protocol, shell } from "electron";
import type { MenuItemConstructorOptions } from "electron";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDatabase } from "./db.js";
import { disposeCodexAppServer } from "./integrations/codex.js";
import { registerIpcHandlers } from "./ipc.js";
import { readRuntimeState } from "./labs/gpu-runtime.js";
import { registerManagedPython } from "./labs/lab-runner.js";
import { migratePreviousUserData } from "./userdata-migration.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rawDevServerUrl = process.env.VITE_DEV_SERVER_URL?.trim();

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

protocol.registerSchemesAsPrivileged([
  {
    scheme: "feasibility-app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: false,
    },
  },
]);

const isPathWithin = (root: string, candidate: string) => {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
};

const openExternalUrl = async (target: string) => {
  try {
    const url = new URL(target);
    if (url.protocol === "http:" || url.protocol === "https:") {
      await shell.openExternal(url.toString());
    }
  } catch {
    return;
  }
};

app.commandLine.appendSwitch("enable-gpu-rasterization");
app.commandLine.appendSwitch("enable-zero-copy");
app.commandLine.appendSwitch("enable-accelerated-video-decode");

const readManifest = (): { homepage?: string; bugs?: { url?: string } } => {
  try {
    return JSON.parse(fs.readFileSync(path.join(app.getAppPath(), "package.json"), "utf8"));
  } catch {
    return {};
  }
};

// A short, ordinary menu: the default Electron one exposes developer tools.
const buildMenu = () => {
  const manifest = readManifest();
  const link = (label: string, url?: string): MenuItemConstructorOptions[] =>
    url && !url.includes("YOUR_") ? [{ label, click: () => void openExternalUrl(url) }] : [];
  const template: MenuItemConstructorOptions[] = [
    ...(process.platform === "darwin" ? [{ role: "appMenu" } as MenuItemConstructorOptions] : []),
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        ...(isDev ? ([{ type: "separator" }, { role: "reload" }, { role: "toggleDevTools" }] as MenuItemConstructorOptions[]) : []),
      ],
    },
    { role: "windowMenu" },
    {
      role: "help",
      submenu: [
        ...link("Forge website", manifest.homepage),
        ...link("Report a problem", manifest.bugs?.url),
        { label: `Version ${app.getVersion()}`, enabled: false },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
};

let mainWindowRef: BrowserWindow | null = null;

const createWindow = () => {
  const iconPath = path.join(app.getAppPath(), "build", "icon.png");
  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 480,
    minHeight: 560,
    title: "Forge",
    // Match the page background so the window never flashes the wrong colour.
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#11141a" : "#f6f7f9",
    autoHideMenuBar: true,
    ...(process.platform === "linux" && fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  mainWindow.webContents.session.setPermissionRequestHandler(
    (_webContents, _permission, callback) => callback(false)
  );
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

  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
  });
  mainWindowRef = mainWindow;
  mainWindow.on("closed", () => {
    if (mainWindowRef === mainWindow) mainWindowRef = null;
  });

  if (isDev) {
    mainWindow.loadURL(devServerUrl as string);
    mainWindow.webContents.openDevTools({ mode: "detach" });
  } else {
    mainWindow.loadURL("feasibility-app://renderer/index.html");
  }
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

app.whenReady().then(() => {
  buildMenu();
  const rendererRoot = path.join(
    app.getAppPath(),
    "apps",
    "desktop-renderer",
    "dist"
  );
  protocol.registerFileProtocol("feasibility-app", (request, callback) => {
    let requestPath: string;
    try {
      requestPath = decodeURIComponent(new URL(request.url).pathname);
    } catch {
      callback({ error: -6 });
      return;
    }
    const relativePath = requestPath === "/" ? "index.html" : requestPath.slice(1);
    const resolvedPath = path.resolve(rendererRoot, relativePath);
    if (
      !isPathWithin(rendererRoot, resolvedPath) ||
      !fs.existsSync(resolvedPath) ||
      !fs.statSync(resolvedPath).isFile()
    ) {
      callback({ error: -6 });
      return;
    }
    callback({ path: resolvedPath });
  });

  const mediaRoot = path.join(app.getPath("userData"), "media");
  protocol.registerFileProtocol("feasibility-media", (request, callback) => {
    const rawPath = request.url.replace("feasibility-media://", "");
    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(rawPath);
    } catch {
      callback({ error: -6 });
      return;
    }
    const resolvedPath = path.resolve(decodedPath);
    const resolvedRoot = path.resolve(mediaRoot);
    if (!isPathWithin(resolvedRoot, resolvedPath)) {
      callback({ error: -6 });
      return;
    }
    try {
      const realRoot = fs.realpathSync(resolvedRoot);
      const realPath = fs.realpathSync(resolvedPath);
      if (!isPathWithin(realRoot, realPath) || !fs.statSync(realPath).isFile()) {
        callback({ error: -6 });
        return;
      }
      callback({ path: realPath });
    } catch {
      callback({ error: -6 });
    }
  });

  const db = createDatabase();
  registerIpcHandlers(db);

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
