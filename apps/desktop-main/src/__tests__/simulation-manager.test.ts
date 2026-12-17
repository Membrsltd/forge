// The scenario check (simulation-manager.ts): which engine runs, the run from
// connectivity check to attempts to materials, how each failure is reported,
// and cancellation. No process is started and nothing leaves the machine: the
// AI provider and the external engine are a fake server behind a mocked
// global fetch, and the engine's progress connection is a stub WebSocket.
import { runSimulation } from "../simulation-manager.js";
import type { ParsedIdeaInput } from "../db.js";

const KEY = "sk-sim-test-key-4f9c2a7e";
const ENGINE_KEY = "eng-sim-key-81b3d0aa";
const IDEA = {
  title: "Solar-powered bike lock",
  summary: "A bike lock that charges from a small solar panel.",
  problem: "Locks run flat",
  solution: "Solar charging",
  targetUsers: ["Commuters"],
  environment: ["Outdoors"],
  risks: ["Panel too small in winter"],
  constraints: ["Under 500 g"],
  assumptions: ["Owner carries a phone"],
  keywords: ["solar", "lock"],
} as unknown as ParsedIdeaInput;

const AI = { llmProvider: "openai" as const, openaiApiKey: KEY, openaiModel: "gpt-4o-mini" };

// ------------------------------------------------------------ the fake server

type Call = { url: string; method: string; body: string; at: number };
type Reply = Response | "hang" | Error;
let calls: Call[] = [];
let route: (url: string, body: string, n: number) => Reply;

// Made in this realm, as the app's own fetch makes it: Jest's DOMException
// comes from another realm, where `instanceof Error` is false.
const abortError = () => Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const chat = (content: string) => json({ choices: [{ message: { content }, finish_reason: "stop" }] });
const attempt = (label: string, viability: number) =>
  chat(
    JSON.stringify({
      label,
      hypothesis: `${label} hypothesis`,
      approach: `${label} approach with a 2 W panel`,
      viability,
      blockers: [`${label} blocker`],
      nextSteps: [`${label} next step`],
    })
  );
// A new Response for each request: a body can be read only once, so one shared
// Response gave the materials only to the first run that asked, and a later run
// (in another test order) got "body already used" and retried.
const MATERIALS = () =>
  chat(
    JSON.stringify({ materials: [{ item: "Monocrystalline panel", quantity: "1 x 2 W", notes: "IP67", criticality: "high" }] })
  );

const isModels = (url: string) => /\/models$/.test(url);
const isChat = (url: string) => /\/chat\/completions$/.test(url);
const promptOf = (body: string) => {
  try {
    const messages = (JSON.parse(body) as { messages?: { content: string }[] }).messages ?? [];
    return messages.map((message) => message.content).join("\n");
  } catch {
    return "";
  }
};
const isMaterials = (body: string) => /bill of materials/.test(promptOf(body));
const chatCalls = () => calls.filter((call) => isChat(call.url));
const attemptCalls = () => chatCalls().filter((call) => !isMaterials(call.body));

/** A working AI provider: the connection test answers, three attempts (62, 91, 74), then the materials. */
const workingAi = (url: string, body: string): Reply => {
  if (isModels(url)) return json({ data: [{ id: "gpt-4o-mini" }] });
  if (isChat(url)) {
    if (isMaterials(body)) return MATERIALS();
    const n = attemptCalls().length;
    return attempt(`Path ${n}`, [62, 91, 74][(n - 1) % 3]);
  }
  return new Response("not found", { status: 404 });
};

beforeEach(() => {
  calls = [];
  route = workingAi;
  jest.useFakeTimers({ doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
  global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const signal = init?.signal ?? undefined;
    // A real fetch given a cancelled signal rejects without sending anything.
    if (signal?.aborted) throw abortError();
    const body = typeof init?.body === "string" ? init.body : "";
    calls.push({ url, method: init?.method ?? "GET", body, at: Date.now() });
    const reply = route(url, body, calls.length);
    if (reply === "hang") {
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(abortError()), { once: true });
      });
    }
    if (reply instanceof Error) throw reply;
    return reply;
  }) as unknown as typeof fetch;
});

