// Colour theme: the stored preference (system | light | dark) resolved to the
// `data-theme` attribute on <html>, which design/tokens.css keys off.
//
// public/theme-init.js applies the same resolution before first paint; this
// module keeps it in sync afterwards (preference changes, OS changes, other
// windows) and is what the Settings screen talks to.

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "forge.theme";

const LIGHT_QUERY = "(prefers-color-scheme: light)";
const THEME_COLOURS: Record<ResolvedTheme, string> = { light: "#f6f7f9", dark: "#11141a" };

const listeners = new Set<() => void>();

const isPreference = (value: unknown): value is ThemePreference =>
  value === "system" || value === "light" || value === "dark";

const systemQuery = (): MediaQueryList | null =>
  typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia(LIGHT_QUERY) : null;

export const getThemePreference = (): ThemePreference => {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isPreference(stored) ? stored : "system";
  } catch {
    return "system";
  }
};

export const resolveTheme = (preference: ThemePreference = getThemePreference()): ResolvedTheme => {
  if (preference === "light" || preference === "dark") return preference;
  return systemQuery()?.matches ? "light" : "dark";
};

/** Writes the resolved theme to <html>. Safe to call repeatedly. */
export const applyTheme = (preference: ThemePreference = getThemePreference()): ResolvedTheme => {
  const theme = resolveTheme(preference);
  const root = document.documentElement;
  if (root.getAttribute("data-theme") !== theme) root.setAttribute("data-theme", theme);
  root.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOURS[theme]);
  return theme;
};

/**
 * Desktop app: tells the system which theme was chosen. Without this the page
 * could be dark while the window frame, the menus and every dialog stayed
 * light, because those are drawn by the system and follow its own setting.
 */
const tellSystem = (preference: ThemePreference): void => {
  void window.forge?.setNativeTheme?.(preference)?.catch?.(() => undefined);
};

export const setThemePreference = (preference: ThemePreference): void => {
  try {
    if (preference === "system") window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Storage unavailable: the choice still applies for this session.
  }
  applyTheme(preference);
  tellSystem(preference);
  listeners.forEach((listener) => listener());
};

/** Subscribe to preference changes (for useSyncExternalStore). */
export const subscribeTheme = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

let started = false;

/** Applies the theme now and keeps following the OS while the preference is "system". */
export const initTheme = (): void => {
  applyTheme();
  if (started) return;
  started = true;
  tellSystem(getThemePreference());

  const onSystemChange = () => {
    if (getThemePreference() === "system") applyTheme("system");
  };
  const query = systemQuery();
  if (query?.addEventListener) query.addEventListener("change", onSystemChange);
  else query?.addListener?.(onSystemChange);

  // Another window changed the preference.
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== THEME_STORAGE_KEY) return;
    applyTheme();
    listeners.forEach((listener) => listener());
  });
};
