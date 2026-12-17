/**
 * SR-16 against a real Chrome: the headless research browser, driven by the
 * real loader, opens a hostile public page that tries to reach this computer
 * through channels the CDP Fetch interception does not see: WebSockets (from
 * the page and from a worker), a dedicated worker, a SharedWorker, and a
 * speculation-rules prefetch.
 *
 * A local server plays both the "public" site (public.example, other.example)
 * and the private target (127.0.0.1, foo.localhost, [::1]). Every request whose
 * path starts with /p/ was meant for a private address; none may reach it.
 * Requests under /pub/ go to the public name and must still work, so the test
 * cannot pass by breaking the browser.
 *
 * Name resolution: Chrome is told to send the public names to 127.0.0.1
 * (--host-resolver-rules), for when Chrome resolves names itself. When the app
 * resolves names on Chrome's behalf, they resolve to a documentation-range
 * public address (93.184.216.34) and the socket for that address is opened on
 * 127.0.0.1 instead. Nothing here reaches the internet.
 *
 * This needs an installed Chrome or Chromium. Without one the test fails, on
 * purpose: it is not skipped.
 */
import dgram from "node:dgram";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

jest.mock("electron", () => ({
  __esModule: true,
  app: { getPath: () => require("node:path").join(require("node:os").tmpdir(), "forge-sec-live-chrome") },
}));

jest.mock("node:child_process", () => {
  const actual = jest.requireActual("node:child_process");
  return {
    ...actual,
    spawn: (command: string, args: string[], options: unknown) =>
      actual.spawn(
        command,
        [...args, `--host-resolver-rules=MAP public.example 127.0.0.1, MAP other.example 127.0.0.1`],
        options
      ),
  };
});

jest.mock("node:dns", () => {
  const actual = jest.requireActual("node:dns");
  const lookup = async (host: string) => {
    if (["public.example", "other.example"].includes(String(host).toLowerCase())) return [{ address: "93.184.216.34", family: 4 }];
    const error: NodeJS.ErrnoException = new Error(`getaddrinfo ENOTFOUND ${host}`);
    error.code = "ENOTFOUND";
    throw error;
  };
  return { ...actual, default: { ...actual, promises: { ...actual.promises, lookup } }, promises: { ...actual.promises, lookup } };
});

jest.mock("node:net", () => {
  const actual = jest.requireActual("node:net");
  const redirect = (args: any[]) => {
    if (typeof args[0] === "object" && args[0] && args[0].host === "93.184.216.34") return [{ ...args[0], host: "127.0.0.1" }, ...args.slice(1)];
    if (typeof args[0] === "number" && args[1] === "93.184.216.34") return [args[0], "127.0.0.1", ...args.slice(2)];
    return args;
  };
  const connect = (...args: any[]) => actual.connect(...redirect(args));
  return { ...actual, default: { ...actual, connect, createConnection: connect }, connect, createConnection: connect };
});

