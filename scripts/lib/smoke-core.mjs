/**
 * The pure-ish logic behind scripts/smoke-launch.mjs, kept apart so it can be
 * unit tested (scripts/lib/smoke-core.test.mjs, `npm run test:scripts`).
 */
import net from "node:net";

export const USAGE = "usage: node scripts/smoke-launch.mjs [--dev]";

/** `--dev` runs the app the way `npm run dev` does; no argument runs the production build. */
export const parseArgs = (argv) => {
  const options = { dev: false };
  for (const arg of argv) {
    if (arg === "--dev") options.dev = true;
    else throw new Error(`unknown argument "${arg}"; ${USAGE}`);
  }
  return options;
};

/**
 * Whether a DevTools target is the app's own window: a page at forge-app://
 * for the production build, or a page served by the dev server in dev mode.
 * Never the detached DevTools window (devtools://) `npm run dev` opens, a
 * blank page, or a worker.
 */
export const isAppPage = (targetInfo, mode) => {
  if (targetInfo?.type !== "page" || typeof targetInfo.url !== "string") return false;
  if (!mode.dev) return targetInfo.url.startsWith("forge-app://");
  try {
    return new URL(targetInfo.url).origin === new URL(mode.devServerUrl).origin;
  } catch {
    return false;
  }
};

const describeRemote = (arg) => {
  if (!arg) return "";
  if (arg.type === "string") return arg.value;
  if (arg.value !== undefined) return JSON.stringify(arg.value);
  return arg.description ?? arg.type;
};

/** The error a DevTools protocol event reports, or null if it is not an error. */
export const rendererErrorFromEvent = (method, params) => {
  switch (method) {
    case "Runtime.exceptionThrown": {
      const details = params.exceptionDetails;
      return `uncaught: ${details.exception?.description ?? details.text}`;
    }
    case "Runtime.consoleAPICalled":
      return params.type === "error" || params.type === "assert"
        ? `console.${params.type}: ${params.args.map(describeRemote).join(" ")}`
        : null;
    case "Log.entryAdded": {
      const { entry } = params;
      return entry.level === "error" ? `log(${entry.source}): ${entry.text}${entry.url ? ` [${entry.url}]` : ""}` : null;
    }
    case "Inspector.targetCrashed":
      return "renderer crashed";
    default:
      return null;
  }
};

/** Chromium's reply to our own --remote-debugging-port: the only stderr line not counted as an error. */
export const isOwnDevToolsBanner = (line, port) =>
  new RegExp(`^DevTools listening on ws://127\\.0\\.0\\.1:${port}/devtools/browser/[\\w-]+$`).test(line.trim());

/**
 * The errors to report: those from targets that are (by their final URL) the
 * app's window. A page is judged by where it ended up, since errors can be
 * logged while it is still blank. Errors from a target we never learnt about
 * are kept rather than silently dropped.
 */
export const collectAppPageErrors = (errors, targets, mode) =>
  errors
    .filter(({ targetId }) => !targets.has(targetId) || isAppPage(targets.get(targetId), mode))
    .map(({ text }) => text);

const connects = (port, host) =>
  new Promise((resolve) => {
    const socket = net.connect({ port, host });
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(1000, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });

/** Whether anything accepts connections on the port, over IPv4 or IPv6 loopback. */
export const portInUse = async (port) =>
  (await Promise.all([connects(port, "127.0.0.1"), connects(port, "::1")])).some(Boolean);
