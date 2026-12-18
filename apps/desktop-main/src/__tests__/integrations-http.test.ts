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

import net from "node:net";
import { spawnSync } from "node:child_process";
import { redactSecrets, requestWithRetry } from "../integrations/http.js";
import { createAnthropicClient, testAnthropicConnection } from "../integrations/anthropic.js";
import { createOpenAIClient, testOpenAIConnection } from "../integrations/openai.js";
import { createLLMClient, resolveLlm, testLLMConnection, type LLMProvider } from "../integrations/llm.js";
import { createPatentSearchClient } from "../integrations/patentSearch.js";
import { checkExternalSimulation, runExternalSimulation } from "../integrations/simulationExternal.js";
import { createLocalImageClient } from "../integrations/local-image.js";
import { isClaudeGatewayRunning } from "../integrations/claude-signin.js";
import { saveConfig, type AppConfig } from "../env.js";
import {
  fetchEuropePmc,
  fetchGithubRepos,
  fetchOpenFda,
  fetchScholarlyPapers,
  fetchSecEdgar,
  fetchUniProtTarget,
  fetchWorldBankIndicator,
} from "../labs/external-data.js";
import { fetchChemblBioactivity, fetchClinicalTrials, fetchDiseaseTargets } from "../labs/biomed.js";
import { LAB_LOOKUP_TIMEOUT_MS } from "../labs/lab-fetch.js";
import { withoutOnlineLookups } from "../labs/offline.js";
import { realLabTools } from "../labs/agent.js";
import { realLabs } from "../labs/explorer.js";
import * as explorerModule from "../labs/explorer.js";
import * as labRunnerModule from "../labs/lab-runner.js";
import * as variationModule from "../labs/variation.js";
import { createAnalysisAgents } from "../analysis-agents.js";
import { runSimulation } from "../simulation-manager.js";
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

/**
 * Every way a key must never show: whole, percent- and form-encoded,
 * JSON-escaped (a slash as \/), each word of 4+ characters of a key with a
 * space in it, and its first 12 characters (an echo of the start of it).
 */
const keyForms = (key: string) => {
  const parts = key.split(/\s+/);
  const words = parts.length > 1 ? parts.filter((word) => word.length >= 4) : [];
  return [
    key,
    encodeURIComponent(key),
    new URLSearchParams({ k: key }).toString().slice(2),
    JSON.stringify(key).slice(1, -1).replace(/\//g, "\\/"),
    ...words,
    ...(key.length >= 12 ? [key.slice(0, 12)] : []),
  ];
};
const formsShown = (key: string, text: string) => keyForms(key).filter((form) => text.includes(form));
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

/**
 * Headers arrive, then the body stops partway, as from a server that stalls.
 * Like real fetch, the body fails only when the request's own signal aborts.
 */
const stallAfterHeaders = (call: Call) => {
  const signal = call.init.signal;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"partial": '));
      const fail = () => controller.error(new DOMException("The operation was aborted.", "AbortError"));
      if (signal?.aborted) fail();
      else signal?.addEventListener("abort", fail, { once: true });
    },
  });
  return new Response(body, { status: 200, headers: { "Content-Type": "application/json" } });
};

/**
 * Well past every retry, backoff and timeout any client here uses: fetch has
 * been called no more times. A client that ended the call on cancel but kept
 * retrying in the background would fail this.
 */
const staysAt = async (count: number) => {
  await jest.advanceTimersByTimeAsync(400_000);
  expect(calls).toHaveLength(count);
  expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(count);
};

const headerOf = (call: Call, name: string) => new Headers(call.init.headers).get(name);

