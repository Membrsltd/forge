/**
 * Runs before every test file (jest.config.cjs setupFiles), before any module
 * under test loads, so no test can reach a real service, even through code
 * that kept its own copy of fetch.
 *
 * - fetch to anything but this computer is refused before it is sent;
 * - a raw socket to anything but this computer is refused (this also covers
 *   Node's http, https and tls, and fetch underneath);
 * - Python started by a test inherits a proxy that does not exist, so
 *   urllib's requests in the lab scripts are refused at once.
 *
 * This computer (127.0.0.0/8, ::1, localhost) stays reachable for tests that
 * run a local server, and Unix sockets and pipes are untouched.
 */
import net from "node:net";

export const NETWORK_BLOCKED = "Network access is blocked in tests";

const isThisComputer = (host: string | undefined) => {
  if (!host) return true; // Node's default is localhost
  const name = host.replace(/^\[|\]$/g, "").toLowerCase();
  return name === "localhost" || name.endsWith(".localhost") || name === "::1" || name.startsWith("127.") || name === "0.0.0.0";
};

const GUARDED = Symbol.for("forge.tests.networkGuard");
const proto = net.Socket.prototype as unknown as Record<symbol, boolean> & { connect: (...args: unknown[]) => net.Socket };
if (!proto[GUARDED]) {
  const originalConnect = proto.connect;
  proto.connect = function guardedConnect(this: net.Socket, ...args: unknown[]) {
    const first = Array.isArray(args[0]) ? (args[0] as unknown[])[0] : args[0];
    let host: string | undefined;
    let isPipe = false;
    if (first && typeof first === "object") {
      const options = first as { host?: string; path?: string };
      isPipe = typeof options.path === "string";
      host = options.host;
    } else if (typeof first === "string" && !/^\d+$/.test(first)) {
      isPipe = true; // connect(path)
    } else {
      host = typeof args[1] === "string" ? args[1] : undefined; // connect(port, host)
    }
    if (!isPipe && !isThisComputer(host)) {
      const error = new Error(`${NETWORK_BLOCKED}: ${host}`);
      process.nextTick(() => this.destroy(error));
      return this;
    }
    return originalConnect.apply(this, args);
  };
  proto[GUARDED] = true;
}

const realFetch = globalThis.fetch;
if (realFetch && !(realFetch as unknown as Record<symbol, boolean>)[GUARDED]) {
  const guardedFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let host = "";
    try {
      host = new URL(href).hostname;
    } catch {
      host = "";
    }
    if (host && !isThisComputer(host)) {
      throw new TypeError(`${NETWORK_BLOCKED}: ${host}`);
    }
    return realFetch(input, init);
  }) as typeof fetch;
  (guardedFetch as unknown as Record<symbol, boolean>)[GUARDED] = true;
  globalThis.fetch = guardedFetch;
}

const DEAD_PROXY = "http://127.0.0.1:9";
for (const name of ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy"]) {
  process.env[name] = DEAD_PROXY;
}
process.env.NO_PROXY = process.env.no_proxy = "localhost,127.0.0.1,::1";
