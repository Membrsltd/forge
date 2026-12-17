#!/usr/bin/env node
/**
 * Launch smoke test: start the real Electron app and fail on any error.
 *
 *   npm run native:electron && npm run build
 *   xvfb-run -a node scripts/smoke-launch.mjs          # the production build
 *   xvfb-run -a node scripts/smoke-launch.mjs --dev    # the way `npm run dev` runs it
 *   node scripts/smoke-launch.mjs --analysis [--timeout=SECONDS]
 *                                                      # a whole demo analysis, offline
 *
 * Production (default): Electron runs apps/desktop-main/dist/main.js, which
 * loads forge-app://renderer/index.html from apps/desktop-renderer/dist.
 *
 * --dev: as `npm run dev` does, it starts vite for the renderer on port 5173
 * (failing if 5173 is already taken, rather than letting vite move to
 * another port) and runs Electron with VITE_DEV_SERVER_URL pointing at it.
 * The window then loads http://localhost:5173/ and main.ts also opens a
 * detached DevTools window, which is never taken for the app. The main
 * process is the built dist/main.js (`npm run dev` keeps it built with
 * `tsc --watch`), so run `npm run build` first.
 *
 * --analysis: the production build, offline, with no credentials in reach.
 * The script re-runs itself in a network namespace with only loopback
 * (unprivileged `unshare`, as the same user, under an xvfb-run of its own,
 * so the outer xvfb-run is optional) and refuses to go on if anything
 * outside still answers. The app gets no API keys, tokens or secrets and a
 * throwaway HOME. Once the window has loaded, the script drives the app
 * through window.forge (scripts/lib/smoke-analysis-flow.mjs): demo mode on
 * (useMockAgents), createProject, saveDraft, acceptDisclaimer,
 * startAnalysis, getJob polled until the job finishes (or --timeout, default
 * 5 minutes), then getReportByJob (report:by-job). On top of the checks
 * below it passes only if the job ended "completed" and a report for that
 * job and project was saved and read back.
 *
 * In every mode the app runs with a throwaway --user-data-dir (mkdtemp, deleted
 * afterwards), so it never touches a real profile or the single-instance
 * lock of an open Forge window. The script attaches to Chromium's DevTools
 * protocol at the browser level, picks out the app's own page, waits for it
 * to load and React to mount into #root, lets it settle, closes the app, and
 * reports:
 *
 *   - every non-empty line the main process wrote to stderr (and, in --dev,
 *     every line vite wrote to stderr)
 *   - the app page's console.error / console.assert calls
 *   - its uncaught exceptions and unhandled rejections
 *   - its log entries at level "error" (failed loads, CSP, ...)
 *   - its crashes, and a non-zero exit of the app
 *
 * Exit 0 only if the window loaded and none of those happened. Electron and
 * vite are stopped, and the profile removed, on every way out.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import {
  collectAppPageErrors,
  isAppPage,
  isOwnDevToolsBanner,
  parseArgs,
  portInUse,
  rendererErrorFromEvent,
} from "./lib/smoke-core.mjs";
import { analysisVerdict, appEnv, lineSplitter, networkReachable, offlineReexec } from "./lib/smoke-analysis-core.mjs";
import { runAnalysisFlow } from "./lib/smoke-analysis-flow.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

const DEV_SERVER_PORT = 5173; // what `npm run dev` uses (vite's default)
const DEV_SERVER_URL = `http://localhost:${DEV_SERVER_PORT}/`;
const VITE_START_TIMEOUT_MS = 30_000;
const LAUNCH_TIMEOUT_MS = 60_000; // until the window has loaded and mounted
const SETTLE_MS = 5_000; // after load: effects, IPC calls, deferred work
const QUIT_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 1_000; // --analysis: how often the job is polled
const AFTER_ANALYSIS_MS = 3_000; // --analysis: late errors from the finished job

const say = (text) => console.log(`smoke-launch: ${text}`);
const fail = (message) => {
  console.error(`smoke-launch: ${message}`);
  process.exit(2);
};

let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  fail(error.message);
}
const mode = options.dev ? { dev: true, devServerUrl: DEV_SERVER_URL } : { dev: false };

// --- Preconditions -----------------------------------------------------------
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  fail(`needs Node 22.12+ (this is ${process.version}); run \`nvm use\` first.`);
}
const required = mode.dev
  ? ["apps/desktop-main/dist/main.js", "apps/desktop-renderer/index.html", "apps/desktop-renderer/package.json"]
  : ["apps/desktop-main/dist/main.js", "apps/desktop-renderer/dist/index.html"];
for (const file of required) {
  if (!fs.existsSync(path.join(root, file))) fail(`${file} is missing; run \`npm run build\` first.`);
}

const onPath = (name) =>
  (process.env.PATH ?? "").split(path.delimiter).some((dir) => fs.existsSync(path.join(dir, name)));

// --analysis: re-run inside a loopback-only network namespace, then wait.
if (options.analysis) {
  const reexec = offlineReexec({
    argv: process.argv.slice(2),
    env: process.env,
    uid: process.getuid(),
    gid: process.getgid(),
    execPath: process.execPath,
    script: fileURLToPath(import.meta.url),
  });
  if (reexec) {
    for (const tool of ["unshare", "ip", "xvfb-run"]) {
      if (!onPath(tool)) fail(`\`${tool}\` is not on PATH; it is needed to run the analysis with no network.`);
    }
    say("--analysis: re-running in a network namespace with only loopback (no network)");
    const inner = spawn(reexec.command, reexec.args, { env: reexec.env, stdio: "inherit" });
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => inner.kill(signal));
    inner.on("error", (error) => fail(`could not start unshare: ${error.message}`));
    const { code, signal } = await new Promise((resolve) => inner.on("exit", (code, signal) => resolve({ code, signal })));
    process.exit(code ?? 128 + (os.constants.signals[signal] ?? 1));
  }
}

if (process.platform === "linux" && !process.env.DISPLAY) {
  fail(`no DISPLAY; run it under a virtual display: xvfb-run -a node scripts/smoke-launch.mjs${mode.dev ? " --dev" : ""}`);
}
if (options.analysis) {
  if (await networkReachable()) fail("the network is reachable from inside the namespace; refusing to run the app online.");
  say("offline: no DNS, no route beyond loopback");
}
if (mode.dev && (await portInUse(DEV_SERVER_PORT))) {
  fail(`port ${DEV_SERVER_PORT} is already in use; stop whatever is on it (another \`npm run dev\`?) and retry.`);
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

// Collect a stream's non-empty lines, optionally skipping some.
const collectLines = (stream, into, skip = () => false) => {
  let tail = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk) => {
    const lines = (tail + chunk).split("\n");
    tail = lines.pop();
    for (const line of lines) if (line.trim() && !skip(line)) into.push(line);
  });
  stream.on("end", () => {
    if (tail.trim() && !skip(tail)) into.push(tail);
  });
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

// Calls window.forge[method](...args) inside the app window; returns the
// (JSON-able) result, or throws what was thrown there.
const forgeIn = (cdp, sessionId) => ({
  call: async (method, ...args) => {
    const { result, exceptionDetails } = await cdp.send(
      "Runtime.evaluate",
      {
        expression: `(async () => {
          const method = ${JSON.stringify(method)};
          if (typeof window.forge?.[method] !== "function") throw new Error("window.forge." + method + " is not exposed");
          return await window.forge[method](...${JSON.stringify(args)});
        })()`,
        awaitPromise: true,
        returnByValue: true,
      },
      sessionId,
    );
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  },
});

// --- Processes, and stopping them on every way out -------------------------------
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "forge-smoke-"));
// Nested two levels down: the user-data migration looks at the profile's
// parent and grandparent for older installs, and both stay inside tempRoot.
const userDataDir = path.join(tempRoot, "profile", "Forge");
fs.mkdirSync(userDataDir, { recursive: true });

const stderrLines = [];
const viteStderrLines = [];
const viteOutput = [];
const errors = []; // { targetId, text } from every page target
const targets = new Map(); // targetId -> latest targetInfo
let loaded = false;
let loadedUrl = "";
let appSessionId = null; // the app page's DevTools session, once it has loaded
let analysis = null; // --analysis: what runAnalysisFlow found
let child = null; // Electron
let exit = null;
let vite = null;
let viteExit = null;
let viteStopping = false;
const viteStderrAfterStop = [];
let busPid = 0;

const killGroup = (proc, signal) => {
  if (!proc) return;
  try {
    process.kill(-proc.pid, signal); // the whole process group (npm, vite, esbuild / Electron's helpers)
  } catch {
    try {
      proc.kill(signal);
    } catch {
      // already gone
    }
  }
};

let cleanedUp = false;
// Synchronous, so it also works from process.on("exit"). Safe to call twice.
const cleanUp = () => {
  if (cleanedUp) return;
  cleanedUp = true;
  if (child && exit === null) killGroup(child, "SIGKILL");
  if (vite && viteExit === null) killGroup(vite, "SIGKILL");
  if (busPid) {
    try {
      process.kill(busPid, "SIGTERM");
    } catch {
      // already gone
    }
  }
  fs.rmSync(tempRoot, { recursive: true, force: true });
};
process.on("exit", cleanUp);
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    cleanUp();
    process.exit(128 + os.constants.signals[signal]);
  });
}

const startVite = async () => {
  // `npm run dev` runs `vite` in apps/desktop-renderer; pin the port so vite
  // fails instead of quietly moving to another one.
  vite = spawn(
    "npm",
    ["--workspace", "apps/desktop-renderer", "run", "dev", "--", "--port", String(DEV_SERVER_PORT), "--strictPort"],
    { cwd: root, env: { ...process.env, BROWSER: "none" }, stdio: ["ignore", "pipe", "pipe"], detached: true },
  );
  const viteExited = new Promise((resolve) =>
    vite.once("exit", (code, signal) => {
      viteExit = { code, signal };
      resolve(viteExit);
    }),
  );
  collectLines(vite.stdout, viteOutput);
  // Once we have asked vite to stop, what it prints (e.g. "Pre-transform
  // error: The service is no longer running") is our shutdown, not a fault.
  collectLines(vite.stderr, viteStderrLines, (line) => {
    if (!viteStopping) return false;
    viteStderrAfterStop.push(line);
    return true;
  });

  const deadline = Date.now() + VITE_START_TIMEOUT_MS;
  while (Date.now() < deadline && viteExit === null) {
    try {
      const response = await fetch(DEV_SERVER_URL, { signal: AbortSignal.timeout(2_000) });
      // Wrapped: an async function returning the promise itself would only
      // settle once vite exits.
      if (response.ok) return { exited: viteExited };
    } catch {
      // not up yet
    }
    await sleep(200);
  }
  const why = viteExit ? `exited ${JSON.stringify(viteExit)}` : `was not serving ${DEV_SERVER_URL} after ${VITE_START_TIMEOUT_MS / 1000}s`;
  throw new Error(`vite failed to start: it ${why}`);
};

const stopVite = async (viteExited) => {
  if (!vite || viteExit !== null) return;
  viteStopping = true;
  killGroup(vite, "SIGTERM");
  const stopped = await Promise.race([viteExited.then(() => true), sleep(5_000).then(() => false)]);
  if (!stopped) killGroup(vite, "SIGKILL");
};

// --- Run ----------------------------------------------------------------------
let viteExited = null;
try {
  if (mode.dev) {
    say(`starting vite on port ${DEV_SERVER_PORT} (npm --workspace apps/desktop-renderer run dev)`);
    ({ exited: viteExited } = await startVite());
    say(`vite is serving ${DEV_SERVER_URL}`);
  }

  const port = await freePort();
  // --analysis: no keys, tokens or secrets, and a throwaway HOME, so
  // credentials such as ~/.claude/.credentials.json are out of reach.
  const env = options.analysis ? appEnv(process.env, { home: path.join(tempRoot, "home") }) : { ...process.env };
  if (options.analysis) fs.mkdirSync(env.HOME);
  // A real launch, not Node mode.
  delete env.ELECTRON_RUN_AS_NODE;
  if (mode.dev) env.VITE_DEV_SERVER_URL = DEV_SERVER_URL.replace(/\/$/, ""); // as `npm run dev` sets it
  else delete env.VITE_DEV_SERVER_URL;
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
  say(
    `electron${mode.dev ? ` with VITE_DEV_SERVER_URL=${env.VITE_DEV_SERVER_URL}` : ""} ` +
      `(profile ${userDataDir}${busPid ? ", private D-Bus session bus" : ""})`,
  );
  // Own process group, so cleanup reaches every Electron process.
  child = spawn(electronBinary, electronArgs, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const exited = new Promise((resolve) =>
    child.once("exit", (code, signal) => {
      exit = { code, signal };
      resolve(exit);
    }),
  );
  collectLines(child.stderr, stderrLines, (line) => isOwnDevToolsBanner(line, port));
  const stdoutSplit = lineSplitter();
  const echoStdout = (lines) => {
    for (const line of lines) console.log(`[main stdout] ${line}`);
  };
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => echoStdout(stdoutSplit.push(chunk)));
  child.stdout.on("end", () => echoStdout(stdoutSplit.end()));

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
  const sessionTarget = new Map(); // sessionId -> targetId (page targets only)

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
    if (method === "Target.targetCreated" || method === "Target.targetInfoChanged") {
      targets.set(params.targetInfo.targetId, params.targetInfo);
      return;
    }
    if (method === "Target.attachedToTarget") {
      const session = params.sessionId;
      const info = params.targetInfo;
      targets.set(info.targetId, info);
      if (info.type !== "page") {
        if (params.waitingForDebugger) await cdp.send("Runtime.runIfWaitingForDebugger", {}, session).catch(() => {});
        return;
      }
      sessionTarget.set(session, info.targetId);
      await cdp.send("Runtime.enable", {}, session);
      await cdp.send("Log.enable", {}, session);
      await cdp.send("Page.enable", {}, session);
      await cdp.send("Inspector.enable", {}, session).catch(() => {});
      if (params.waitingForDebugger) {
        say(`attached to a new window before its first load (${info.url || "blank"})`);
        await cdp.send("Runtime.runIfWaitingForDebugger", {}, session);
      } else if (isAppPage(info, mode)) {
        // Attached after it started: reload so its first load is observed too
        // (errors from before the reload may then be reported twice).
        say("attached after the app window started; reloading it to observe a full load");
        await cdp.send("Page.reload", {}, session);
      } else {
        say(`not the app window, errors from it are ignored: ${info.url.slice(0, 80)}`);
      }
      return;
    }
    if (!sessionId || !sessionTarget.has(sessionId)) return;
    const targetId = sessionTarget.get(sessionId);
    const text = rendererErrorFromEvent(method, params);
    if (text) {
      errors.push({ targetId, text });
    } else if (method === "Page.loadEventFired" && isAppPage(targets.get(targetId), mode)) {
      // Wait for React to mount into #root, not just the load event.
      for (let i = 0; i < 100 && !loaded; i++) {
        const state = await checkMounted(sessionId).catch(() => null);
        if (state?.mounted && isAppPage({ type: "page", url: state.href }, mode)) {
          loaded = true;
          loadedUrl = state.href;
          appSessionId = sessionId;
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
    ...(viteExited ? [viteExited.then(() => "vite exited")] : []),
  ]);
  if (launchOutcome === "loaded") {
    say(`window loaded and mounted (${loadedUrl}); settling ${SETTLE_MS / 1000}s`);
    await sleep(SETTLE_MS);
    if (options.analysis) {
      analysis = await runAnalysisFlow({
        forge: forgeIn(cdp, appSessionId),
        timeoutMs: options.timeoutMs,
        intervalMs: POLL_INTERVAL_MS,
        step: say,
      });
      await sleep(AFTER_ANALYSIS_MS);
    }
  } else {
    say(`window did not load (${launchOutcome})`);
  }

  // Quit the way a user closing the window would.
  if (exit === null) {
    await cdp.send("Browser.close").catch(() => {});
    const quit = await Promise.race([exited.then(() => true), sleep(QUIT_TIMEOUT_MS).then(() => false)]);
    if (!quit) {
      stderrLines.push(`[smoke] the app did not quit within ${QUIT_TIMEOUT_MS / 1000}s of closing; killed`);
      killGroup(child, "SIGKILL");
      await exited;
    }
  }
  cdp.close();
} catch (error) {
  stderrLines.push(`[smoke] ${error instanceof Error ? error.message : String(error)}`);
} finally {
  if (viteExited) await stopVite(viteExited);
  cleanUp();
}

// --- Report -------------------------------------------------------------------
const rendererErrors = collectAppPageErrors(errors, targets, mode);
const ignored = errors.length - rendererErrors.length;
const cleanExit = exit && exit.code === 0;
say(`app exit ${JSON.stringify(exit)}; profile ${tempRoot} removed: ${!fs.existsSync(tempRoot)}`);
if (mode.dev) {
  say(`vite exit ${JSON.stringify(viteExit)}; port ${DEV_SERVER_PORT} free again: ${!(await portInUse(DEV_SERVER_PORT))}`);
  say(`vite stderr lines: ${viteStderrLines.length}`);
  for (const line of viteStderrLines) console.log(`  [vite stderr] ${line}`);
  for (const line of viteStderrAfterStop) console.log(`  [vite stderr after we stopped it, not counted] ${line}`);
  if (!loaded && viteOutput.length) for (const line of viteOutput.slice(-10)) console.log(`  [vite] ${line}`);
}
say(`main-process stderr lines: ${stderrLines.length}`);
for (const line of stderrLines) console.log(`  [stderr] ${line}`);
say(`renderer errors: ${rendererErrors.length}${ignored ? ` (${ignored} from the DevTools window ignored)` : ""}`);
for (const line of rendererErrors) console.log(`  [renderer] ${line}`);
for (const { targetId, text } of errors) {
  const target = targets.get(targetId);
  if (target && !isAppPage(target, mode)) console.log(`  [ignored: ${target.url.split("?")[0]}] ${text.split("\n")[0]}`);
}

let ok =
  loaded && cleanExit && stderrLines.length === 0 && viteStderrLines.length === 0 && rendererErrors.length === 0;
if (options.analysis) {
  say(
    `analysis: job ${analysis?.jobId ?? "(none)"} status ${analysis?.status ?? "(none)"}${analysis?.timedOut ? " (timed out)" : ""}; ` +
      `report via report:by-job ${analysis?.report ? `${analysis.report.id} for job ${analysis.report.jobId}` : "(none)"}`,
  );
  const verdict = analysisVerdict({
    loaded,
    exit,
    jobStatus: analysis?.status ?? null,
    timedOut: analysis?.timedOut ?? false,
    report: analysis?.report ?? null,
    problems: analysis ? analysis.problems : ["the analysis never ran"],
    stderrLines,
    rendererErrors,
  });
  for (const reason of verdict.reasons) console.log(`  [fail] ${reason}`);
  ok = ok && verdict.ok;
}
say(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