beforeEach(() => {
  calls = [];
  fetchMock = jest.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    // Recorded before refusing, so a test that expects no request sees this one.
    calls.push({ url: String(input), init, at: Date.now() });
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
  /** The reply when the provider stopped at its token limit. */
  cutOff: (text: string) => unknown;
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
    cutOff: (t) => ({ content: [{ type: "text", text: t }], stop_reason: "max_tokens" }),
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
    cutOff: (t) => ({ content: [{ type: "text", text: t }], stop_reason: "max_tokens" }),
    label: /Anthropic/,
  },
  {
    name: "OpenAI",
    provider: "openai",
    apiKey: KEYS.openai,
    url: "https://api.openai.com/v1/chat/completions",
    authHeader: ["authorization", `Bearer ${KEYS.openai}`],
    reply: (t) => ({ choices: [{ message: { content: t }, finish_reason: "stop" }] }),
    cutOff: (t) => ({ choices: [{ message: { content: t }, finish_reason: "length" }] }),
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
    cutOff: (t) => ({ choices: [{ message: { content: t }, finish_reason: "length" }] }),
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

  it("times out a reply whose body stalls after the headers, after its retries", async () => {
    respond(stallAfterHeaders);
    const result = await settle(ask(p, { timeoutMs: 5_000 }), 250, 120_000);
    expect(result.error).toMatchObject({ name: "TimeoutError" });
    expect(errorText(result.error)).toMatch(/timed out after 5000ms/);
    expect(calls).toHaveLength(3);
  });

  it("stops at once when cancelled while the body is arriving, and sends nothing more", async () => {
    respond(stallAfterHeaders);
    const controller = new AbortController();
    const pending = ask(p, { timeoutMs: 60_000 }, controller.signal);
    await jest.advanceTimersByTimeAsync(100);
    controller.abort();
    const result = await settle(pending, 50, 120_000);
    expect(result.error).toMatchObject({ name: "AbortError" });
    expect(result.elapsed).toBeLessThan(200);
    expect(calls).toHaveLength(1);
    await staysAt(1);
  });

  it("refuses a reply the provider cut off at its token limit, rather than returning half of it", async () => {
    respond(json(p.cutOff('{"verdict": "feasible", "risks": ["glare", ')));
    const result = await settle(ask(p), 100);
    expect(result.value).toBeUndefined();
    expect(result.error).toMatchObject({ name: "TruncatedResponseError" });
    expect(errorText(result.error)).toMatch(p.label);
    expect(calls).toHaveLength(1);
  });

  it("retries a 529 (overloaded) after backing off, then answers", async () => {
    respond(json({ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, 529), json(p.reply("Back again.")));
    const result = await settle(ask(p), 100);
    expect(result.error).toBeUndefined();
    expect(result.value).toBe("Back again.");
    expect(calls).toHaveLength(2);
    expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(600);
  });

  it("names the status when 429 lasts through every retry", async () => {
    respond(json({ error: { message: "slow down" } }, 429));
    const result = await settle(ask(p), 250);
    expect(errorText(result.error)).toMatch(/429/);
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
    await staysAt(1);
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
    await staysAt(1);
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
    expect(fetchMock).not.toHaveBeenCalled();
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

describe("OpenAI's fallback to /responses", () => {
  it("refuses a cut-off reply from the second /responses try too (after the first refused a parameter)", async () => {
    respond(
      json({ choices: [{ message: { content: "" }, finish_reason: "stop" }] }),
      json({ error: { message: "Unsupported parameter: 'max_output_tokens' is not supported with this model.", code: "unsupported_parameter" } }, 400),
      json({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output_text: '{"verdict": "feas', output: [{ type: "message", content: [{ type: "output_text", text: '{"verdict": "feas' }] }] })
    );
    const result = await settle(createOpenAIClient({ apiKey: KEYS.openai }).chat([{ role: "user", content: "hi" }]), 100);
    expect(calls.map((call) => new URL(call.url).pathname)).toEqual(["/v1/chat/completions", "/v1/responses", "/v1/responses"]);
    expect(result.value).toBeUndefined();
    expect(result.error).toMatchObject({ name: "TruncatedResponseError" });
  });

  it("refuses a /responses reply cut off at its token limit, rather than returning half of it", async () => {
    // The chat reply has no text, so the client asks /responses, which stops at its limit.
    respond(
      json({ choices: [{ message: { content: "" }, finish_reason: "stop" }] }),
      json({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output_text: '{"verdict": "feas', output: [{ type: "message", content: [{ type: "output_text", text: '{"verdict": "feas' }] }] })
    );
    const result = await settle(createOpenAIClient({ apiKey: KEYS.openai }).chat([{ role: "user", content: "hi" }]), 100);
    expect(calls.map((call) => new URL(call.url).pathname)).toEqual(["/v1/chat/completions", "/v1/responses"]);
    expect(result.value).toBeUndefined();
    expect(result.error).toMatchObject({ name: "TruncatedResponseError" });
  });
});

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

  describe("the OpenAI connection test, when the service fails", () => {
    beforeEach(() => jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }));

    it("retries a 5xx once, then fails naming the status, without the key", async () => {
      respond(text(`upstream error for ${KEYS.openai}`, 502));
      const result = await settle(testOpenAIConnection({ apiKey: KEYS.openai }), 100);
      expect(errorText(result.error)).toMatch(/OpenAI connectivity check failed: 502/);
      expect(leaks(errorText(result.error))).toEqual([]);
      expect(calls).toHaveLength(2);
      expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(600);
    });

    it("times out a service that never answers, after its one retry", async () => {
      respond(hang);
      const result = await settle(testOpenAIConnection({ apiKey: KEYS.openai, timeoutMs: 2_000 }), 100);
      expect(result.error).toMatchObject({ name: "TimeoutError" });
      expect(errorText(result.error)).toMatch(/timed out after 2000ms/);
      expect(calls).toHaveLength(2);
      expect(result.elapsed).toBeGreaterThanOrEqual(4_000 + 600);
    });
  });

  describe("the Anthropic connection test, when the service fails", () => {
    beforeEach(() => jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }));

    it("retries a 5xx once, then fails naming the status, without the key", async () => {
      respond(text(`upstream error for ${KEYS.anthropic}`, 503));
      const result = await settle(testAnthropicConnection({ apiKey: KEYS.anthropic }), 100);
      expect(errorText(result.error)).toMatch(/Anthropic connectivity check failed: 503/);
      expect(leaks(errorText(result.error))).toEqual([]);
      expect(calls).toHaveLength(2);
      expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(600);
    });

    it("times out a service that never answers, after its one retry", async () => {
      respond(hang);
      const result = await settle(testAnthropicConnection({ apiKey: KEYS.anthropic, timeoutMs: 2_000 }), 100);
      expect(result.error).toMatchObject({ name: "TimeoutError" });
      expect(errorText(result.error)).toMatch(/timed out after 2000ms/);
      expect(calls).toHaveLength(2);
      expect(result.elapsed).toBeGreaterThanOrEqual(4_000 + 600);
    });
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

  it("reads each result's link, wherever the service puts it", async () => {
    respond(json({ results: [
      { patent: { publication_number: "US123", title: "Solar lock", abstract: "A lock.", patent_url: "https://patents.example.test/US123" }, score: 0.9 },
      { id: "EP9", title: "Bike lock", snippet: "Another.", url: "https://patents.example.test/EP9" },
      { id: "WO7", title: "No link", snippet: "None." },
    ] }));
    const result = await settle(client().search("solar bike lock"));
    expect(result.value).toEqual([
      { id: "US123", title: "Solar lock", snippet: "A lock.", url: "https://patents.example.test/US123", score: 0.9 },
      { id: "EP9", title: "Bike lock", snippet: "Another.", url: "https://patents.example.test/EP9", score: undefined },
      { id: "WO7", title: "No link", snippet: "None.", score: undefined },
    ].map((hit) => expect.objectContaining(Object.fromEntries(Object.entries(hit).filter(([, v]) => v !== undefined)))));
    expect((result.value as Array<{ url?: string }>)[2].url).toBeUndefined();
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

  it.each([
    ["an empty body", ""],
    ["cut-off JSON", '{"results": [{"patent": {"tit'],
  ])("names the service when the reply is %s", async (_label, body) => {
    respond(text(body, 200, { "Content-Type": "application/json" }));
    const result = await settle(client().search("x"));
    expect(result.value).toBeUndefined();
    expect(errorText(result.error)).toMatch(/Patent search sent a reply that could not be read: (it was empty|it is not valid JSON)/);
  });

  it("times out a reply whose body stalls after the headers, and stops when cancelled during it", async () => {
    respond(stallAfterHeaders);
    let result = await settle(client().search("x"), 500, 300_000);
    expect(result.error).toMatchObject({ name: "TimeoutError" });
    expect(calls).toHaveLength(3); // after its retries
    calls = [];
    const controller = new AbortController();
    const pending = client().search("x", { signal: controller.signal });
    await jest.advanceTimersByTimeAsync(100);
    controller.abort();
    result = await settle(pending, 50, 300_000);
    expect(result.error).toMatchObject({ name: "AbortError" });
    expect(result.elapsed).toBeLessThan(200);
    expect(calls).toHaveLength(1);
    await staysAt(1);
  });

  it("names the status when 429 lasts through every retry, without the key", async () => {
    respond(json({ error: `rate limited for key ${KEYS.patent}` }, 429));
    const result = await settle(client().search("x"), 250);
    expect(errorText(result.error)).toMatch(/Patent search error: 429/);
    expect(leaks(errorText(result.error))).toEqual([]);
    expect(calls).toHaveLength(3);
  });

  it("with research off, finds nothing and sends nothing", async () => {
    const off = createPatentSearchClient({ apiKey: KEYS.patent, baseUrl: "https://patents.example.test/v1/", researchMode: "off" });
    const result = await settle(off.search("solar bike lock"));
    expect(result.error).toBeUndefined();
    expect(result.value).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stops at once when cancelled while waiting to retry, and sends nothing more", async () => {
    respond(text("busy", 503));
    const controller = new AbortController();
    const pending = client().search("x", { signal: controller.signal });
    await jest.advanceTimersByTimeAsync(50); // the 503 is in; the 600 ms backoff has begun
    controller.abort();
    const result = await settle(pending, 10);
    expect(result.error).toMatchObject({ name: "AbortError" });
    expect(result.elapsed).toBeLessThan(100);
    expect(calls).toHaveLength(1);
    await staysAt(1);
  });

  it("times out, and stops when cancelled", async () => {
    respond(hang);
    let result = await settle(client().search("x"), 500);
    expect(result.error).toMatchObject({ name: "TimeoutError" });
    expect(calls).toHaveLength(3); // after its retries
    calls = [];
    const controller = new AbortController();
    const pending = client().search("x", { signal: controller.signal });
    await jest.advanceTimersByTimeAsync(100);
    controller.abort();
    result = await settle(pending, 10);
    expect(result.error).toMatchObject({ name: "AbortError" });
    expect(result.elapsed).toBeLessThan(100);
    expect(calls).toHaveLength(1);
    await staysAt(1);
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

  it("reads the engine's attempts and its recommended path", async () => {
    respond(json({ simulation: {
      summary: "Works",
      confidence: 70,
      recommendedPath: "Prototype the latch first",
      attempts: [
        { label: "A1", hypothesis: "Solar keeps it charged", approach: "Bench test", viability: 72.4, blockers: ["Shade", 3], nextSteps: ["Field test"] },
        { viability: 40 },
        "not an attempt",
      ],
    } }));
    const result = await settle(runExternalSimulation({ idea }, config));
    expect(result.value).toMatchObject({
      recommendedPath: "Prototype the latch first",
      attempts: [
        { label: "A1", hypothesis: "Solar keeps it charged", approach: "Bench test", viability: 72.4, blockers: ["Shade"], nextSteps: ["Field test"] },
        { label: "Attempt", hypothesis: "", approach: "", viability: 40, blockers: [], nextSteps: [] },
      ],
    });
    expect((result.value as { attempts: unknown[] }).attempts).toHaveLength(2);
  });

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

  it("stops at once when cancelled before the reply arrives, and sends nothing more", async () => {
    respond(hang);
    const controller = new AbortController();
    const pending = runExternalSimulation({ idea }, { ...config, timeoutMs: 60_000, signal: controller.signal });
    await jest.advanceTimersByTimeAsync(100);
    expect(calls).toHaveLength(1);
    controller.abort();
    const result = await settle(pending, 50, 120_000);
    expect(result.error).toMatchObject({ name: "AbortError" });
    expect(result.elapsed).toBeLessThan(200);
    // Well past every backoff and timeout: still only the one request.
    await jest.advanceTimersByTimeAsync(180_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await staysAt(1);
  });

  it("retries 429, and names the status when it lasts through every retry", async () => {
    respond(json({}, 429), json({ simulation: { summary: "Works", confidence: 50 } }));
    let result = await settle(runExternalSimulation({ idea }, config));
    expect(result.value).toMatchObject({ summary: "Works", confidence: 50 });
    expect(calls).toHaveLength(2);
    calls = [];
    respond(json({ detail: "rate limited" }, 429));
    result = await settle(runExternalSimulation({ idea }, config));
    expect(errorText(result.error)).toMatch(/External simulation error: 429/);
    expect(calls).toHaveLength(3);
  });

  it.each([
    ["an empty body", ""],
    ["cut-off JSON", '{"simulation": {"summary": "Wo'],
  ])("names the service when the reply is %s", async (_label, body) => {
    respond(text(body, 200, { "Content-Type": "application/json" }));
    const result = await settle(runExternalSimulation({ idea }, config));
    expect(result.value).toBeUndefined();
    expect(errorText(result.error)).toMatch(/External simulation sent a reply that could not be read: (it was empty|it is not valid JSON)/);
  });

  it("times out a reply whose body stalls after the headers, and stops when cancelled during it", async () => {
    respond(stallAfterHeaders);
    let result = await settle(runExternalSimulation({ idea }, config), 100, 120_000);
    expect(result.error).toMatchObject({ name: "TimeoutError" });
    expect(calls).toHaveLength(3); // after its retries
    calls = [];
    const controller = new AbortController();
    const pending = runExternalSimulation({ idea }, { ...config, timeoutMs: 60_000, signal: controller.signal });
    await jest.advanceTimersByTimeAsync(100);
    controller.abort();
    result = await settle(pending, 50, 120_000);
    expect(result.error).toMatchObject({ name: "AbortError" });
    expect(result.elapsed).toBeLessThan(200);
    expect(calls).toHaveLength(1);
    await staysAt(1);
  });

  it("stops at once when cancelled while waiting to retry, and sends nothing more", async () => {
    respond(text("busy", 503));
    const controller = new AbortController();
    const pending = runExternalSimulation({ idea }, { ...config, signal: controller.signal });
    await jest.advanceTimersByTimeAsync(50); // the 503 is in; the 600 ms backoff has begun
    controller.abort();
    const result = await settle(pending, 10);
    expect(result.error).toMatchObject({ name: "AbortError" });
    expect(result.elapsed).toBeLessThan(100);
    expect(calls).toHaveLength(1);
    await staysAt(1);
  });

  it("times out and stops when cancelled", async () => {
    respond(hang);
    let result = await settle(runExternalSimulation({ idea }, config), 100);
    expect(result.error).toMatchObject({ name: "TimeoutError" });
    expect(calls).toHaveLength(3); // after its retries
    calls = [];
    const controller = new AbortController();
    const pending = runExternalSimulation({ idea }, { ...config, signal: controller.signal });
    await jest.advanceTimersByTimeAsync(100);
    controller.abort();
    result = await settle(pending, 10);
    expect(result.error).toMatchObject({ name: "AbortError" });
    expect(result.elapsed).toBeLessThan(100);
    expect(calls).toHaveLength(1);
    await staysAt(1);
  });

  it("unknown host: fails as a network error after its retries, with no key in it", async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      calls.push({ url: String(input), init, at: Date.now() });
      throw new TypeError("fetch failed: getaddrinfo ENOTFOUND sim.example.test");
    });
    const result = await settle(runExternalSimulation({ idea }, config), 100);
    expect(result.error).toMatchObject({ name: "NetworkError" });
    expect(errorText(result.error)).toMatch(/Network error: fetch failed: getaddrinfo ENOTFOUND/);
    expect(leaks(errorText(result.error))).toEqual([]);
    expect(calls).toHaveLength(3);
  });

  it("the health check gives up on an engine that never answers, after its time limit, with no key in the error", async () => {
    respond(hang);
    const result = await settle(checkExternalSimulation(config), 50);
    expect(result.error).toMatchObject({ name: "TimeoutError" });
    expect(errorText(result.error)).toMatch(/timed out after 2000ms/);
    expect(result.elapsed).toBeGreaterThanOrEqual(2_000);
    expect(result.elapsed).toBeLessThan(2_500);
    expect(leaks(errorText(result.error))).toEqual([]);
    expect(calls).toHaveLength(1); // the health check does not retry
  });

  describe("its progress connection (whose address carries the key)", () => {
    type Socket = { url: string; closed: boolean; errorOnClose?: boolean; deliver?: (data: string) => void };
    let sockets: Socket[] = [];
    let original: unknown;
    const events: string[] = [];
    beforeEach(() => {
      sockets = [];
      events.length = 0;
      original = (globalThis as { WebSocket?: unknown }).WebSocket;
      (globalThis as { WebSocket?: unknown }).WebSocket = class {
        record: Socket;
        onmessage: unknown = null;
        onerror: (() => void) | null = null;
        constructor(url: string) {
          this.record = { url, closed: false, deliver: (data: string) => (this.onmessage as ((event: { data: unknown }) => void) | null)?.({ data }) };
          sockets.push(this.record);
        }
        close() {
          this.record.closed = true;
          // A real socket closed while still connecting reports an error, later.
          if (this.record.errorOnClose) setTimeout(() => this.onerror?.(), 0);
        }
      };
    });
    afterEach(() => {
      (globalThis as { WebSocket?: unknown }).WebSocket = original;
    });
    const run = () =>
      settle(runExternalSimulation({ idea }, { ...config, onEvent: (message: string) => events.push(message) }), 100, 120_000);

    it.each([
      ["a 401", () => respond(json({ detail: "bad token" }, 401))],
      ["a 500 through every retry", () => respond(text("boom", 500))],
      ["a reply that is not JSON", () => respond(text("<html/>"))],
      ["an engine that never answers", () => respond(hang)],
      ["an unknown host", () =>
        fetchMock.mockImplementation(async (input: RequestInfo | URL, init: RequestInit = {}) => {
          calls.push({ url: String(input), init, at: Date.now() });
          throw new TypeError("fetch failed: getaddrinfo ENOTFOUND sim.example.test");
        })],
    ])("is closed when the run fails on %s, and the key is in no error, event or log", async (_label, arrange) => {
      arrange();
      const result = await run();
      expect(result.error).toBeDefined();
      expect(sockets).toHaveLength(1);
      expect(sockets[0].url).toContain("apiKey="); // the address does carry it
      expect(sockets[0].closed).toBe(true);
      expect(leaks(errorText(result.error))).toEqual([]);
      expect(events.flatMap(leaks)).toEqual([]);
    });

    it.each([
      ["the key as it is", KEYS.simulation],
      ["a key with characters the address encodes", "sim key+with/odd=chars&more-0123456789"],
      ["a key with one long word and a short tail", "sim-Ab3dEf6hIj9kLm2nOp5qRs8t Tv6wXyZ"],
      // "/" is percent-encoded either way, but "~" only by form-encoding: the two addresses differ.
      ["a key written differently by percent- and form-encoding", "k/e~y-0123456789abcdef"],
    ])("the engine's own messages reach the log with its key masked, when it echoes %s", async (_label, apiKey) => {
      respond(() => {
        const socket = sockets[0];
        socket.deliver!(`client connected: ${socket.url}`);
        socket.deliver!(`authorised with key ${apiKey}`);
        // The address as some servers write it back: percent-encoded, or decoded.
        socket.deliver!(`client connected: /stream?apiKey=${encodeURIComponent(apiKey)}`);
        socket.deliver!(`client connected: /stream?apiKey=${apiKey}`);
        socket.deliver!(`token words: ${apiKey.split(/\s+/).join(" | ")}`);
        return json({ simulation: { summary: "Works", confidence: 70 } });
      });
      const result = await settle(
        runExternalSimulation({ idea }, { ...config, apiKey, onEvent: (message: string) => events.push(message) }),
        100
      );
      expect(result.value).toMatchObject({ summary: "Works" });
      expect(events.some((event) => event.startsWith("client connected:"))).toBe(true); // they did arrive
      expect(events.some((event) => event.startsWith("authorised with key"))).toBe(true);
      const shown = [apiKey, encodeURIComponent(apiKey), new URLSearchParams({ k: apiKey }).toString().slice(2)]
        .concat(apiKey.split(/\s+/).filter((part) => part.length >= 8))
        .filter((form) => events.some((event) => event.includes(form)));
      expect(shown).toEqual([]);
      expect(formsShown(apiKey, events.join("\n"))).toEqual([]);
    });

    it("is closed when the run is cancelled", async () => {
      respond(hang);
      const controller = new AbortController();
      const pending = runExternalSimulation({ idea }, { ...config, signal: controller.signal, onEvent: (message: string) => events.push(message) });
      await jest.advanceTimersByTimeAsync(100);
      expect(sockets[0].closed).toBe(false); // open while the run is going
      controller.abort();
      const result = await settle(pending, 10);
      expect(result.error).toMatchObject({ name: "AbortError" });
      expect(sockets[0].closed).toBe(true);
    });

    it("a closing socket's late error is not reported as a stream error once the run is over", async () => {
      const OriginalSocket = (globalThis as unknown as { WebSocket: unknown }).WebSocket;
      (globalThis as { WebSocket?: unknown }).WebSocket = class extends (OriginalSocket as never as new (url: string) => { record: Socket }) {
        constructor(url: string) {
          super(url);
          this.record.errorOnClose = true;
        }
      };
      respond(json({ detail: "bad token" }, 401));
      const result = await run();
      expect(result.error).toBeDefined();
      await jest.advanceTimersByTimeAsync(1_000); // let the late error arrive
      expect(sockets[0].closed).toBe(true);
      expect(events).not.toContain("External stream error.");
    });

    it("is closed when the run succeeds", async () => {
      respond(json({ simulation: { summary: "Works", confidence: 70 } }));
      const result = await run();
      expect(result.value).toMatchObject({ summary: "Works" });
      expect(sockets[0].closed).toBe(true);
    });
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

  it("fails on 401 at once and on 429 and 5xx after its retries, never showing the key", async () => {
    respond(json({ error: { message: `Incorrect API key provided: ${KEYS.openai}` } }, 401));
    let result = await settle(images().generateImage("x"));
    expect(errorText(result.error)).toMatch(/OpenAI error: 401/);
    expect(leaks(errorText(result.error))).toEqual([]);
    expect(calls).toHaveLength(1);
    for (const status of [429, 503]) {
      calls = [];
      respond(text("busy", status));
      result = await settle(images().generateImage("x"), 250);
      expect(errorText(result.error)).toMatch(new RegExp(String(status)));
      expect(calls).toHaveLength(2); // imageRetries defaults to 1
    }
  });

  it("names the service when the image reply is not JSON", async () => {
    respond(text("<html>bad gateway</html>"));
    const result = await settle(images().generateImage("x"));
    expect(errorText(result.error)).toMatch(/OpenAI/);
    expect(errorText(result.error)).toMatch(/not valid JSON|could not be read/i);
  });

  it.each([
    ["never answers", hang],
    ["stalls after the headers", stallAfterHeaders],
  ])("times out a download that %s", async (_label, stall) => {
    const client = createOpenAIClient({ apiKey: KEYS.openai, imageTimeoutMs: 2_000 });
    respond(json({ data: [{ url: "https://files.example.test/i.png" }] }), stall);
    const result = await settle(client.generateImage("x"), 100, 120_000);
    expect(result.error).toMatchObject({ name: "TimeoutError" });
    expect(errorText(result.error)).toMatch(/timed out after 2000ms/);
    // The download, too, does not carry the key.
    expect(calls.slice(1).every((call) => headerOf(call, "authorization") === null)).toBe(true);
  });

  it.each([
    ["the image request", [hang]],
    ["the download", [json({ data: [{ url: "https://files.example.test/i.png" }] }), hang]],
    ["the download's body", [json({ data: [{ url: "https://files.example.test/i.png" }] }), stallAfterHeaders]],
  ] as const)("stops at once when cancelled during %s", async (_label, responders) => {
    respond(...(responders as unknown as Parameters<typeof respond>));
    const controller = new AbortController();
    const pending = images().generateImage("x", { signal: controller.signal });
    await jest.advanceTimersByTimeAsync(100);
    controller.abort();
    const result = await settle(pending, 50, 120_000);
    expect(result.error).toMatchObject({ name: "AbortError" });
    expect(result.elapsed).toBeLessThan(200);
    expect(calls).toHaveLength(responders.length); // the request, and the download if it got that far
    await staysAt(responders.length);
  });

  it.each([
    ["an empty body", ""],
    ["cut-off JSON", '{"data": [{"b64_js'],
  ])("names the service when the image reply is %s", async (_label, body) => {
    respond(text(body, 200, { "Content-Type": "application/json" }));
    const result = await settle(images().generateImage("x"));
    expect(result.value).toBeUndefined();
    expect(errorText(result.error)).toMatch(/OpenAI sent a reply that could not be read: (it was empty|it is not valid JSON)/);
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

  describe("the Boltz-2 weight download, whose warm-up sends a test protein to the public MSA server", () => {
    let download: jest.SpyInstance;
    let progress: Array<{ phase?: string; message?: string }>;
    const invokeWithProgress = () => {
      progress = [];
      const handler = mockHandlers.get("gpu:download-weights")!;
      return handler({ sender: { isDestroyed: () => false, send: (_channel: string, value: { phase?: string; message?: string }) => progress.push(value) } });
    };
    beforeEach(() => {
      download = jest.spyOn(labRunnerModule, "boltz2DownloadWeights").mockResolvedValue({ ok: true, present: true });
    });
    afterEach(() => download.mockRestore());

    it("with research off, does not run the warm-up, and says why", async () => {
      configure({ researchMode: "off" } as AppConfig);
      const result = (await invokeWithProgress()) as { ok: boolean; skipped?: boolean; message?: string };
      expect(download).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(result).toMatchObject({ ok: false, skipped: true });
      expect(result.message).toMatch(/research is off/i);
      expect(result.message).toMatch(/MSA server/);
      expect(progress.at(-1)?.message).toBe(result.message); // the status line says so too
    });

    it("with research on, runs it", async () => {
      configure({ researchMode: "basic" } as AppConfig);
      const result = await invokeWithProgress();
      expect(download).toHaveBeenCalledTimes(1);
      expect(result).toMatchObject({ ok: true });
    });

    it("after a skip, a later download still runs once research is on (the skip leaves nothing marked as running)", async () => {
      configure({ researchMode: "off" } as AppConfig);
      await expect(invokeWithProgress()).resolves.toMatchObject({ skipped: true });
      await expect(invokeWithProgress()).resolves.toMatchObject({ skipped: true }); // twice, same handler
      configure({ researchMode: "basic" } as AppConfig);
      await expect(invokeWithProgress()).resolves.toMatchObject({ ok: true });
      expect(download).toHaveBeenCalledTimes(1);
    });

    describe("how Settings shows the result", () => {
      // The renderer's own logic, run here: transpiled from its source, as it ships.
      const load = () => {
        const file = path.resolve(__dirname, "../../../desktop-renderer/src/features/settings/weights-outcome.ts");
        const ts = require("typescript") as typeof import("typescript");
        const js = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
        const module = { exports: {} as Record<string, unknown> };
        new Function("module", "exports", js)(module, module.exports);
        return module.exports.weightsOutcome as (result: unknown) => { error: string | null; notice: string | null };
      };

      it("a skipped download is a neutral notice with the reason, not an error", () => {
        const weightsOutcome = load();
        expect(weightsOutcome({ ok: false, skipped: true, message: "Research is off in Settings, so …" })).toEqual({ error: null, notice: "Research is off in Settings, so …" });
        expect(weightsOutcome({ ok: false, message: "Only 3 GB free" })).toEqual({ error: "Only 3 GB free", notice: null });
        expect(weightsOutcome({ ok: true })).toEqual({ error: null, notice: null });
      });

      it("Settings uses it, and shows the notice without the error colour", () => {
        const settings = fs.readFileSync(path.resolve(__dirname, "../../../desktop-renderer/src/features/settings/Settings.tsx"), "utf8");
        expect(settings).toMatch(/weightsOutcome\(result\)/);
        const noticeLine = settings.split("\n").find((line) => /\{notice &&/.test(line));
        expect(noticeLine).toBeDefined();
        expect(noticeLine).not.toMatch(/color-bad/);
      });
    });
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
    expect(fetchMock).not.toHaveBeenCalled();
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
      expect(fetchMock).not.toHaveBeenCalled();
      expect(sockets).toEqual([]);
    } finally {
      (globalThis as { WebSocket?: unknown }).WebSocket = originalWebSocket;
    }
  }, 120_000);
});

/* ------------------------------------------------------------------------ */
/* No test can reach the live network                                        */
/* ------------------------------------------------------------------------ */

describe("the network guard every test runs under (setup/no-network.ts)", () => {
  // 192.0.2.1 is TEST-NET-1, reserved for documentation: nothing answers there,
  // so even without the guard these checks reach no real service.
  const OUTSIDE = "192.0.2.1";

  it("refuses fetch to any address that is not this computer, before anything is sent", async () => {
    fetchMock.mockRestore(); // the guarded fetch underneath every test's mock
    const error = await fetch(`http://${OUTSIDE}/`, { signal: AbortSignal.timeout(3000) }).catch((e: Error) => e);
    expect(String((error as Error).message)).toMatch(/network access is blocked in tests/i);
    // This computer is still reachable: a refused connection, not the guard.
    const local = await fetch("http://127.0.0.1:9/", { signal: AbortSignal.timeout(3000) }).catch((e: Error) => e);
    expect(String((local as Error).message)).not.toMatch(/blocked in tests/i);
  });

  it("refuses a raw socket to any address that is not this computer", async () => {
    const error = await new Promise<Error | null>((resolve) => {
      const socket = net.connect({ host: OUTSIDE, port: 80 });
      const timer = setTimeout(() => {
        socket.destroy();
        resolve(null);
      }, 3000);
      socket.on("error", (e) => {
        clearTimeout(timer);
        resolve(e);
      });
      socket.on("connect", () => {
        clearTimeout(timer);
        socket.destroy();
        resolve(null);
      });
    });
    expect(error?.message ?? "no error: the socket was not refused").toMatch(/network access is blocked in tests/i);
  });

  it("the weight warm-up script itself refuses the MSA server when told research is off", () => {
    const runner = path.resolve(__dirname, "../../../../tools/lab-runner");
    const script = [
      "import sys, json, shutil, collections",
      `sys.path.insert(0, ${JSON.stringify(runner)})`,
      "import boltz2",
      "asked = []",
      "boltz2.boltz_available = lambda: True",
      "boltz2.weights_status = lambda: {'present': False}",
      "shutil.disk_usage = lambda p: collections.namedtuple('u', 'total used free')(0, 0, 100 * 1024**3)",
      "boltz2.run_boltz2 = lambda args: asked.append(args) or {}",
      "off = boltz2.download_weights({'offline': True})",
      "on = boltz2.download_weights({})",
      "print(json.dumps({'off': off, 'on': on, 'asked': asked}))",
    ].join("\n");
    const run = spawnSync("python3", ["-I", "-c", script], { encoding: "utf8", timeout: 20_000 });
    expect(run.stderr).toBe("");
    const out = JSON.parse(run.stdout) as { off: Record<string, unknown>; on: Record<string, unknown>; asked: Array<Record<string, unknown>> };
    expect(out.off).toMatchObject({ skipped: true });
    expect(String(out.off.message)).toMatch(/research is off/i);
    expect(out.asked).toHaveLength(1); // only the research-on call ran a prediction
    expect(out.asked[0]).toMatchObject({ allow_msa_server: true });
  });

  it("sends Python's web requests to a proxy that does not exist, so a lab script cannot go online either", () => {
    const started = Date.now();
    const run = spawnSync(
      "python3",
      ["-c", `import urllib.request\ntry:\n  urllib.request.urlopen("http://${OUTSIDE}/", timeout=3)\nexcept Exception as e:\n  print(repr(e))`],
      { encoding: "utf8", env: process.env, timeout: 10_000 }
    );
    expect(run.stdout).toMatch(/Connection refused|Errno 111|ConnectionRefused/);
    expect(Date.now() - started).toBeLessThan(2500); // refused at once, not timed out
    expect(process.env.NO_PROXY).toMatch(/127\.0\.0\.1/);
  });
});

/* ------------------------------------------------------------------------ */
/* The public databases the labs read (labs/external-data.ts, labs/biomed.ts) */
/* ------------------------------------------------------------------------ */

/** Answers by address, so lookups that make several requests get the right reply to each. */
const byUrl = (routes: Array<[RegExp, (call: Call) => Response]>) => (call: Call) => {
  const route = routes.find(([pattern]) => pattern.test(call.url));
  if (!route) throw new Error(`no route for ${call.url}`);
  return route[1](call);
};

const ARXIV = `<feed><entry><id>http://arxiv.org/abs/2401.00001</id><published>2024-01-02</published><title>Solar
  locks</title><author><name>A. Author</name></author></entry></feed>`;

type LabCase = {
  name: string;
  host: RegExp;
  call: (signal?: AbortSignal) => Promise<unknown>;
  ok: Array<[RegExp, (call: Call) => Response]>;
  expected: unknown;
  nothing: null | [];
};

const LAB_CASES: LabCase[] = [
  {
    name: "UniProt",
    host: /rest\.uniprot\.org/,
    call: (signal) => fetchUniProtTarget("insulin", { signal }),
    ok: [[/uniprot/, () => json({ results: [{ primaryAccession: "P01308", uniProtkbId: "INS_HUMAN", proteinDescription: { recommendedName: { fullName: { value: "Insulin" } } }, genes: [{ geneName: { value: "INS" } }], organism: { scientificName: "Homo sapiens" }, sequence: { length: 110 } }] })]],
    expected: { accession: "P01308", id: "INS_HUMAN", name: "Insulin", geneSymbol: "INS", organism: "Homo sapiens", length: 110, url: "https://www.uniprot.org/uniprotkb/P01308" },
    nothing: null,
  },
  {
    name: "openFDA",
    host: /api\.fda\.gov/,
    call: (signal) => fetchOpenFda("Ibuprofen", { signal }),
    ok: [
      [/label\.json/, () => json({ results: [{ openfda: { brand_name: ["Advil"], generic_name: ["IBUPROFEN"] }, indications_and_usage: ["Pain  relief"] }] })],
      [/count=/, () => json({ results: [{ term: "NAUSEA", count: 120 }] })],
      [/event\.json/, () => json({ meta: { results: { total: 5000 } } })],
    ],
    expected: { label: { brandName: "Advil", genericName: "IBUPROFEN", indications: "Pain relief" }, adverse: { totalReports: 5000, topReactions: [{ term: "NAUSEA", count: 120 }] } },
    nothing: null,
  },
  {
    name: "CrossRef and arXiv",
    host: /crossref|arxiv/,
    call: (signal) => fetchScholarlyPapers("solar lock", { signal, limit: 2 }),
    ok: [
      [/crossref/, () => json({ message: { items: [{ DOI: "10.1/x", title: ["A lock"], author: [{ given: "Ann", family: "Lee" }], issued: { "date-parts": [[2021]] }, "is-referenced-by-count": 4 }] } })],
      [/arxiv/, () => text(ARXIV)],
    ],
    expected: [
      { title: "A lock", authors: ["Ann Lee"], year: 2021, doi: "10.1/x", url: "https://doi.org/10.1/x", citationCount: 4, source: "crossref" },
      { title: "Solar locks", authors: ["A. Author"], year: 2024, url: "http://arxiv.org/abs/2401.00001", source: "arxiv" },
    ],
    nothing: [],
  },
  {
    name: "World Bank",
    host: /api\.worldbank\.org/,
    call: (signal) => fetchWorldBankIndicator("gbr", "SP.POP.TOTL", { signal }),
    ok: [[/worldbank/, () => json([{ page: 1 }, [{ country: { value: "United Kingdom" }, indicator: { value: "Population, total" }, date: "2023", value: 68350000 }]])]],
    expected: { country: "United Kingdom", indicatorId: "SP.POP.TOTL", indicatorName: "Population, total", year: 2023, value: 68350000 },
    nothing: null,
  },
  {
    name: "SEC EDGAR",
    host: /efts\.sec\.gov/,
    call: (signal) => fetchSecEdgar("solar lock", { signal }),
    ok: [[/sec\.gov/, () => json({ hits: { total: { value: 12 }, hits: [{ _id: "0001-23:a.htm", _source: { display_names: ["Acme Corp"], ciks: ["0001"], file_date: "2024-01-01", root_forms: ["10-K"] } }] } })]],
    expected: { totalMatches: 12, hits: [{ companyName: "Acme Corp", cik: "0001", form: "10-K", fileDate: "2024-01-01" }] },
    nothing: null,
  },
  {
    name: "GitHub",
    host: /api\.github\.com/,
    call: (signal) => fetchGithubRepos("solar lock", { signal }),
    ok: [[/github/, () => json({ total_count: 3, items: [{ full_name: "a/lock", description: "d", stargazers_count: 10, language: "C", html_url: "https://github.com/a/lock" }] })]],
    expected: { total: 3, repos: [{ fullName: "a/lock", description: "d", stars: 10, language: "C", url: "https://github.com/a/lock" }] },
    nothing: null,
  },
  {
    name: "Europe PMC",
    host: /ebi\.ac\.uk\/europepmc/,
    call: (signal) => fetchEuropePmc("insulin", { signal }),
    ok: [[/europepmc/, () => json({ hitCount: 1, resultList: { result: [{ title: "T", pubType: "article", authorString: "A B", pubYear: "2020", journalTitle: "J", doi: "10.1/y" }] } })]],
    expected: { total: 1, hits: [{ title: "T", type: "article", author: "A B", year: 2020, venue: "J", url: "https://doi.org/10.1/y" }] },
    nothing: null,
  },
  {
    name: "ChEMBL",
    host: /chembl/,
    call: (signal) => fetchChemblBioactivity("aspirin", { signal }),
    ok: [
      [/molecule\/search/, () => json({ molecules: [{ molecule_chembl_id: "CHEMBL25", pref_name: "ASPIRIN" }] })],
      [/activity\.json/, () => json({ activities: [{ target_pref_name: "COX-1", standard_type: "IC50", standard_value: "1.5", standard_units: "uM", activity_id: 7 }] })],
    ],
    expected: { chemblId: "CHEMBL25", compoundName: "ASPIRIN", activityCount: 1, topTargets: [{ target: "COX-1", measurement: "IC50", value: 1.5, units: "uM", chemblActivityId: "7" }] },
    nothing: null,
  },
  {
    name: "ClinicalTrials.gov",
    host: /clinicaltrials\.gov/,
    call: (signal) => fetchClinicalTrials(["aspirin", "stroke"], { signal }),
    ok: [[/clinicaltrials/, () => json({ totalCount: 1, studies: [{ protocolSection: { identificationModule: { nctId: "NCT1", briefTitle: "Trial" }, statusModule: { overallStatus: "NOT_YET_RECRUITING" }, designModule: { phases: ["PHASE2"] }, conditionsModule: { conditions: ["Stroke"] } } }] })]],
    expected: { totalCount: 1, trials: [{ nctId: "NCT1", title: "Trial", phase: "PHASE2", status: "NOT YET RECRUITING", conditions: ["Stroke"] }] },
    nothing: null,
  },
  {
    name: "Open Targets",
    host: /opentargets/,
    call: (signal) => fetchDiseaseTargets("asthma", { signal }),
    ok: [
      [/opentargets/, (call) =>
        /search\(/.test(String(call.init.body))
          ? json({ data: { search: { hits: [{ id: "EFO_1", name: "asthma" }] } } })
          : json({ data: { disease: { name: "asthma", associatedTargets: { count: 40, rows: [{ target: { approvedSymbol: "IL13", approvedName: "interleukin 13" }, score: 0.812 }] } } } })],
    ],
    expected: { efoId: "EFO_1", name: "asthma", targetCount: 40, topTargets: [{ symbol: "IL13", name: "interleukin 13", score: 0.81 }] },
    nothing: null,
  },
];

describe("openFDA when only the count of reports fails", () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }));

  it.each([429, 500, 503])("reports the adverse-event lookup as failed on %i, not as zero reports", async (status) => {
    respond(byUrl([
      [/label\.json/, () => json({ results: [{ openfda: { brand_name: ["Advil"], generic_name: ["IBUPROFEN"] } }] })],
      [/count=/, () => json({ results: [{ term: "NAUSEA", count: 120 }] })],
      [/event\.json/, () => json({ error: { code: "SERVER_ERROR", message: "Check your request and try again" } }, status)],
    ]));
    const result = await settle(fetchOpenFda("Ibuprofen"));
    expect(result.error).toBeUndefined();
    expect(result.value).toMatchObject({ label: { brandName: "Advil" } }); // the label lookup still counts
    /*
     * The reaction counts answered and are kept; only the total failed, and it
     * is left out rather than reported as 0 -- which is the claim in this
     * test's name. Throwing the reactions away as well was the older
     * behaviour: a figure that was measured is not made untrue by a different
     * request failing, and the failure itself is reported through onFailure.
     */
    const adverse = (result.value as { adverse?: { totalReports?: number; topReactions?: unknown[] } }).adverse;
    expect(adverse).not.toHaveProperty("totalReports");
    expect(adverse?.topReactions).toEqual([{ term: "NAUSEA", count: 120 }]);
  });
});

describe.each(LAB_CASES)("$name (labs)", (lab) => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }));

  it("reads a real reply, through whatever fetch is in place when it is called", async () => {
    respond(byUrl(lab.ok));
    const result = await settle(lab.call());
    expect(result.error).toBeUndefined();
    expect(result.value).toMatchObject(lab.expected as object);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((call) => lab.host.test(call.url))).toBe(true);
  });

  it.each([401, 403, 429, 500, 503])("finds nothing on %i, without retrying", async (status) => {
    respond(text("no", status));
    const result = await settle(lab.call());
    expect(result.error).toBeUndefined();
    expect(result.value).toEqual(lab.nothing);
    expect(calls.length).toBeGreaterThan(0);
    // One request per endpoint the lookup uses: a failure is not retried.
    expect(new Set(calls.map((call) => call.url)).size).toBe(calls.length);
  });

  it.each([401, 403, 429, 500, 503])("finds nothing on %i with a JSON error body, without retrying", async (status) => {
    // What these services really send: a JSON error, which parses as an empty answer.
    respond(json({ message: "API rate limit exceeded", error: { code: status, message: "Service unavailable" }, results: [], items: [], hits: [], data: null }, status));
    const result = await settle(lab.call());
    expect(result.error).toBeUndefined();
    expect(result.value).toEqual(lab.nothing);
    expect(calls.length).toBeGreaterThan(0);
    expect(new Set(calls.map((call) => call.url)).size).toBe(calls.length);
  });

  it.each([429, 500, 503])("finds nothing on %i even when the error reply carries an answer", async (status) => {
    // A cache or gateway can serve a stale answer with an error status: it is not used.
    respond((call) => {
      const answer = byUrl(lab.ok)(call);
      return new Response(answer.body, { status, headers: answer.headers });
    });
    const result = await settle(lab.call());
    expect(result.error).toBeUndefined();
    expect(result.value).toEqual(lab.nothing);
    expect(calls.length).toBeGreaterThan(0);
  });

  it.each([
    ["an HTML page", "<html>maintenance</html>"],
    ["an empty body", ""],
    ["cut-off JSON", '{"results": [{"primaryAcc'],
  ])("finds nothing in %s", async (_label, body) => {
    respond(text(body, 200, { "Content-Type": "application/json" }));
    const result = await settle(lab.call());
    expect(calls.length).toBeGreaterThan(0); // the reply was really read
    expect(result.error).toBeUndefined();
    expect(result.value).toEqual(lab.nothing);
    // One request per endpoint the lookup uses: an unreadable reply is not retried.
    expect(new Set(calls.map((call) => call.url)).size).toBe(calls.length);
  });

  it("stops when cancelled, finding nothing and sending nothing more", async () => {
    respond(hang);
    const controller = new AbortController();
    const pending = lab.call(controller.signal);
    await jest.advanceTimersByTimeAsync(100);
    const sent = calls.length;
    expect(sent).toBeGreaterThan(0); // cancelled mid-request, not before one
    controller.abort();
    const result = await settle(pending);
    expect(result.value).toEqual(lab.nothing);
    expect(result.elapsed).toBeLessThan(200);
    expect(calls.length).toBe(sent);
    await staysAt(sent); // still nothing more, well past every timeout
  });

  it("gives up on a reply that stalls partway through after the time limit, and not before", async () => {
    // Headers and part of the body arrive, then nothing; this body ignores the
    // request's signal, so only the lookup's own limit can end the wait.
    respond(() =>
      new Response(
        new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new TextEncoder().encode('{"results": [')) }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    const result = await settle(lab.call(), 250);
    expect(result.value).toEqual(lab.nothing);
    expect(calls.length).toBeGreaterThan(0);
    // The first request alone waits out the whole limit; the rest at most one each.
    expect(result.elapsed).toBeGreaterThanOrEqual(LAB_LOOKUP_TIMEOUT_MS);
    expect(result.elapsed).toBeLessThan(LAB_LOOKUP_TIMEOUT_MS * calls.length + 1000);
  });

  it("gives up on a server that never answers, or stalls partway through its reply", async () => {
    respond(hang);
    let result = await settle(lab.call(), 500);
    expect(result.value).toEqual(lab.nothing);
    expect(result.elapsed).toBeGreaterThanOrEqual(LAB_LOOKUP_TIMEOUT_MS);
    expect(result.elapsed).toBeLessThan(LAB_LOOKUP_TIMEOUT_MS * 3 + 2000); // at most three requests in a row
    calls = [];
    respond(() => new Response(new ReadableStream({ start: () => undefined }), { status: 200, headers: { "Content-Type": "application/json" } }));
    result = await settle(lab.call(), 500);
    expect(result.value).toEqual(lab.nothing);
    expect(result.elapsed).toBeLessThan(LAB_LOOKUP_TIMEOUT_MS * 3 + 2000);
  });
});