afterEach(() => {
  jest.useRealTimers();
});

/** Runs fake time forward until the promise settles; says how long (in fake time) it took. */
const settle = async <T,>(promise: Promise<T>, maxMs = 600_000, stepMs = 25) => {
  let done = false;
  let value: T | undefined;
  let error: unknown;
  promise.then(
    (result) => {
      done = true;
      value = result;
    },
    (failure) => {
      done = true;
      error = failure;
    }
  );
  let elapsed = 0;
  await jest.advanceTimersByTimeAsync(0);
  while (!done && elapsed < maxMs) {
    await jest.advanceTimersByTimeAsync(stepMs);
    elapsed += stepMs;
  }
  return { done, value, error, elapsed };
};

/** Lets the run go until `when` is true, then cancels it; returns how the run ended and how long after the cancel. */
const cancelWhen = async (run: (signal: AbortSignal) => Promise<unknown>, when: () => boolean) => {
  const controller = new AbortController();
  const outcome = settle(run(controller.signal).finally(() => undefined));
  let waited = 0;
  while (!when() && waited < 600_000) {
    await jest.advanceTimersByTimeAsync(25);
    waited += 25;
  }
  expect(when()).toBe(true);
  const sentBeforeCancel = calls.length;
  controller.abort();
  const cancelledAt = Date.now();
  const result = await outcome;
  return { ...result, afterCancelMs: Date.now() - cancelledAt, sentBeforeCancel };
};

const log: string[] = [];
const onAttempt = (message: string) => log.push(message);
beforeEach(() => {
  log.length = 0;
});

// --------------------------------------------------------------------- tests

