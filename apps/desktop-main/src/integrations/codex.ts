import { EventEmitter } from "node:events";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import type { Readable, Writable } from "node:stream";

export type CodexAuthMethod = "none" | "chatgpt" | "apiKey" | "other";

export type CodexStatus = {
  installed: boolean;
  authenticated: boolean;
  authMethod: CodexAuthMethod;
  accountLabel?: string;
  planType?: string;
  version?: string;
  message: string;
};

type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

type RpcId = number | string;

type RpcMessage = {
  id?: RpcId;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { code?: number; message?: string };
};

export type CodexProcessLike = EventEmitter & {
  stdin: Writable;
  stdout: Readable;
  stderr: Readable;
  kill: (signal?: NodeJS.Signals | number) => boolean;
};

type PendingRequest = {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  signal?: AbortSignal;
  abortListener?: () => void;
};

type LoginNotification = {
  loginId: string | null;
  success: boolean;
  error: string | null;
};

type LoginWaiter = {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

type TurnCollector = {
  threadId: string;
  turnId?: string;
  itemOrder: string[];
  itemText: Map<string, string>;
  resolve: (text: string) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
  signal?: AbortSignal;
  abortListener?: () => void;
};

type TurnCollectorHandle = {
  collector: TurnCollector;
  completion: Promise<string>;
};

type AccountResponse = {
  account:
    | null
    | {
        type?: string;
        email?: string | null;
        planType?: string | null;
      };
  requiresOpenaiAuth?: boolean;
};

export type CodexAppServerOptions = {
  executable?: string;
  spawnProcess?: (executable: string) => CodexProcessLike;
  readVersion?: (executable: string) => Promise<string>;
  requestTimeoutMs?: number;
  turnTimeoutMs?: number;
  loginTimeoutMs?: number;
};

export type CodexLoginAttempt = {
  loginId: string;
  authUrl: string;
  completion: Promise<void>;
};

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const DEFAULT_TURN_TIMEOUT_MS = 180_000;
const DEFAULT_LOGIN_TIMEOUT_MS = 5 * 60_000;

const TEXT_ONLY_INSTRUCTIONS =
  "You are the text-generation engine for FeasibilityAI. Use only the messages supplied by the application. Return text only. Do not inspect files, execute commands, browse the web, call tools, modify the environment, or request approvals.";

const createAbortError = (message = "Codex request was cancelled.") => {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
};

const toErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error && error.message.trim() ? error.message : fallback;

const defaultSpawnProcess = (executable: string): CodexProcessLike =>
  spawn(executable, ["app-server", "--listen", "stdio://"], {
    cwd: process.cwd(),
    env: process.env,
    shell: process.platform === "win32",
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  }) as CodexProcessLike;

const defaultReadVersion = (executable: string) =>
  new Promise<string>((resolve, reject) => {
    execFile(
      executable,
      ["--version"],
      { timeout: 5_000, windowsHide: true, shell: process.platform === "win32" },
      (error, stdout) => {
        if (error) {
          reject(error);
          return;
        }
        const version = stdout.trim();
        if (!version) {
          reject(new Error("Codex CLI returned an empty version."));
          return;
        }
        resolve(version);
      }
    );
  });

const parseAccountStatus = (version: string, response: AccountResponse): CodexStatus => {
  const account = response.account;
  if (!account) {
    return {
      installed: true,
      authenticated: false,
      authMethod: "none",
      version,
      message: "Codex is installed. Sign in with ChatGPT to connect it.",
    };
  }

  if (account.type === "chatgpt") {
    const accountLabel = account.email?.trim() || "ChatGPT account";
    const planType = account.planType?.trim() || undefined;
    return {
      installed: true,
      authenticated: true,
      authMethod: "chatgpt",
      accountLabel,
      planType,
      version,
      message: `Connected to Codex as ${accountLabel}.`,
    };
  }

  if (account.type === "apiKey") {
    return {
      installed: true,
      authenticated: true,
      authMethod: "apiKey",
      accountLabel: "OpenAI API key",
      version,
      message: "Codex is connected with an OpenAI API key.",
    };
  }

  return {
    installed: true,
    authenticated: true,
    authMethod: "other",
    accountLabel: account.type || "Configured account",
    planType: account.planType?.trim() || undefined,
    version,
    message: "Codex is connected with a configured account.",
  };
};

const validateAuthUrl = (value: string) => {
  const url = new URL(value);
  const hostname = url.hostname.toLowerCase();
  const allowedHost =
    hostname === "chatgpt.com" ||
    hostname.endsWith(".chatgpt.com") ||
    hostname === "openai.com" ||
    hostname.endsWith(".openai.com");
  if (url.protocol !== "https:" || !allowedHost) {
    throw new Error("Codex returned an unexpected sign-in URL.");
  }
  return url.toString();
};

export class CodexAppServerService {
  private readonly executable: string;
  private readonly spawnProcess: (executable: string) => CodexProcessLike;
  private readonly readVersion: (executable: string) => Promise<string>;
  private readonly requestTimeoutMs: number;
  private readonly turnTimeoutMs: number;
  private readonly loginTimeoutMs: number;
  private process?: CodexProcessLike;
  private lineReader?: readline.Interface;
  private startPromise?: Promise<void>;
  private version?: string;
  private nextRequestId = 1;
  private readonly pendingRequests = new Map<string, PendingRequest>();
  private readonly loginWaiters = new Map<string, LoginWaiter>();
  private readonly loginNotifications = new Map<string, LoginNotification>();
  private readonly turnCollectors = new Map<string, TurnCollector>();

  constructor(options: CodexAppServerOptions = {}) {
    this.executable = options.executable?.trim() || process.env.CODEX_BIN?.trim() || "codex";
    this.spawnProcess = options.spawnProcess ?? defaultSpawnProcess;
    this.readVersion = options.readVersion ?? defaultReadVersion;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.turnTimeoutMs = options.turnTimeoutMs ?? DEFAULT_TURN_TIMEOUT_MS;
    this.loginTimeoutMs = options.loginTimeoutMs ?? DEFAULT_LOGIN_TIMEOUT_MS;
  }

  async getStatus(signal?: AbortSignal): Promise<CodexStatus> {
    if (signal?.aborted) throw createAbortError();
    let version: string;
    try {
      version = await this.getVersion();
    } catch {
      return {
        installed: false,
        authenticated: false,
        authMethod: "none",
        message: "Codex CLI is not installed or is not available on PATH.",
      };
    }

    if (signal?.aborted) throw createAbortError();
    try {
      const response = await this.request<AccountResponse>("account/read", {
        refreshToken: false,
      }, this.requestTimeoutMs, signal);
      return parseAccountStatus(version, response);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") throw error;
      return {
        installed: true,
        authenticated: false,
        authMethod: "none",
        version,
        message: "Codex is installed, but its app-server is unavailable. Restart Codex and try again.",
      };
    }
  }

  async startChatGptLogin(): Promise<CodexLoginAttempt> {
    await this.getVersion();
    const response = await this.request<{
      type?: string;
      loginId?: string;
      authUrl?: string;
    }>("account/login/start", {
      type: "chatgpt",
      useHostedLoginSuccessPage: true,
      appBrand: "codex",
    });

    if (response.type !== "chatgpt" || !response.loginId || !response.authUrl) {
      throw new Error("Codex did not return a valid ChatGPT sign-in attempt.");
    }

    const authUrl = validateAuthUrl(response.authUrl);
    const completion = this.waitForLogin(response.loginId);
    return { loginId: response.loginId, authUrl, completion };
  }

  async cancelLogin(loginId: string): Promise<void> {
    if (!loginId) return;
    await this.request("account/login/cancel", { loginId }, 10_000).catch(() => undefined);
    this.rejectLogin(loginId, new Error("Codex sign-in was cancelled."));
  }

  async logout(): Promise<CodexStatus> {
    await this.request("account/logout", {});
    return this.getStatus();
  }

  async chat(
    messages: ChatMessage[],
    options: { model?: string; signal?: AbortSignal; timeoutMs?: number } = {}
  ): Promise<string> {
    if (options.signal?.aborted) {
      throw createAbortError();
    }

    const status = await this.getStatus(options.signal);
    if (!status.installed) {
      throw new Error("Codex CLI is not installed or is not available on PATH.");
    }
    if (!status.authenticated) {
      throw new Error("Codex is not connected. Sign in with ChatGPT first.");
    }

    const tempDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "feasibilityai-codex-"));
    let threadId: string | undefined;
    let turnId: string | undefined;
    let turnCompleted = false;
    try {
      const systemInstructions = messages
        .filter((message) => message.role === "system")
        .map((message) => message.content.trim())
        .filter(Boolean);
      const conversation = messages
        .filter((message) => message.role !== "system")
        .map((message) => `${message.role.toUpperCase()}:\n${message.content}`)
        .join("\n\n")
        .trim();

      if (!conversation) {
        throw new Error("Codex chat requires at least one user or assistant message.");
      }

      const threadResponse = await this.request<{
        thread?: { id?: string };
      }>(
        "thread/start",
        {
          model: options.model,
          cwd: tempDirectory,
          approvalPolicy: "never",
          sandbox: "read-only",
          ephemeral: true,
          config: {
            features: {
              shell_tool: false,
              unified_exec: false,
              web_search: false,
              apps: false,
              browser_use: false,
              computer_use: false,
              image_generation: false,
              multi_agent: false,
            },
            web_search: "disabled",
            history: { persistence: "none" },
          },
          developerInstructions: [TEXT_ONLY_INSTRUCTIONS, ...systemInstructions].join("\n\n"),
        },
        this.requestTimeoutMs,
        options.signal
      );
      threadId = threadResponse.thread?.id;
      if (!threadId) {
        throw new Error("Codex did not return a thread id.");
      }

      const { collector, completion } = this.createTurnCollector(
        threadId,
        options.timeoutMs ?? this.turnTimeoutMs,
        options.signal
      );
      try {
        const turnResponse = await this.request<{
          turn?: { id?: string };
        }>(
          "turn/start",
          {
            threadId,
            input: [{ type: "text", text: conversation, text_elements: [] }],
          },
          this.requestTimeoutMs,
          options.signal
        );
        turnId = turnResponse.turn?.id;
        if (!turnId) {
          throw new Error("Codex did not return a turn id.");
        }
        collector.turnId = turnId;
        const response = await completion;
        turnCompleted = true;
        return response;
      } catch (error) {
        this.finishTurnCollector(
          threadId,
          error instanceof Error ? error : new Error("Codex turn failed.")
        );
        throw error;
      }
    } finally {
      if (threadId && turnId && !turnCompleted) {
        await this.request("turn/interrupt", { threadId, turnId }, 5_000).catch(() => undefined);
      }
      if (threadId) {
        await this.request("thread/delete", { threadId }, 5_000).catch(async () => {
          await this.request("thread/unsubscribe", { threadId }, 5_000).catch(() => undefined);
        });
      }
      await fs.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  async dispose(): Promise<void> {
    const error = new Error("Codex app-server was stopped.");
    this.rejectAll(error);
    this.lineReader?.close();
    this.lineReader = undefined;
    const child = this.process;
    this.process = undefined;
    this.startPromise = undefined;
    if (child) {
      child.stdin.end();
      child.kill();
    }
  }

  private async getVersion() {
    if (!this.version) {
      this.version = await this.readVersion(this.executable);
    }
    return this.version;
  }

  private async ensureStarted() {
    if (this.startPromise) {
      await this.startPromise;
      return;
    }
    if (this.process) return;
    this.startPromise = this.startProcess().finally(() => {
      this.startPromise = undefined;
    });
    await this.startPromise;
  }

  private async startProcess() {
    const child = this.spawnProcess(this.executable);
    this.process = child;
    this.lineReader = readline.createInterface({ input: child.stdout });
    this.lineReader.on("line", (line) => this.handleLine(line));
    child.stdin.on("error", (error: Error) => this.handleProcessFailure(child, error));
    child.stdout.on("error", (error: Error) => this.handleProcessFailure(child, error));
    child.once("error", (error: Error) => this.handleProcessFailure(child, error));
    child.once("exit", (code: number | null, signal: NodeJS.Signals | null) => {
      this.handleProcessFailure(
        child,
        new Error(
          `Codex app-server exited unexpectedly${
            code === null ? "" : ` (code ${code})`
          }${signal ? ` (${signal})` : ""}.`
        )
      );
    });
    child.stderr.resume();

    try {
      await this.requestRaw(
        "initialize",
        {
          clientInfo: {
            name: "feasibility_ai",
            title: "FeasibilityAI",
            version: "0.0.1",
          },
          capabilities: null,
        },
        this.requestTimeoutMs
      );
      this.sendNotification("initialized", {});
    } catch (error) {
      await this.dispose();
      throw error;
    }
  }

  private async request<T = unknown>(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = this.requestTimeoutMs,
    signal?: AbortSignal
  ): Promise<T> {
    await this.ensureStarted();
    return this.requestRaw<T>(method, params, timeoutMs, signal);
  }

  private requestRaw<T = unknown>(
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal
  ): Promise<T> {
    const child = this.process;
    if (!child) {
      return Promise.reject(new Error("Codex app-server is not running."));
    }
    if (signal?.aborted) {
      return Promise.reject(createAbortError());
    }

    const id = this.nextRequestId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.settlePending(
          String(id),
          undefined,
          new Error(`Codex request timed out: ${method}.`)
        );
      }, timeoutMs);
      timer.unref?.();

      const pending: PendingRequest = {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
        signal,
      };
      if (signal) {
        pending.abortListener = () => {
          this.settlePending(String(id), undefined, createAbortError());
        };
        signal.addEventListener("abort", pending.abortListener, { once: true });
      }
      this.pendingRequests.set(String(id), pending);

      try {
        child.stdin.write(`${JSON.stringify({ method, id, params })}\n`);
      } catch (error) {
        this.settlePending(String(id), undefined, error);
      }
    });
  }

  private sendNotification(method: string, params: Record<string, unknown>) {
    if (!this.process) {
      throw new Error("Codex app-server is not running.");
    }
    this.process.stdin.write(`${JSON.stringify({ method, params })}\n`);
  }

  private handleLine(line: string) {
    const trimmed = line.trim();
    if (!trimmed) return;

    let message: RpcMessage;
    try {
      message = JSON.parse(trimmed) as RpcMessage;
    } catch {
      return;
    }

    if (message.id !== undefined && message.method) {
      this.respondUnsupported(message.id);
      return;
    }
    if (message.id !== undefined) {
      this.settlePending(String(message.id), message.result, message.error);
      return;
    }
    if (message.method) {
      this.handleNotification(message.method, message.params ?? {});
    }
  }

  private settlePending(key: string, result?: unknown, error?: unknown) {
    const pending = this.pendingRequests.get(key);
    if (!pending) return;
    this.pendingRequests.delete(key);
    clearTimeout(pending.timer);
    if (pending.signal && pending.abortListener) {
      pending.signal.removeEventListener("abort", pending.abortListener);
    }
    if (error) {
      if (error instanceof Error) {
        pending.reject(error);
        return;
      }
      const message =
        typeof error === "object" && error && "message" in error
          ? String((error as { message?: unknown }).message ?? "Codex request failed.")
          : toErrorMessage(error, "Codex request failed.");
      pending.reject(new Error(message));
      return;
    }
    pending.resolve(result);
  }

  private respondUnsupported(id: RpcId) {
    if (!this.process) return;
    this.process.stdin.write(
      `${JSON.stringify({
        id,
        error: { code: -32601, message: "FeasibilityAI does not support this server request." },
      })}\n`
    );
  }

  private handleNotification(method: string, params: Record<string, unknown>) {
    if (method === "account/login/completed") {
      const notification: LoginNotification = {
        loginId: typeof params.loginId === "string" ? params.loginId : null,
        success: params.success === true,
        error: typeof params.error === "string" ? params.error : null,
      };
      if (notification.loginId) {
        const waiter = this.loginWaiters.get(notification.loginId);
        if (waiter) {
          this.completeLogin(notification.loginId, notification);
        } else {
          this.loginNotifications.set(notification.loginId, notification);
        }
      }
      return;
    }

    const threadId = typeof params.threadId === "string" ? params.threadId : undefined;
    if (!threadId) return;
    const collector = this.turnCollectors.get(threadId);
    if (!collector) return;
    const turnId = typeof params.turnId === "string" ? params.turnId : undefined;
    if (collector.turnId && turnId && collector.turnId !== turnId) return;

    if (method === "item/agentMessage/delta") {
      const itemId = typeof params.itemId === "string" ? params.itemId : "agent-message";
      const delta = typeof params.delta === "string" ? params.delta : "";
      if (!collector.itemText.has(itemId)) collector.itemOrder.push(itemId);
      collector.itemText.set(itemId, `${collector.itemText.get(itemId) ?? ""}${delta}`);
      return;
    }

    if (method === "item/completed") {
      const item = params.item;
      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;
        if (record.type === "agentMessage" && typeof record.text === "string") {
          const itemId = typeof record.id === "string" ? record.id : "agent-message";
          if (!collector.itemText.has(itemId)) collector.itemOrder.push(itemId);
          collector.itemText.set(itemId, record.text);
        }
      }
      return;
    }

    if (method === "turn/completed") {
      const turn = params.turn;
      if (!turn || typeof turn !== "object") {
        this.finishTurnCollector(threadId, new Error("Codex returned an invalid turn result."));
        return;
      }
      const turnRecord = turn as Record<string, unknown>;
      if (collector.turnId && turnRecord.id !== collector.turnId) return;
      if (turnRecord.status === "failed") {
        const turnError = turnRecord.error;
        const message =
          turnError && typeof turnError === "object" && "message" in turnError
            ? String((turnError as { message?: unknown }).message ?? "Codex turn failed.")
            : "Codex turn failed.";
        this.finishTurnCollector(threadId, new Error(message));
        return;
      }
      if (turnRecord.status === "interrupted") {
        this.finishTurnCollector(threadId, createAbortError());
        return;
      }

      const items = Array.isArray(turnRecord.items) ? turnRecord.items : [];
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const itemRecord = item as Record<string, unknown>;
        if (itemRecord.type !== "agentMessage" || typeof itemRecord.text !== "string") continue;
        const itemId = typeof itemRecord.id === "string" ? itemRecord.id : "agent-message";
        if (!collector.itemText.has(itemId)) collector.itemOrder.push(itemId);
        collector.itemText.set(itemId, itemRecord.text);
      }
      const text = collector.itemOrder
        .map((itemId) => collector.itemText.get(itemId)?.trim() ?? "")
        .filter(Boolean)
        .at(-1);
      if (!text) {
        this.finishTurnCollector(threadId, new Error("Codex response did not contain text."));
        return;
      }
      this.resolveTurnCollector(threadId, text);
    }
  }

  private waitForLogin(loginId: string) {
    const buffered = this.loginNotifications.get(loginId);
    if (buffered) {
      this.loginNotifications.delete(loginId);
      return buffered.success
        ? Promise.resolve()
        : Promise.reject(new Error(buffered.error || "Codex sign-in failed."));
    }

    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.loginWaiters.delete(loginId);
        reject(new Error("Codex sign-in timed out."));
      }, this.loginTimeoutMs);
      timer.unref?.();
      this.loginWaiters.set(loginId, { resolve, reject, timer });
    });
  }

  private completeLogin(loginId: string, notification: LoginNotification) {
    const waiter = this.loginWaiters.get(loginId);
    if (!waiter) return;
    this.loginWaiters.delete(loginId);
    clearTimeout(waiter.timer);
    if (notification.success) {
      waiter.resolve();
      return;
    }
    waiter.reject(new Error(notification.error || "Codex sign-in failed."));
  }

  private rejectLogin(loginId: string, error: Error) {
    const waiter = this.loginWaiters.get(loginId);
    if (!waiter) return;
    this.loginWaiters.delete(loginId);
    clearTimeout(waiter.timer);
    waiter.reject(error);
  }

  private createTurnCollector(
    threadId: string,
    timeoutMs: number,
    signal?: AbortSignal
  ): TurnCollectorHandle {
    let resolveCompletion!: (text: string) => void;
    let rejectCompletion!: (error: Error) => void;
    const completion = new Promise<string>((resolve, reject) => {
      resolveCompletion = resolve;
      rejectCompletion = reject;
    });
    void completion.catch(() => undefined);
    const collector: TurnCollector = {
      threadId,
      itemOrder: [],
      itemText: new Map(),
      resolve: resolveCompletion,
      reject: rejectCompletion,
      timer: setTimeout(() => {
        this.finishTurnCollector(threadId, new Error("Codex turn timed out."));
      }, timeoutMs),
      signal,
    };
    collector.timer.unref?.();
    if (signal) {
      collector.abortListener = () => {
        this.finishTurnCollector(threadId, createAbortError());
      };
      signal.addEventListener("abort", collector.abortListener, { once: true });
    }
    this.turnCollectors.set(threadId, collector);
    return { collector, completion };
  }

  private resolveTurnCollector(threadId: string, text: string) {
    const collector = this.turnCollectors.get(threadId);
    if (!collector) return;
    this.cleanupTurnCollector(collector);
    collector.resolve(text);
  }

  private finishTurnCollector(threadId: string, error: Error) {
    const collector = this.turnCollectors.get(threadId);
    if (!collector) return;
    this.cleanupTurnCollector(collector);
    collector.reject(error);
  }

  private cleanupTurnCollector(collector: TurnCollector) {
    this.turnCollectors.delete(collector.threadId);
    clearTimeout(collector.timer);
    if (collector.signal && collector.abortListener) {
      collector.signal.removeEventListener("abort", collector.abortListener);
    }
  }

  private handleProcessFailure(child: CodexProcessLike, error: Error) {
    if (this.process !== child) return;
    this.process = undefined;
    this.lineReader?.close();
    this.lineReader = undefined;
    this.rejectAll(error);
  }

  private rejectAll(error: Error) {
    for (const key of [...this.pendingRequests.keys()]) {
      this.settlePending(key, undefined, error);
    }
    for (const [loginId, waiter] of this.loginWaiters) {
      clearTimeout(waiter.timer);
      waiter.reject(error);
      this.loginWaiters.delete(loginId);
    }
    for (const threadId of [...this.turnCollectors.keys()]) {
      this.finishTurnCollector(threadId, error);
    }
  }
}

export type CodexClientConfig = {
  model?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
};

let sharedCodexService: CodexAppServerService | undefined;

export const getCodexAppServer = () => {
  if (!sharedCodexService) sharedCodexService = new CodexAppServerService();
  return sharedCodexService;
};

export const disposeCodexAppServer = async () => {
  const service = sharedCodexService;
  sharedCodexService = undefined;
  await service?.dispose();
};

export const createCodexClient = (config: CodexClientConfig = {}) => ({
  chat: (
    messages: ChatMessage[],
    options?: { signal?: AbortSignal; maxTokens?: number; temperature?: number }
  ) =>
    getCodexAppServer().chat(messages, {
      model: config.model,
      timeoutMs: config.timeoutMs,
      signal: options?.signal ?? config.signal,
    }),
  generateImage: async (): Promise<{ buffer: Buffer; mime: string }> => {
    throw new Error("Image generation is not supported through Codex app-server.");
  },
});

export const testCodexConnection = async (signal?: AbortSignal) => {
  const status = await getCodexAppServer().getStatus(signal);
  if (!status.installed) throw new Error(status.message);
  if (!status.authenticated) throw new Error("Codex is not connected. Sign in with ChatGPT first.");
  return true;
};