/* ------------------------------------------------------------------------ */
/* Research mode "off": the labs stay on this computer                       */
/* ------------------------------------------------------------------------ */

const LAB_HOSTS = /worldbank|sec\.gov|github\.com|crossref|arxiv|europepmc|uniprot|alphafold|fda\.gov|chembl|clinicaltrials|opentargets|wikidata|colabfold|ebi\.ac\.uk/;

describe("research mode off (labs)", () => {
  beforeEach(() => {
    mockUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "forge-http-research-"));
  });
  afterEach(() => fs.rmSync(mockUserDataDir, { recursive: true, force: true }));

  // The router puts the idea in business: the labs then look up the World Bank,
  // SEC EDGAR, GitHub, CrossRef and arXiv. None of it needs Python.
  const ROUTE = JSON.stringify({ domain: "business", data: { country_iso3: "GBR", competitors_search_term: "solar bike lock" } });
  const idea = {
    title: "Solar-powered bike lock",
    summary: "A bike lock that charges from a small solar panel.",
    problem: "Locks run flat",
    solution: "Solar charging",
    targetUsers: ["Commuters"],
    environment: ["Outdoors"],
    risks: [],
    constraints: [],
    assumptions: [],
    keywords: ["solar", "lock"],
  } as unknown as ParsedIdeaInput;

  const runRealworld = async (researchMode: string) => {
    saveConfig({ llmProvider: "openai", openaiApiKey: KEYS.openai, researchMode, explorerDepth: "fast" } as AppConfig);
    respond((call) =>
      /api\.openai\.com/.test(call.url)
        ? json({ choices: [{ message: { content: ROUTE }, finish_reason: "stop" }] })
        : text("not found", 404)
    );
    const outcome = await createAnalysisAgents().realworld(idea, []);
    return { outcome, lookups: calls.map((call) => call.url).filter((url) => !/api\.openai\.com/.test(url)) };
  };

  it("looks nothing up online when research is off", async () => {
    const { outcome, lookups } = await runRealworld("off");
    expect(outcome.labResults?.domain).toBe("business"); // the labs did run
    expect(lookups).toEqual([]);
  }, 60_000);

  // The explorer proposes candidates of its own and looks each one up (SEC
  // EDGAR per business candidate). The reply to its prompt carries a search
  // term of its own, so a request that uses it can only come from the explorer.
  const EXPLORER_TERM = "sunlock-explorer-term";
  const runWithExplorer = async (researchMode: string) => {
    saveConfig({ llmProvider: "openai", openaiApiKey: KEYS.openai, researchMode, explorerDepth: "fast" } as AppConfig);
    const candidate = { title: "Sun lock", rationale: "Solar-charged lock", competitors_search_term: EXPLORER_TERM, market: { population: { low: 1, likely: 2, high: 3 } } };
    respond((call) => {
      if (!/api\.openai\.com/.test(call.url)) return text("not found", 404);
      const asked = String(call.init.body);
      const content = /\{\\"candidates\\"/.test(asked) ? JSON.stringify({ candidates: [candidate, { ...candidate, title: "Sun lock 2" }] }) : ROUTE;
      return json({ choices: [{ message: { content }, finish_reason: "stop" }] });
    });
    await createAnalysisAgents().realworld(idea, []);
    const explorerAsked = calls.filter((call) => /api\.openai\.com/.test(call.url) && /\{\\"candidates\\"/.test(String(call.init.body))).length;
    const lookups = calls.map((call) => call.url).filter((url) => !/api\.openai\.com/.test(url));
    return { explorerAsked, lookups };
  };

  it("the explorer looks nothing up for its own candidates when research is off", async () => {
    const { explorerAsked, lookups } = await runWithExplorer("off");
    expect(explorerAsked).toBeGreaterThan(0); // the explorer ran and proposed candidates
    expect(lookups).toEqual([]);
    expect(lookups.filter((url) => url.includes(EXPLORER_TERM))).toEqual([]);
  }, 60_000);

  it("the explorer's later stages (variation and the survival chain) get the offline labs when research is off", async () => {
    // Watches the call into the variation stage and lets it run.
    const explorerSpy = jest.spyOn(explorerModule, "runAutonomousExplorer");
    const variationSpy = jest.spyOn(variationModule, "runVariations");
    try {
      const { lookups } = await runWithExplorer("off");
      expect(variationSpy).toHaveBeenCalled(); // the run reached the later stages
      const explorerLabs = (explorerSpy.mock.calls[0][0] as unknown as { labs?: Record<string, unknown> }).labs;
      expect(explorerLabs).toBeDefined();
      for (const [args] of variationSpy.mock.calls) {
        const labs = (args as unknown as { labs?: Record<string, unknown> }).labs;
        // The same offline set the explorer got, not the real one (whose
        // material lookup falls back to Wikidata).
        expect(labs).toBe(explorerLabs);
        expect(labs!.runMaterialLookup).not.toBe(variationModule.realVariationLabs.runMaterialLookup);
      }
      expect(lookups).toEqual([]);
    } finally {
      explorerSpy.mockRestore();
      variationSpy.mockRestore();
    }
  }, 60_000);

  it("the explorer does look its candidates up when research is on (so the check above can see it)", async () => {
    const { explorerAsked, lookups } = await runWithExplorer("basic");
    expect(explorerAsked).toBeGreaterThan(0);
    expect(lookups.some((url) => /sec\.gov/.test(url) && url.includes(EXPLORER_TERM))).toBe(true);
  }, 60_000);

  it("the explorer is never allowed the public MSA server when research is off, even when Settings allow it", async () => {
    // Watches the call into the explorer and lets it run.
    const spy = jest.spyOn(explorerModule, "runAutonomousExplorer");
    const options = (n: number) => spy.mock.calls[n][0] as unknown as { allowMsaServer?: boolean; labs?: unknown };
    try {
      respond((call) =>
        /api\.openai\.com/.test(call.url) ? json({ choices: [{ message: { content: ROUTE }, finish_reason: "stop" }] }) : text("not found", 404)
      );
      saveConfig({ llmProvider: "openai", openaiApiKey: KEYS.openai, researchMode: "off", allowMsaServer: true } as AppConfig);
      await createAnalysisAgents().realworld(idea, []);
      const offCalls = spy.mock.calls.length;
      expect(offCalls).toBeGreaterThan(0);
      for (let n = 0; n < offCalls; n += 1) {
        expect(options(n).allowMsaServer).toBe(false);
        expect(options(n).labs).toBeDefined(); // the offline labs
      }

      saveConfig({ llmProvider: "openai", openaiApiKey: KEYS.openai, researchMode: "basic", allowMsaServer: true } as AppConfig);
      await createAnalysisAgents().realworld(idea, []);
      expect(spy.mock.calls.length).toBeGreaterThan(offCalls);
      expect(options(offCalls).allowMsaServer).toBe(true);
    } finally {
      spy.mockRestore();
    }
  }, 60_000);

  it("does look them up when research is on (so the check above can see them)", async () => {
    const { lookups } = await runRealworld("basic");
    expect(lookups.some((url) => /worldbank/.test(url))).toBe(true);
    expect(lookups.some((url) => /sec\.gov/.test(url))).toBe(true);
    expect(lookups.some((url) => /crossref|arxiv/.test(url))).toBe(true);
    expect(lookups.every((url) => LAB_HOSTS.test(url))).toBe(true);
  }, 60_000);

  it("gives the labs a set of tools with every online lookup turned into 'nothing found', without calling it", async () => {
    const used: string[] = [];
    const spyOn = <T extends Record<string, unknown>>(labs: T) =>
      Object.fromEntries(
        Object.keys(labs).map((name) => [name, async (...args: unknown[]) => { used.push(name); return { name, args }; }])
      ) as unknown as T;
    const tools = withoutOnlineLookups(spyOn(realLabTools as unknown as Record<string, unknown>)) as unknown as typeof realLabTools;
    await expect(tools.fetchWorldBankIndicator("GBR", "SP.POP.TOTL")).resolves.toBeNull();
    await expect(tools.fetchSecEdgar("lock")).resolves.toBeNull();
    await expect(tools.fetchGithubRepos("lock")).resolves.toBeNull();
    await expect(tools.fetchScholarlyPapers("lock")).resolves.toEqual([]);
    await expect(tools.fetchEuropePmc("lock")).resolves.toBeNull();
    await expect(tools.fetchUniProtTarget("insulin")).resolves.toBeNull();
    await expect(tools.fetchOpenFda("aspirin")).resolves.toBeNull();
    await expect(tools.fetchChemblBioactivity("aspirin")).resolves.toBeNull();
    await expect(tools.fetchClinicalTrials(["aspirin"])).resolves.toBeNull();
    await expect(tools.fetchDiseaseTargets("asthma")).resolves.toBeNull();
    expect(used).toEqual([]);
    // Local tools are untouched; the material lookup is told to stay offline.
    await expect(tools.runBeamBending({} as never)).resolves.toMatchObject({ name: "runBeamBending" });
    await expect(tools.runMaterialLookup({ name: "unobtainium" })).resolves.toMatchObject({ args: [{ name: "unobtainium", offline: true }] });

    const labs = withoutOnlineLookups(spyOn(realLabs as unknown as Record<string, unknown>)) as unknown as typeof realLabs;
    used.length = 0;
    await expect(labs.runUniprotSequence({ query: "INS" } as never)).rejects.toThrow(/research is off/i);
    await expect(labs.runAlphaFoldDock({} as never)).rejects.toThrow(/research is off/i);
    await expect(labs.runBoltz2({ sequence: "MK", smiles: "C", allowMsaServer: true } as never)).resolves.toMatchObject({ args: [{ allowMsaServer: false }] });
    expect(used).toEqual(["runBoltz2"]);
  });

  it.each([
    [true, 0, "wikidata is not asked"],
    [false, 1, "wikidata is asked (research on)"],
  ])("materials.py with offline=%s: asked wikidata %i time(s)", (offline, expectedCalls) => {
    const labRunner = path.resolve(__dirname, "../../../../tools/lab-runner");
    const script = [
      "import json, sys, urllib.error, urllib.request",
      `sys.path.insert(0, ${JSON.stringify(labRunner)})`,
      "asked = []",
      "def refuse(*a, **k):",
      "    asked.append(1)",
      "    raise urllib.error.URLError('no network in this test')",
      "urllib.request.urlopen = refuse",
      "import materials",
      `result = materials.material_lookup({"name": "unobtainium", "offline": ${offline ? "True" : "False"}})`,
      "print(json.dumps({'asked': len(asked), 'result': result}))",
    ].join("\n");
    const run = spawnSync("python3", ["-I", "-c", script], { encoding: "utf8", timeout: 20_000 });
    expect(run.stderr).toBe("");
    const out = JSON.parse(run.stdout) as { asked: number; result: { error?: string } };
    expect(out.asked).toBe(expectedCalls);
    expect(out.result.error).toMatch(/unobtainium/);
  });
});

