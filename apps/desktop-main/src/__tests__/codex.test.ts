import { EventEmitter } from "node:events";
import fs from "node:fs";
import { PassThrough } from "node:stream";
import {
  CodexAppServerService,
  type CodexProcessLike,
} from "../integrations/codex.js";
import { resolveLlm } from "../integrations/llm.js";

type RpcRequest = {
  id: number | string;
  method: string;
  params: Record<string, unknown>;
};

class FakeCodexProcess extends EventEmitter implements CodexProcessLike {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly requests: RpcRequest[] = [];
  private inputBuffer = "";

  constructor(private readonly onRequest: (request: RpcRequest) => void) {
    super();
    this.stdin.on("data", (chunk: Buffer) => {
      this.inputBuffer += chunk.toString("utf8");
      const lines = this.inputBuffer.split("\n");
      this.inputBuffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const message = JSON.parse(line) as Partial<RpcRequest>;
        if (message.id === undefined || !message.method) continue;
        const request: RpcRequest = {
          id: message.id,
          method: message.method,
          params: message.params ?? {},
        };
        this.requests.push(request);
        this.onRequest(request);
      }
    });
  }

  respond(request: RpcRequest, result: unknown) {
    this.stdout.write(`${JSON.stringify({ id: request.id, result })}\n`);
  }

  notify(method: string, params: Record<string, unknown>) {
    this.stdout.write(`${JSON.stringify({ method, params })}\n`);
  }

  kill(_signal?: NodeJS.Signals | number) {
    return true;
  }
}

const initialize = (process: FakeCodexProcess, request: RpcRequest) => {
  if (request.method === "initialize") {
    process.respond(request, { userAgent: "fake-codex" });
    return true;
  }
  return false;
};

const createService = (
  process: FakeCodexProcess,
  options: { requestTimeoutMs?: number; turnTimeoutMs?: number } = {}
) =>
  new CodexAppServerService({
    spawnProcess: () => process,
    readVersion: async () => "codex-cli 0.144.5",
    requestTimeoutMs: options.requestTimeoutMs ?? 250,
    turnTimeoutMs: options.turnTimeoutMs ?? 250,
    loginTimeoutMs: 250,
  });

describe("Codex app-server integration", () => {
  it("resolves Codex without requiring an API key", () => {
    expect(resolveLlm({ llmProvider: "codex", codexModel: "gpt-5.4" })).toEqual({
      provider: "codex",
      apiKey: "",
      model: "gpt-5.4",
    });
  });

  it("returns a sanitized connected status", async () => {
    let process!: FakeCodexProcess;
    process = new FakeCodexProcess((request) => {
      if (initialize(process, request)) return;
      if (request.method === "account/read") {
        process.respond(request, {
          account: {
            type: "chatgpt",
            email: "builder@example.com",
            planType: "plus",
            accessToken: "must-not-leak",
          },
          requiresOpenaiAuth: true,
        });
      }
    });
    const service = createService(process);

    try {
      const status = await service.getStatus();
      expect(status).toEqual({
        installed: true,
        authenticated: true,
        authMethod: "chatgpt",
        accountLabel: "builder@example.com",
        planType: "plus",
        version: "codex-cli 0.144.5",
        message: "Connected to Codex as builder@example.com.",
      });
      expect(JSON.stringify(status)).not.toContain("must-not-leak");
    } finally {
      await service.dispose();
    }
  });

  it("buffers a fast managed-login completion notification", async () => {
    let process!: FakeCodexProcess;
    process = new FakeCodexProcess((request) => {
      if (initialize(process, request)) return;
      if (request.method === "account/login/start") {
        process.respond(request, {
          type: "chatgpt",
          loginId: "login-1",
          authUrl: "https://auth.openai.com/oauth/authorize?state=test",
        });
        process.notify("account/login/completed", {
          loginId: "login-1",
          success: true,
          error: null,
        });
      }
    });
    const service = createService(process);

    try {
      const login = await service.startChatGptLogin();
      expect(login.authUrl).toBe("https://auth.openai.com/oauth/authorize?state=test");
      await expect(login.completion).resolves.toBeUndefined();
    } finally {
      await service.dispose();
    }
  });

  it("handles turn completion before turn/start responds and removes temporary state", async () => {
    let temporaryCwd = "";
    let threadStartParams: Record<string, unknown> | undefined;
    let turnStartParams: Record<string, unknown> | undefined;
    let process!: FakeCodexProcess;
    process = new FakeCodexProcess((request) => {
      if (initialize(process, request)) return;
      if (request.method === "account/read") {
        process.respond(request, {
          account: { type: "chatgpt", email: null, planType: "free" },
          requiresOpenaiAuth: true,
        });
        return;
      }
      if (request.method === "thread/start") {
        threadStartParams = request.params;
        temporaryCwd = String(request.params.cwd);
        expect(fs.existsSync(temporaryCwd)).toBe(true);
        expect(fs.readdirSync(temporaryCwd)).toEqual([]);
        process.respond(request, { thread: { id: "thread-1" } });
        return;
      }
      if (request.method === "turn/start") {
        turnStartParams = request.params;
        process.notify("item/agentMessage/delta", {
          threadId: "thread-1",
          turnId: "turn-1",
          itemId: "message-1",
          delta: "race-safe response",
        });
        process.notify("turn/completed", {
          threadId: "thread-1",
          turn: {
            id: "turn-1",
            status: "completed",
            items: [{ id: "message-1", type: "agentMessage", text: "race-safe response" }],
          },
        });
        process.respond(request, { turn: { id: "turn-1" } });
        return;
      }
      if (request.method === "thread/delete") {
        process.respond(request, {});
      }
    });
    const service = createService(process);

    try {
      await expect(
        service.chat([
          { role: "system", content: "Return concise JSON." },
          { role: "user", content: "Assess this idea." },
        ])
      ).resolves.toBe("race-safe response");

      expect(threadStartParams).toMatchObject({
        approvalPolicy: "never",
        sandbox: "read-only",
        ephemeral: true,
        config: {
          features: { shell_tool: false, unified_exec: false, web_search: false },
          web_search: "disabled",
          history: { persistence: "none" },
        },
      });
      expect(String(threadStartParams?.developerInstructions)).toContain("Do not inspect files");
      expect(turnStartParams).toMatchObject({
        threadId: "thread-1",
        input: [{ type: "text", text: "USER:\nAssess this idea.", text_elements: [] }],
      });
      expect(fs.existsSync(temporaryCwd)).toBe(false);
      expect(process.requests.some((request) => request.method === "turn/interrupt")).toBe(false);
    } finally {
      await service.dispose();
    }
  });

  it("removes the request abort listener when a request times out", async () => {
    let process!: FakeCodexProcess;
    process = new FakeCodexProcess((request) => {
      initialize(process, request);
    });
    const service = createService(process, { requestTimeoutMs: 20 });
    const controller = new AbortController();
    const removeListener = jest.spyOn(controller.signal, "removeEventListener");

    try {
      const status = await service.getStatus(controller.signal);
      expect(status.installed).toBe(true);
      expect(status.authenticated).toBe(false);
      expect(status.message).toContain("app-server is unavailable");
      expect(removeListener).toHaveBeenCalledWith("abort", expect.any(Function));
    } finally {
      removeListener.mockRestore();
      await service.dispose();
    }
  });
});
