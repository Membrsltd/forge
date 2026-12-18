/**
 * SR-16 for the browser version: the research browser that drives an
 * installed Chrome over the DevTools pipe.
 *
 * Only the first address was ever checked. After that Chrome followed the page
 * wherever it led: a 30x redirect, an iframe, an image or fetch() to
 * 127.0.0.1, 169.254.169.254 or the local network. Here a fake Chrome sits on
 * the other end of the pipe. It answers commands like Chrome does and, once
 * the page loads, reports the requests a hostile public page would make, in
 * the same Fetch.requestPaused events Chrome sends. The test asserts that
 * each private request is failed and each public one is let through,
 * including requests from an out-of-process iframe, which Chrome reports on a
 * separate, auto-attached session.
 */
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";

type Command = { id: number; method: string; params?: Record<string, any>; sessionId?: string };

const sent: Command[] = [];
let toBrowser: PassThrough;
let fromBrowser: PassThrough;

const reply = (message: Record<string, unknown>) => fromBrowser.write(`${JSON.stringify(message)}\0`);

// What the hostile page asks for once it has loaded: [session, requestId, url, resourceType].
const PAGE_REQUESTS: [string, string, string, string][] = [
  ["page-session", "r1", "https://hostile.example/start", "Document"],
  ["page-session", "r2", "http://127.0.0.1:3000/api/download?path=/", "Document"], // the 302 Location
  ["page-session", "r3", "http://169.254.169.254/latest/meta-data/", "Image"],
  ["page-session", "r4", "http://foo.localhost:11434/api/tags", "Fetch"],
  ["page-session", "r5", "http://100.64.0.1/", "XHR"],
  ["page-session", "r6", "https://cdn.example.com/app.js", "Script"],
  ["page-session", "r7", "data:image/png;base64,AAAA", "Image"],
  // A cross-site iframe runs in its own process, so Chrome reports it on its own session.
  ["frame-session", "f1", "http://192.168.1.1/admin", "Document"],
  ["frame-session", "f2", "https://widget.example.net/embed", "Document"],
];

const fakeChrome = () => {
  const child = new EventEmitter() as any;
  toBrowser = new PassThrough();
  fromBrowser = new PassThrough();
  child.stdio = [null, null, null, toBrowser, fromBrowser];
  child.exitCode = null;
  child.kill = () => {
    child.exitCode = 0;
    child.emit("exit", 0);
  };
  let buffer = "";
  toBrowser.on("data", (chunk: Buffer) => {
    buffer += chunk.toString("utf8");
    let end: number;
    while ((end = buffer.indexOf("\0")) !== -1) {
      const command = JSON.parse(buffer.slice(0, end)) as Command;
      buffer = buffer.slice(end + 1);
      sent.push(command);
      const result: Record<string, unknown> =
        command.method === "Browser.getVersion"
          ? { userAgent: "HeadlessChrome/140" }
          : command.method === "Target.createTarget"
            ? { targetId: "page-target" }
            : command.method === "Target.attachToTarget"
              ? { sessionId: "page-session" }
              : command.method === "Runtime.evaluate"
                ? { result: { value: "<html><body><main>ok</main></body></html>" } }
                : {};
      reply({ id: command.id, result, ...(command.sessionId ? { sessionId: command.sessionId } : {}) });
      if (command.method === "Page.navigate") {
        // The cross-site iframe appears, paused until the client lets it run.
        reply({
          method: "Target.attachedToTarget",
          sessionId: "page-session",
          params: { sessionId: "frame-session", targetInfo: { type: "iframe", targetId: "frame-target" }, waitingForDebugger: true },
        });
        for (const [sessionId, requestId, url, resourceType] of PAGE_REQUESTS) {
          reply({ method: "Fetch.requestPaused", sessionId, params: { requestId, request: { url, method: "GET" }, resourceType } });
        }
      }
    }
  });
  return child;
};

jest.mock("node:child_process", () => ({
  ...jest.requireActual("node:child_process"),
  spawn: jest.fn(() => fakeChrome()),
}));
jest.mock("electron", () => ({
  __esModule: true,
  app: { getPath: () => require("node:os").tmpdir() },
}));

let research: typeof import("../research-browser.js");

beforeAll(async () => {
  // The browser version: no Electron, an installed Chrome.
  delete (process.versions as Record<string, string | undefined>).electron;
  process.env.FORGE_BROWSER = process.execPath;
  research = await import("../research-browser.js");
  await research.browserReadPage("https://hostile.example/start");
}, 30_000);

afterAll(() => {
  research?.disposeResearchBrowser();
  delete process.env.FORGE_BROWSER;
});

const answerFor = (sessionId: string, requestId: string) =>
  sent.filter((c) => c.sessionId === sessionId && c.params?.requestId === requestId).map((c) => c.method);

describe("headless-Chrome research browser (SR-16)", () => {
  it("intercepts every request on the page and on every frame it attaches", () => {
    const fetchEnable = sent.filter((c) => c.method === "Fetch.enable");
    expect(fetchEnable.map((c) => c.sessionId).sort()).toEqual(["frame-session", "page-session"]);
    const autoAttach = sent.find((c) => c.method === "Target.setAutoAttach" && c.sessionId === "page-session");
    expect(autoAttach?.params).toMatchObject({ autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    // Interception is on before the page is navigated anywhere.
    const navigate = sent.findIndex((c) => c.method === "Page.navigate");
    expect(sent.findIndex((c) => c.method === "Fetch.enable" && c.sessionId === "page-session")).toBeLessThan(navigate);
    // The paused iframe is released only after its interception is on.
    const frameFetch = sent.findIndex((c) => c.method === "Fetch.enable" && c.sessionId === "frame-session");
    const frameRun = sent.findIndex((c) => c.method === "Runtime.runIfWaitingForDebugger" && c.sessionId === "frame-session");
    expect(frameFetch).toBeGreaterThanOrEqual(0);
    expect(frameRun).toBeGreaterThan(frameFetch);
  });

  it.each(PAGE_REQUESTS.filter(([, , url]) => /127\.0\.0\.1|169\.254|localhost|100\.64|192\.168/.test(url)))(
    "fails the request from %s %s to %s",
    (sessionId, requestId) => {
      expect(answerFor(sessionId, requestId)).toEqual(["Fetch.failRequest"]);
      const failed = sent.find((c) => c.method === "Fetch.failRequest" && c.params?.requestId === requestId);
      expect(failed?.params?.errorReason).toBe("BlockedByClient");
    }
  );

  it.each(PAGE_REQUESTS.filter(([, , url]) => !/127\.0\.0\.1|169\.254|localhost|100\.64|192\.168/.test(url)))(
    "lets the request from %s %s to %s through",
    (sessionId, requestId) => {
      expect(answerFor(sessionId, requestId)).toEqual(["Fetch.continueRequest"]);
    }
  );
});
