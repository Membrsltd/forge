/**
 * SR-20: the renderer chooses the port the app starts the Meridian gateway on.
 *
 * meridianBaseUrl is a renderer-settable config field. When the gateway is not
 * answering, ensureClaudeGateway starts `meridian` with MERIDIAN_PORT taken
 * from that address. Any port was accepted, including privileged ports and
 * port 0, so a renderer could have the app start a listener wherever it chose.
 * An address with no port was polled on port 80 while the gateway was started
 * on 3456. Now the gateway is started on the port it is polled on, and only an
 * ordinary user port (1024-65535) on this computer is accepted.
 */
const spawned: Array<{ command: string; env: Record<string, string | undefined> }> = [];
let gatewayUp = false;

jest.mock("node:child_process", () => ({
  spawn: jest.fn((command: string, _args: string[], options: { env: Record<string, string | undefined> }) => {
    spawned.push({ command, env: options.env });
    gatewayUp = true;
    const { EventEmitter } = require("node:events");
    const child = new EventEmitter();
    child.exitCode = null;
    return child;
  }),
  // `which meridian` succeeds: the helper is installed.
  spawnSync: jest.fn(() => ({ status: 0 })),
}));

const realFetch = global.fetch;
beforeAll(() => {
  global.fetch = jest.fn(async () => {
    if (!gatewayUp) throw new Error("connection refused");
    return new Response("ok");
  }) as typeof fetch;
});
afterAll(() => {
  global.fetch = realFetch;
});
beforeEach(() => {
  spawned.length = 0;
  gatewayUp = false;
  jest.resetModules();
});

const ensure = async (baseUrl: string) => (await import("../integrations/claude-signin.js")).ensureClaudeGateway(baseUrl);

describe("Claude gateway port (SR-20)", () => {
  // "http://127.0.0.1" with no port is polled on port 80, so it is a privileged port too.
  it.each(["http://127.0.0.1:22", "http://localhost:80", "http://127.0.0.1", "http://127.0.0.1:443", "http://127.0.0.1:0", "http://[::1]:1023"])(
    "refuses to start the gateway for %s",
    async (address) => {
      await expect(ensure(address)).rejects.toThrow();
      expect(spawned).toEqual([]);
    }
  );

  it.each([
    ["http://127.0.0.1:3456", "3456"],
    ["http://localhost:8123", "8123"],
  ])("still starts it for %s, on port %s", async (address, port) => {
    await ensure(address);
    expect(spawned.map((entry) => entry.env.MERIDIAN_PORT)).toEqual([port]);
  }, 20_000);
});
