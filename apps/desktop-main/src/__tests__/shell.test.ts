import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  BACKGROUND,
  DEFAULT_SIZE,
  MIN_SIZE,
  contextMenuTemplate,
  menuTemplate,
  overallProgress,
  readShellState,
  restoreBounds,
  startupBackground,
  writeShellState,
  type MenuEntry,
} from "../shell.js";

const laptop = { x: 0, y: 0, width: 1440, height: 860 };
const second = { x: 1440, y: 0, width: 1920, height: 1040 };

describe("where the window reopens", () => {
  it("opens at the default size, centred by the system, the first time", () => {
    expect(restoreBounds(undefined, [laptop])).toEqual(DEFAULT_SIZE);
  });

  it("goes back where it was when that screen is still there", () => {
    const saved = { x: 1500, y: 60, width: 1300, height: 900 };
    expect(restoreBounds(saved, [laptop, second])).toEqual(saved);
  });

  it("does not reopen on a monitor that has been unplugged", () => {
    const saved = { x: 1500, y: 60, width: 1300, height: 900 };
    // Only the laptop screen is attached now: the saved place no longer exists.
    expect(restoreBounds(saved, [laptop])).toEqual(DEFAULT_SIZE);
  });

  it("pulls a window that hangs off the edge back inside the screen", () => {
    const placed = restoreBounds({ x: 900, y: 500, width: 1000, height: 700 }, [laptop]);
    expect(placed.x! + placed.width).toBeLessThanOrEqual(laptop.width);
    expect(placed.y! + placed.height).toBeLessThanOrEqual(laptop.height);
  });

  it("never restores larger than the screen or smaller than the minimum", () => {
    const big = restoreBounds({ x: 0, y: 0, width: 4000, height: 3000 }, [laptop]);
    expect(big.width).toBe(laptop.width);
    expect(big.height).toBe(laptop.height);
    const small = restoreBounds({ x: 1500, y: 10, width: 300, height: 200 }, [second]);
    expect(small.width).toBe(MIN_SIZE.width);
    expect(small.height).toBe(MIN_SIZE.height);
  });

  it("keeps the desktop window too wide for the phone layout", () => {
    // The page switches to its narrow layout below 860px.
    expect(MIN_SIZE.width).toBeGreaterThan(860);
  });

  it("survives a missing or damaged state file", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "forge-shell-"));
    expect(readShellState(dir)).toEqual({ theme: "system" });
    fs.writeFileSync(path.join(dir, "window-state.json"), "{not json");
    expect(readShellState(dir)).toEqual({ theme: "system" });
    fs.writeFileSync(path.join(dir, "window-state.json"), JSON.stringify({ bounds: { x: "a" }, theme: "purple" }));
    expect(readShellState(dir)).toEqual({ bounds: undefined, maximized: false, theme: "system" });
    writeShellState(dir, { bounds: laptop, maximized: true, theme: "dark" });
    expect(readShellState(dir)).toEqual({ bounds: laptop, maximized: true, theme: "dark" });
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("the colour the window opens in", () => {
  it("follows the theme chosen in Settings over the system's", () => {
    expect(startupBackground("dark", false)).toBe(BACKGROUND.dark);
    expect(startupBackground("light", true)).toBe(BACKGROUND.light);
  });
  it("follows the system when no theme was chosen", () => {
    expect(startupBackground("system", true)).toBe(BACKGROUND.dark);
    expect(startupBackground(undefined, false)).toBe(BACKGROUND.light);
  });
});

describe("the application menu", () => {
  const build = (platform: NodeJS.Platform, sent: string[] = []) =>
    menuTemplate({
      platform,
      isDev: false,
      version: "9.9.9",
      homepage: "https://example.org/forge",
      bugsUrl: "https://YOUR_GITHUB_USERNAME/issues",
      send: (command) => void sent.push(command),
      openUrl: () => undefined,
      showAbout: () => undefined,
    });
  const flat = (entries: MenuEntry[]): MenuEntry[] => entries.flatMap((entry) => [entry, ...flat(entry.submenu ?? [])]);
  const find = (entries: MenuEntry[], label: RegExp) => flat(entries).find((entry) => label.test(entry.label ?? ""));

  it("puts Settings in the app menu on a Mac, on Cmd+comma, after About", () => {
    const menu = build("darwin");
    expect(menu[0].label).toBe("Forge");
    expect(menu[0].submenu![0]).toEqual({ role: "about" });
    const settings = menu[0].submenu!.find((entry) => entry.label === "Settings…");
    expect(settings?.accelerator).toBe("CmdOrCtrl+,");
    // A Mac's File menu does not repeat Settings or Quit.
    expect(menu[1].submenu!.some((entry) => /Settings/.test(entry.label ?? "") || entry.role === "quit")).toBe(false);
  });

  it("puts Settings, Exit and About where Windows has them", () => {
    const menu = build("win32");
    expect(menu[0].label).toBe("&File");
    expect(menu[0].submenu!.some((entry) => entry.label === "Settings")).toBe(true);
    expect(menu[0].submenu!.some((entry) => entry.role === "quit")).toBe(true);
    expect(find(menu, /^About Forge$/)).toBeDefined();
  });

  it("sends the page what each item asks for", () => {
    for (const platform of ["darwin", "win32", "linux"] as const) {
      const sent: string[] = [];
      const menu = build(platform, sent);
      find(menu, /^New idea$/)!.click!();
      find(menu, /^Settings/)!.click!();
      find(menu, /sidebar/)!.click!();
      expect(sent).toEqual(["new-idea", "settings", "toggle-sidebar"]);
      expect(find(menu, /^New idea$/)!.accelerator).toBe("CmdOrCtrl+N");
    }
  });

  it("keeps developer tools out of a released build and drops unset links", () => {
    const roles = flat(build("win32")).map((entry) => entry.role);
    expect(roles).not.toContain("toggleDevTools");
    expect(roles).not.toContain("reload");
    expect(find(build("win32"), /Report a problem/)).toBeUndefined();
    expect(find(build("win32"), /Forge website/)).toBeDefined();
    expect(find(build("linux"), /Version 9\.9\.9/)?.enabled).toBe(false);
  });
});

describe("right-click", () => {
  const none = { canCut: false, canCopy: false, canPaste: false, canSelectAll: false };
  const actions = () => {
    const calls: string[] = [];
    return {
      calls,
      replaceMisspelling: (word: string) => void calls.push(`replace:${word}`),
      addToDictionary: (word: string) => void calls.push(`add:${word}`),
      copyLink: (url: string) => void calls.push(`link:${url}`),
    };
  };
  const input = { isEditable: false, selectionText: "", misspelledWord: "", dictionarySuggestions: [], linkURL: "", editFlags: none };

  it("shows nothing where there is nothing to offer", () => {
    expect(contextMenuTemplate(input, actions())).toEqual([]);
  });

  it("offers Copy for selected text", () => {
    expect(contextMenuTemplate({ ...input, selectionText: "−8.58 kcal/mol" }, actions())).toEqual([{ role: "copy" }]);
  });

  it("offers cut, copy, paste and select all in a text box, enabled only when they apply", () => {
    const menu = contextMenuTemplate(
      { ...input, isEditable: true, editFlags: { canCut: false, canCopy: false, canPaste: true, canSelectAll: true } },
      actions()
    );
    expect(menu.map((entry) => entry.role ?? entry.type)).toEqual(["cut", "copy", "paste", "separator", "selectAll"]);
    expect(menu.find((entry) => entry.role === "paste")?.enabled).toBe(true);
    expect(menu.find((entry) => entry.role === "cut")?.enabled).toBe(false);
  });

  it("offers spelling suggestions first for a misspelt word", () => {
    const act = actions();
    const menu = contextMenuTemplate(
      { ...input, isEditable: true, misspelledWord: "migrane", dictionarySuggestions: ["migraine", "migrant"], editFlags: none },
      act
    );
    expect(menu[0].label).toBe("migraine");
    menu[0].click!();
    menu.find((entry) => entry.label === "Add to dictionary")!.click!();
    expect(act.calls).toEqual(["replace:migraine", "add:migrane"]);
  });

  it("never ends on a separator", () => {
    const menu = contextMenuTemplate({ ...input, linkURL: "https://example.org" }, actions());
    expect(menu[menu.length - 1].type).toBeUndefined();
  });
});

describe("progress on the taskbar", () => {
  it("clears the bar when nothing is running", () => {
    expect(overallProgress([])).toBe(-1);
  });
  it("counts finished and skipped stages across every run", () => {
    const run = { parse: "completed", evidence: "completed", technical: "running", novelty: "pending" };
    expect(overallProgress([run])).toBeCloseTo(0.5);
    expect(overallProgress([run, { parse: "skipped", evidence: "pending", technical: "pending", novelty: "pending" }])).toBeCloseTo(3 / 8);
  });
  it("is never quite empty or quite full while something runs", () => {
    expect(overallProgress([{ parse: "running" }])).toBeGreaterThan(0);
    expect(overallProgress([{ parse: "completed" }])).toBeLessThan(1);
  });
});
