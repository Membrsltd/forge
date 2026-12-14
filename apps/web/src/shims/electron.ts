import path from "node:path";
import os from "node:os";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const HOME = os.homedir();
const USER_DATA = path.join(HOME, ".config", "@feasibilityai", "web");
// Repo root, derived from this file (apps/web/src/shims/electron.ts) so the web
// adapter works from any checkout location.
const APP_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  ".."
);

fs.mkdirSync(USER_DATA, { recursive: true, mode: 0o700 });

type SsePush = (channel: string, payload: unknown) => void;

declare global {
  namespace Electron {
    type OpenDialogOptions = Record<string, unknown>;
    type SaveDialogOptions = Record<string, unknown>;
  }
}

let routeRegistrar:
  | ((name: string, handler: (event: any, ...args: any[]) => any) => void)
  | null = null;

let ssePush: SsePush = () => {};

export const setIpcRouteRegistrar = (
  fn: (name: string, handler: (event: any, ...args: any[]) => any) => void
) => {
  routeRegistrar = fn;
};

export const setSsePush = (fn: SsePush) => {
  ssePush = fn;
};

const fakeSender = {
  send: (channel: string, payload: unknown) => {
    ssePush(channel, payload);
  },
};

export const app = {
  getPath: (name: string) => {
    if (name === "userData") return USER_DATA;
    if (name === "downloads") return path.join(HOME, "Downloads");
    if (name === "temp") return os.tmpdir();
    if (name === "documents") return path.join(HOME, "Documents");
    if (name === "home") return HOME;
    return USER_DATA;
  },
  getAppPath: () => APP_PATH,
  whenReady: () => Promise.resolve(),
  on: (_event: string, _handler: (...args: any[]) => any) => {},
  off: () => {},
  quit: () => {},
  exit: () => {},
  commandLine: {
    appendSwitch: (_switch: string, _value?: string) => {},
    hasSwitch: (_switch: string) => false,
  },
  setName: () => {},
  getName: () => "Forge",
  getVersion: () => "0.0.1",
  getGPUInfo: async (_type: string) => ({}),
  getGPUFeatureStatus: () => ({}),
  isPackaged: false,
};

export const ipcMain = {
  handle: (
    name: string,
    handler: (event: any, ...args: any[]) => any
  ) => {
    if (!routeRegistrar) {
      throw new Error(
        "electron-shim: setIpcRouteRegistrar must be called before any ipcMain.handle"
      );
    }
    routeRegistrar(name, handler);
  },
  on: (
    name: string,
    handler: (event: any, ...args: any[]) => any
  ) => {
    if (!routeRegistrar) return;
    routeRegistrar(name, handler);
  },
  removeAllListeners: () => {},
  removeHandler: () => {},
};

class FakeWebContents {
  send(channel: string, ...args: unknown[]) {
    ssePush(channel, args.length === 1 ? args[0] : args);
  }
  openDevTools() {}
  on() {}
  once() {}
  removeAllListeners() {}
  setWindowOpenHandler() {}
  /**
   * Printing needs Chromium, which the browser adapter does not embed.
   *
   * Without this the call reached an undefined property and threw
   * "pdfWindow.webContents.printToPDF is not a function", logged as an
   * unhandled IPC error with a stack trace. The renderer already recognises
   * that wording and tells the reader to use the desktop app, so the behaviour
   * a person sees was right, but the log read like a crash rather than a
   * feature that is not available here. The same wording is kept so the
   * renderer's check still matches.
   */
  printToPDF(): Promise<Buffer> {
    return Promise.reject(
      new Error(
        "printToPDF is not available in the browser version: making a PDF needs the desktop app, " +
          "which embeds Chromium. Open the full report and print it from your browser instead."
      )
    );
  }
}

class FakeBrowserWindow {
  webContents = new FakeWebContents();
  static all: FakeBrowserWindow[] = [];
  constructor(_options?: unknown) {
    FakeBrowserWindow.all.push(this);
  }
  static getAllWindows() {
    if (FakeBrowserWindow.all.length === 0) FakeBrowserWindow.all.push(new FakeBrowserWindow());
    return FakeBrowserWindow.all;
  }
  static getFocusedWindow() {
    return FakeBrowserWindow.getAllWindows()[0];
  }
  loadFile() {}
  loadURL() {}
  show() {}
  hide() {}
  close() {}
  isDestroyed() {
    return false;
  }
  focus() {}
  on() {
    return this;
  }
  once() {
    return this;
  }
  off() {
    return this;
  }
  removeAllListeners() {}
}

export const BrowserWindow = FakeBrowserWindow as any;

export const dialog = {
  showSaveDialog: async (...args: unknown[]) => {
    const options = args.at(-1) as { defaultPath?: string } | undefined;
    return {
      canceled: false,
      filePath:
        options?.defaultPath ??
        path.join(os.tmpdir(), `feasibility-export-${Date.now()}`),
    };
  },
  showOpenDialog: async (..._args: unknown[]) => ({
    canceled: true,
    filePaths: [] as string[],
  }),
  showMessageBox: async (..._args: unknown[]) => ({
    response: 0,
    checkboxChecked: false,
  }),
  showErrorBox: (..._args: unknown[]) => {},
};

export const protocol = {
  registerFileProtocol: (..._args: unknown[]) => true,
  registerSchemesAsPrivileged: (..._args: unknown[]) => {},
  registerStreamProtocol: (..._args: unknown[]) => true,
  unregisterProtocol: (..._args: unknown[]) => true,
};

export const shell = {
  openPath: async (..._args: unknown[]) => "",
  openExternal: async (..._args: unknown[]) => {},
  showItemInFolder: (..._args: unknown[]) => {},
};

export const contextBridge = {
  exposeInMainWorld: (..._args: unknown[]) => {},
};

export const ipcRenderer = {
  invoke: (..._args: unknown[]) => Promise.resolve(),
  on: (..._args: unknown[]) => {},
  off: (..._args: unknown[]) => {},
  removeListener: (..._args: unknown[]) => {},
  removeAllListeners: (..._args: unknown[]) => {},
};

export const session = {
  defaultSession: {
    setProxy: async () => {},
    clearCache: async () => {},
  },
};

export const Menu = {
  buildFromTemplate: () => ({ popup: () => {} }),
  setApplicationMenu: () => {},
};

export const nativeTheme = {
  shouldUseDarkColors: false,
  on: () => {},
};

export const safeStorage = {
  isEncryptionAvailable: () => false,
  encryptString: (value: string) => Buffer.from(value, "utf8"),
  decryptString: (value: Buffer) => value.toString("utf8"),
};

export type IpcRendererEvent = unknown;
export type IpcMainInvokeEvent = unknown;

export default {
  app,
  BrowserWindow,
  ipcMain,
  ipcRenderer,
  dialog,
  protocol,
  shell,
  contextBridge,
  session,
  Menu,
  nativeTheme,
  safeStorage,
};

// Helper: synthetic event for invoking handlers directly when needed
export const makeSyntheticEvent = () => ({ sender: fakeSender });
