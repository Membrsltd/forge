import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// electron-builder loads ESM-only dependencies with require(), which needs
// Node 22.12 or newer. Development needs it too: package.json engines and
// .nvmrc pin Node 22, and Node 20 cannot install the dependencies.
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  console.error(
    `Building installers needs Node.js 22.12 or newer (this is ${process.versions.node}).\n` +
      "Switch with `nvm use 22`, run `npm rebuild better-sqlite3`, then `npm run dist` again."
  );
  process.exit(1);
}

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const executable = (name) =>
  path.join(root, "node_modules", ".bin", `${name}${process.platform === "win32" ? ".cmd" : ""}`);
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

/**
 * The exact Electron version to rebuild native modules against.
 *
 * package.json holds a semver range, "^41.10.7", and electron-rebuild wants a
 * single version: given the range it dies with `Invalid Version: ^41.10.7`
 * before building anything. The installed package records the exact version,
 * which is also the one the app will actually ship with, so it is the right
 * answer rather than merely a parseable one. The range is only a fallback, with
 * its leading ^ or ~ removed, for the case where node_modules is incomplete.
 */
const electronVersion = () => {
  try {
    return createRequire(import.meta.url)("electron/package.json").version;
  } catch {
    return String(manifest.devDependencies.electron).replace(/^[\^~>=<\s]+/, "");
  }
};

const run = (command, args) => {
  // Windows can only start .cmd shims through a shell.
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
};

let exitCode = run(npm, ["run", "build"]);
let electronRebuilt = false;

try {
  if (exitCode === 0) {
    exitCode = run(executable("electron-rebuild"), [
      "--version",
      electronVersion(),
      "--module-dir",
      root,
      "--only",
      "better-sqlite3",
      "--force",
      "--sequential",
    ]);
    electronRebuilt = exitCode === 0;
  }
  if (exitCode === 0) {
    exitCode = run(executable("electron-builder"), [
      "--config",
      "electron-builder.yml",
      ...process.argv.slice(2),
    ]);
  }
} finally {
  if (electronRebuilt) {
    const restoreCode = run(npm, ["rebuild", "better-sqlite3"]);
    if (exitCode === 0) exitCode = restoreCode;
  }
}

process.exit(exitCode);