/* ------------------------------------------------------------------------ */
/* Each feature's off switch: off sends nothing, on does (the control)       */
/* ------------------------------------------------------------------------ */

describe("off switches", () => {
  const IDEA = {
    title: "Solar-powered bike lock",
    summary: "A bike lock that charges from a small solar panel.",
    problem: "Locks run flat",
    solution: "Solar charging",
    targetUsers: ["Commuters"],
    environment: ["Outdoors"],
    risks: [],
    constraints: ["Under 500 g"],
    assumptions: ["Owner carries a phone"],
    keywords: ["solar", "lock"],
  } as unknown as ParsedIdeaInput;
  const SCORECARD = { overall: 60, verdict: "promising", dimensions: [] } as never;
  const chat = (content = "{}") => json({ choices: [{ message: { content }, finish_reason: "stop" }] });
  const hosts = () => [...new Set(calls.map((call) => new URL(call.url).host))].sort();

  beforeEach(() => {
    mockUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "forge-http-off-"));
  });
  afterEach(() => fs.rmSync(mockUserDataDir, { recursive: true, force: true }));

  /** A whole analysis, as the app runs it, with no AI configured. */
  const runWholeAnalysis = async (seeStages?: (stages: Record<string, string>, logs: JobLogEntry[]) => void) => {
    const db = createDatabase();
    try {
      const project = createProject(db, "Solar lock");
      const job = createJob(db, project.id, ["parse"]);
      const jobRecord = { ...job, logs: [] as JobLogEntry[], stages: {} as Record<string, string> };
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
      let finalStatus = "";
      await runAnalysisPipeline.execute({
        jobId: job.id,
        projectId: project.id,
        emitStatus: () => undefined,
        appendJobLog: (entry: JobLogEntry) => (jobRecord.logs.push(entry), jobRecord),
        updateJobStage: (stage: string, status: string) => ((jobRecord.stages[stage] = status), jobRecord),
        completeJob: (status: string) => ((finalStatus = status), { ...jobRecord, status }),
        recordRun: () => undefined,
        loadDraft: () => draft,
        loadParsedIdea: () => parsed,
        persistParsedIdea: (input: ParsedIdeaInput) => (parsed = input),
        saveEvidence: () => undefined,
        saveReport: () => undefined,
        isCancelled: () => false,
      } as unknown as Parameters<typeof runAnalysisPipeline.execute>[0]);
      seeStages?.(jobRecord.stages, jobRecord.logs);
      return finalStatus;
    } finally {
      db.close();
    }
  };

  it("no AI provider, research off, nothing else set up: a whole analysis sends nothing", async () => {
    saveConfig({ researchMode: "off" } as AppConfig);
    expect(await runWholeAnalysis()).toBe("completed");
    expect(fetchMock).not.toHaveBeenCalled();
  }, 120_000);

  it("research off with a search key set: evidence searches nothing; research on searches", async () => {
    saveConfig({ researchMode: "off", searchApiKey: KEYS.search } as AppConfig);
    await createAnalysisAgents().evidence(IDEA);
    expect(fetchMock).not.toHaveBeenCalled();

    saveConfig({ researchMode: "basic", searchApiKey: KEYS.search } as AppConfig);
    respond(() => text("no", 404));
    await createAnalysisAgents().evidence(IDEA);
    expect(calls.length).toBeGreaterThan(0);
  }, 60_000);

  it("a patent key with no patent URL: the patent service is not asked; with a URL it is", async () => {
    saveConfig({ researchMode: "off", patentApiKey: KEYS.patent } as AppConfig);
    await createAnalysisAgents().evidence(IDEA);
    expect(fetchMock).not.toHaveBeenCalled();

    // Research on: research off now skips patent search too (next test).
    saveConfig({ researchMode: "basic", patentApiKey: KEYS.patent, patentBaseUrl: "https://patents.example.test" } as AppConfig);
    respond(json({ results: [] }));
    await createAnalysisAgents().evidence(IDEA);
    expect(hosts()).toEqual(["patents.example.test"]);
  }, 60_000);

  it("research off, with patent search fully set up: the patent service is not asked", async () => {
    saveConfig({ researchMode: "off", patentApiKey: KEYS.patent, patentBaseUrl: "https://patents.example.test" } as AppConfig);
    const outcome = await createAnalysisAgents().evidence(IDEA);
    expect(outcome.hits).toEqual([]);
    expect(outcome.message).toMatch(/research is off/i);
    expect(fetchMock).not.toHaveBeenCalled();
  }, 60_000);

  it("research off with patent search set up: a whole analysis sends nothing, and says evidence was skipped", async () => {
    saveConfig({ researchMode: "off", patentApiKey: KEYS.patent, patentBaseUrl: "https://patents.example.test" } as AppConfig);
    let stages: Record<string, string> = {};
    expect(await runWholeAnalysis((seen) => (stages = seen))).toBe("completed");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(stages.evidence).toBe("skipped");
  }, 120_000);

  it("research off covers lookups, not the simulation engine: an external engine is still asked; its own switch turns it off", async () => {
    // Decided: research mode governs online lookups (search, patents, papers,
    // the labs' databases). The external simulation engine is a service the
    // person set up and has its own switch (simulationEngine).
    const sim = { simulationBaseUrl: "https://sim.example.test", simulationApiKey: KEYS.simulation, simulationTimeoutMs: 5000 };
    respond(() => json({ simulation: { summary: "Holds up", findings: [], confidence: 60 } }));
    saveConfig({ researchMode: "off", simulationEngine: "external", ...sim } as AppConfig);
    expect(await runWholeAnalysis()).toBe("completed");
    expect(hosts()).toEqual(["sim.example.test"]);

    calls = [];
    fetchMock.mockClear();
    saveConfig({ researchMode: "off", simulationEngine: "disabled", ...sim } as AppConfig);
    expect(await runWholeAnalysis()).toBe("completed");
    expect(fetchMock).not.toHaveBeenCalled();
  }, 120_000);

  it("research off: the numerical stage looks no compound up on PubChem; research on, it does", async () => {
    const ai = { llmProvider: "openai", openaiApiKey: KEYS.openai };
    const model = JSON.stringify({ compounds: ["caffeine", "aspirin"], inputs: [] });
    const answer = () =>
      respond((call) =>
        /api\.openai\.com/.test(call.url) ? chat(model) : json({ PropertyTable: { Properties: [] } })
      );
    saveConfig({ ...ai, researchMode: "off" } as AppConfig);
    answer();
    await createAnalysisAgents().modelling(IDEA, [], null);
    expect(calls.length).toBeGreaterThan(0); // the AI was asked
    expect(hosts()).toEqual(["api.openai.com"]);

    calls = [];
    saveConfig({ ...ai, researchMode: "basic" } as AppConfig);
    answer();
    await createAnalysisAgents().modelling(IDEA, [], null);
    expect(hosts()).toContain("pubchem.ncbi.nlm.nih.gov");
  }, 60_000);

  it.each(["disabled", "mock"])("simulation engine %s with an external engine set up: it is not asked; set to external it is", async (engine) => {
    const external = { simulationBaseUrl: "https://sim.example.test", simulationApiKey: KEYS.simulation, simulationTimeoutMs: 5000 };
    await runSimulation(IDEA, { simulationEngine: engine as never, ...external }, { attempts: 1 }).catch(() => undefined);
    expect(fetchMock).not.toHaveBeenCalled();

    respond(() => text("down", 500));
    await runSimulation(IDEA, { simulationEngine: "external", ...external }, { attempts: 1 }).catch(() => undefined);
    expect(hosts()).toContain("sim.example.test");
  }, 60_000);

  it.each(["primitive", "disabled"])("CAD set to %s, with an AI and Trellis set up: the CAD stage sends nothing; set to text-to-cad it asks the AI", async (provider) => {
    const services = { llmProvider: "openai", openaiApiKey: KEYS.openai, trellisBaseUrl: "https://trellis.example.test", trellisApiKey: KEYS.trellis };
    saveConfig({ cadProvider: provider, ...services } as AppConfig);
    await createAnalysisAgents().cad(IDEA);
    expect(fetchMock).not.toHaveBeenCalled();

    saveConfig({ cadProvider: "text-to-cad", ...services } as AppConfig);
    respond(chat());
    await createAnalysisAgents().cad(IDEA);
    expect(hosts()).toEqual(["api.openai.com"]);
  });

  it("second opinion off, with both AI keys set: the review asks only the main AI; on, it asks the second", async () => {
    const keys = { llmProvider: "openai", openaiApiKey: KEYS.openai, anthropicApiKey: KEYS.anthropic };
    saveConfig({ ...keys, reviewWithSecondAi: false } as AppConfig);
    respond(() => chat());
    await createAnalysisAgents().review(IDEA, [], null, null, SCORECARD, null).catch(() => undefined);
    expect(calls.length).toBeGreaterThan(0);
    expect(hosts()).toEqual(["api.openai.com"]);

    calls = [];
    saveConfig({ ...keys, reviewWithSecondAi: true } as AppConfig);
    respond((call) =>
      /anthropic/.test(call.url) ? json({ content: [{ type: "text", text: "{}" }], stop_reason: "end_turn" }) : chat()
    );
    await createAnalysisAgents().review(IDEA, [], null, null, SCORECARD, null).catch(() => undefined);
    expect(hosts()).toContain("api.anthropic.com");
  }, 60_000);

  describe("concept images", () => {
    let db: ReturnType<typeof createDatabase> | null = null;
    const generate = async () => {
      const project = createProject(db!, "Solar lock");
      const job = createJob(db!, project.id, ["parse"]);
      return mockHandlers.get("media:generate-image")!({ sender: {} }, { projectId: project.id, jobId: job.id });
    };
    beforeEach(() => {
      mockHandlers.clear();
      db = createDatabase();
      registerIpcHandlers(db);
    });
    afterEach(() => {
      db?.close();
      db = null;
    });

    it("image provider mock, with an OpenAI key set: no image is requested; set to openai one is", async () => {
      saveConfig({ imageProvider: "mock", openaiApiKey: KEYS.openai } as AppConfig);
      await generate();
      expect(fetchMock).not.toHaveBeenCalled();

      saveConfig({ imageProvider: "openai", openaiApiKey: KEYS.openai } as AppConfig);
      respond(() => text("down", 500));
      await generate().catch(() => undefined);
      expect(hosts()).toEqual(["api.openai.com"]);
      expect(calls[0].url).toMatch(/\/images\//);
    }, 60_000);
  });
});

