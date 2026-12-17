/**
 * Every HTTP integration, with global fetch mocked: the AI providers
 * (Anthropic, the local Claude gateway "Meridian" that speaks Anthropic's API,
 * OpenAI, and OmniRoute, the OpenAI-compatible route used for Ollama,
 * llama.cpp and other local servers), patent search, the external simulation
 * engine, the local image server, OpenAI images, the Claude gateway health
 * check, and the HTTP calls ipc.ts makes itself (model lists, Trellis).
 *
 * No request leaves the machine: fetch is replaced in every test, and the
 * demo-mode test fails if anything calls it. Codex is not here: it talks to
 * its own app server over stdio, not HTTP.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let mockUserDataDir = "";
const mockHandlers = new Map<string, (...args: unknown[]) => unknown>();

jest.mock("electron", () => ({
  app: {
    getPath: (name: string) => (name === "userData" ? mockUserDataDir : `${mockUserDataDir}/${name}`),
    getAppPath: () => mockUserDataDir,
    getVersion: () => "0.0.0-test",
    commandLine: { hasSwitch: () => false },
    getGPUInfo: async () => ({}),
    isPackaged: false,
  },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => mockHandlers.set(channel, handler),
    on: () => undefined,
  },
  dialog: { showOpenDialog: async () => ({ canceled: true }), showSaveDialog: async () => ({ canceled: true }) },
  shell: { openExternal: async () => undefined, showItemInFolder: () => undefined },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (value: string) => Buffer.from(value),
    decryptString: (value: Buffer) => value.toString(),
  },
}));

import { requestWithRetry } from "../integrations/http.js";
import { createAnthropicClient, testAnthropicConnection } from "../integrations/anthropic.js";
import { createOpenAIClient, testOpenAIConnection } from "../integrations/openai.js";
import { createLLMClient, testLLMConnection, type LLMProvider } from "../integrations/llm.js";
import { createPatentSearchClient } from "../integrations/patentSearch.js";
import { checkExternalSimulation, runExternalSimulation } from "../integrations/simulationExternal.js";
import { createLocalImageClient } from "../integrations/local-image.js";
import { isClaudeGatewayRunning } from "../integrations/claude-signin.js";
import { saveConfig, type AppConfig } from "../env.js";
import { createDatabase, createJob, createProject } from "../db.js";
import type { DraftRecord, JobLogEntry, JobRecord, ParsedIdeaInput } from "../db.js";
import { registerIpcHandlers } from "../ipc.js";
import { runAnalysisPipeline } from "../pipeline.js";

/* ------------------------------------------------------------------------ */
/* Keys, fetch, console                                                      */
/* ------------------------------------------------------------------------ */

const KEYS = {
  anthropic: "sk-ant-api03-TESTKEY-a1b2c3d4e5f6a7b8c9d0",
  openai: "sk-proj-TESTKEY-0f9e8d7c6b5a4f3e2d1c",
  omniroute: "omni-TESTKEY-77aa88bb99cc",
  patent: "patent-TESTKEY-1234abcd5678",
  simulation: "sim-TESTKEY-9999eeee8888",
  trellis: "trellis-TESTKEY-4444dddd",
  hf: "hf_TESTKEYabcdefghijklmnop",
  search: "search-TESTKEY-3333cccc",
};
const ALL_KEYS = Object.values(KEYS);
const leaks = (text: string) => ALL_KEYS.filter((key) => text.includes(key));

type Call = { url: string; init: RequestInit; at: number };
let calls: Call[] = [];
let fetchMock: jest.SpyInstance;
let consoleSpies: jest.SpyInstance[] = [];

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
const text = (body: string, status = 200, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers });

/** fetch answers with each responder in turn; the last one repeats. */
const respond = (...responders: Array<Response | ((call: Call) => Response | Promise<Response>)>) => {
  let answered = 0;
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const call: Call = { url: String(input), init, at: Date.now() };
    calls.push(call);
    const responder = responders[Math.min(answered++, responders.length - 1)];
    const answer = typeof responder === "function" ? responder(call) : responder.clone();
    return answer;
  });
};

