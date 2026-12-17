#!/usr/bin/env node
/**
 * Analysis smoke test: run a whole analysis through the real Electron app.
 *
 *   npm run native:electron && npm run build
 *   xvfb-run -a node scripts/smoke-analysis.mjs [--timeout=SECONDS]
 *
 * (The outer xvfb-run is optional: the app gets a virtual display of its own
 * inside the namespace described below.)
 *
 * No network and no real credentials: the script re-runs itself in a new
 * network namespace that has only loopback (unprivileged `unshare`, as the
 * same user) and checks that nothing outside answers before it starts the
 * app. The app gets an environment with no API keys, tokens or secrets and
 * a throwaway HOME, so ~/.claude and similar credentials are out of reach.
 *
 * Same harness as scripts/smoke-launch.mjs: the built app with a throwaway
 * --user-data-dir (deleted afterwards), a private D-Bus session bus when
 * there is none, X11 on the xvfb display, and Chromium's DevTools protocol
 * to watch the renderer. Once the window has loaded it drives the app only
 * through its own IPC API, window.forge, from inside the window:
 *
 *   saveConfig({ useMockAgents: true })   the app's built-in demo mode: sample
 *                                         data, no API keys, no network, no
 *                                         Python (the realworld labs skip)
 *   createProject -> saveDraft -> acceptDisclaimer -> startAnalysis
 *   getJob(jobId) polled until it is completed, failed or cancelled
 *   getReportByJob(jobId)                 the saved report, read back
 *
 * --timeout bounds the job (default 5 minutes; demo mode takes seconds).
 *
 * Exit 0 only if the window loaded, the job finished "completed", a report
 * for that job was saved and reads back, the app exited 0, and there was
 * nothing on main-process stderr and no renderer console.error/assert,
 * uncaught exception, unhandled rejection, error log entry or crash.
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { isAppPage, isOwnDevToolsBanner, rendererErrorFromEvent } from "./lib/smoke-core.mjs";
import {
  analysisVerdict,
  appEnv,
  lineSplitter,
  networkReachable,
  offlineReexec,
  parseAnalysisArgs,
  pollJob,
  reportProblem,
} from "./lib/smoke-analysis-core.mjs";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

const LAUNCH_TIMEOUT_MS = 60_000; // until the window has loaded and mounted
const SETTLE_MS = 2_000; // after load, before driving the app
const POLL_INTERVAL_MS = 1_000;
const AFTER_ANALYSIS_MS = 3_000; // late errors from the finished job
const QUIT_TIMEOUT_MS = 15_000;

const fail = (message) => {
  console.error(`smoke-analysis: ${message}`);
  process.exit(2);
};

// --- Preconditions -----------------------------------------------------------
let options;
try {
  options = parseAnalysisArgs(process.argv.slice(2));
} catch (error) {
  fail(error.message);
}
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 12)) {
  fail(`needs Node 22.12+ (this is ${process.version}); run \`nvm use\` first.`);
}
for (const built of ["apps/desktop-main/dist/main.js", "apps/desktop-renderer/dist/index.html"]) {
  if (!fs.existsSync(path.join(root, built))) fail(`${built} is missing; run \`npm run build\` first.`);
}
const electronBinary = require("electron");

const onPath = (name) =>
  (process.env.PATH ?? "").split(path.delimiter).some((dir) => fs.existsSync(path.join(dir, name)));

// No network: re-run inside a loopback-only network namespace.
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
    if (!onPath(tool)) fail(`\`${tool}\` is not on PATH; it is needed to run the app with no network.`);
  }
  console.log("smoke-analysis: re-running in a network namespace with only loopback (no network)");
  const inner = spawn(reexec.command, reexec.args, { env: reexec.env, stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => inner.kill(signal));
  inner.on("exit", (code, signal) => {
    if (code === null) process.exit(128 + (os.constants.signals[signal] ?? 1));
    process.exit(code);
  });
  inner.on("error", (error) => fail(`could not start unshare: ${error.message}`));
} else {
  await main();
}

async function main() {
if (process.platform === "linux" && !process.env.DISPLAY) {
  fail("no DISPLAY inside the namespace; xvfb-run should have provided one.");
}
if (await networkReachable()) {
  fail("the network is reachable from inside the namespace; refusing to run the app online.");
}
console.log("smoke-analysis: offline: no DNS, no route beyond loopback");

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

// --- Drive an analysis through window.forge ------------------------------------
// Runs `body` (an async function body) inside the window and returns its
// JSON-able result. Errors thrown inside come back as an Error here.
const inWindow = async (cdp, sessionId, body) => {
  const { result, exceptionDetails } = await cdp.send(
    "Runtime.evaluate",
    { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true },
    sessionId,
  );
  if (exceptionDetails) {
    throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  }
  return result.value;
};

const runAnalysis = async (cdp, sessionId) => {
  const step = (text) => console.log(`smoke-analysis: ${text}`);
  try {
    const hasApi = await inWindow(cdp, sessionId, "return typeof window.forge?.startAnalysis === 'function';");
    if (!hasApi) throw new Error("window.forge is not exposed in the window");

    await inWindow(cdp, sessionId, "await window.forge.saveConfig({ useMockAgents: true });");
    const config = await inWindow(cdp, sessionId, "return await window.forge.getConfig();");
    if (!config?.useMockAgents) throw new Error("demo mode (useMockAgents) did not stick after saveConfig");
    step("demo mode on (useMockAgents: true): no API keys, no network");

    const project = await inWindow(cdp, sessionId, "return await window.forge.createProject('Smoke analysis');");
    if (!project?.id) throw new Error(`createProject returned ${JSON.stringify(project)}`);
    step(`project created: ${project.id}`);

    const draft = {
      title: "Solar-powered bike lock",
      summary: "A bike lock that charges from a small solar panel and alerts the owner's phone if it is tampered with.",
      description:
        "A hardened steel U-lock with an embedded accelerometer, a Bluetooth Low Energy radio and a small solar cell that keeps the battery topped up.",
      constraints: "Retail price under £80; must survive rain and freezing temperatures.",
      assumptions: "Riders keep their phone within Bluetooth range when parking at home.",
      targetUsers: "Urban commuters who park outside.",
      environment: "Outdoors, all weather.",
    };
    await inWindow(cdp, sessionId, `await window.forge.saveDraft(${JSON.stringify(project.id)}, ${JSON.stringify(draft)});`);
    await inWindow(cdp, sessionId, `await window.forge.acceptDisclaimer(${JSON.stringify(project.id)});`);
    step("draft saved, disclaimer accepted");

    const job = await inWindow(cdp, sessionId, `return await window.forge.startAnalysis({ projectId: ${JSON.stringify(project.id)} });`);
    if (!job?.id) throw new Error(`startAnalysis returned ${JSON.stringify(job)}`);
    analysis.jobId = job.id;
    step(`analysis started: job ${job.id}`);

    const started = Date.now();
    let lastStages = "";
    const polled = await pollJob({
      getJob: () => inWindow(cdp, sessionId, `return await window.forge.getJob(${JSON.stringify(job.id)});`),
      timeoutMs: options.timeoutMs,
      intervalMs: POLL_INTERVAL_MS,
      onUpdate: (current) => {
        const stages = Object.entries(current.stages ?? {}).map(([id, status]) => `${id}=${status}`).join(" ");
        if (stages !== lastStages) {
          step(`  ${current.status}: ${stages}`);
          lastStages = stages;
        }
      },
    });
    const current = polled.job;
    analysis.status = current?.status ?? null;
    analysis.timedOut = polled.timedOut;
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    if (polled.timedOut) {
      step(`job did not finish within ${options.timeoutMs / 1000}s (last status ${analysis.status ?? "unknown"}); ${seconds}s`);
    } else {
      step(`job finished: ${current.status} in ${seconds}s`);
    }
    if (current && !polled.timedOut && current.status !== "completed") {
      const lastLogs = (current.logs ?? []).slice(-5).map((entry) => `${entry.level ?? ""} ${entry.message ?? JSON.stringify(entry)}`);
      step(`last log entries:\n    ${lastLogs.join("\n    ")}`);
    }

    const report = await inWindow(
      cdp,
      sessionId,
      `const r = await window.forge.getReportByJob(${JSON.stringify(job.id)});
       return r && { id: r.id, jobId: r.jobId, projectId: r.projectId, createdAt: r.createdAt,
                     analysisMode: r.payload?.analysisMode, payloadKeys: Object.keys(r.payload ?? {}).length };`,
    );
    const problem = reportProblem(report, { jobId: job.id, projectId: project.id });
    if (problem) {
      analysis.problems.push(problem);
    } else {
      analysis.report = report;
      step(`report read back: ${report.id} (analysisMode ${report.analysisMode}, ${report.payloadKeys} payload fields)`);
    }
  } catch (error) {
    analysis.problems.push(error instanceof Error ? error.message : String(error));
  }
};

// --- Run ----------------------------------------------------------------------
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "forge-smoke-analysis-"));
// Nested two levels down: the user-data migration looks at the profile's
// parent and grandparent for older installs, and both stay inside tempRoot.
const userDataDir = path.join(tempRoot, "profile", "Forge");
fs.mkdirSync(userDataDir, { recursive: true });

const stderrLines = [];
const rendererErrors = [];
let loaded = false;
let loadedUrl = "";
const analysis = { jobId: null, status: null, timedOut: false, report: null, problems: [] };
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

let cleanedUp = false;
const cleanUp = () => {
  if (cleanedUp) return;
  cleanedUp = true;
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
process.on("exit", cleanUp);
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143], ["SIGHUP", 129]]) {
  process.on(signal, () => {
    cleanUp();
    process.exit(code);
  });
}

try {
  const port = await freePort();
  // Chromium's reply to our own --remote-debugging-port: not an app error.
  // Only this exact line, for this port, is left out of the stderr check.
  const isBanner = (line) => isOwnDevToolsBanner(line, port);
  // No keys, tokens or secrets, a throwaway HOME, and a real X11 launch of
  // the built app (WSLg's Wayland socket would put the window on the desktop).
  const home = path.join(tempRoot, "home");
  fs.mkdirSync(home);
  const env = appEnv(process.env, { home });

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
  console.log(`smoke-analysis: electron (profile ${userDataDir}${busPid ? ", private D-Bus session bus" : ""})`);
  // Own process group, so cleanup reaches every Electron process.
  child = spawn(electronBinary, electronArgs, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const exited = new Promise((resolve) =>
    child.once("exit", (code, signal) => {
      exit = { code, signal };
      resolve(exit);
    }),
  );
  const stderrSplit = lineSplitter();
  const keepStderr = (lines) => {
    for (const line of lines) if (!isBanner(line)) stderrLines.push(line);
  };
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => keepStderr(stderrSplit.push(chunk)));
  child.stderr.on("end", () => keepStderr(stderrSplit.end()));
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
        console.log("smoke-analysis: attached to the window before its first load");
        await cdp.send("Runtime.runIfWaitingForDebugger", {}, session);
      } else {
        // Attached after it started: reload so its first load is observed too
        // (errors from before the reload may then be reported twice).
        console.log("smoke-analysis: attached after the window started; reloading it to observe a full load");
        await cdp.send("Page.reload", {}, session);
      }
      return;
    }
    if (!sessionId || !pageSessions.has(sessionId)) return;
    const error = rendererErrorFromEvent(method, params);
    if (error) {
      rendererErrors.push(error);
    } else if (method === "Page.loadEventFired") {
      // Wait for React to mount into #root, not just the load event.
      for (let i = 0; i < 100 && !loaded; i++) {
        const state = await checkMounted(sessionId).catch(() => null);
        if (state?.mounted && isAppPage({ type: "page", url: state.href }, { dev: false })) {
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
    console.log(`smoke-analysis: window loaded and mounted (${loadedUrl})`);
    await sleep(SETTLE_MS);
    await runAnalysis(cdp, [...pageSessions][0]);
    await sleep(AFTER_ANALYSIS_MS);
  } else {
    console.log(`smoke-analysis: window did not load (${launchOutcome})`);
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
console.log(`smoke-analysis: app exit ${JSON.stringify(exit)}; profile ${tempRoot} removed: ${!fs.existsSync(tempRoot)}`);
console.log(`smoke-analysis: main-process stderr lines: ${stderrLines.length}`);
for (const line of stderrLines) console.log(`  [stderr] ${line}`);
console.log(`smoke-analysis: renderer errors: ${rendererErrors.length}`);
for (const line of rendererErrors) console.log(`  [renderer] ${line}`);

console.log(
  `smoke-analysis: job ${analysis.jobId ?? "(none)"} status ${analysis.status ?? "(none)"}; report ${analysis.report ? analysis.report.id : "(none)"}`,
);
console.log(`smoke-analysis: analysis problems: ${analysis.problems.length}`);
for (const line of analysis.problems) console.log(`  [analysis] ${line}`);

const verdict = analysisVerdict({
  loaded,
  exit,
  jobStatus: analysis.status,
  timedOut: analysis.timedOut,
  report: analysis.report,
  problems: analysis.problems,
  stderrLines,
  rendererErrors,
});
for (const reason of verdict.reasons) console.log(`  [fail] ${reason}`);
const ok = verdict.ok;
console.log(ok ? "smoke-analysis: PASS" : "smoke-analysis: FAIL");
process.exit(ok ? 0 : 1);
}
