// The parts of the desktop window that are decisions rather than wiring: where
// the window reopens, what the menus contain, what a right-click offers, what
// the taskbar shows while an analysis runs. They are kept free of Electron
// itself so each can be tested as plain data, and main.ts does the wiring.

import fs from "node:fs";
import path from "node:path";

export type Rect = { x: number; y: number; width: number; height: number };

/**
 * The address as an ordinary web page, or null. Only http: and https: may be
 * handed to the system to open: file:, javascript:, data:, smb:, the app's own
 * scheme and other apps' schemes would open a local file, run script or start
 * another program instead.
 */
export const toWebUrl = (target: unknown): string | null => {
  if (typeof target !== "string") return null;
  try {
    const url = new URL(target);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
};

/** Opens a link with the given opener if it is a web page; anything else is ignored. True when opened. */
export const openWebLink = async (target: unknown, open: (url: string) => Promise<unknown>): Promise<boolean> => {
  const url = toWebUrl(target);
  if (!url) return false;
  try {
    await open(url);
    return true;
  } catch {
    return false;
  }
};
export type ThemeChoice = "system" | "light" | "dark";

export type ShellState = {
  bounds?: Rect;
  maximized?: boolean;
  /** The theme picked in Settings, so the next launch opens in the right colour. */
  theme?: ThemeChoice;
};

/** What a menu item asks the page to do. */
export type ShellCommand = "new-idea" | "settings" | "toggle-sidebar";

export const DEFAULT_SIZE = { width: 1280, height: 860 };
/**
 * Below 860px the page switches to its narrow layout, with the sidebar behind
 * a menu button. That is right for the browser version on a phone and wrong
 * for a desktop window, which used to be allowed down to 480px.
 */
export const MIN_SIZE = { width: 900, height: 600 };

export const BACKGROUND = { dark: "#11141a", light: "#f6f7f9" } as const;

const STATE_FILE = "window-state.json";

const isRect = (value: unknown): value is Rect => {
  const rect = value as Rect | null;
  return (
    !!rect &&
    [rect.x, rect.y, rect.width, rect.height].every((part) => typeof part === "number" && Number.isFinite(part))
  );
};

export const readShellState = (userDataDir: string): ShellState => {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(userDataDir, STATE_FILE), "utf8")) as ShellState;
    return {
      bounds: isRect(raw.bounds) ? raw.bounds : undefined,
      maximized: raw.maximized === true,
      theme: raw.theme === "light" || raw.theme === "dark" ? raw.theme : "system",
    };
  } catch {
    return { theme: "system" };
  }
};

export const writeShellState = (userDataDir: string, state: ShellState): void => {
  try {
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.writeFileSync(path.join(userDataDir, STATE_FILE), JSON.stringify(state), "utf8");
  } catch {
    // Remembering the window is a convenience. Failing to must never stop the app.
  }
};

/**
 * Where the window should open, given where it was and the screens attached
 * now.
 *
 * A saved position cannot simply be reused: the monitor it was on may have
 * been unplugged, or the screen may be smaller than last time, and a window
 * restored off-screen is a window the person cannot find. The saved rectangle
 * is kept only if a good part of it lands on a screen that exists, and is then
 * pulled inside that screen's usable area. Otherwise the window opens at its
 * default size and the system centres it (no x or y).
 */
export const restoreBounds = (
  saved: Rect | undefined,
  workAreas: Rect[]
): { width: number; height: number; x?: number; y?: number } => {
  if (!saved || workAreas.length === 0) return { ...DEFAULT_SIZE };
  const overlap = (area: Rect) =>
    Math.max(0, Math.min(saved.x + saved.width, area.x + area.width) - Math.max(saved.x, area.x)) *
    Math.max(0, Math.min(saved.y + saved.height, area.y + area.height) - Math.max(saved.y, area.y));
  const area = [...workAreas].sort((a, b) => overlap(b) - overlap(a))[0];
  // Less than a title bar's worth on any screen: treat it as lost.
  if (overlap(area) < 120 * 40) return { ...DEFAULT_SIZE };
  const width = Math.round(Math.min(Math.max(saved.width, MIN_SIZE.width), area.width));
  const height = Math.round(Math.min(Math.max(saved.height, MIN_SIZE.height), area.height));
  const x = Math.round(Math.min(Math.max(saved.x, area.x), area.x + area.width - width));
  const y = Math.round(Math.min(Math.max(saved.y, area.y), area.y + area.height - height));
  return { width, height, x, y };
};

/** The window's background before the page has painted, so it never flashes the wrong colour. */
export const startupBackground = (theme: ThemeChoice | undefined, systemIsDark: boolean): string => {
  if (theme === "dark") return BACKGROUND.dark;
  if (theme === "light") return BACKGROUND.light;
  return systemIsDark ? BACKGROUND.dark : BACKGROUND.light;
};

// A structural copy of Electron's menu item options, so this file needs no Electron.
export type MenuEntry = {
  label?: string;
  role?: string;
  type?: "separator";
  accelerator?: string;
  enabled?: boolean;
  click?: () => void;
  submenu?: MenuEntry[];
};

export type MenuInput = {
  platform: NodeJS.Platform;
  isDev: boolean;
  version: string;
  homepage?: string;
  bugsUrl?: string;
  send: (command: ShellCommand) => void;
  openUrl: (url: string) => void;
  showAbout: () => void;
};

const SEPARATOR: MenuEntry = { type: "separator" };