/** A server that never answers: the request ends only when its signal aborts. */
const hang = (call: Call) =>
  new Promise<Response>((_resolve, reject) => {
    const signal = call.init.signal;
    const fail = () => reject(new DOMException("The operation was aborted.", "AbortError"));
    if (signal?.aborted) fail();
    signal?.addEventListener("abort", fail, { once: true });
  });

const headerOf = (call: Call, name: string) => new Headers(call.init.headers).get(name);

beforeEach(() => {
  calls = [];
  fetchMock = jest.spyOn(globalThis, "fetch").mockImplementation(async () => {
    throw new Error("fetch called without a responder in this test");
  });
  consoleSpies = (["log", "info", "warn", "error", "debug"] as const).map((level) =>
    jest.spyOn(console, level).mockImplementation(() => undefined)
  );
});

afterEach(() => {
  // Keys are never logged, by any test in this file.
  const logged = consoleSpies.flatMap((spy) => spy.mock.calls).map((args) =>
    args.map((arg: unknown) => (arg instanceof Error ? `${arg.message} ${arg.stack}` : typeof arg === "string" ? arg : JSON.stringify(arg))).join(" ")
  );
  jest.useRealTimers();
  jest.restoreAllMocks();
  expect(logged.flatMap(leaks)).toEqual([]);
});

/** Runs a promise to the end in virtual time, and says how long it took. */
const settle = async <T>(promise: Promise<T>, step = 50, maxMs = 3_600_000) => {
  const started = Date.now();
  let state: { done: boolean; value?: T; error?: unknown } = { done: false };
  promise.then(
    (value) => (state = { done: true, value }),
    (error) => (state = { done: true, error })
  );
  while (!state.done && Date.now() - started < maxMs) {
    await jest.advanceTimersByTimeAsync(step);
  }
  if (!state.done) throw new Error(`did not settle within ${maxMs} ms`);
  return { ...state, elapsed: Date.now() - started };
};