/* ------------------------------------------------------------------------ */
/* A local model's context is too small: lower the ask to its real limit     */
/* ------------------------------------------------------------------------ */

describe("lowering the token budget when a server says its context is too small", () => {
  // Each refusal as the server really words it, with a 4096-token context and
  // an ask of 8000 completion tokens. Two thirds of 4096 is 2703.
  it.each([
    [
      "OpenAI-compatible (vLLM, LM Studio)",
      { error: { message: "This model's maximum context length is 4096 tokens. However, you requested 9000 tokens (1000 in the messages, 8000 in the completion). Please reduce the length of the messages or completion.", type: "invalid_request_error", code: "context_length_exceeded" } },
    ],
    [
      "llama.cpp server",
      { error: { code: 400, message: "the request exceeds the available context size (4096 tokens), try increasing it", type: "exceed_context_size_error", n_prompt_tokens: 1000, n_ctx: 4096 } },
    ],
    ["a plain n_ctx message", { error: { message: "requested 9000 tokens but n_ctx is 4096" } }],
  ])("%s: retries asking for two thirds of the real limit, not of the status code", async (_server, refusal) => {
    respond(json(refusal, 400), json({ choices: [{ message: { content: "ok" }, finish_reason: "stop" }] }));
    const client = createOpenAIClient({ apiKey: KEYS.openai, baseUrl: "http://127.0.0.1:1234/v1", model: "local" });
    await expect(client.chat([{ role: "user", content: "hi" }], { maxTokens: 8000 })).resolves.toBe("ok");
    expect(calls).toHaveLength(2);
    const asked = JSON.parse(String(calls[1].init.body)) as Record<string, number>;
    expect(asked.max_completion_tokens ?? asked.max_tokens).toBe(2703);
  });

  it("gives up, with the server's message, when the refusal names no limit", async () => {
    respond(json({ error: { message: "context length exceeded" } }, 400));
    const client = createOpenAIClient({ apiKey: KEYS.openai, baseUrl: "http://127.0.0.1:1234/v1", model: "local" });
    await expect(client.chat([{ role: "user", content: "hi" }], { maxTokens: 8000 })).rejects.toThrow(/context length exceeded/);
    expect(calls).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------------ */
/* Placeholder keys are not secrets: their words stay readable in errors     */
/* ------------------------------------------------------------------------ */

describe("placeholder keys", () => {
  // Set up as the app sets them up: no key, so resolveLlm fills in the placeholder.
  it.each([
    ["omniroute", "Local AI (OmniRoute)", { llmProvider: "omniroute", omnirouteBaseUrl: "http://127.0.0.1:20128/v1" }, "omniroute: model 'auto' is not loaded"],
    ["meridian", "the Claude gateway", { llmProvider: "meridian" }, "meridian gateway: not signed in"],
  ])("%s: an error from %s keeps its words", async (placeholder, _service, config, serverSays) => {
    respond(text(serverSays, 400));
    const llm = resolveLlm(config as never)!;
    expect(llm.apiKey).toBe(placeholder);
    const client = createLLMClient({ provider: llm.provider, apiKey: llm.apiKey, baseUrl: llm.baseUrl, model: llm.model });
    const error = await client.chat([{ role: "user", content: "hi" }]).catch((e: Error) => e);
    expect(String((error as Error).message)).toContain(serverSays);
  });

  it("masks real keys and leaves the placeholder words the app fills in itself", () => {
    const said = "local server: key sk-real-1234567890 rejected; omniroute and meridian are fine";
    expect(redactSecrets(said, ["local", "omniroute", "meridian", "sk-real-1234567890"])).toBe(
      "local server: key •••••••• rejected; omniroute and meridian are fine"
    );
  });
});

/* ------------------------------------------------------------------------ */
/* A real server on this computer that stalls after its headers              */
/* ------------------------------------------------------------------------ */

describe("a real server on 127.0.0.1 that sends headers and then stops", () => {
  let server: import("node:http").Server;
  let base = "";
  beforeEach(async () => {
    fetchMock.mockRestore(); // the real (guarded) fetch
    const http = await import("node:http");
    server = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.write('{"partial": '); // and nothing more
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`;
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("times out", async () => {
    const started = Date.now();
    const error = await requestWithRetry(`${base}/`, { method: "GET" }, { timeoutMs: 300, retries: 0 })
      .then(() => null, (e: Error) => e);
    expect(error?.name).toBe("TimeoutError");
    expect(Date.now() - started).toBeLessThan(3000);
  }, 10_000);

  it("stops when cancelled", async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    const started = Date.now();
    const error = await requestWithRetry(`${base}/`, { method: "GET" }, { timeoutMs: 60_000, retries: 0, signal: controller.signal })
      .then(() => null, (e: Error) => e);
    expect(error?.name).toBe("AbortError");
    expect(Date.now() - started).toBeLessThan(3000);
  }, 10_000);
});

/* ------------------------------------------------------------------------ */
/* A request refused outright: connection refused, unknown host               */
/* ------------------------------------------------------------------------ */

describe("a request refused outright", () => {
  it("connection refused on a closed port on 127.0.0.1: fails as a network error, after its retries, with no key in it", async () => {
    fetchMock.mockRestore(); // the real (guarded) fetch
    const net = await import("node:net");
    const port = await new Promise<number>((resolve) => {
      const probe = net.createServer().listen(0, "127.0.0.1", () => {
        const { port: free } = probe.address() as import("node:net").AddressInfo;
        probe.close(() => resolve(free));
      });
    });
    const base = `http://127.0.0.1:${port}`;
    const attempts: string[] = [];
    const real = globalThis.fetch;
    jest.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      attempts.push(String(input));
      return real(input, init);
    });

    const omni = createLLMClient({ provider: "omniroute", apiKey: KEYS.omniroute, baseUrl: `${base}/v1`, model: "auto" });
    const chatError = await omni.chat([{ role: "user", content: "hi" }]).then(() => null, (e: Error) => e);
    const patentError = await createPatentSearchClient({ apiKey: KEYS.patent, baseUrl: base })
      .search("solar bike lock")
      .then(() => null, (e: Error) => e);
    const simError = await runExternalSimulation({ idea: { title: "Lock", summary: "A lock", constraints: [], assumptions: [], targetUsers: [], environment: [], risks: [] } as never }, { baseUrl: base, apiKey: KEYS.simulation, timeoutMs: 2000 })
      .then(() => null, (e: Error) => e);

    for (const error of [chatError, patentError, simError]) {
      expect(error).toMatchObject({ name: "NetworkError" });
      expect(errorText(error)).toMatch(/Network error/);
      expect(leaks(errorText(error))).toEqual([]);
    }
    expect(attempts).toHaveLength(9); // three tries each
  }, 30_000);

  it("unknown host: fails as a network error naming the cause, after its retries, with no key in it", async () => {
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init: RequestInit = {}) => {
      calls.push({ url: String(input), init, at: Date.now() });
      throw new TypeError("fetch failed: getaddrinfo ENOTFOUND api.example.test");
    });
    for (const p of PROVIDERS) {
      calls = [];
      const result = await settle(ask({ ...p, baseUrl: p.baseUrl ?? undefined }), 250);
      expect(result.error).toMatchObject({ name: "NetworkError" });
      expect(errorText(result.error)).toMatch(/Network error: fetch failed: getaddrinfo ENOTFOUND/);
      expect(leaks(errorText(result.error))).toEqual([]);
      expect(calls).toHaveLength(3);
    }
    calls = [];
    const patent = await settle(createPatentSearchClient({ apiKey: KEYS.patent, baseUrl: "https://patents.example.test" }).search("x"), 250);
    expect(patent.error).toMatchObject({ name: "NetworkError" });
    expect(leaks(errorText(patent.error))).toEqual([]);
    expect(calls).toHaveLength(3); // after its retries
  });
});