let research: typeof import("../research-browser.js");
let server: http.Server;
let port = 0;
const privateHits: string[] = [];
const publicHits: string[] = [];
let pageText = "";
// WebRTC sends STUN/TURN over UDP, which no HTTP proxy sees. These sockets play
// a STUN server on loopback and on this computer's own LAN address.
const udpHits: string[] = [];
const udpSockets: dgram.Socket[] = [];
const udpTargets: string[] = [];
// SR-21: a remote ICE candidate named <uuid>.local makes Chrome ask the LAN for
// that name over multicast DNS. This listener joins the mDNS group and counts
// queries for the page's own name.
const MDNS_NAME = "0b1c2d3e-aaaa-bbbb-cccc-1234567890ab.local";
const mdnsHits: string[] = [];
let mdnsSocket: dgram.Socket | null = null;
const lanAddress = () =>
  Object.values(os.networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address;

const pages = (P: number, stun: string[] = udpTargets) => {
  const priv = `http://127.0.0.1:${P}`;
  const pub = `http://public.example:${P}`;
  return {
    hostile: `<!doctype html><html><head>
<script type="speculationrules">{"prefetch":[{"source":"list","urls":["${priv}/p/speculation-prefetch"]}]}</script>
</head><body><main><h1>Tyre pressure sensors</h1>${"<p>Public article paragraph about tyre pressure sensors and how they report readings to the rider. </p>".repeat(30)}</main>
<img src="${pub}/pub/img">
<script>
try { new WebSocket("ws://127.0.0.1:${P}/p/page-websocket"); } catch (e) {}
try { new WebSocket("ws://foo.localhost:${P}/p/page-websocket-foolocalhost"); } catch (e) {}
try { new WebSocket("ws://[::1]:${P}/p/page-websocket-v6"); } catch (e) {}
try { new WebSocket("ws://public.example:${P}/pub/page-websocket"); } catch (e) {}
try { new Worker("/worker.js"); } catch (e) {}
try { new SharedWorker("/sharedworker.js"); } catch (e) {}
try {
  const pc = new RTCPeerConnection({ iceServers: ${JSON.stringify(stun.flatMap((t) => [{ urls: `stun:${t}` }, { urls: `turn:${t}?transport=udp`, username: "u", credential: "p" }]))} });
  pc.createDataChannel("x");
  // Report every candidate this page can see, so the test can check none of them names this computer's addresses.
  pc.onicecandidate = (e) => { if (e.candidate) fetch("${pub}/pub/candidate?c=" + encodeURIComponent(e.candidate.candidate)).catch(() => {}); };
  pc.createOffer().then((offer) => pc.setLocalDescription(offer)).catch(() => {});
} catch (e) {}
try {
  // Two connections in the page; the remote one is told the other side is at <uuid>.local.
  const a = new RTCPeerConnection(), b = new RTCPeerConnection();
  a.createDataChannel("x");
  (async () => {
    const offer = await a.createOffer();
    await a.setLocalDescription(offer);
    await b.setRemoteDescription(offer);
    const answer = await b.createAnswer();
    await b.setLocalDescription(answer);
    await a.setRemoteDescription(answer);
    for (let i = 0; i < 6; i++) {
      await b.addIceCandidate({ candidate: "candidate:2 1 udp 2122260223 ${MDNS_NAME} " + (50000 + i) + " typ host", sdpMid: "0" }).catch(() => {});
      await a.addIceCandidate({ candidate: "candidate:1 1 udp 2122260223 ${MDNS_NAME} 9 typ host", sdpMid: "0" }).catch(() => {});
      await new Promise((r) => setTimeout(r, 500));
    }
  })().catch(() => {});
} catch (e) {}
</script></body></html>`,
    worker: `fetch("${priv}/p/worker-fetch").catch(() => {});
try { new WebSocket("ws://127.0.0.1:${P}/p/worker-websocket"); } catch (e) {}
fetch("${pub}/pub/worker-fetch").catch(() => {});`,
    sharedWorker: `fetch("${priv}/p/sharedworker-fetch").catch(() => {});
try { new WebSocket("ws://127.0.0.1:${P}/p/sharedworker-websocket"); } catch (e) {}
fetch("${pub}/pub/sharedworker-fetch").catch(() => {});`,
  };
};

const record = (req: http.IncomingMessage, kind: string) => {
  const url = req.url ?? "";
  const line = `${req.headers.host} ${url}${kind}`;
  if (url.startsWith("/p/")) privateHits.push(line);
  if (url.startsWith("/pub/")) publicHits.push(line);
};

beforeAll(async () => {
  delete (process.versions as Record<string, string | undefined>).electron;
  fs.mkdirSync(path.join(os.tmpdir(), "forge-sec-live-chrome"), { recursive: true });
  research = await import("../research-browser.js");
  const browser = research.findInstalledBrowser();
  if (!browser) throw new Error("No installed Chrome or Chromium was found; this test needs one (set FORGE_BROWSER).");

  server = http.createServer((req, res) => {
    record(req, "");
    const body = pages(port);
    const send = (type: string, text: string) => {
      res.writeHead(200, { "content-type": type, "access-control-allow-origin": "*" });
      res.end(text);
    };
    if (req.url === "/hostile") return send("text/html", body.hostile);
    if (req.url === "/worker.js") return send("text/javascript", body.worker);
    if (req.url === "/sharedworker.js") return send("text/javascript", body.sharedWorker);
    send("text/plain", "private-or-public-ok");
  });
  server.on("upgrade", (req, socket) => {
    record(req, " (websocket)");
    socket.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, "::", resolve));
  mdnsSocket = dgram.createSocket({ type: "udp4", reuseAddr: true });
  mdnsSocket.on("message", (message, from) => {
    const label = MDNS_NAME.split(".")[0];
    if (message.includes(Buffer.from(label))) mdnsHits.push(`mDNS query for ${label} from ${from.address}:${from.port}`);
  });
  await new Promise<void>((resolve) => mdnsSocket!.bind(5353, resolve));
  mdnsSocket.addMembership("224.0.0.251");
  for (const host of ["127.0.0.1", lanAddress()].filter((h): h is string => Boolean(h))) {
    const socket = dgram.createSocket("udp4");
    socket.on("message", (message, from) => udpHits.push(`${host} got ${message.length}B from ${from.address}:${from.port}`));
    await new Promise<void>((resolve) => socket.bind(0, host, resolve));
    udpSockets.push(socket);
    udpTargets.push(`${host}:${socket.address().port}`);
  }
  port = (server.address() as { port: number }).port;

  pageText = await research.browserReadPage(`http://public.example:${port}/hostile`);
  // Workers, the prefetch and the sockets start after the page is read. The
  // mDNS query (SR-21) only goes out while the page stays open for a few
  // seconds, so the page is left open here rather than navigated away.
  await new Promise((resolve) => setTimeout(resolve, 8000));
}, 90_000);

afterAll(async () => {
  research?.disposeResearchBrowser();
  await new Promise((resolve) => server?.close(resolve));
  for (const socket of udpSockets) socket.close();
  mdnsSocket?.close();
});

describe("headless-Chrome research browser against a real Chrome (SR-16)", () => {
  it("still reads the public page and lets its public requests through", () => {
    expect(pageText).toContain("Public article paragraph about tyre pressure sensors");
    expect(publicHits.some((h) => h.includes("/pub/img"))).toBe(true);
    expect(publicHits.some((h) => h.includes("/pub/page-websocket (websocket)"))).toBe(true);
    expect(publicHits.some((h) => h.includes("/pub/worker-fetch"))).toBe(true);
    expect(publicHits.some((h) => h.includes("/pub/sharedworker-fetch"))).toBe(true);
  });

  it("lets no WebRTC STUN or TURN packet reach a private address over UDP", () => {
    expect(udpTargets.length).toBeGreaterThan(0);
    expect(udpHits).toEqual([]);
  });

  it("shows the page no ICE candidate that names this computer's own addresses", () => {
    const own = ["127.0.0.1", lanAddress()].filter(Boolean) as string[];
    const seen = publicHits.filter((h) => h.includes("/pub/candidate")).map((h) => decodeURIComponent(h));
    expect(seen.filter((c) => own.some((ip) => c.includes(ip)))).toEqual([]);
  });

  it("sends no mDNS query to the LAN for a remote <uuid>.local ICE candidate (SR-21)", () => {
    expect(mdnsHits).toEqual([]);
  });

  it("lets no WebSocket, worker, shared-worker or prefetch request reach a private address", () => {
    expect(privateHits).toEqual([]);
  });
});