const errorText = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}` : String(error));

/* ------------------------------------------------------------------------ */
/* The AI providers                                                          */
/* ------------------------------------------------------------------------ */

type ProviderCase = {
  name: string;
  provider: LLMProvider;
  apiKey: string;
  baseUrl?: string;
  url: string;
  authHeader: [string, string];
  reply: (text: string) => unknown;
  label: RegExp;
};

const PROVIDERS: ProviderCase[] = [
  {
    name: "Anthropic",
    provider: "anthropic",
    apiKey: KEYS.anthropic,
    url: "https://api.anthropic.com/v1/messages",
    authHeader: ["x-api-key", KEYS.anthropic],
    reply: (t) => ({ content: [{ type: "text", text: t }], stop_reason: "end_turn" }),
    label: /Anthropic/,
  },
  {
    name: "Meridian (local Claude gateway)",
    provider: "meridian",
    apiKey: "",
    baseUrl: "http://127.0.0.1:3456",
    url: "http://127.0.0.1:3456/messages",
    authHeader: ["x-api-key", "meridian"],
    reply: (t) => ({ content: [{ type: "text", text: t }], stop_reason: "end_turn" }),
    label: /Anthropic/,
  },
  {
    name: "OpenAI",
    provider: "openai",
    apiKey: KEYS.openai,
    url: "https://api.openai.com/v1/chat/completions",
    authHeader: ["authorization", `Bearer ${KEYS.openai}`],
    reply: (t) => ({ choices: [{ message: { content: t }, finish_reason: "stop" }] }),
    label: /OpenAI/,
  },
  {
    name: "OmniRoute (OpenAI-compatible: Ollama, llama.cpp)",
    provider: "omniroute",
    apiKey: KEYS.omniroute,
    baseUrl: "http://127.0.0.1:11434/v1",
    url: "http://127.0.0.1:11434/v1/chat/completions",
    authHeader: ["authorization", `Bearer ${KEYS.omniroute}`],
    reply: (t) => ({ choices: [{ message: { content: t }, finish_reason: "stop" }] }),
    label: /OpenAI/,
  },
];

const clientFor = (p: ProviderCase, extra: Record<string, unknown> = {}) =>
  createLLMClient({ provider: p.provider, apiKey: p.apiKey, baseUrl: p.baseUrl, ...extra });
const ask = (p: ProviderCase, extra: Record<string, unknown> = {}, signal?: AbortSignal) =>
  clientFor(p, extra).chat(
    [
      { role: "system", content: "Be brief." },
      { role: "user", content: "Is a solar bike lock feasible?" },
    ],
    signal ? { signal } : undefined
  );

describe.each(PROVIDERS)("$name", (p) => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }));

  it("answers: one request to the right address, with the key in the right header", async () => {
    respond(json(p.reply("Yes, with caveats.")));
    const result = await settle(ask(p));
    expect(result.error).toBeUndefined();
    expect(result.value).toBe("Yes, with caveats.");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(p.url);
    expect(calls[0].init.method).toBe("POST");
    expect(headerOf(calls[0], p.authHeader[0])).toBe(p.authHeader[1]);
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ model: expect.any(String) });
  });

  it.each([401, 403])("fails at once on %i, without retrying, naming the status", async (status) => {
    respond(json({ error: { type: "authentication_error", message: "invalid x-api-key" } }, status));
    const result = await settle(ask(p));
    expect(errorText(result.error)).toMatch(new RegExp(`${status}`));
    expect(errorText(result.error)).toMatch(p.label);
    expect(calls).toHaveLength(1);
  });

  it("retries a 429 after backing off, then answers", async () => {
    respond(json({ error: { type: "rate_limit_error" } }, 429), json(p.reply("ok")));
    const result = await settle(ask(p));
    expect(result.value).toBe("ok");
    expect(calls).toHaveLength(2);
    expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(600);
  });

  it("retries a 5xx with growing backoff, then fails naming the status", async () => {
    respond(text("upstream exploded", 503));
    const result = await settle(ask(p));
    expect(errorText(result.error)).toMatch(/503/);
    expect(calls).toHaveLength(3);
    expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(600);
    expect(calls[2].at - calls[1].at).toBeGreaterThanOrEqual(1200);
  });

  it("times out a server that never answers, after its retries", async () => {
    respond(hang);
    const result = await settle(ask(p, { timeoutMs: 5_000 }), 250);
    expect(result.error).toMatchObject({ name: "TimeoutError" });
    expect(errorText(result.error)).toMatch(/timed out after 5000ms/);
    expect(calls).toHaveLength(3);
  });

  it.each([
    ["an HTML error page", "<html><body>Bad gateway</body></html>"],
    ["an empty body", ""],
    ["cut-off JSON", '{"content": [{"type": "te'],
  ])("rejects %s sent as a success, naming the service", async (_label, body) => {
    respond(text(body, 200, { "Content-Type": "application/json" }));
    const result = await settle(ask(p));
    // Failed, not answered (a SyntaxError from Node's realm is not Jest's Error, so the message is checked).
    expect(result.value).toBeUndefined();
    expect(result.error).toBeDefined();
    expect(errorText(result.error)).toMatch(p.label);
    expect(errorText(result.error)).toMatch(/not valid JSON|could not be read/i);
  });

  it("rejects a reply with no text in it", async () => {
    respond(json({}));
    const result = await settle(ask(p));
    expect(errorText(result.error)).toMatch(/missing content/i);
  });

  it("stops when cancelled mid-request, and sends nothing more", async () => {
    respond(hang);
    const controller = new AbortController();
    const pending = ask(p, {}, controller.signal);
    await jest.advanceTimersByTimeAsync(100);
    controller.abort();
    const result = await settle(pending);
    expect(result.error).toMatchObject({ name: "AbortError" });
    expect(result.elapsed).toBeLessThan(200);
    expect(calls).toHaveLength(1);
  });

  it("stops at once when cancelled while waiting to retry", async () => {
    respond(text("busy", 503));
    const controller = new AbortController();
    const pending = ask(p, {}, controller.signal);
    await jest.advanceTimersByTimeAsync(50); // the 503 is in; the 600 ms backoff has begun
    controller.abort();
    const result = await settle(pending, 10);
    expect(result.error).toMatchObject({ name: "AbortError" });
    expect(result.elapsed).toBeLessThan(100);
    expect(calls).toHaveLength(1);
  });

  it("never returns a key in an error, even when the server echoes it back", async () => {
    const key = p.apiKey || "meridian";
    for (const status of [401, 400, 500]) {
      calls = [];
      respond(json({ error: { message: `Incorrect API key provided: ${key}. Header was Bearer ${key}` } }, status));
      const result = await settle(ask(p, { retries: 0 }));
      expect(result.value).toBeUndefined();
      expect(result.error).toBeDefined();
      expect(leaks(errorText(result.error))).toEqual([]);
      expect(errorText(result.error)).toMatch(new RegExp(`${status}`));
    }
  });
});

describe("a 429 that says when to come back (Retry-After)", () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }));

  it("waits as long as the server asks, in seconds or as a date, and gives up at once when that is too long", async () => {
    respond(json({}, 429, { "Retry-After": "3" }), json({ ok: true }));
    let result = await settle(requestWithRetry("https://api.example.test/x", { method: "GET" }));
    expect((result.value as Response).status).toBe(200);
    expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(3000);

    calls = [];
    respond(() => json({}, 429, { "Retry-After": new Date(Date.now() + 5000).toUTCString() }), json({ ok: true }));
    result = await settle(requestWithRetry("https://api.example.test/x", { method: "GET" }));
    expect((result.value as Response).status).toBe(200);
    expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(4000);

    // Asked to wait ten minutes: answer with the 429 now rather than sit there.
    calls = [];
    respond(json({}, 429, { "Retry-After": "600" }));
    result = await settle(requestWithRetry("https://api.example.test/x", { method: "GET" }));
    expect((result.value as Response).status).toBe(429);
    expect(calls).toHaveLength(1);
    expect(result.elapsed).toBeLessThan(1000);
  });
});

describe("no key", () => {
  it.each([
    ["Anthropic", () => createAnthropicClient({ apiKey: "" }).chat([{ role: "user", content: "secret idea" }])],
    ["Anthropic (spaces)", () => createAnthropicClient({ apiKey: "   " }).chat([{ role: "user", content: "secret idea" }])],
    ["OpenAI", () => createOpenAIClient({ apiKey: "" }).chat([{ role: "user", content: "secret idea" }])],
    ["OpenAI images", () => createOpenAIClient({ apiKey: "" }).generateImage("secret idea")],
    ["the Anthropic check", () => testAnthropicConnection({ apiKey: "" })],
    ["the OpenAI check", () => testOpenAIConnection({ apiKey: "" })],
    ["the connection test, anthropic", () => testLLMConnection("anthropic", { apiKey: "" })],
    ["patent search", () => createPatentSearchClient({ apiKey: "", baseUrl: "https://patents.example.test" }).search("idea")],
  ])("%s refuses without a key and sends nothing", async (_name, call) => {
    await expect(call()).rejects.toThrow(/key/i);
    expect(calls).toEqual([]);
  });

  it("local servers that need no key still work without one", async () => {
    respond(json({ content: [{ type: "text", text: "hi" }] }));
    await expect(createLLMClient({ provider: "meridian", apiKey: "" }).chat([{ role: "user", content: "x" }])).resolves.toBe("hi");
    respond(json({ choices: [{ message: { content: "hi" } }] }));
    await expect(
      createLLMClient({ provider: "omniroute", apiKey: "omniroute", baseUrl: "http://127.0.0.1:11434/v1" }).chat([
        { role: "user", content: "x" },
      ])
    ).resolves.toBe("hi");
    respond(json({ images: ["aGVsbG8="] }));
    await expect(createLocalImageClient({}).generateImage("x")).resolves.toMatchObject({ mime: "image/png" });
  });
});

/* ------------------------------------------------------------------------ */
/* Connection tests                                                          */
/* ------------------------------------------------------------------------ */

describe("connection tests", () => {
  it.each([
    ["anthropic", { apiKey: KEYS.anthropic }, "https://api.anthropic.com/v1/messages", "POST"],
    ["meridian", { apiKey: "" }, "http://127.0.0.1:3456/messages", "POST"],
    ["openai", { apiKey: KEYS.openai }, "https://api.openai.com/v1/models", "GET"],
    ["omniroute", { apiKey: KEYS.omniroute, baseUrl: "http://127.0.0.1:20128/v1" }, "http://127.0.0.1:20128/v1/models", "GET"],
  ] as const)("%s: passes on 200, fails on 401 without the key in the message", async (provider, options, url, method) => {
    respond(json({ data: [] }));
    await expect(testLLMConnection(provider, { ...options })).resolves.toBe(true);
    expect(calls[0]).toMatchObject({ url, init: { method } });
    calls = [];
    const key = options.apiKey || "meridian";
    respond(json({ error: `bad key ${key}` }, 401));
    const error = await testLLMConnection(provider, { ...options }).catch((e: Error) => e);
    expect(errorText(error)).toMatch(/401/);
    expect(leaks(errorText(error))).toEqual([]);
    expect(calls).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------------ */
/* Patent search, external simulation, local images, OpenAI images, gateway  */
/* ------------------------------------------------------------------------ */

describe("patent search", () => {
  const client = () => createPatentSearchClient({ apiKey: KEYS.patent, baseUrl: "https://patents.example.test/v1/" });
  beforeEach(() => jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }));

  it("posts the query with the key and reads the results it finds", async () => {
    respond(json({ results: [{ patent: { publication_number: "US123", title: "Solar lock", abstract: "A lock." }, score: "0.9" }] }));
    const result = await settle(client().search("solar bike lock"));
    expect(result.value).toEqual([{ id: "US123", title: "Solar lock", snippet: "A lock.", score: 0.9 }]);
    expect(calls[0].url).toBe("https://patents.example.test/v1/search");
    expect(headerOf(calls[0], "authorization")).toBe(`Bearer ${KEYS.patent}`);
  });

  it("returns no results for an empty list or an unknown shape", async () => {
    respond(json({ results: [] }));
    expect((await settle(client().search("x"))).value).toEqual([]);
    respond(json({ something: "else" }));
    expect((await settle(client().search("x"))).value).toEqual([]);
  });

  it("fails on 401 at once, retries 429 and 5xx, and never shows the key", async () => {
    respond(json({ error: `key ${KEYS.patent} is not valid` }, 401));
    let result = await settle(client().search("x"));
    expect(errorText(result.error)).toMatch(/Patent search error: 401/);
    expect(leaks(errorText(result.error))).toEqual([]);
    expect(calls).toHaveLength(1);

    calls = [];
    respond(json({}, 429), json({ results: [] }));
    result = await settle(client().search("x"));
    expect(result.value).toEqual([]);
    expect(calls).toHaveLength(2);

    calls = [];
    respond(text("down", 502));
    result = await settle(client().search("x"));
    expect(errorText(result.error)).toMatch(/502/);
    expect(calls).toHaveLength(3);
  });

  it("names the service when the reply is not JSON", async () => {
    respond(text("<html>maintenance</html>"));
    const result = await settle(client().search("x"));
    expect(errorText(result.error)).toMatch(/Patent search/);
    expect(errorText(result.error)).toMatch(/not valid JSON|could not be read/i);
  });

  it("times out, and stops when cancelled", async () => {
    respond(hang);
    let result = await settle(client().search("x"), 500);
    expect(result.error).toMatchObject({ name: "TimeoutError" });
    calls = [];
    const controller = new AbortController();
    const pending = client().search("x", { signal: controller.signal });
    await jest.advanceTimersByTimeAsync(100);
    controller.abort();
    result = await settle(pending);
    expect(result.error).toMatchObject({ name: "AbortError" });
    expect(calls).toHaveLength(1);
  });
});

describe("external simulation engine", () => {
  const idea = {
    title: "Solar lock",
    summary: "A lock",
    constraints: [],
    assumptions: [],
    targetUsers: [],
    environment: [],
    risks: [],
  } as unknown as ParsedIdeaInput;
  const config = { baseUrl: "https://sim.example.test/", apiKey: KEYS.simulation, timeoutMs: 2_000 };
  beforeEach(() => jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }));

  it("posts the idea and reads the result, clamping confidence", async () => {
    respond(json({ simulation: { summary: "Works", findings: ["a", 3], confidence: 140, success: true, attempts: [{ label: "A1", viability: 70 }] } }));
    const result = await settle(runExternalSimulation({ idea }, config));
    expect(result.value).toMatchObject({ summary: "Works", findings: ["a"], confidence: 100, success: true });
    expect(calls[0].url).toBe("https://sim.example.test/simulate");
    expect(headerOf(calls[0], "authorization")).toBe(`Bearer ${KEYS.simulation}`);
  });

  it("fails on 401 at once and on 5xx after retries, never showing the key", async () => {
    respond(json({ detail: `token ${KEYS.simulation} rejected` }, 401));
    let result = await settle(runExternalSimulation({ idea }, config));
    expect(errorText(result.error)).toMatch(/External simulation error: 401/);
    expect(leaks(errorText(result.error))).toEqual([]);
    expect(calls).toHaveLength(1);
    calls = [];
    respond(text("boom", 500));
    result = await settle(runExternalSimulation({ idea }, config));
    expect(errorText(result.error)).toMatch(/500/);
    expect(calls).toHaveLength(3);
  });

  it("names the service when the reply is not JSON, and treats JSON null as no result", async () => {
    respond(text("not json"));
    let result = await settle(runExternalSimulation({ idea }, config));
    expect(errorText(result.error)).toMatch(/External simulation/);
    expect(errorText(result.error)).toMatch(/not valid JSON|could not be read/i);
    respond(text("null", 200, { "Content-Type": "application/json" }));
    result = await settle(runExternalSimulation({ idea }, config));
    expect(result.value).toMatchObject({ summary: "External simulation response received.", confidence: 0 });
  });

  it("times out and stops when cancelled", async () => {
    respond(hang);
    let result = await settle(runExternalSimulation({ idea }, config), 100);
    expect(result.error).toMatchObject({ name: "TimeoutError" });
    calls = [];
    const controller = new AbortController();
    const pending = runExternalSimulation({ idea }, { ...config, signal: controller.signal });
    await jest.advanceTimersByTimeAsync(100);
    controller.abort();
    result = await settle(pending);
    expect(result.error).toMatchObject({ name: "AbortError" });
  });

  it("the health check reports up or down without the key in what it returns", async () => {
    respond(text("healthy"));
    expect((await settle(checkExternalSimulation(config))).value).toEqual({ ok: true, status: 200, message: "healthy" });
    respond(text(`unauthorized: ${KEYS.simulation}`, 401));
    const result = await settle(checkExternalSimulation(config));
    expect(result.value).toMatchObject({ ok: false });
    expect(leaks(JSON.stringify(result.value))).toEqual([]);
  });
});

describe("local image server (SD WebUI)", () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }));

  it("posts the prompt and decodes the image, with or without a data: prefix", async () => {
    respond(json({ images: ["data:image/png;base64,aGVsbG8="] }));
    const result = await settle(createLocalImageClient({ baseUrl: "http://127.0.0.1:7860/" }).generateImage("lock"));
    expect((result.value as { buffer: Buffer }).buffer.toString()).toBe("hello");
    expect(calls[0].url).toBe("http://127.0.0.1:7860/sdapi/v1/txt2img");
  });

  it("fails clearly on a missing image, a 5xx and a reply that is not JSON", async () => {
    respond(json({ images: [] }));
    expect(errorText((await settle(createLocalImageClient({}).generateImage("x"))).error)).toMatch(/missing images/);
    respond(text("CUDA out of memory", 500));
    expect(errorText((await settle(createLocalImageClient({}).generateImage("x"))).error)).toMatch(/Local image error: 500/);
    respond(text("<html/>"));
    const error = errorText((await settle(createLocalImageClient({}).generateImage("x"))).error);
    expect(error).toMatch(/Local image/);
    expect(error).toMatch(/not valid JSON|could not be read/i);
  });
});

describe("OpenAI images", () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }));
  const images = () => createOpenAIClient({ apiKey: KEYS.openai });

  it("decodes base64, or downloads the image it is pointed to", async () => {
    respond(json({ data: [{ b64_json: "aGk=" }] }));
    let result = await settle(images().generateImage("lock"));
    expect((result.value as { buffer: Buffer }).buffer.toString()).toBe("hi");
    calls = [];
    respond(json({ data: [{ url: "https://files.example.test/i.png" }] }), text("PNG", 200, { "content-type": "image/png" }));
    result = await settle(images().generateImage("lock"));
    expect(result.value).toMatchObject({ mime: "image/png" });
    expect(calls.map((c) => c.url)).toEqual(["https://api.openai.com/v1/images/generations", "https://files.example.test/i.png"]);
    // The download does not carry the key to the other address.
    expect(headerOf(calls[1], "authorization")).toBeNull();
  });

  it("fails clearly when there is no image, or the download fails", async () => {
    respond(json({ data: [] }));
    expect(errorText((await settle(images().generateImage("x"))).error)).toMatch(/missing data/);
    respond(json({ data: [{ url: "https://files.example.test/i.png" }] }), text("gone", 404));
    expect(errorText((await settle(images().generateImage("x"))).error)).toMatch(/Image download failed: 404/);
  });
});

describe("the local Claude gateway health check", () => {
  it("says running for any answer, and not running when nothing listens", async () => {
    respond(text("ok"));
    await expect(isClaudeGatewayRunning("http://127.0.0.1:3456/")).resolves.toBe(true);
    expect(calls[0].url).toBe("http://127.0.0.1:3456/health");
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    await expect(isClaudeGatewayRunning()).resolves.toBe(false);
  });
});

/* ------------------------------------------------------------------------ */
/* The HTTP calls ipc.ts makes itself                                        */
/* ------------------------------------------------------------------------ */

describe("HTTP calls made by the IPC handlers", () => {
  let db: ReturnType<typeof createDatabase> | null = null;
  const invoke = async (channel: string, ...args: unknown[]) => {
    const handler = mockHandlers.get(channel);
    if (!handler) throw new Error(`no handler for ${channel}`);
    return handler({ sender: {} }, ...args);
  };
  const configure = (config: AppConfig) => saveConfig(config);

  beforeEach(() => {
    mockUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "forge-http-"));
    mockHandlers.clear();
    db = createDatabase();
    registerIpcHandlers(db);
  });
  afterEach(() => {
    db?.close();
    db = null;
    fs.rmSync(mockUserDataDir, { recursive: true, force: true });
  });

  it("lists OpenAI models, and never returns the key in an error", async () => {
    configure({ openaiApiKey: KEYS.openai });
    respond(json({ data: [{ id: "gpt-b" }, { id: "gpt-a" }] }));
    await expect(invoke("openai:list-models")).resolves.toEqual(["gpt-a", "gpt-b"]);
    expect(headerOf(calls[0], "authorization")).toBe(`Bearer ${KEYS.openai}`);
    respond(json({ error: { message: `Incorrect API key provided: ${KEYS.openai}` } }, 401));
    const error = await invoke("openai:list-models").catch((e: Error) => e);
    expect(errorText(error)).toMatch(/401/);
    expect(leaks(errorText(error))).toEqual([]);
  });

  it("refuses to list OpenAI models with no key, sending nothing", async () => {
    configure({});
    await expect(invoke("openai:list-models")).rejects.toThrow(/key/i);
    expect(calls).toEqual([]);
  });

  it("checks Trellis and its token without returning either key", async () => {
    configure({ trellisBaseUrl: "http://127.0.0.1:8000", trellisApiKey: KEYS.trellis, trellisHfToken: KEYS.hf });
    respond(text(`{"message":"token ${KEYS.hf} rejected for bearer ${KEYS.trellis}"}`, 401));
    const auth = await invoke("cad:check-trellis-auth");
    expect(auth).toMatchObject({ ok: false });
    expect(leaks(JSON.stringify(auth))).toEqual([]);
    respond(text(`down; auth was ${KEYS.trellis}`, 503));
    const health = await invoke("cad:check-trellis");
    expect(health).toMatchObject({ ok: false });
    expect(leaks(JSON.stringify(health))).toEqual([]);
  });
});

/* ------------------------------------------------------------------------ */
/* Demo mode                                                                 */
/* ------------------------------------------------------------------------ */

describe("demo mode", () => {
  beforeEach(() => {
    mockUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "forge-http-demo-"));
  });
  afterEach(() => fs.rmSync(mockUserDataDir, { recursive: true, force: true }));

  it("runs a whole analysis with every online service configured, and makes no network call", async () => {
    // Every service someone might have set up, all switched on, then demo mode.
    saveConfig({
      useMockAgents: true,
      llmProvider: "anthropic",
      anthropicApiKey: KEYS.anthropic,
      openaiApiKey: KEYS.openai,
      reviewWithSecondAi: true,
      researchMode: "web",
      searchApiKey: KEYS.search,
      patentBaseUrl: "https://patents.example.test",
      patentApiKey: KEYS.patent,
      simulationEngine: "external",
      simulationBaseUrl: "https://sim.example.test",
      simulationApiKey: KEYS.simulation,
      imageProvider: "openai",
      cadProvider: "trellis-2",
      trellisBaseUrl: "http://127.0.0.1:8000",
      trellisApiKey: KEYS.trellis,
    } as AppConfig);
    const sockets: string[] = [];
    const originalWebSocket = (globalThis as { WebSocket?: unknown }).WebSocket;
    (globalThis as { WebSocket?: unknown }).WebSocket = class {
      constructor(url: string) {
        sockets.push(url);
      }
    };
    try {
      const db = createDatabase();
      const project = createProject(db, "Solar lock");
      const job = createJob(db, project.id, ["parse"]);
      const jobRecord: JobRecord = { ...job, logs: [], stages: {} } as JobRecord;
      const draft: DraftRecord = {
        id: "d1",
        projectId: project.id,
        updatedAt: new Date().toISOString(),
        title: "Solar-powered bike lock",
        summary: "A bike lock that charges from a small solar panel and alerts the owner's phone if tampered with.",
        description: "A bike lock that charges from a small solar panel.",
        constraints: "Under 500 g",
        assumptions: "Owner carries a phone",
        targetUsers: "Urban commuters",
        environment: "Outdoors",
      };
      let parsed: ParsedIdeaInput | null = null;
      let report: unknown = null;
      let finalStatus = "";
      await runAnalysisPipeline.execute({
        jobId: job.id,
        projectId: project.id,
        emitStatus: () => undefined,
        appendJobLog: (entry: JobLogEntry) => {
          jobRecord.logs.push(entry);
          return jobRecord;
        },
        updateJobStage: (stage: string, status: string) => {
          jobRecord.stages[stage] = status;
          return jobRecord;
        },
        completeJob: (status: string) => {
          finalStatus = status;
          return { ...jobRecord, status };
        },
        recordRun: () => undefined,
        loadDraft: () => draft,
        loadParsedIdea: () => parsed,
        persistParsedIdea: (input: ParsedIdeaInput) => (parsed = input),
        saveEvidence: () => undefined,
        saveReport: (payload: unknown) => (report = payload),
        isCancelled: () => false,
      } as unknown as Parameters<typeof runAnalysisPipeline.execute>[0]);
      db.close();
      expect(finalStatus).toBe("completed");
      expect(report).not.toBeNull();
      expect(calls.map((call) => call.url)).toEqual([]);
      expect(sockets).toEqual([]);
    } finally {
      (globalThis as { WebSocket?: unknown }).WebSocket = originalWebSocket;
    }
  }, 120_000);
});
