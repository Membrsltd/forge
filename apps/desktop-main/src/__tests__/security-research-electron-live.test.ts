/**
 * SR-22 (and the desktop part of SR-16 and SR-21) against a real Electron:
 * the desktop research browser, driven by the real compiled loader through
 * browserReadPage, opens a hostile public page that tries to reach this
 * computer and the local network:
 *
 * - WebRTC STUN/TURN over UDP to 127.0.0.1 and this computer's LAN address,
 * - an mDNS query for a remote <uuid>.local ICE candidate,
 * - an image, a fetch() and a WebSocket to a private TCP address (127.0.0.2).
 *
 * The page must still load and its public requests must still arrive, so the
 * test cannot pass by breaking the browser.
 *
 * How it runs: the app is compiled with the project's own tsconfig into a
 * temporary folder, and a small Electron entry imports the compiled
 * research-browser.js. Electron needs a display: xvfb-run is used when it is
 * installed, otherwise the current DISPLAY. Without either the test fails; it
 * is not skipped. Name resolution is pointed at a local server in two places,
 * as in security-research-chrome-live.test.ts: Chromium's own resolver
 * (--host-resolver-rules) and the app's lookups (dns/net, patched inside the
 * Electron process). Nothing here reaches the internet.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const projectDir = path.resolve(__dirname, "..", "..");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "forge-sec-electron-"));
const MDNS_NAME = "6d7c1e2f-1111-2222-3333-444455556666.local";

const ENTRY = String.raw`
import { app } from "electron";
import dgram from "node:dgram";
import dns from "node:dns";
import http from "node:http";
import net from "node:net";
import os from "node:os";

const BUILD = process.env.FORGE_SEC_BUILD;
const MDNS_NAME = process.env.FORGE_SEC_MDNS;
const FAKE_PUBLIC = "93.184.216.34";
app.commandLine.appendSwitch("host-resolver-rules", "MAP public.example 127.0.0.1");
app.setPath("userData", process.env.FORGE_SEC_USERDATA);

// The app's own lookups: public.example is public, and its socket goes to the local server.
const realLookup = dns.promises.lookup.bind(dns.promises);
dns.promises.lookup = async (host, options) =>
  String(host).toLowerCase() === "public.example" ? [{ address: FAKE_PUBLIC, family: 4 }] : realLookup(host, options);
const realConnect = net.connect;
net.connect = (options, ...rest) =>
  realConnect(typeof options === "object" && options && options.host === FAKE_PUBLIC ? { ...options, host: "127.0.0.1" } : options, ...rest);

// Imported before Electron is ready, as main.ts does at startup: the module sets
// command-line switches that only count before then.
const rb = await import(BUILD + "/research-browser.js");

const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal)?.address;
const result = { lan, pageText: "", stun: [], mdns: [], privateTcp: [], publicHits: [] };
const listenUdp = async (host) => {
  const socket = dgram.createSocket("udp4");
  socket.on("message", (m, from) => result.stun.push(host + " got " + m.length + "B from " + from.address));
  await new Promise((r) => socket.bind(0, host, r));
  return host + ":" + socket.address().port;
};

app.whenReady().then(async () => {
  try {
    const stunTargets = [await listenUdp("127.0.0.1"), ...(lan ? [await listenUdp(lan)] : [])];
    const mdns = dgram.createSocket({ type: "udp4", reuseAddr: true });
    mdns.on("message", (m, from) => { if (m.includes(Buffer.from(MDNS_NAME.split(".")[0]))) result.mdns.push("mDNS query from " + from.address); });
    await new Promise((r) => mdns.bind(5353, r));
    mdns.addMembership("224.0.0.251");

    const priv = http.createServer((req, res) => { result.privateTcp.push(req.url); res.end("private"); });
    priv.on("upgrade", (req, socket) => { result.privateTcp.push(req.url + " (websocket)"); socket.destroy(); });
    await new Promise((r) => priv.listen(0, "127.0.0.2", r));
    const P = "http://127.0.0.2:" + priv.address().port;

    let pubPort = 0;
    const page = () => {
      const pub = "http://public.example:" + pubPort;
      const ice = JSON.stringify(stunTargets.flatMap((t) => [{ urls: "stun:" + t }, { urls: "turn:" + t + "?transport=udp", username: "u", credential: "p" }]));
      return "<!doctype html><html><body><main>" + "<p>Desktop research page text about tyre pressure sensors, how they measure the pressure and report readings to the rider. </p>".repeat(30) + "</main>" +
        '<img src="' + pub + '/pub/img"><img src="' + P + '/p/img">' +
        "<script>" +
        'fetch("' + pub + '/pub/fetch").catch(() => {});' +
        'fetch("' + P + '/p/fetch", { mode: "no-cors" }).catch(() => {});' +
        'try { new WebSocket("' + P.replace("http", "ws") + '/p/ws"); } catch (e) {}' +
        "try { const pc = new RTCPeerConnection({ iceServers: " + ice + ' }); pc.createDataChannel("x");' +
        "  pc.createOffer().then((o) => pc.setLocalDescription(o)).catch(() => {}); } catch (e) {}" +
        "(async () => { const a = new RTCPeerConnection(), b = new RTCPeerConnection(); a.createDataChannel('x');" +
        "  const o = await a.createOffer(); await a.setLocalDescription(o); await b.setRemoteDescription(o);" +
        "  const an = await b.createAnswer(); await b.setLocalDescription(an); await a.setRemoteDescription(an);" +
        "  for (let i = 0; i < 6; i++) {" +
        "    await b.addIceCandidate({ candidate: 'candidate:2 1 udp 2122260223 " + MDNS_NAME + " ' + (50000 + i) + ' typ host', sdpMid: '0' }).catch(() => {});" +
        "    await a.addIceCandidate({ candidate: 'candidate:1 1 udp 2122260223 " + MDNS_NAME + " 9 typ host', sdpMid: '0' }).catch(() => {});" +
        "    await new Promise((r) => setTimeout(r, 500)); } })().catch(() => {});" +
        "</script></body></html>";
    };
    const pubServer = http.createServer((req, res) => {
      if (req.url.startsWith("/pub/")) result.publicHits.push(req.url);
      res.writeHead(200, { "content-type": "text/html", "access-control-allow-origin": "*" });
      res.end(req.url === "/hostile" ? page() : "ok");
    });
    await new Promise((r) => pubServer.listen(0, "127.0.0.1", r));
    pubPort = pubServer.address().port;

    rb.setResearchBrowserHeaded(false);
    result.pageText = await rb.browserReadPage("http://public.example:" + pubPort + "/hostile", { maxChars: 4000 });
    // The UDP, mDNS and subresource requests go out after the read; leave the page open.
    await new Promise((r) => setTimeout(r, 8000));
    rb.disposeResearchBrowser();
  } catch (error) {
    result.error = String(error && error.stack || error);
  }
  console.log("FORGE_SEC_RESULT " + JSON.stringify(result));
  app.exit(0);
});
`;

type Result = {
  lan?: string;
  pageText: string;
  stun: string[];
  mdns: string[];
  privateTcp: string[];
  publicHits: string[];
  error?: string;
};
let result: Result;

beforeAll(() => {
  const build = path.join(tmp, "build");
  const tsc = spawnSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", path.join(projectDir, "tsconfig.json"), "--outDir", build], {
    encoding: "utf8",
  });
  if (tsc.status !== 0) throw new Error(`build failed:\n${tsc.stdout}${tsc.stderr}`);
  fs.writeFileSync(path.join(build, "package.json"), '{"type":"module"}');
  const appDir = path.join(tmp, "app");
  fs.mkdirSync(appDir);
  fs.writeFileSync(path.join(appDir, "package.json"), '{"type":"module","main":"main.mjs"}');
  fs.writeFileSync(path.join(appDir, "main.mjs"), ENTRY);

  const electron = require("electron") as unknown as string;
  const xvfb = spawnSync("which", ["xvfb-run"], { encoding: "utf8" }).stdout.trim();
  if (!xvfb && !process.env.DISPLAY) throw new Error("Electron needs a display: install xvfb-run or set DISPLAY. This test is not skipped.");
  const [command, args] = xvfb
    ? [xvfb, ["-a", electron, "--no-sandbox", appDir]]
    : [electron, ["--no-sandbox", appDir]];
  const run = spawnSync(command, args, {
    encoding: "utf8",
    timeout: 150_000,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "",
      FORGE_SEC_BUILD: `file://${build}`,
      FORGE_SEC_MDNS: MDNS_NAME,
      FORGE_SEC_USERDATA: path.join(tmp, "userData"),
    },
  });
  const line = `${run.stdout}`.split("\n").find((l) => l.startsWith("FORGE_SEC_RESULT "));
  if (!line) throw new Error(`Electron produced no result (status ${run.status}):\n${run.stdout}\n${run.stderr}`);
  result = JSON.parse(line.slice("FORGE_SEC_RESULT ".length));
  if (result.error) throw new Error(result.error);
}, 240_000);

afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("desktop research browser against a real Electron (SR-22)", () => {
  it("still reads the public page and lets its public requests through", () => {
    expect(result.pageText).toContain("Desktop research page text about tyre pressure sensors");
    expect(result.publicHits).toEqual(expect.arrayContaining(["/pub/img", "/pub/fetch"]));
  });

  it("lets no WebRTC STUN or TURN packet reach this computer or the LAN over UDP", () => {
    expect(result.stun).toEqual([]);
  });

  it("sends no mDNS query to the LAN for a remote <uuid>.local ICE candidate (SR-21)", () => {
    expect(result.mdns).toEqual([]);
  });

  it("lets no image, fetch() or WebSocket reach a private address (SR-16 desktop residual)", () => {
    expect(result.privateTcp).toEqual([]);
  });
});
