/* Sets the colour theme before first paint so there is no flash.
 * Kept as a tiny external file because the page's Content-Security-Policy
 * does not allow inline scripts. Mirrors resolveTheme() in src/lib/theme.ts. */
(function () {
  var theme = "dark";
  try {
    var stored = window.localStorage.getItem("feasibilityai.theme");
    if (stored === "light" || stored === "dark") {
      theme = stored;
    } else if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) {
      theme = "light";
    }
  } catch (error) {
    /* storage blocked: stay on the default */
  }
  var root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.style.colorScheme = theme;
})();
