/**
 * App-level guard for every web contents Electron creates (SR-31).
 *
 * Each window and view in the app installs its own navigation, window-open and
 * permission handlers. This is the floor under all of them, including web
 * contents nobody wrote handlers for (a view added later, DevTools): no
 * window.open, no <webview>, and no navigation or redirect to anything but the
 * web. Window code adds what it needs on top. Every navigation listener runs,
 * so a window's own navigation checks can only narrow what this allows.
 * Electron keeps only the last window-open handler, so a window that sets its
 * own replaces this one; each window in the app sets one that denies (the main
 * window also hands http(s) links to the system browser).
 */

import type { WebContents } from "electron";

/**
 * Whether a navigation may go ahead. Main frames: http(s) only. Sub-frames
 * may also be about:, blob: or data:, which fetch nothing over the network and
 * which ordinary pages use for ads and widgets. Anything that does not parse
 * as a URL is refused.
 */
export const navigationAllowed = (target: string, options: { mainFrame: boolean }): boolean => {
  if (typeof target !== "string" || target === "") return false;
  let protocol: string;
  try {
    protocol = new URL(target).protocol;
  } catch {
    return false;
  }
  if (protocol === "http:" || protocol === "https:") return true;
  return !options.mainFrame && (protocol === "about:" || protocol === "blob:" || protocol === "data:");
};

/** Install the floor on one web contents. */
export const installWebContentsGuards = (contents: WebContents) => {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-attach-webview", (event) => event.preventDefault());
  contents.on("will-navigate", (event, url) => {
    if (!navigationAllowed(event.url ?? url ?? "", { mainFrame: true })) event.preventDefault();
  });
  contents.on("will-redirect", (event, url) => {
    if (!navigationAllowed(event.url ?? url ?? "", { mainFrame: event.isMainFrame ?? true })) event.preventDefault();
  });
  contents.on("will-frame-navigate", (event) => {
    if (!navigationAllowed(event.url ?? "", { mainFrame: event.isMainFrame ?? true })) event.preventDefault();
  });
};
