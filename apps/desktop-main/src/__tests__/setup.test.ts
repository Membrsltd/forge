import { detectConnections, resolveCandidate, testCandidate } from "../setup.js";

const json = (body: unknown) => ({ ok: true, json: async () => body });

describe("guided setup", () => {
  it("lists what is already on the computer, without exposing keys", async () => {
    const fetchImpl = (async (url: string) => {
      if (url.includes("11434")) return json({ models: [{ name: "llama3.2" }, { name: "nomic-embed-text" }] });
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    const found = await detectConnections({
      codexStatus: async () => ({ installed: true, authenticated: true, accountLabel: "me@example.com" }),
      env: { OPENAI_API_KEY: "sk-secret" },
      fetchImpl,
    });
    expect(found.map((item) => item.id)).toEqual(["codex", "ollama", "openai-env"]);
    expect(found[1].models).toEqual(["llama3.2"]);
    expect(JSON.stringify(found)).not.toContain("sk-secret");
  });

  it("offers Claude sign-in only when it can actually be used", async () => {
    const offline = (async () => {
      throw new Error("ECONNREFUSED");
    }) as unknown as typeof fetch;
    const scan = (status: { gatewayInstalled: boolean; claudeInstalled: boolean; signedIn: boolean; running: boolean }) =>
      detectConnections({
        codexStatus: async () => ({ installed: false, authenticated: false }),
        claudeStatus: async () => status,
        env: {},
        fetchImpl: offline,
      }).then((found) => found.map((item) => item.id));
    expect(await scan({ gatewayInstalled: true, claudeInstalled: true, signedIn: true, running: false })).toEqual([
      "claude-signin",
    ]);
    expect(await scan({ gatewayInstalled: true, claudeInstalled: true, signedIn: false, running: false })).toEqual([]);
    expect(await scan({ gatewayInstalled: false, claudeInstalled: true, signedIn: true, running: false })).toEqual([]);
    expect(resolveCandidate({ kind: "claude-signin" }, {})).toMatchObject({
      provider: "meridian",
      baseUrl: "http://127.0.0.1:3456",
    });
  });

  it("finds nothing on a clean machine", async () => {
    const found = await detectConnections({
      codexStatus: async () => ({ installed: false, authenticated: false }),
      env: {},
      fetchImpl: (async () => {
        throw new Error("ECONNREFUSED");
      }) as unknown as typeof fetch,
    });
    expect(found).toEqual([]);
  });

  it("resolves candidates and rejects incomplete ones", () => {
    expect(resolveCandidate({ kind: "openai", useEnvKey: true }, { OPENAI_API_KEY: " k " })).toMatchObject({
      provider: "openai",
      apiKey: "k",
    });
    expect(resolveCandidate({ kind: "local", baseUrl: "http://127.0.0.1:11434/v1/", model: "llama3.2" }, {})).toEqual({
      provider: "omniroute",
      apiKey: "local",
      baseUrl: "http://127.0.0.1:11434/v1",
      model: "llama3.2",
    });
    expect(() => resolveCandidate({ kind: "anthropic" }, {})).toThrow(/API key/);
    expect(() => resolveCandidate({ kind: "local", baseUrl: "not a url" }, {})).toThrow(/address/);
  });

  it("passes only when the AI really replies", async () => {
    const reply = (text: string) => (() => ({ chat: async () => text })) as never;
    const ok = await testCandidate({ kind: "openai", apiKey: "k" }, {}, { createClient: reply("ready") });
    expect(ok).toMatchObject({ ok: true, reply: "ready" });
    const empty = await testCandidate({ kind: "openai", apiKey: "k" }, {}, { createClient: reply("") });
    expect(empty.ok).toBe(false);
    const refused = await testCandidate(
      { kind: "openai", apiKey: "k" },
      {},
      {
        createClient: (() => ({
          chat: async () => {
            throw new Error("OpenAI error: 401 invalid api key");
          },
        })) as never,
      }
    );
    expect(refused).toMatchObject({ ok: false, message: expect.stringMatching(/rejected/) });
  });
});
