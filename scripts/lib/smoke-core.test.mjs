// Unit tests for the logic scripts/smoke-launch.mjs relies on.
// Run: npm run test:scripts   (node --test, no extra dependencies)
import assert from "node:assert/strict";
import net from "node:net";
import { describe, it } from "node:test";
import {
  collectAppPageErrors,
  isAppPage,
  isOwnDevToolsBanner,
  parseArgs,
  portInUse,
  rendererErrorFromEvent,
} from "./smoke-core.mjs";

const DEV = { dev: true, devServerUrl: "http://localhost:5173/" };
const PROD = { dev: false };

describe("parseArgs", () => {
  it("defaults to the production build", () => {
    assert.deepEqual(parseArgs([]), { dev: false });
  });

  it("--dev selects dev mode", () => {
    assert.deepEqual(parseArgs(["--dev"]), { dev: true });
  });

  it("rejects anything else, naming the usage", () => {
    assert.throws(() => parseArgs(["--deve"]), /unknown argument "--deve".*usage: .*\[--dev\]/is);
    assert.throws(() => parseArgs(["dev"]), /unknown argument "dev"/i);
  });
});

describe("isAppPage", () => {
  it("in production, only the forge-app:// page is the app", () => {
    assert.equal(isAppPage({ type: "page", url: "forge-app://renderer/index.html" }, PROD), true);
    assert.equal(isAppPage({ type: "page", url: "http://localhost:5173/" }, PROD), false);
  });

  it("in dev mode, only the page served by the dev server is the app", () => {
    assert.equal(isAppPage({ type: "page", url: "http://localhost:5173/" }, DEV), true);
    assert.equal(isAppPage({ type: "page", url: "http://localhost:5173/#/projects" }, DEV), true);
    assert.equal(isAppPage({ type: "page", url: "forge-app://renderer/index.html" }, DEV), false);
    assert.equal(isAppPage({ type: "page", url: "http://localhost:5174/" }, DEV), false);
  });

  it("never picks the detached DevTools window, a blank page or a non-page target", () => {
    const devtools = "devtools://devtools/bundled/devtools_app.html?remoteBase=x&ws=127.0.0.1:1/devtools/page/AA";
    assert.equal(isAppPage({ type: "page", url: devtools }, DEV), false);
    assert.equal(isAppPage({ type: "page", url: devtools }, PROD), false);
    assert.equal(isAppPage({ type: "page", url: "about:blank" }, DEV), false);
    assert.equal(isAppPage({ type: "page", url: "" }, PROD), false);
    assert.equal(isAppPage({ type: "service_worker", url: "http://localhost:5173/sw.js" }, DEV), false);
  });
});

describe("rendererErrorFromEvent", () => {
  it("reports console.error and console.assert with their arguments", () => {
    assert.equal(
      rendererErrorFromEvent("Runtime.consoleAPICalled", {
        type: "error",
        args: [{ type: "string", value: "boom" }, { type: "number", value: 42 }],
      }),
      "console.error: boom 42",
    );
    assert.equal(
      rendererErrorFromEvent("Runtime.consoleAPICalled", { type: "assert", args: [{ type: "string", value: "x" }] }),
      "console.assert: x",
    );
  });

  it("ignores other console calls", () => {
    for (const type of ["log", "info", "warning", "debug"]) {
      assert.equal(rendererErrorFromEvent("Runtime.consoleAPICalled", { type, args: [] }), null);
    }
  });

  it("reports uncaught exceptions and unhandled rejections", () => {
    assert.equal(
      rendererErrorFromEvent("Runtime.exceptionThrown", {
        exceptionDetails: { text: "Uncaught", exception: { description: "Error: kaput\n    at x.js:1:1" } },
      }),
      "uncaught: Error: kaput\n    at x.js:1:1",
    );
    assert.equal(
      rendererErrorFromEvent("Runtime.exceptionThrown", { exceptionDetails: { text: "Uncaught (in promise)" } }),
      "uncaught: Uncaught (in promise)",
    );
  });

  it("reports error log entries and crashes, not warnings", () => {
    assert.equal(
      rendererErrorFromEvent("Log.entryAdded", {
        entry: { level: "error", source: "network", text: "Failed to load resource", url: "http://localhost:5173/x.png" },
      }),
      "log(network): Failed to load resource [http://localhost:5173/x.png]",
    );
    assert.equal(rendererErrorFromEvent("Log.entryAdded", { entry: { level: "warning", source: "other", text: "w" } }), null);
    assert.equal(rendererErrorFromEvent("Inspector.targetCrashed", {}), "renderer crashed");
    assert.equal(rendererErrorFromEvent("Page.loadEventFired", {}), null);
  });
});

describe("isOwnDevToolsBanner", () => {
  it("matches only Chromium's reply to our own debugging port", () => {
    const line = "DevTools listening on ws://127.0.0.1:41234/devtools/browser/0e6c-4d1f-ab";
    assert.equal(isOwnDevToolsBanner(line, 41234), true);
    assert.equal(isOwnDevToolsBanner(`  ${line}  `, 41234), true);
    assert.equal(isOwnDevToolsBanner(line, 41235), false);
    assert.equal(isOwnDevToolsBanner("Error: DevTools listening on ws://127.0.0.1:41234/devtools/browser/x", 41234), false);
    assert.equal(isOwnDevToolsBanner("some other line", 41234), false);
  });
});

describe("collectAppPageErrors", () => {
  it("keeps the app page's errors and drops the DevTools window's, whatever order they arrived in", () => {
    const targets = new Map([
      ["app", { type: "page", url: "http://localhost:5173/" }],
      ["tools", { type: "page", url: "devtools://devtools/bundled/devtools_app.html" }],
    ]);
    const errors = [
      { targetId: "tools", text: "console.error: devtools noise" },
      { targetId: "app", text: "console.error: real" },
      { targetId: "app", text: "uncaught: Error: also real" },
    ];
    assert.deepEqual(collectAppPageErrors(errors, targets, DEV), ["console.error: real", "uncaught: Error: also real"]);
  });

  it("judges a page by where it ended up: errors logged while it was still blank count once it is the app", () => {
    const targets = new Map([["app", { type: "page", url: "forge-app://renderer/index.html" }]]);
    assert.deepEqual(collectAppPageErrors([{ targetId: "app", text: "console.error: early" }], targets, PROD), [
      "console.error: early",
    ]);
  });

  it("keeps errors from a page whose target is unknown rather than silently dropping them", () => {
    assert.deepEqual(collectAppPageErrors([{ targetId: "gone", text: "renderer crashed" }], new Map(), PROD), [
      "renderer crashed",
    ]);
  });
});

describe("portInUse", () => {
  it("is true while something listens on the port and false once it stops", async () => {
    const server = net.createServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    try {
      assert.equal(await portInUse(port), true);
    } finally {
      // Close even when the assertion fails, or the open server keeps the runner alive.
      await new Promise((resolve) => server.close(resolve));
    }
    assert.equal(await portInUse(port), false);
  });
});
