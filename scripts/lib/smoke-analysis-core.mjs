/**
 * The logic behind scripts/smoke-analysis.mjs, kept apart so it can be unit
 * tested (scripts/lib/smoke-analysis-core.test.mjs, `npm run test:scripts`).
 */
import dns from "node:dns/promises";
import net from "node:net";

export const ANALYSIS_USAGE = "usage: node scripts/smoke-analysis.mjs [--timeout=SECONDS]";
const DEFAULT_TIMEOUT_MS = 5 * 60_000; // demo mode normally finishes in seconds

/** `--timeout=SECONDS` bounds how long the job may run; the default is 5 minutes. */
export const parseAnalysisArgs = (argv) => {
  const options = { timeoutMs: DEFAULT_TIMEOUT_MS };
  for (const arg of argv) {
    const match = /^--timeout=(\d+(?:\.\d+)?)$/.exec(arg);
    if (!match || !(Number(match[1]) > 0)) throw new Error(`bad argument "${arg}"; ${ANALYSIS_USAGE}`);
    options.timeoutMs = Math.round(Number(match[1]) * 1000);
  }
  return options;
};

/**
 * How to re-run this script with no network: a new network namespace that
 * has only loopback (brought up, for the DevTools port), entered through a
 * root-mapped user namespace because bringing an interface up needs that,
 * then a nested user namespace mapped back to the caller's own uid/gid so
 * Electron runs as an ordinary user with its sandbox on, under an xvfb-run
 * of its own. Returns null once inside (FORGE_SMOKE_OFFLINE=1).
 */
export const offlineReexec = ({ argv, env, uid, gid, execPath, script }) => {
  if (env.FORGE_SMOKE_OFFLINE === "1") return null;
  return {
    command: "unshare",
    args: [
      "--map-root-user",
      "--net",
      "sh",
      "-c",
      'u=$1 g=$2 && shift 2 && ip link set lo up && exec unshare --map-user="$u" --map-group="$g" -- "$@"',
      "sh",
      String(uid),
      String(gid),
      // Its own virtual display, inside: an X server started outside may
      // listen only on an abstract socket (as under WSLg), and abstract
      // sockets belong to one network namespace.
      "xvfb-run",
      "-a",
      execPath,
      script,
      ...argv,
    ],
    env: { ...env, FORGE_SMOKE_OFFLINE: "1" },
  };
};

const SECRET_NAME = /(API_?KEY|_KEY$|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|^ANTHROPIC_|^OPENAI_|^CLAUDE_|^GEMINI_|^GOOGLE_API)/i;

/**
 * The environment for the app: no API keys, tokens or other secrets, HOME
 * (and USERPROFILE) on a throwaway dir so credentials under the real home,
 * such as ~/.claude/.credentials.json, cannot be found, and a real X11
 * launch of the built app (not Node mode, the dev server or Wayland).
 */
export const appEnv = (env, { home }) => {
  const result = {};
  for (const [name, value] of Object.entries(env)) {
    if (SECRET_NAME.test(name)) continue;
    if (name === "ELECTRON_RUN_AS_NODE" || name === "VITE_DEV_SERVER_URL" || name === "WAYLAND_DISPLAY") continue;
    result[name] = value;
  }
  result.HOME = home;
  result.USERPROFILE = home;
  return result;
};

const defaultLookup = (host) => dns.lookup(host).then((answer) => answer.address);
const defaultConnect = (host, port, timeoutMs = 2_000) =>
  new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const done = (error) => {
      socket.destroy();
      if (error) reject(error);
      else resolve(true);
    };
    socket.setTimeout(timeoutMs, () => done(new Error("timeout")));
    socket.once("connect", () => done());
    socket.once("error", done);
  });

/** Whether anything beyond loopback answers: a DNS lookup or a direct TCP connection. */
export const networkReachable = async ({ lookup = defaultLookup, connect = defaultConnect } = {}) => {
  const attempts = [
    lookup("example.com"),
    connect("1.1.1.1", 443),
    connect("8.8.8.8", 53),
  ].map((attempt) => attempt.then(() => true, () => false));
  return (await Promise.all(attempts)).some(Boolean);
};

const FINAL = new Set(["completed", "failed", "cancelled"]);

/**
 * Polls getJob() every intervalMs until the job is completed, failed or
 * cancelled, or timeoutMs has passed. Returns the last job seen (null if
 * getJob never found it) and whether it timed out.
 */
export const pollJob = async ({
  getJob,
  timeoutMs,
  intervalMs,
  onUpdate = () => {},
  now = Date.now,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) => {
  const started = now();
  let job = null;
  for (;;) {
    job = await getJob();
    if (job) onUpdate(job);
    if (job && FINAL.has(job.status)) return { job, timedOut: false };
    if (now() - started >= timeoutMs) return { job, timedOut: true };
    await sleep(intervalMs);
  }
};

/** Why the report read back is not the job's saved report, or null if it is. */
export const reportProblem = (report, { jobId, projectId }) => {
  if (!report) return "no report was saved for the job (getReportByJob returned nothing)";
  if (report.jobId !== jobId || report.projectId !== projectId) {
    return `the report read back does not match the job: ${JSON.stringify(report)} (expected job ${jobId}, project ${projectId})`;
  }
  if (!(report.payloadKeys > 0)) return `the report ${report.id} has an empty payload`;
  return null;
};

/** PASS only if every check holds; otherwise the reasons it fails. */
export const analysisVerdict = (state) => {
  const reasons = [];
  if (!state.loaded) reasons.push("the window never loaded");
  if (!state.exit || state.exit.code !== 0) reasons.push(`the app did not exit cleanly (exit ${JSON.stringify(state.exit)})`);
  if (state.timedOut) reasons.push(`the job did not finish in time (last status ${state.jobStatus ?? "unknown"})`);
  else if (state.jobStatus !== "completed") reasons.push(`the job ended ${state.jobStatus ?? "without a status"}, not completed`);
  if (!state.report) reasons.push("no saved report was read back");
  for (const problem of state.problems) reasons.push(problem);
  if (state.stderrLines.length) reasons.push(`${state.stderrLines.length} main-process stderr line(s)`);
  if (state.rendererErrors.length) reasons.push(`${state.rendererErrors.length} renderer error(s)`);
  return { ok: reasons.length === 0, reasons };
};

/**
 * Turns a stream's chunks into whole, non-blank lines: push(chunk) returns
 * the lines it completed, end() whatever was left without a newline.
 */
export const lineSplitter = () => {
  let tail = "";
  const keep = (lines) => lines.map((line) => line.replace(/\r$/, "")).filter((line) => line.trim());
  return {
    push: (chunk) => {
      const lines = (tail + chunk).split("\n");
      tail = lines.pop();
      return keep(lines);
    },
    end: () => {
      const rest = keep([tail]);
      tail = "";
      return rest;
    },
  };
};
