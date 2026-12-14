import "./web-shim";
import { initTheme } from "./lib/theme";
import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";

// Which system the desktop app is running on, set before anything is drawn so
// the first frame already has that system's text size and leaves room for its
// window buttons. The browser version has no platform and keeps the defaults.
const platform = window.forge?.platform;
if (platform) {
  document.documentElement.dataset.platform = platform;
  // On a Mac and on Windows the page runs to the top of the window.
  if (platform === "darwin" || platform === "win32") document.documentElement.dataset.frame = "hidden";
}
window.forge?.onWindowFocus?.((focused) => {
  document.documentElement.dataset.window = focused ? "active" : "inactive";
});

initTheme();

const container = document.getElementById("root");

if (!container) {
  throw new Error("Root element not found");
}

createRoot(container).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
