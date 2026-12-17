#!/usr/bin/env node
/**
 * Launch smoke test: start the real Electron app and fail on any error.
 *
 *   npm run native:electron && npm run build
 *   xvfb-run -a node scripts/smoke-launch.mjs
 *
 * It starts the built app (apps/desktop-main/dist/main.js) with a throwaway
 * --user-data-dir (deleted afterwards), so it never touches a real profile
 * or an open Forge window: the single-instance lock lives in that directory.
 * It attaches to Chromium's DevTools protocol at the browser level with new
 * pages paused until logging is on, so errors from the very first load are
 * seen. It then waits for the window to load and the renderer to mount, lets
 * it settle, closes the app, and reports:
 *
 *   - every non-empty line the main process wrote to stderr
 *   - renderer console.error / console.assert calls
 *   - renderer uncaught exceptions and unhandled rejections
 *   - renderer log entries at level "error" (failed loads, CSP, ...)
 *   - renderer crashes, and a non-zero exit of the app
 *
 * Exit 0 only if the window loaded and none of those happened.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

const LAUNCH_TIMEOUT_MS = 60_000; // until the window has loaded and mounted
const SETTLE_MS = 5_000; // after load: effects, IPC calls, deferred work
const QUIT_TIMEOUT_MS = 15_000;

const fail = (message) => {
  console.error(`smoke-launch: ${message}`);
  process.exit(2);
};

// --- Preconditions -----------------------------------------------------------
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  fail(`needs Node 22.12+ (this is ${process.version}); run \`nvm use\` first.`);
}
if (process.platform === "linux" && !process.env.DISPLAY) {
  fail("no DISPLAY; run it under a virtual display: xvfb-run -a node scripts/smoke-launch.mjs");
}
for (const built of ["apps/desktop-main/dist/main.js", "apps/desktop-renderer/dist/index.html"]) {
  if (!fs.existsSync(path.join(root, built))) fail(`${built} is missing; run \`npm run build\` first.`);
}
const electronBinary = require("electron");

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const onPath = (name) =>
  (process.env.PATH ?? "").split(path.delimiter).some((dir) => fs.existsSync(path.join(dir, name)));

const needsSessionBus = (env) => {
  if (process.platform !== "linux" || !onPath("dbus-daemon")) return false;
  const address = env.DBUS_SESSION_BUS_ADDRESS;
  if (!address) {
    const runtimeDir = env.XDG_RUNTIME_DIR;
    return !(runtimeDir && fs.existsSync(path.join(runtimeDir, "bus")));
  }
  const socketPath = /unix:path=([^,]+)/.exec(address)?.[1];
  return socketPath ? !fs.existsSync(socketPath) : false;
};

// --- Minimal DevTools protocol client (flattened sessions) ---------------------
const connectCdp = (url) =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    let nextId = 0;
    const pending = new Map();
    const listeners = new Set();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.id !== undefined && pending.has(message.id)) {
        const { resolve: done, reject: failed } = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) failed(new Error(`${message.error.message} (${message.error.code})`));
        else done(message.result);
        return;
      }
      for (const listener of listeners) listener(message);
    });
    socket.addEventListener("open", () =>
      resolve({
        send: (method, params = {}, sessionId) =>
          new Promise((done, failed) => {
            const id = ++nextId;
            pending.set(id, { resolve: done, reject: failed });
            socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
          }),
        onEvent: (listener) => listeners.add(listener),
        close: () => socket.close(),
      }),
    );
    socket.addEventListener("error", () => reject(new Error(`could not connect to ${url}`)));
    // The app going away (e.g. after Browser.close) ends the socket without
    // replies: settle what is still pending so nothing waits forever.
    socket.addEventListener("close", () => {
      for (const { reject: failed } of pending.values()) failed(new Error("DevTools connection closed"));
      pending.clear();
    });
  });

const describeRemote = (arg) => {
  if (!arg) return "";
  if (arg.type === "string") return arg.value;
  if (arg.value !== undefined) return JSON.stringify(arg.value);
  return arg.description ?? arg.type;
};

// --- Run ----------------------------------------------------------------------
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "forge-smoke-"));
// Nested two levels down: the user-data migration looks at the profile's
// parent and grandparent for older installs, and both stay inside tempRoot.
const userDataDir = path.join(tempRoot, "profile", "Forge");
fs.mkdirSync(userDataDir, { recursive: true });

const stderrLines = [];
const rendererErrors = [];
let loaded = false;
let loadedUrl = "";
let child;
let exit = null;
let busPid = 0;

const killGroup = () => {
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
};

const cleanUp = () => {
  if (child && exit === null) killGroup();
  if (busPid) {
    try {
      process.kill(busPid, "SIGTERM");
    } catch {
      // already gone
    }
  }
  fs.rmSync(tempRoot, { recursive: true, force: true });
};
process.on("SIGINT", () => {
  cleanUp();
  process.exit(130);
});

try {
  const port = await freePort();
  // Chromium's reply to our own --remote-debugging-port: not an app error.
  // Only this exact line, for this port, is left out of the stderr check.
  const isOwnDevToolsBanner = (line) =>
    new RegExp(`^DevTools listening on ws://127\\.0\\.0\\.1:${port}/devtools/browser/[\\w-]+$`).test(line.trim());
  const env = { ...process.env };
  // A real launch, not Node mode or the dev server.
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.VITE_DEV_SERVER_URL;
  // WSLg exports a Wayland socket; force X11 so the window opens on the
  // xvfb display, never on the desktop.
  delete env.WAYLAND_DISPLAY;

  const electronArgs = [
    root,
    `--user-data-dir=${userDataDir}`,
    `--remote-debugging-port=${port}`,
    "--ozone-platform=x11",
  ];
  // A desktop session always has a D-Bus session bus, and Chromium logs an
  // error for each call when it is missing (as in WSL or a bare CI box).
  // Provide a private one rather than ignoring those errors. Its own log
  // goes nowhere, so the stderr checked below is only the app's.
  if (needsSessionBus(env)) {
    const started = spawnSync("dbus-daemon", ["--session", "--fork", "--print-address=1", "--print-pid=1"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const [address, pid] = started.stdout.trim().split("\n");
    if (started.status !== 0 || !address || !Number(pid)) throw new Error("could not start a private D-Bus session bus");
    env.DBUS_SESSION_BUS_ADDRESS = address;
    busPid = Number(pid);
  }
  console.log(`smoke-launch: electron (profile ${userDataDir}${busPid ? ", private D-Bus session bus" : ""})`);
  // Own process group, so cleanup reaches every Electron process.
  child = spawn(electronBinary, electronArgs, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const exited = new Promise((resolve) =>
    child.once("exit", (code, signal) => {
      exit = { code, signal };
      resolve(exit);
    }),
  );
  let stderrTail = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    const lines = (stderrTail + chunk).split("\n");
    stderrTail = lines.pop();
    for (const line of lines) if (line.trim() && !isOwnDevToolsBanner(line)) stderrLines.push(line);
  });
  child.stderr.on("end", () => {
    if (stderrTail.trim() && !isOwnDevToolsBanner(stderrTail)) stderrLines.push(stderrTail);
  });
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => process.stdout.write(chunk.replace(/^/gm, "[main stdout] ")));

  // Attach at the browser level as soon as DevTools is up.
  const deadline = Date.now() + LAUNCH_TIMEOUT_MS;
  let browserUrl = null;
  while (!browserUrl && Date.now() < deadline && exit === null) {
    try {
      const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
      browserUrl = version.webSocketDebuggerUrl;
    } catch {
      await sleep(50);
    }
  }
  if (!browserUrl) throw new Error(exit ? `the app exited before DevTools came up (${JSON.stringify(exit)})` : "DevTools never came up");

  const cdp = await connectCdp(browserUrl);
  let resolveLoaded;
  const pageLoaded = new Promise((resolve) => (resolveLoaded = resolve));
  const pageSessions = new Set();

  const checkMounted = async (sessionId) => {
    const { result } = await cdp.send(
      "Runtime.evaluate",
      {
        expression:
          "JSON.stringify({ href: location.href, ready: document.readyState, mounted: (document.getElementById('root')?.childElementCount ?? 0) > 0 })",
        returnByValue: true,
      },
      sessionId,
    );
    return JSON.parse(result.value);
  };

  cdp.onEvent(async (message) => {
    const { method, params, sessionId } = message;
    if (method === "Target.attachedToTarget") {
      const session = params.sessionId;
      if (params.targetInfo.type !== "page") {
        if (params.waitingForDebugger) await cdp.send("Runtime.runIfWaitingForDebugger", {}, session).catch(() => {});
        return;
      }
      pageSessions.add(session);
      await cdp.send("Runtime.enable", {}, session);
      await cdp.send("Log.enable", {}, session);
      await cdp.send("Page.enable", {}, session);
      await cdp.send("Inspector.enable", {}, session).catch(() => {});
      if (params.waitingForDebugger) {
        console.log("smoke-launch: attached to the window before its first load");
        await cdp.send("Runtime.runIfWaitingForDebugger", {}, session);
      } else {
        // Attached after it started: reload so its first load is observed too
        // (errors from before the reload may then be reported twice).
        console.log("smoke-launch: attached after the window started; reloading it to observe a full load");
        await cdp.send("Page.reload", {}, session);
      }
      return;
    }
    if (!sessionId || !pageSessions.has(sessionId)) return;
    if (method === "Runtime.exceptionThrown") {
      const details = params.exceptionDetails;
      rendererErrors.push(`uncaught: ${details.exception?.description ?? details.text}`);
    } else if (method === "Runtime.consoleAPICalled" && (params.type === "error" || params.type === "assert")) {
      rendererErrors.push(`console.${params.type}: ${params.args.map(describeRemote).join(" ")}`);
    } else if (method === "Log.entryAdded" && params.entry.level === "error") {
      const { entry } = params;
      rendererErrors.push(`log(${entry.source}): ${entry.text}${entry.url ? ` [${entry.url}]` : ""}`);
    } else if (method === "Inspector.targetCrashed") {
      rendererErrors.push("renderer crashed");
    } else if (method === "Page.loadEventFired") {
      // Wait for React to mount into #root, not just the load event.
      for (let i = 0; i < 100 && !loaded; i++) {
        const state = await checkMounted(sessionId).catch(() => null);
        if (state?.mounted && state.href.startsWith("forge-app://")) {
          loaded = true;
          loadedUrl = state.href;
          resolveLoaded();
          break;
        }
        await sleep(100);
      }
    }
  });

  await cdp.send("Target.setDiscoverTargets", { discover: true });
  await cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });

  const launchOutcome = await Promise.race([
    pageLoaded.then(() => "loaded"),
    exited.then(() => "exited"),
    sleep(Math.max(0, deadline - Date.now())).then(() => "timeout"),
  ]);
  if (launchOutcome === "loaded") {
    console.log(`smoke-launch: window loaded and mounted (${loadedUrl}); settling ${SETTLE_MS / 1000}s`);
    await sleep(SETTLE_MS);
  } else {
    console.log(`smoke-launch: window did not load (${launchOutcome})`);
  }

  // Quit the way a user closing the window would.
  if (exit === null) {
    await cdp.send("Browser.close").catch(() => {});
    const quit = await Promise.race([exited.then(() => true), sleep(QUIT_TIMEOUT_MS).then(() => false)]);
    if (!quit) {
      stderrLines.push(`[smoke] the app did not quit within ${QUIT_TIMEOUT_MS / 1000}s of closing; killed`);
      killGroup();
      await exited;
    }
  }
  cdp.close();
} catch (error) {
  stderrLines.push(`[smoke] ${error instanceof Error ? error.message : String(error)}`);
} finally {
  cleanUp();
}

// --- Report -------------------------------------------------------------------
const cleanExit = exit && exit.code === 0;
console.log(`smoke-launch: app exit ${JSON.stringify(exit)}; profile ${tempRoot} removed: ${!fs.existsSync(tempRoot)}`);
console.log(`smoke-launch: main-process stderr lines: ${stderrLines.length}`);
for (const line of stderrLines) console.log(`  [stderr] ${line}`);
console.log(`smoke-launch: renderer errors: ${rendererErrors.length}`);
for (const line of rendererErrors) console.log(`  [renderer] ${line}`);

const ok = loaded && cleanExit && stderrLines.length === 0 && rendererErrors.length === 0;
console.log(ok ? "smoke-launch: PASS" : "smoke-launch: FAIL");
process.exit(ok ? 0 : 1);