/**
 * The application menu.
 *
 * On a Mac the first menu is the app's own, with About first and Settings
 * under it on Cmd+comma, because that is where every Mac user looks. Windows
 * and Linux have no app menu, so Settings and Exit live under File and About
 * under Help. The menu bar is hidden on Windows until Alt is pressed, but the
 * menu still has to exist: its accelerators are what make Ctrl+N work.
 */
export const menuTemplate = (input: MenuInput): MenuEntry[] => {
  const mac = input.platform === "darwin";
  const settings: MenuEntry = {
    label: mac ? "Settings…" : "Settings",
    accelerator: "CmdOrCtrl+,",
    click: () => input.send("settings"),
  };
  const link = (label: string, url?: string): MenuEntry[] =>
    url && !url.includes("YOUR_") ? [{ label, click: () => input.openUrl(url) }] : [];

  const appMenu: MenuEntry = {
    label: "Forge",
    submenu: [
      { role: "about" },
      SEPARATOR,
      settings,
      SEPARATOR,
      { role: "services" },
      SEPARATOR,
      { role: "hide" },
      { role: "hideOthers" },
      { role: "unhide" },
      SEPARATOR,
      { role: "quit" },
    ],
  };

  const fileMenu: MenuEntry = {
    label: mac ? "File" : "&File",
    submenu: [
      { label: "New idea", accelerator: "CmdOrCtrl+N", click: () => input.send("new-idea") },
      ...(mac ? [SEPARATOR, { role: "close" } as MenuEntry] : [SEPARATOR, settings, SEPARATOR, { role: "quit" } as MenuEntry]),
    ],
  };

  const viewMenu: MenuEntry = {
    label: mac ? "View" : "&View",
    submenu: [
      { label: "Show or hide sidebar", accelerator: "CmdOrCtrl+B", click: () => input.send("toggle-sidebar") },
      SEPARATOR,
      { role: "resetZoom" },
      { role: "zoomIn" },
      { role: "zoomOut" },
      SEPARATOR,
      { role: "togglefullscreen" },
      ...(input.isDev ? [SEPARATOR, { role: "reload" } as MenuEntry, { role: "toggleDevTools" } as MenuEntry] : []),
    ],
  };

  const helpMenu: MenuEntry = {
    role: "help",
    submenu: [
      ...link("Forge website", input.homepage),
      ...link("Report a problem", input.bugsUrl),
      ...(mac ? [] : [SEPARATOR, { label: "About Forge", click: input.showAbout } as MenuEntry]),
      { label: `Version ${input.version}`, enabled: false },
    ],
  };

  return [...(mac ? [appMenu] : []), fileMenu, { role: "editMenu" }, viewMenu, { role: "windowMenu" }, helpMenu];
};

export type ContextInput = {
  isEditable: boolean;
  selectionText: string;
  misspelledWord: string;
  dictionarySuggestions: string[];
  linkURL: string;
  editFlags: { canCut: boolean; canCopy: boolean; canPaste: boolean; canSelectAll: boolean };
};

export type ContextActions = {
  replaceMisspelling: (word: string) => void;
  addToDictionary: (word: string) => void;
  copyLink: (url: string) => void;
};

/**
 * What a right-click offers. Electron gives a window no context menu at all,
 * so until this existed a right-click in Forge did nothing: no copy, no paste,
 * no spelling suggestions. An empty result means there is nothing useful to
 * offer here, and no menu is shown.
 */
export const contextMenuTemplate = (input: ContextInput, actions: ContextActions): MenuEntry[] => {
  const items: MenuEntry[] = [];
  if (input.isEditable && input.misspelledWord) {
    const suggestions = input.dictionarySuggestions.slice(0, 5);
    if (suggestions.length === 0) items.push({ label: "No spelling suggestions", enabled: false });
    for (const word of suggestions) items.push({ label: word, click: () => actions.replaceMisspelling(word) });
    items.push({ label: "Add to dictionary", click: () => actions.addToDictionary(input.misspelledWord) }, SEPARATOR);
  }
  if (input.linkURL) items.push({ label: "Copy link address", click: () => actions.copyLink(input.linkURL) }, SEPARATOR);
  const hasSelection = input.selectionText.trim().length > 0;
  if (input.isEditable) {
    items.push(
      { role: "cut", enabled: input.editFlags.canCut },
      { role: "copy", enabled: input.editFlags.canCopy },
      { role: "paste", enabled: input.editFlags.canPaste },
      SEPARATOR,
      { role: "selectAll", enabled: input.editFlags.canSelectAll }
    );
  } else if (hasSelection) {
    items.push({ role: "copy" });
  }
  while (items.length > 0 && items[items.length - 1].type === "separator") items.pop();
  return items;
};

/**
 * How far along the running analyses are, for the taskbar or Dock.
 *
 * Returns a fraction from 0 to 1 across every run in progress, or -1 when
 * nothing is running, which is the value that clears the bar. Skipped stages
 * count as done: they will never run.
 */
export const overallProgress = (runs: Iterable<Record<string, string>>): number => {
  let total = 0;
  let done = 0;
  for (const stages of runs) {
    for (const status of Object.values(stages)) {
      total += 1;
      if (status === "completed" || status === "skipped") done += 1;
    }
  }
  if (total === 0) return -1;
  // Never quite empty or quite full while something is running: an empty bar
  // looks like nothing started, and a full one looks finished.
  return Math.min(0.97, Math.max(0.03, done / total));
};