describe("simulation lifecycle (simulation-manager.ts)", () => {
  it("with an AI connected: checks the connection, runs each attempt, asks for materials, and reports the best path", async () => {
    const { value, error } = await settle(runSimulation(IDEA, { ...AI, simulationViabilityThreshold: 85 }, { onAttempt, attempts: 3 }));
    expect(error).toBeUndefined();
    const result = value!;
    // The order of requests: the connection test, three attempts, then the materials.
    expect(calls.map((call) => (isModels(call.url) ? "models" : isMaterials(call.body) ? "materials" : "attempt"))).toEqual([
      "models",
      "attempt",
      "attempt",
      "attempt",
      "materials",
    ]);
    expect(result.message).toBe("Simulation generated with OpenAI.");
    expect(result.simulation.engine).toBe("openai");
    expect(result.simulation.engineLabel).toBe("OpenAI");
    expect(result.simulation.attempts?.map((a) => [a.label, a.viability])).toEqual([
      ["Path 1", 62],
      ["Path 2", 91],
      ["Path 3", 74],
    ]);
    expect(result.simulation.confidence).toBe(91);
    expect(result.simulation.success).toBe(true);
    expect(result.simulation.recommendedPath).toBe("Path 2 approach with a 2 W panel");
    expect(result.simulation.summary).toContain("Most viable path: Path 2");
    expect(result.simulation.findings).toEqual(["Top path: Path 2.", "Path 2 next step", "Path 2 blocker"]);
    expect(result.simulation.materials).toEqual([
      { item: "Monocrystalline panel", quantity: "1 x 2 W", notes: "IP67", criticality: "high" },
    ]);
    expect(result.simulation.timeline?.map((step) => step.status)).toEqual(["completed", "completed", "completed"]);
    // The job log tells the story in order.
    const at = (text: string) => log.findIndex((line) => line.includes(text));
    expect(at("connectivity check: OK")).toBeGreaterThanOrEqual(0);
    expect(at("connectivity check: OK")).toBeLessThan(at("Simulation testing"));
    expect(at("Attempt 1 result: Path 1 viability 62/100")).toBeLessThan(at("Attempt 3 result: Path 3 viability 74/100"));
    expect(log).toContain("New top candidate: Path 2 (91/100).");
    // The key goes in the request headers only, never in the log or the result.
    expect(JSON.stringify(log)).not.toContain(KEY);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it("an idea's attempt that repeats one from an earlier run is skipped, not counted twice", async () => {
    const crypto = await import("node:crypto");
    const signature = crypto
      .createHash("sha256")
      .update("Path 1::Path 1 approach with a 2 W panel".toLowerCase())
      .digest("hex");
    const { value } = await settle(
      runSimulation(IDEA, AI, { onAttempt, attempts: 3, previousAttempts: [{ signature, label: "Path 1", approach: "x" }] })
    );
    expect(log).toContain("Skipped duplicate attempt: Path 1");
    // The repeat is not kept, and one more attempt is asked for in its place.
    expect(value!.simulation.attempts?.map((a) => a.label)).toEqual(["Path 2", "Path 3", "Path 4"]);
    expect(attemptCalls()).toHaveLength(4);
  });

  it("below the target confidence, says no approach reached it and gives no recommended path", async () => {
    const { value } = await settle(runSimulation(IDEA, { ...AI, simulationViabilityThreshold: 95 }, { attempts: 3 }));
    expect(value!.simulation.success).toBe(false);
    expect(value!.simulation.recommendedPath).toBeUndefined();
    expect(value!.simulation.summary).toBe("No approach reached 95% confidence after 3 attempts.");
    expect(value!.simulation.confidence).toBe(91);
  });

  it.each([
    ["useMockAgents", { ...AI, useMockAgents: true }, "mock", "Mock (offline)"],
    ["the mock engine", { ...AI, simulationEngine: "mock" as const }, "mock", "Mock (offline)"],
    ["the engine switched off", { ...AI, simulationEngine: "disabled" as const }, "disabled", "Not run"],
    ["no AI set up (auto)", {}, "disabled", "Not run"],
  ])("with %s, runs that engine and sends no request", async (_name, config, engine, label) => {
    const { value } = await settle(runSimulation(IDEA, config, { onAttempt, attempts: 3 }));
    expect(value!.simulation.engine).toBe(engine);
    expect(value!.simulation.engineLabel).toBe(label);
    expect(value!.message).toBe(`Simulation generated with ${label}.`);
    expect(calls).toEqual([]);
  });

  describe("the external engine", () => {
    class StubSocket {
      static opened: string[] = [];
      onmessage: ((event: { data: unknown }) => void) | null = null;
      onerror: (() => void) | null = null;
      closed = false;
      constructor(url: string) {
        StubSocket.opened.push(url);
      }
      close() {
        this.closed = true;
      }
    }
    const realWebSocket = (globalThis as { WebSocket?: unknown }).WebSocket;
    beforeEach(() => {
      StubSocket.opened = [];
      (globalThis as { WebSocket?: unknown }).WebSocket = StubSocket;
    });
    afterEach(() => {
      (globalThis as { WebSocket?: unknown }).WebSocket = realWebSocket;
    });
    const ENGINE = { simulationEngine: "external" as const, simulationBaseUrl: "http://sim-engine.test", simulationApiKey: ENGINE_KEY };

    it("posts the idea to the engine and reads its answer", async () => {
      route = (url) =>
        url === "http://sim-engine.test/simulate"
          ? json({ simulation: { summary: "Engine says yes", findings: ["Holds charge"], confidence: 77.4, success: true, recommendedPath: "Path B" } })
          : new Response("no", { status: 404 });
      const { value } = await settle(runSimulation(IDEA, ENGINE, { onAttempt, attempts: 2 }));
      expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual(["POST http://sim-engine.test/simulate"]);
      expect((JSON.parse(calls[0].body) as { idea: { title: string } }).idea.title).toBe("Solar-powered bike lock");
      expect(value!.simulation).toMatchObject({
        summary: "Engine says yes",
        findings: ["Holds charge"],
        confidence: 77,
        success: true,
        recommendedPath: "Path B",
        engine: "external",
        engineLabel: "External engine",
      });
      expect(log[0]).toBe("External engine engaged. Running simulation...");
      expect(StubSocket.opened).toHaveLength(1);
    });

    it("with no engine address, reports it did not run and sends nothing", async () => {
      const { value } = await settle(runSimulation(IDEA, { simulationEngine: "external" }, { onAttempt }));
      expect(value!.message).toBe("Simulation failed (External engine): Simulation engine base URL missing.");
      expect(value!.simulation).toMatchObject({ engine: "disabled", engineLabel: "Not run", confidence: 0 });
      expect(calls).toEqual([]);
    });

    it("an engine error is reported as not run, without the engine's key", async () => {
      route = () => new Response(`bad key ${ENGINE_KEY}`, { status: 401 });
      const { value } = await settle(runSimulation(IDEA, ENGINE, { onAttempt }));
      expect(value!.message).toMatch(/^Simulation failed \(External engine\): External simulation error: 401/);
      expect(value!.simulation).toMatchObject({ engine: "disabled", engineLabel: "Not run", confidence: 0 });
      expect(JSON.stringify(value)).not.toContain(ENGINE_KEY);
    });
  });
});

describe("simulation failures", () => {
  it("an AI that cannot be reached at the connection check: the check is skipped, no attempt is sent", async () => {
    route = (url) => (isModels(url) ? new TypeError("fetch failed") : workingAi(url, ""));
    const { value } = await settle(runSimulation(IDEA, AI, { onAttempt, attempts: 3 }));
    expect(value!.simulation).toMatchObject({ engine: "disabled", engineLabel: "Not run", confidence: 0 });
    expect(log.some((line) => /^OpenAI could not be reached: .*Skipping the scenario check\.$/.test(line))).toBe(true);
    expect(chatCalls()).toEqual([]);
  });

  it("a rejected key during the attempts is reported as an authentication error", async () => {
    route = (url) => (isChat(url) ? json({ error: { message: `Incorrect API key provided: ${KEY}` } }, 401) : workingAi(url, ""));
    const { value } = await settle(runSimulation(IDEA, AI, { onAttempt, attempts: 3 }));
    expect(value!.message).toBe("Simulation failed (OpenAI): authentication error. Check your API key.");
    expect(value!.simulation).toMatchObject({ engine: "disabled", engineLabel: "Not run", confidence: 0 });
    expect(attemptCalls()).toHaveLength(1); // a 401 is not retried
    expect(JSON.stringify([value, log])).not.toContain(KEY);
  });

  it("an AI that drops off the network mid-run: retried, then the check is skipped, not scored", async () => {
    route = (url, body) => (isChat(url) ? new TypeError("fetch failed") : workingAi(url, body));
    const { value, done } = await settle(runSimulation(IDEA, AI, { onAttempt, attempts: 3 }));
    expect(done).toBe(true);
    expect(value!.message).toMatch(/^Scenario check skipped: the AI could not be reached \(Network error: fetch failed\)\.$/);
    expect(value!.simulation).toMatchObject({ engine: "disabled", engineLabel: "Not run", confidence: 0 });
    expect(log.filter((line) => line.startsWith("Network instability detected. Retrying"))).toEqual([
      "Network instability detected. Retrying (1/2)...",
      "Network instability detected. Retrying (2/2)...",
    ]);
    // Three tries of the first attempt (each one requestWithRetry's 3 sends), and no second attempt.
    expect(attemptCalls()).toHaveLength(9);
  });

  it("answers that are never in the requested format: reported as not run, not scored as made-up results", async () => {
    route = (url, body) =>
      isChat(url) && !isMaterials(body) ? chat("I think this is a promising idea overall.") : workingAi(url, body);
    const { value } = await settle(runSimulation(IDEA, AI, { onAttempt, attempts: 3 }));
    expect(value!.message).toBe("Simulation failed (OpenAI): The AI did not return usable scenario results.");
    expect(value!.simulation).toMatchObject({ engine: "disabled", engineLabel: "Not run", confidence: 0 });
  });

  it("a server error that persists: reported as not run, with the status", async () => {
    route = (url, body) => (isChat(url) ? new Response("upstream down", { status: 500 }) : workingAi(url, body));
    const { value } = await settle(runSimulation(IDEA, AI, { onAttempt, attempts: 3 }));
    expect(value!.message).toMatch(/^Simulation failed \(OpenAI\): OpenAI error: 500/);
    expect(value!.simulation).toMatchObject({ engine: "disabled", engineLabel: "Not run", confidence: 0 });
  });

  it("an empty answer on both of OpenAI's endpoints: the restricted high-level fallback, said so", async () => {
    route = (url, body) =>
      isChat(url) && !isMaterials(body)
        ? json({ choices: [{ message: { content: "" }, finish_reason: "stop" }] })
        : /\/responses$/.test(url)
          ? json({ output: [] })
          : workingAi(url, body);
    const { value } = await settle(runSimulation(IDEA, AI, { onAttempt, attempts: 3 }));
    expect(calls.some((call) => /\/responses$/.test(call.url))).toBe(true);
    expect(value!.message).toBe("Simulation restricted by model safety policy. High-level fallback used.");
    expect(value!.simulation.engine).toBe("openai");
    expect(log).toContain("Primary model returned empty/blocked output. Adjust the simulation model or scope.");
  });

  it("a refusal comes back as text: never scored, reported as not run", async () => {
    route = (url, body) =>
      isChat(url) && !isMaterials(body)
        ? json({ choices: [{ message: { content: null, refusal: "I can't help with that." }, finish_reason: "stop" }] })
        : workingAi(url, body);
    const { value } = await settle(runSimulation(IDEA, AI, { onAttempt, attempts: 3 }));
    expect(value!.message).toBe("Simulation failed (OpenAI): The AI did not return usable scenario results.");
    expect(value!.simulation).toMatchObject({ engine: "disabled", engineLabel: "Not run", confidence: 0 });
  });

  // QA-076 (open, QA_FINDINGS.md): the OpenAI client hands a refusal back as
  // the reply's text, so the scenario check logs it as an attempt ("Attempt 1
  // result: … viability 45/100", "Approach: I can't help with that.") before
  // reporting the check as not run. The result is right; the job log is not.
  // Pinned with it.failing: it fails while the finding is open; once fixed,
  // make it an it.
  it.failing("QA-076: a refusal is not logged as an attempt", async () => {
    route = (url, body) =>
      isChat(url) && !isMaterials(body)
        ? json({ choices: [{ message: { content: null, refusal: "I can't help with that." }, finish_reason: "stop" }] })
        : workingAi(url, body);
    const { value } = await settle(runSimulation(IDEA, AI, { onAttempt, attempts: 3 }));
    expect(value!.simulation).toMatchObject({ engine: "disabled", engineLabel: "Not run" });
    expect(log.filter((line) => /^Attempt \d+ result:|^Approach: I can't help/.test(line))).toEqual([]);
  });

  it("materials the AI cannot give fall back to the built-in plan, and the run still completes", async () => {
    route = (url, body) => (isChat(url) && isMaterials(body) ? chat("no json here") : workingAi(url, body));
    const { value } = await settle(runSimulation(IDEA, AI, { attempts: 3 }));
    expect(value!.simulation.engine).toBe("openai");
    expect(value!.simulation.materials?.length).toBeGreaterThan(0);
    expect(value!.simulation.materials?.[0].item).not.toBe("Monocrystalline panel");
  });
});

describe("guarantee mode (keep searching until the target or the time budget)", () => {
  const GUARANTEE = { ...AI, simulationGuaranteeMode: true, simulationViabilityThreshold: 85 };

  it("a failed connection check does not stop the run: it retries during the simulation and reaches the target", async () => {
    route = (url, body) => (isModels(url) ? new Response("upstream down", { status: 500 }) : workingAi(url, body));
    const { value, error } = await settle(runSimulation(IDEA, GUARANTEE, { onAttempt, attempts: 3 }));
    expect(error).toBeUndefined();
    expect(log.some((line) => /^OpenAI connectivity check failed: .*Retrying during simulation\.$/.test(line))).toBe(true);
    expect(log).toContain("Guarantee mode active. Searching until 85% confidence or time budget is reached.");
    expect(value!.simulation.engine).toBe("openai");
    expect(value!.simulation.success).toBe(true);
    // At least three attempts in guarantee mode, and it stops once the target is met.
    expect(value!.simulation.attempts?.map((a) => a.viability)).toEqual([62, 91, 74]);
    expect(log).toContain("Target confidence 85% reached.");
    expect(value!.message).toMatch(/^Simulation generated with OpenAI\. OpenAI connectivity check failed: 500/);
  });

  it("an AI that stays off the network: retries until the time budget, then reports the check as not run", async () => {
    route = (url, body) => (isChat(url) ? new TypeError("fetch failed") : workingAi(url, body));
    const { value, done } = await settle(runSimulation(IDEA, { ...GUARANTEE, simulationTimeBudgetMinutes: 1 }, { onAttempt, attempts: 3 }));
    expect(done).toBe(true);
    expect(value!.message).toBe("Simulation failed (OpenAI): Network error: time budget exhausted.");
    expect(value!.simulation).toMatchObject({ engine: "disabled", engineLabel: "Not run", confidence: 0, findings: [] });
    expect(log).toContain("OpenAI network error: Network error: time budget exhausted.. Time budget exhausted; retry when online.");
    // Past the usual two retries it keeps going, and says so once.
    expect(log.filter((line) => line === "Network instability persists. Continuing retries within time budget.")).toHaveLength(1);
    expect(attemptCalls().length).toBeGreaterThan(6);
  });
});

describe("guarantee mode, further", () => {
  const GUARANTEE = { ...AI, simulationGuaranteeMode: true, simulationViabilityThreshold: 95 };

  it("keeps proposing new approaches past the listed attempts until one reaches the target", async () => {
    const viabilities = [62, 70, 74, 80, 96];
    route = (url, body) => {
      if (isChat(url) && !isMaterials(body)) {
        const n = attemptCalls().length;
        return attempt(`Path ${n}`, viabilities[n - 1] ?? 50);
      }
      return workingAi(url, body);
    };
    const { value } = await settle(runSimulation(IDEA, GUARANTEE, { onAttempt, attempts: 3 }));
    expect(value!.simulation.attempts?.map((a) => a.viability)).toEqual(viabilities);
    expect(value!.simulation.success).toBe(true);
    expect(log.some((line) => line.startsWith("Simulation testing Exploration 4: Propose a new approach"))).toBe(true);
    expect(log).toContain("Target confidence 95% reached.");
  });

  it("says the network instability persists only after its three quiet retries", async () => {
    route = (url, body) => (isChat(url) ? new TypeError("fetch failed") : workingAi(url, body));
    let sentAtNotice = -1;
    const noticeLog = (message: string) => {
      if (message === "Network instability persists. Continuing retries within time budget." && sentAtNotice < 0) sentAtNotice = attemptCalls().length;
      onAttempt(message);
    };
    await settle(runSimulation(IDEA, { ...GUARANTEE, simulationTimeBudgetMinutes: 1 }, { onAttempt: noticeLog, attempts: 3 }));
    // Four tries of the attempt (the first and three retries), each sent twice by the client, before the notice.
    expect(sentAtNotice).toBe(8);
    // Guarantee mode does not count the quiet retries out loud.
    expect(log.some((line) => line.startsWith("Network instability detected."))).toBe(false);
  });
});

describe("simulation cancellation", () => {
  const run = (config: Parameters<typeof runSimulation>[1] = AI) => (signal: AbortSignal) =>
    runSimulation(IDEA, config, { signal, onAttempt, attempts: 3 });
  const expectCancelled = (outcome: { done: boolean; error: unknown; value: unknown; afterCancelMs: number; sentBeforeCancel: number }) => {
    expect(outcome.done).toBe(true);
    // A cancelled run is a cancellation, never a result: a result would be saved over the report's last one.
    expect(outcome.value).toBeUndefined();
    expect((outcome.error as Error | undefined)?.name).toBe("AbortError");
    expect(outcome.afterCancelMs).toBeLessThan(100);
    // Nothing is sent after the cancel.
    expect(calls).toHaveLength(outcome.sentBeforeCancel);
  };

  it("cancelled while an attempt is waiting on the AI: stops at once with AbortError", async () => {
    route = (url, body) => (isChat(url) && attemptCalls().length === 2 ? "hang" : workingAi(url, body));
    const outcome = await cancelWhen(run(), () => attemptCalls().length === 2);
    expectCancelled(outcome);
  });

  it("cancelled during the connection check: AbortError, not a skipped check", async () => {
    route = (url, body) => (isModels(url) ? "hang" : workingAi(url, body));
    const outcome = await cancelWhen(run(), () => calls.some((call) => isModels(call.url)));
    expectCancelled(outcome);
    expect(log.some((line) => /could not be reached/.test(line))).toBe(false);
  });

  it("cancelled while the materials are being asked for: AbortError, not a finished result", async () => {
    route = (url, body) => (isChat(url) && isMaterials(body) ? "hang" : workingAi(url, body));
    const outcome = await cancelWhen(run(), () => chatCalls().some((call) => isMaterials(call.body)));
    expectCancelled(outcome);
  });

  it("cancelled while waiting to retry after a network drop: stops at once, does not wait out the pause", async () => {
    route = (url, body) => (isChat(url) ? new TypeError("fetch failed") : workingAi(url, body));
    const outcome = await cancelWhen(run(), () => log.includes("Network instability detected. Retrying (1/2)..."));
    expectCancelled(outcome);
  });

  it("cancelled during the external engine's run: AbortError, at once", async () => {
    const realWebSocket = (globalThis as { WebSocket?: unknown }).WebSocket;
    (globalThis as { WebSocket?: unknown }).WebSocket = class {
      onmessage = null;
      onerror = null;
      close() {}
    };
    try {
      route = () => "hang";
      const outcome = await cancelWhen(
        run({ simulationEngine: "external", simulationBaseUrl: "http://sim-engine.test" }),
        () => calls.length === 1
      );
      expectCancelled(outcome);
    } finally {
      (globalThis as { WebSocket?: unknown }).WebSocket = realWebSocket;
    }
  });

  it.each([
    ["useMockAgents", { useMockAgents: true }],
    ["the mock engine", { simulationEngine: "mock" as const }],
    ["the engine switched off", { simulationEngine: "disabled" as const }],
    ["the external engine", { simulationEngine: "external" as const, simulationBaseUrl: "http://sim-engine.test" }],
  ])("already cancelled before it starts, with %s: AbortError, not a result, and nothing sent", async (_name, config) => {
    // These engines send no connection check, so only the check at the start can stop them.
    const controller = new AbortController();
    controller.abort();
    const { error, value } = await settle(runSimulation(IDEA, config, { signal: controller.signal, onAttempt, attempts: 3 }));
    expect(value).toBeUndefined();
    expect((error as Error | undefined)?.name).toBe("AbortError");
    expect(calls).toEqual([]);
    expect(log).toEqual([]);
  });

  it("already cancelled before it starts: AbortError and nothing sent", async () => {
    const controller = new AbortController();
    controller.abort();
    const { error, value } = await settle(runSimulation(IDEA, AI, { signal: controller.signal, onAttempt, attempts: 3 }));
    expect(value).toBeUndefined();
    expect((error as Error | undefined)?.name).toBe("AbortError");
    expect(calls).toEqual([]);
  });
});
