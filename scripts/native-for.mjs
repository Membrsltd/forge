#!/usr/bin/env node
/**
 * Rebuild the native modules for whichever runtime you are about to use.
 *
 * better-sqlite3 is compiled against one ABI at a time. Electron 41 and
 * Node 22 do not share one, so a build that runs the desktop app makes
 * `npm test` and the web adapter fail with "Module did not self-register",
 * and a build that runs the tests makes the desktop app fail to open its
 * window at all — the error surfaces during startup, before anything is
 * drawn, so it looks like the app is simply broken.
 *
 * Both failures are confusing out of context and neither is a real defect,
 * so this turns the switch into one obvious command rather than something
 * each person has to work out from a stack trace.
 *
 *   npm run native:electron   # before running or packaging the desktop app
 *   npm run native:node       # before npm test or the web adapter
 */
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
/*
 * npm and npx are batch files on Windows, and spawning one needs a shell.
 *
 * Without this, "npm run native:node" fails on every Windows machine — and it
 * fails after the build directory has already been removed, so better-sqlite3
 * is left built for neither runtime and the app will not start either. It is
 * the step the README tells you to run before the tests, so the main test
 * suite has never been runnable on Windows.
 *
 * Two attempts were needed: plain "npm" gives ENOENT because execFileSync does
 * not resolve .cmd, and "npm.cmd" then gives EINVAL because Node refuses to
 * spawn a batch file without a shell (the CVE-2024-27980 fix). A shell is what
 * it takes, and only on Windows, where the arguments here contain nothing that
 * needs quoting.
 */
/*
 * The repository root as the operating system spells it.
 *
 * URL.pathname gives "/C:/Users/..." on Windows, which is not a path anything
 * can change directory to, and the spawn then fails as "cmd.exe ENOENT" —
 * which reads like a missing shell and is really a bad cwd. fileURLToPath is
 * already imported above for the same reason.
 */
const repoRoot = fileURLToPath(new URL("..", import.meta.url));

const onWindows = process.platform === "win32";
const npmBin = (name) => (onWindows ? `${name}.cmd` : name);
const spawnOptions = (extra) => (onWindows ? { ...extra, shell: true } : extra);

const target = process.argv[2];

if (target !== "electron" && target !== "node") {
  console.error("Usage: node scripts/native-for.mjs <electron|node>");
  process.exit(2);
}

// Remove the old build before compiling a new one. A rebuild otherwise
// writes the new better_sqlite3.node over the file a running Forge window
// has loaded, and that window then segfaults on its next database call
// (for example on opening the Prototype workshop). A deleted file stays
// intact for any process that still has it open, so deleting first keeps
// running windows alive.
const buildDir = fileURLToPath(new URL("../node_modules/better-sqlite3/build", import.meta.url));
rmSync(buildDir, { recursive: true, force: true });

try {
  if (target === "electron") {
    const version = require("../node_modules/electron/package.json").version;
    console.log(`Rebuilding native modules for Electron ${version}...`);
    execFileSync(
      npmBin("npx"),
      ["--yes", "@electron/rebuild", "-f", "-o", "better-sqlite3", "-v", version],
      spawnOptions({ stdio: "inherit", cwd: repoRoot }),
    );
    console.log(`\nReady for the desktop app. Run "npm run native:node" before tests.`);
  } else {
    console.log(`Rebuilding native modules for Node ${process.version}...`);
    execFileSync(npmBin("npm"), ["rebuild", "better-sqlite3"], spawnOptions({
      stdio: "inherit",
      cwd: repoRoot,
    }));
    console.log(`\nReady for tests and the web adapter. Run "npm run native:electron" before the desktop app.`);
  }
} catch (error) {
  console.error(`\nRebuild failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