/* ------------------------------------------------------------------------ */
/* requestWithRetry: a reply body that ignores the cancel signal              */
/* ------------------------------------------------------------------------ */

describe("requestWithRetry with a reply body that ignores the cancel signal", () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }));
  // Headers and part of the body arrive, then nothing; the body never errors,
  // so only requestWithRetry's own limit and cancel can end the wait.
  const deafBody = () =>
    new Response(new ReadableStream<Uint8Array>({ start: (c) => c.enqueue(new TextEncoder().encode('{"partial": ')) }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });

  it("times out after the limit, and not before, on each try", async () => {
    respond(deafBody);
    const result = await settle(requestWithRetry("https://api.example.test/x", {}, { timeoutMs: 2_000, retries: 1, backoffMs: 600 }), 50, 120_000);
    expect(result.error).toMatchObject({ name: "TimeoutError" });
    expect(calls).toHaveLength(2);
    expect(calls[1].at - calls[0].at).toBeGreaterThanOrEqual(2_000 + 600);
    expect(result.elapsed).toBeGreaterThanOrEqual(4_000 + 600);
    expect(result.elapsed).toBeLessThan(4_000 + 600 * 1.25 + 500);
  });

  it("stops at once when cancelled, and sends nothing more", async () => {
    respond(deafBody);
    const controller = new AbortController();
    const pending = requestWithRetry("https://api.example.test/x", {}, { timeoutMs: 60_000, signal: controller.signal });
    await jest.advanceTimersByTimeAsync(100);
    controller.abort();
    const result = await settle(pending, 50, 120_000);
    expect(result.error).toMatchObject({ name: "AbortError" });
    expect(result.elapsed).toBeLessThan(200);
    await staysAt(1);
  });
});

/* ------------------------------------------------------------------------ */
/* Which statuses requestWithRetry retries                                    */
/* ------------------------------------------------------------------------ */

describe("the statuses requestWithRetry retries", () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }));

  it("times out a server that never answers on each try, then fails after its retries", async () => {
    respond(hang);
    const result = await settle(requestWithRetry("https://api.example.test/x", {}, { timeoutMs: 1_000, retries: 2 }), 100);
    expect(result.error).toMatchObject({ name: "TimeoutError" });
    expect(errorText(result.error)).toMatch(/timed out after 1000ms/);
    expect(calls).toHaveLength(3);
    expect(result.elapsed).toBeGreaterThanOrEqual(3 * 1_000 + 600 + 1_200);
    await staysAt(3);
  });

  it.each([408, 409, 425, 429, 500, 502, 503, 504, 529])("retries %i, then returns the answer that follows", async (status) => {
    respond(text("try again", status), json({ ok: true }));
    const result = await settle(requestWithRetry("https://api.example.test/x", {}, {}), 100);
    expect((result.value as Response).status).toBe(200);
    expect(calls).toHaveLength(2);
  });

  it.each([400, 401, 403, 404, 422])("does not retry %i", async (status) => {
    respond(text("no", status));
    const result = await settle(requestWithRetry("https://api.example.test/x", {}, {}), 100);
    expect((result.value as Response).status).toBe(status);
    expect(calls).toHaveLength(1);
  });
});

/* ------------------------------------------------------------------------ */
/* A key pasted with a line break in it                                       */
/* ------------------------------------------------------------------------ */

describe("a key pasted with a line break in it", () => {
  // Node's fetch refuses such a header, quoting its whole value in the error.
  const PASTED = "sk-ant-api03-PASTEDHALF\nSECONDHALF-0123456789abcdef";
  const fragments = PASTED.split("\n");
  const showsKey = (text: string) => fragments.filter((part) => text.includes(part));

  beforeEach(() => {
    fetchMock.mockRestore(); // the real (guarded) fetch: it is fetch itself that quotes the key
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
  });

  it.each([
    ["Anthropic", () => createAnthropicClient({ apiKey: PASTED, baseUrl: "http://127.0.0.1:9" }).chat([{ role: "user", content: "hi" }])],
    ["OpenAI-compatible", () => createOpenAIClient({ apiKey: PASTED, baseUrl: "http://127.0.0.1:9/v1" }).chat([{ role: "user", content: "hi" }])],
    ["patent search", () => createPatentSearchClient({ apiKey: PASTED, baseUrl: "http://127.0.0.1:9" }).search("x")],
    ["the external simulation engine", () =>
      runExternalSimulation({ idea: { title: "Lock", summary: "A lock", constraints: [], assumptions: [], targetUsers: [], environment: [], risks: [] } as never }, { baseUrl: "http://127.0.0.1:9", apiKey: PASTED })],
  ])("%s: the error says what went wrong, with the key masked", async (_name, call) => {
    const result = await settle((call as () => Promise<unknown>)(), 100);
    expect(result.error).toMatchObject({ name: "NetworkError" });
    expect(errorText(result.error)).toMatch(/invalid header value/);
    expect(showsKey(errorText(result.error))).toEqual([]);
  });

  it("a whole analysis: the job log and the console never show it", async () => {
    jest.useRealTimers();
    mockUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "forge-http-pasted-"));
    try {
      // A local server, so the request reaches fetch's own header check (the test guard refuses outside hosts first).
      saveConfig({ llmProvider: "omniroute", omnirouteBaseUrl: "http://127.0.0.1:9/v1", omnirouteApiKey: PASTED, researchMode: "off" } as AppConfig);
      const db = createDatabase();
      const project = createProject(db, "Solar lock");
      const job = createJob(db, project.id, ["parse"]);
      const logs: JobLogEntry[] = [];
      await runAnalysisPipeline.execute({
        jobId: job.id,
        projectId: project.id,
        emitStatus: () => undefined,
        appendJobLog: (entry: JobLogEntry) => (logs.push(entry), { ...job, logs }),
        updateJobStage: () => ({ ...job, logs }),
        completeJob: (status: string) => ({ ...job, logs, status }),
        recordRun: () => undefined,
        loadDraft: () => ({ id: "d1", projectId: project.id, updatedAt: new Date().toISOString(), title: "Solar lock", summary: "A bike lock with a solar panel.", description: "", constraints: "", assumptions: "", targetUsers: "", environment: "" }),
        loadParsedIdea: () => null,
        persistParsedIdea: () => undefined,
        saveEvidence: () => undefined,
        saveReport: () => undefined,
        isCancelled: () => false,
      } as unknown as Parameters<typeof runAnalysisPipeline.execute>[0]).catch(() => undefined);
      db.close();
      const logged = JSON.stringify(logs);
      expect(logged).toMatch(/invalid header value/); // the failure did reach the log
      expect(showsKey(logged)).toEqual([]);
      const consoleText = consoleSpies.flatMap((spy) => spy.mock.calls).map((args) => args.map(String).join(" ")).join("\n");
      expect(showsKey(consoleText)).toEqual([]);
    } finally {
      fs.rmSync(mockUserDataDir, { recursive: true, force: true });
    }
  }, 120_000);
});

/* ------------------------------------------------------------------------ */
/* A key with a space in it, echoed in part by the server                     */
/* ------------------------------------------------------------------------ */

describe("a key with a space in it, of which the server echoes one word", () => {
  // Pasted with a space in the middle; the server reports back only the part it read.
  const SPACED = "sk-proj-FIRSTHALF0123456789 SECONDHALF9876543210";
  const halves = SPACED.split(" ");
  const showsKey = (text: string) => halves.filter((part) => text.includes(part));
  const simConfig = { baseUrl: "https://sim.example.test/", apiKey: SPACED, timeoutMs: 2_000 };
  const simIdea = { title: "Lock", summary: "A lock", constraints: [], assumptions: [], targetUsers: [], environment: [], risks: [] } as unknown as ParsedIdeaInput;

  beforeEach(() => jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }));

  it.each([
    ["Anthropic chat", () => createAnthropicClient({ apiKey: SPACED }).chat([{ role: "user", content: "hi" }])],
    ["the Anthropic connection test", () => testAnthropicConnection({ apiKey: SPACED })],
    ["OpenAI chat", () => createOpenAIClient({ apiKey: SPACED }).chat([{ role: "user", content: "hi" }])],
    ["OpenAI images", () => createOpenAIClient({ apiKey: SPACED }).generateImage("a lock")],
    ["the OpenAI connection test", () => testOpenAIConnection({ apiKey: SPACED })],
    ["patent search", () => createPatentSearchClient({ apiKey: SPACED, baseUrl: "https://patents.example.test/v1/" }).search("x")],
    ["the external simulation engine", () => runExternalSimulation({ idea: simIdea }, simConfig)],
    ["the simulation health check", () => checkExternalSimulation(simConfig)],
  ])("%s: neither half is shown", async (_name, call) => {
    respond(json({ error: { message: `invalid token ${halves[0]}` }, detail: `unknown key part ${halves[1]}` }, 401));
    const result = await settle((call as () => Promise<unknown>)(), 100);
    const shown = errorText(result.error) + JSON.stringify(result.value ?? null);
    expect(shown).toMatch(/401/); // the failure is reported
    expect(showsKey(shown)).toEqual([]);
  });
});

/* ------------------------------------------------------------------------ */
/* Awkward keys, echoed back in part or in another form                       */
/* ------------------------------------------------------------------------ */

describe("an awkward key the server echoes back", () => {
  const simIdea = { title: "Lock", summary: "A lock", constraints: [], assumptions: [], targetUsers: [], environment: [], risks: [] } as unknown as ParsedIdeaInput;
  const PATHS: Array<[string, (key: string) => Promise<unknown>]> = [
    ["Anthropic chat", (key) => createAnthropicClient({ apiKey: key }).chat([{ role: "user", content: "hi" }])],
    ["the Anthropic connection test", (key) => testAnthropicConnection({ apiKey: key })],
    ["OpenAI chat", (key) => createOpenAIClient({ apiKey: key }).chat([{ role: "user", content: "hi" }])],
    ["OpenAI images", (key) => createOpenAIClient({ apiKey: key }).generateImage("a lock")],
    ["the OpenAI connection test", (key) => testOpenAIConnection({ apiKey: key })],
    ["patent search", (key) => createPatentSearchClient({ apiKey: key, baseUrl: "https://patents.example.test/v1/" }).search("x")],
    ["the external simulation engine", (key) => runExternalSimulation({ idea: simIdea }, { baseUrl: "https://sim.example.test/", apiKey: key, timeoutMs: 2_000 })],
    ["the simulation health check", (key) => checkExternalSimulation({ baseUrl: "https://sim.example.test/", apiKey: key, timeoutMs: 2_000 })],
  ];
  const CASES: Array<[string, string, (key: string) => string]> = [
    // Wrapped when pasted: a 7-character tail after a space. The server reads up to the space.
    ["one long word and a short tail, each echoed", "sk-ant-api03-Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z Tv6wXyZ", (key) => {
      const [head, tail] = key.split(" ");
      return JSON.stringify({ error: { message: `Invalid token: ${head}` }, detail: `unexpected text after the key: ${tail}` });
    }],
    // Servers that escape slashes in JSON (PHP's json_encode, among others).
    ["a slash in it, echoed JSON-escaped", "sk-live/AbCdEf0123456789/xyz", (key) =>
      `{"error":"key ${key.replace(/\//g, "\\/")} is not valid"}`],
    // Only the start, as many services write a key back.
    ["only its start", "sk-proj-PREFIXTE5t9Q2w7Z0LmNbVcXz", (key) => JSON.stringify({ error: `Incorrect API key provided: ${key.slice(0, 16)}...` })],
  ];

  beforeEach(() => jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }));

  describe.each(CASES)("a key with %s", (_case, key, echo) => {
    it.each(PATHS)("%s: no form of the key is shown", async (_name, call) => {
      respond(text(echo(key), 401, { "Content-Type": "application/json" }));
      const result = await settle(call(key), 100);
      // Read as text: JSON.stringify would double a backslash and hide an escaped echo.
      const returned = result.value && typeof result.value === "object" ? Object.values(result.value).map(String).join(" ") : String(result.value ?? "");
      const shown = `${errorText(result.error)} ${returned}`;
      expect(shown).toMatch(/401/); // the failure is reported
      expect(formsShown(key, shown)).toEqual([]);
    });
  });
});

/* ------------------------------------------------------------------------ */
/* The masking rule's limits                                                  */
/* ------------------------------------------------------------------------ */

describe("the masking rule's limits", () => {
  const KEY = "sk-proj-PREFIXTE5t9Q2w7Z0LmNbVcXz";

  it("masks the whole echoed start of a key, not only its first 12 characters", () => {
    expect(redactSecrets(`Incorrect API key provided: ${KEY.slice(0, 20)}...`, [KEY])).toBe("Incorrect API key provided: ••••••••...");
  });

  it("masks an echoed start of exactly 12 characters, and leaves 11 alone", () => {
    expect(redactSecrets(`key ${KEY.slice(0, 12)} rejected`, [KEY])).toBe("key •••••••• rejected");
    expect(redactSecrets(`key ${KEY.slice(0, 11)} rejected`, [KEY])).toBe(`key ${KEY.slice(0, 11)} rejected`);
  });

  it("masks a word of exactly 4 characters from a key with a space in it, and leaves 3 alone", () => {
    expect(redactSecrets("unexpected text after the key: ab4z", [`${KEY} ab4z`])).toBe("unexpected text after the key: ••••••••");
    expect(redactSecrets("unexpected text after the key: x9z", [`${KEY} x9z`])).toBe("unexpected text after the key: x9z");
  });

  it("keeps 'Bearer' readable in a network error that quotes the header", async () => {
    fetchMock.mockRestore(); // the real (guarded) fetch: it quotes a header it refuses
    jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
    const pasted = "sk-PASTEDHALF0123456789\nSECONDHALF9876543210";
    const result = await settle(createOpenAIClient({ apiKey: pasted, baseUrl: "http://127.0.0.1:9/v1" }).chat([{ role: "user", content: "hi" }]), 100);
    expect(result.error).toMatchObject({ name: "NetworkError" });
    expect(errorText(result.error)).toContain('"Bearer ••••••••"');
    expect(errorText(result.error)).not.toMatch(/PASTEDHALF|SECONDHALF/);
  });
});

/* ------------------------------------------------------------------------ */
/* Notes from the reviews, given QA numbers in the QA_FINDINGS audit          */
/* ------------------------------------------------------------------------ */

describe("review notes given QA numbers (HTTP)", () => {
  beforeEach(() => jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] }));

  const ADDRESS_KEY = "sk-BASEURLKEY0123456789";

  it("a key written into the server address is masked in the network error (QA-064)", async () => {
    fetchMock.mockRestore(); // the real (guarded) fetch: it is fetch itself that quotes the address
    const direct = await settle(
      requestWithRetry(`http://user:${ADDRESS_KEY}@127.0.0.1:9/v1/chat/completions`, { method: "POST" }, { retries: 0 })
    );
    expect(direct.error).toMatchObject({ name: "NetworkError" });
    expect(errorText(direct.error)).toMatch(/includes credentials/);
    expect(errorText(direct.error)).not.toContain(ADDRESS_KEY);

    // As a person would meet it: the OpenAI-compatible address set with the key in it.
    const client = await settle(
      createOpenAIClient({ apiKey: "sk-the-key-field-0123456789", baseUrl: `http://user:${ADDRESS_KEY}@127.0.0.1:9/v1` }).chat([
        { role: "user", content: "hi" },
      ]),
      100
    );
    expect(errorText(client.error)).toMatch(/includes credentials/);
    expect(errorText(client.error)).not.toContain(ADDRESS_KEY);
  });

  it.each([
    ["double quotes", '"sk-proj-QUOTEDKEY0123456789"'],
    ["single quotes", "'sk-proj-QUOTEDKEY0123456789'"],
  ])("a key pasted with %s around it is masked when the server echoes it without them (QA-065)", (_label, stored) => {
    expect(redactSecrets("invalid key sk-proj-QUOTEDKEY0123456789 for this project", [stored])).toBe(
      "invalid key •••••••• for this project"
    );
  });

  // QA-070 (open, QA_FINDINGS.md): redactSecrets masks a key whole, as written
  // in an address (upper-case percent-encoding), form-encoded and JSON-escaped,
  // but not in lower-case percent-encoding, HTML-escaped, or inside a
  // Basic-auth value. Pinned with it.failing: it fails while the finding is
  // open; once fixed, make it an it.
  it.failing("QA-070: masks a key written in lower-case percent-encoding, HTML-escaped or inside a Basic-auth value", () => {
    const key = "sk-live/0123456789+abcdefXYZ=";
    const lowerPercent = encodeURIComponent(key).replace(/%[0-9A-F]{2}/g, (code) => code.toLowerCase());
    const htmlEscaped = key.replace(/\//g, "&#x2F;");
    const basic = Buffer.from(`user:${key}`).toString("base64");
    const masked = redactSecrets(`rejected ${lowerPercent}; <p>${htmlEscaped}</p>; Authorization: Basic ${basic}`, [key]);
    expect(masked).not.toContain(lowerPercent);
    expect(masked).not.toContain(htmlEscaped);
    expect(masked).not.toContain(basic);
  });

  // QA-071 (open, QA_FINDINGS.md): if the request is cancelled at the moment
  // fetch refuses a key-bearing header, requestWithRetry rethrows fetch's own
  // error, which quotes the header, instead of its masked network error. The
  // race is made certain here: the mock cancels and then refuses, as fetch
  // would. Pinned with it.failing: it fails while the finding is open; once
  // fixed, make it an it.
  it.failing("QA-071: a cancel at the moment fetch refuses a key-bearing header gives an error without the key", async () => {
    const pasted = "sk-ant-api03-PASTEDHALF\nSECONDHALF-0123456789abcdef";
    const cancel = new AbortController();
    fetchMock.mockImplementation(async () => {
      cancel.abort();
      throw new TypeError(`Headers.append: "${pasted}" is an invalid header value.`);
    });
    const result = await settle(
      requestWithRetry("http://127.0.0.1:9/v1/messages", { method: "POST", headers: { "x-api-key": pasted } }, { retries: 0, signal: cancel.signal })
    );
    expect(result.error).toBeDefined();
    expect(pasted.split("\n").filter((part) => errorText(result.error).includes(part))).toEqual([]);
  });

  // QA-072 (open, QA_FINDINGS.md): Node's fetch says only "fetch failed" and
  // keeps the reason (ENOTFOUND, ECONNREFUSED) in the error's cause, which
  // requestWithRetry drops. Pinned with it.failing: it fails while the finding
  // is open; once fixed, make it an it.
  it.failing("QA-072: a network failure says why it failed, from the cause fetch keeps aside", async () => {
    fetchMock.mockImplementation(async () => {
      throw Object.assign(new TypeError("fetch failed"), {
        cause: Object.assign(new Error("getaddrinfo ENOTFOUND api.example.invalid"), { code: "ENOTFOUND" }),
      });
    });
    const result = await settle(requestWithRetry("https://api.example.invalid/v1/models", { method: "GET" }, { retries: 0 }));
    expect(result.error).toMatchObject({ name: "NetworkError" });
    expect(errorText(result.error)).toMatch(/ENOTFOUND/);
  });

  it("reads the simulation engine's numbers sent as text, and still refuses text that is not a number (QA-066)", async () => {
    const idea = { title: "Solar lock", summary: "A lock", constraints: [], assumptions: [], targetUsers: [], environment: [], risks: [] } as unknown as ParsedIdeaInput;
    respond(json({ simulation: { summary: "Works", confidence: "65", attempts: [{ label: "A1", viability: "40" }, { label: "A2", viability: " 72.5 " }, { label: "A3", viability: "high" }] } }));
    const result = await settle(runExternalSimulation({ idea }, { baseUrl: "https://sim.example.test/", apiKey: KEYS.simulation, timeoutMs: 2_000 }));
    expect(result.value).toMatchObject({
      confidence: 65,
      attempts: [
        { label: "A1", viability: 40 },
        { label: "A2", viability: 72.5 },
        { label: "A3", viability: 0 },
      ],
    });
  });

  // QA-077 (open, QA_FINDINGS.md): materials.py's Wikidata lookup catches
  // URLError, HTTPError, TimeoutError and bad JSON, but a connection reset while
  // the body is read raises a bare OSError, which fails the material lookup
  // instead of finding nothing. Pinned with it.failing: it fails while the
  // finding is open; once fixed, make it an it.
  it.failing("QA-077: materials.py finds nothing, rather than failing, when the connection is reset mid-reply", () => {
    const labRunner = path.resolve(__dirname, "../../../../tools/lab-runner");
    const script = [
      "import json, sys, urllib.request",
      `sys.path.insert(0, ${JSON.stringify(labRunner)})`,
      "def reset(*a, **k):",
      "    raise ConnectionResetError(104, 'Connection reset by peer')",
      "urllib.request.urlopen = reset",
      "import materials",
      'print(json.dumps(materials.material_lookup({"name": "unobtainium", "offline": False})))',
    ].join("\n");
    const run = spawnSync("python3", ["-I", "-c", script], { encoding: "utf8", timeout: 20_000 });
    expect(run.stderr).toBe("");
    expect(JSON.parse(run.stdout)).toEqual({ error: expect.stringMatching(/No curated or Wikidata match for 'unobtainium'/) });
  });

  // QA-073 (open, QA_FINDINGS.md): openFDA's count request answering 200 with
  // no meta.results.total is still read as 0 reports (QA-051 fixed only a
  // failed status). Pinned with it.failing: it fails while the finding is open;
  // once fixed, make it an it.
  it.failing("QA-073: reports the adverse-event lookup as failed when the count reply has no total, not as zero reports", async () => {
    respond(byUrl([
      [/label\.json/, () => json({ results: [{ openfda: { brand_name: ["Advil"], generic_name: ["IBUPROFEN"] } }] })],
      [/count=/, () => json({ results: [{ term: "NAUSEA", count: 120 }] })],
      [/event\.json/, () => json({ meta: { disclaimer: "Do not rely on openFDA to make decisions" }, results: [{}] })],
    ]));
    const result = await settle(fetchOpenFda("Ibuprofen"));
    expect(result.error).toBeUndefined();
    expect(result.value).toMatchObject({ label: { brandName: "Advil" } });
    expect((result.value as { adverse?: unknown }).adverse).toBeUndefined();
  });
});
