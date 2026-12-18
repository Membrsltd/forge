import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Grok Imagine: concept images and short videos from xAI.
 *
 * Two ways in, chosen in Settings:
 *
 *  - "cli": the person's own Grok CLI ("Grok Build"), already signed in with
 *    their xAI / SuperGrok account. Forge runs it headless, the integration
 *    route its README documents, with only the Imagine tools switched on.
 *    Forge never reads, copies or sends the CLI's tokens; the CLI does its
 *    own sign-in and refresh. On Windows the CLI is often installed inside
 *    WSL, so that is tried when there is no grok on the Windows path.
 *
 *  - "api-key": an xAI API key against the public REST API. This is the
 *    supported route for a product; the CLI route depends on xAI letting
 *    the CLI's own sign-in be used this way, which it may change.
 *
 * A "Sign in with xAI" button belongs here too once xAI lets apps register
 * their own OAuth client. Today the only OAuth client is xAI's own (the CLI's),
 * so the CLI route is how a sign-in is reused instead.
 */

export type GrokAuth = "cli" | "api-key";

export type GrokRunner =
  | { kind: "native"; bin: string }
  | { kind: "wsl"; bin: string };

export type GrokStatus = {
  auth: GrokAuth;
  cliFound: boolean;
  cliWhere?: "windows" | "wsl" | "system";
  cliVersion?: string;
  /** The email the CLI is signed in with, read from its own account file. Tokens are never read out. */
  signedInAs?: string;
  apiKeySaved: boolean;
  ready: boolean;
  problem?: string;
};

export type GrokImageOptions = {
  auth: GrokAuth;
  apiKey?: string;
  binPath?: string;
  aspectRatio?: "16:9" | "9:16" | "1:1" | "4:3" | "3:4";
  timeoutMs?: number;
  signal?: AbortSignal;
};

export type GrokVideoOptions = GrokImageOptions & {
  /** Seconds. xAI caps a clip at 15. */
  durationS?: number;
};

export type GrokMedia = { buffer: Buffer; mime: string };

const XAI_API = "https://api.x.ai/v1";
const IMAGE_MODEL = "grok-imagine-image-2.0";
const VIDEO_MODEL = "grok-imagine-video-1.5";
const IMAGE_TIMEOUT_MS = 240_000;
const VIDEO_TIMEOUT_MS = 900_000;
const MEDIA_EXT = /\.(png|jpe?g|webp|gif|mp4|webm|mov)$/i;

// ---------------------------------------------------------------------------
// Pure helpers (tested in __tests__/grok-imagine.test.ts)

/**
 * The arguments for one headless CLI run. The prompt is NOT among them: "-p"
 * comes last with no value, so the CLI reads the prompt from stdin. Nothing in
 * a prompt can then be read as an option (SR-50), and a long prompt is not cut
 * off by the Windows command-line limit.
 */
export const grokCliArgs = (tools: string[], cwd: string, maxTurns: number): string[] => [
  "--tools",
  tools.join(","),
  "--output-format",
  "json",
  "--always-approve",
  "--max-turns",
  String(maxTurns),
  "--cwd",
  cwd,
  "-p",
];

export const grokImagePrompt = (prompt: string, aspectRatio = "16:9") =>
  [
    `Call image_gen exactly once with aspect_ratio ${aspectRatio} for this image:`,
    prompt.trim(),
    "Do not add any text, letters or numbers to the image.",
    "When it is saved, reply with only the saved file's path and nothing else.",
  ].join("\n");

export const grokVideoPrompt = (prompt: string, durationS = 8) =>
  [
    `Make one video clip about ${Math.min(Math.max(Math.round(durationS), 2), 15)} seconds long with reference_to_video:`,
    prompt.trim(),
    "If the video tool needs a first frame, make it first with a single image_gen call and pin it as first_frame.",
    "No on-screen text. When the video is saved, reply with only the video file's path and nothing else.",
  ].join("\n");

export type GrokCliResult = { text: string; sessionId: string; cwd: string; stopReason: string };

/** The JSON the CLI prints with --output-format json. Throws with a readable reason when the run did not finish. */
export const parseGrokCliOutput = (stdout: string): GrokCliResult => {
  const start = stdout.indexOf("{");
  if (start < 0) throw new Error("Grok returned no result.");
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(stdout.slice(start)) as Record<string, unknown>;
  } catch {
    throw new Error("Grok's reply could not be read.");
  }
  const result = {
    text: typeof data.text === "string" ? data.text.trim() : "",
    sessionId: typeof data.sessionId === "string" ? data.sessionId : "",
    cwd: typeof data.cwd === "string" ? data.cwd : "",
    stopReason: typeof data.stopReason === "string" ? data.stopReason : "",
  };
  if (result.stopReason && result.stopReason !== "end_turn") {
    throw new Error(
      result.stopReason === "max_turn_requests"
        ? "Grok stopped before making the media (it ran out of turns)."
        : `Grok stopped early (${result.stopReason}).`
    );
  }
  return result;
};

/** The media path in Grok's reply: the first token that ends in an image or video extension. */
export const mediaPathInReply = (text: string): string | null => {
  for (const raw of text.split(/\s+/)) {
    const token = raw.replace(/^[`'"(<\[]+|[`'")>\],.;:]+$/g, "");
    if (MEDIA_EXT.test(token)) return token;
  }
  return null;
};

/**
 * Where a file the CLI reports may be. It writes media under its own session
 * folder, ~/.grok/sessions/<cwd, URL-encoded>/<session id>/, and reports the
 * path relative to that, e.g. "images/hero-banner.jpg". An absolute path, or
 * one relative to the working directory, is also accepted. `join` is the path
 * flavour of the machine the CLI ran on (POSIX inside WSL).
 */
export const grokMediaCandidates = (
  reported: string,
  run: { cwd: string; sessionId: string },
  home: string,
  join: (...parts: string[]) => string = path.join
): string[] => {
  const out: string[] = [];
  if (reported.startsWith("/") || /^[A-Za-z]:[\\/]/.test(reported)) out.push(reported);
  if (run.sessionId && run.cwd) {
    out.push(join(home, ".grok", "sessions", encodeURIComponent(run.cwd), run.sessionId, reported));
  }
  if (run.cwd) out.push(join(run.cwd, reported));
  return [...new Set(out)];
};

export const mimeForMedia = (file: string): string => {
  const ext = path.extname(file).toLowerCase();
  switch (ext) {
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    case ".mp4":
      return "video/mp4";
    case ".webm":
      return "video/webm";
    case ".mov":
      return "video/quicktime";
    default:
      return "image/png";
  }
};

/** Only the email from the CLI's account file. The tokens in it are dropped unread. */
export const emailFromGrokAuthFile = (raw: string): string | undefined => {
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    for (const entry of Object.values(data)) {
      if (entry && typeof entry === "object" && typeof (entry as { email?: unknown }).email === "string") {
        return (entry as { email: string }).email;
      }
    }
  } catch {}
  return undefined;
};

// ---------------------------------------------------------------------------
// Running the CLI

type Run = { stdout: Buffer; stderr: string; code: number | null };

const runProcess = (
  bin: string,
  args: string[],
  options: { stdin?: string; timeoutMs: number; signal?: AbortSignal; cwd?: string }
): Promise<Run> =>
  new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      stdio: ["pipe", "pipe", "pipe"],
      cwd: options.cwd,
      windowsHide: true,
    });
    const chunks: Buffer[] = [];
    let stderr = "";
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      fn();
    };
    const timer = setTimeout(
      () => finish(() => {
        child.kill("SIGKILL");
        reject(new Error(`Grok timed out after ${Math.round(options.timeoutMs / 1000)} s.`));
      }),
      options.timeoutMs
    );
    const onAbort = () =>
      finish(() => {
        child.kill("SIGTERM");
        reject(new Error("Grok was stopped."));
      });
    options.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (c: Buffer) => chunks.push(c));
    child.stderr.on("data", (c: Buffer) => (stderr += c.toString("utf8")));
    child.on("error", (err) => finish(() => reject(err)));
    child.on("close", (code) => finish(() => resolve({ stdout: Buffer.concat(chunks), stderr, code })));
    child.stdin.end(options.stdin ?? "");
  });

const isWindows = process.platform === "win32";

/** The CLI on this machine: the configured path, then grok on PATH, then (on Windows) grok inside WSL. */
export const findGrokCli = async (binPath?: string): Promise<(GrokRunner & { version: string }) | null> => {
  const tryNative = async (bin: string) => {
    try {
      const r = await runProcess(bin, ["--version"], { timeoutMs: 15_000 });
      const version = r.stdout.toString("utf8").trim();
      return r.code === 0 && /grok/i.test(version) ? { kind: "native" as const, bin, version } : null;
    } catch {
      return null;
    }
  };
  if (binPath) return tryNative(binPath);
  const native = (await tryNative("grok")) ?? (await tryNative(path.join(os.homedir(), ".grok", "bin", "grok")));
  if (native || !isWindows) return native;
  try {
    // A login shell so ~/.grok/bin is on PATH the way the installer left it.
    const where = await runProcess(
      "wsl.exe",
      ["-e", "sh", "-lc", 'command -v grok || { [ -x "$HOME/.grok/bin/grok" ] && echo "$HOME/.grok/bin/grok"; }'],
      { timeoutMs: 20_000 }
    );
    const bin = where.stdout.toString("utf8").trim().split(/\r?\n/).pop() ?? "";
    if (where.code !== 0 || !bin.startsWith("/")) return null;
    const v = await runProcess("wsl.exe", ["-e", bin, "--version"], { timeoutMs: 20_000 });
    const version = v.stdout.toString("utf8").trim();
    return v.code === 0 ? { kind: "wsl", bin, version } : null;
  } catch {
    return null;
  }
};

const readCliAccountEmail = async (runner: GrokRunner): Promise<string | undefined> => {
  try {
    if (runner.kind === "native") {
      return emailFromGrokAuthFile(await fs.readFile(path.join(os.homedir(), ".grok", "auth.json"), "utf8"));
    }
    const r = await runProcess("wsl.exe", ["-e", "sh", "-c", 'cat "$HOME/.grok/auth.json"'], { timeoutMs: 15_000 });
    return r.code === 0 ? emailFromGrokAuthFile(r.stdout.toString("utf8")) : undefined;
  } catch {
    return undefined;
  }
};

export const grokStatus = async (config: { auth?: GrokAuth; apiKey?: string; binPath?: string }): Promise<GrokStatus> => {
  const auth: GrokAuth = config.auth === "api-key" ? "api-key" : "cli";
  const apiKeySaved = Boolean(config.apiKey);
  const cli = await findGrokCli(config.binPath);
  const signedInAs = cli ? await readCliAccountEmail(cli) : undefined;
  const status: GrokStatus = {
    auth,
    cliFound: Boolean(cli),
    cliWhere: cli ? (cli.kind === "wsl" ? "wsl" : isWindows ? "windows" : "system") : undefined,
    cliVersion: cli?.version,
    signedInAs,
    apiKeySaved,
    ready: auth === "api-key" ? apiKeySaved : Boolean(cli && signedInAs),
  };
  if (!status.ready) {
    status.problem =
      auth === "api-key"
        ? "Add an xAI API key."
        : !cli
          ? "The Grok CLI was not found. Install it from x.ai, or use an xAI API key."
          : "The Grok CLI is installed but not signed in. Run `grok login` once in a terminal.";
  }
  return status;
};

/** One headless CLI run in a fresh working folder; returns the file it made. */
const generateViaCli = async (
  runner: GrokRunner,
  tools: string[],
  prompt: string,
  options: { timeoutMs: number; maxTurns: number; signal?: AbortSignal }
): Promise<GrokMedia> => {
  if (runner.kind === "native") {
    const cwd = await fs.mkdtemp(path.join(os.tmpdir(), "forge-grok-"));
    try {
      const r = await runProcess(runner.bin, grokCliArgs(tools, cwd, options.maxTurns), {
        stdin: prompt,
        timeoutMs: options.timeoutMs,
        signal: options.signal,
        cwd,
      });
      const run = parseGrokCliOutput(r.stdout.toString("utf8"));
      if (r.code !== 0 && !run.text) throw new Error(r.stderr.trim() || `Grok exited ${r.code}.`);
      const reported = mediaPathInReply(run.text);
      if (!reported) throw new Error("Grok did not report a saved file.");
      for (const candidate of grokMediaCandidates(reported, { cwd: run.cwd || cwd, sessionId: run.sessionId }, os.homedir())) {
        try {
          return { buffer: await fs.readFile(candidate), mime: mimeForMedia(candidate) };
        } catch {}
      }
      throw new Error("Grok reported a file Forge could not find.");
    } finally {
      fs.rm(cwd, { recursive: true, force: true }).catch(() => {});
    }
  }

  // Inside WSL: a Linux working folder, and the file read back through wsl.exe.
  const cwd = `/tmp/forge-grok-${randomUUID()}`;
  await runProcess("wsl.exe", ["-e", "mkdir", "-p", cwd], { timeoutMs: 20_000 });
  try {
    const r = await runProcess("wsl.exe", ["-e", runner.bin, ...grokCliArgs(tools, cwd, options.maxTurns)], {
      stdin: prompt,
      timeoutMs: options.timeoutMs,
      signal: options.signal,
    });
    const run = parseGrokCliOutput(r.stdout.toString("utf8"));
    if (r.code !== 0 && !run.text) throw new Error(r.stderr.trim() || `Grok exited ${r.code}.`);
    const reported = mediaPathInReply(run.text);
    if (!reported) throw new Error("Grok did not report a saved file.");
    const home = (await runProcess("wsl.exe", ["-e", "sh", "-c", 'printf %s "$HOME"'], { timeoutMs: 15_000 }))
      .stdout.toString("utf8")
      .trim();
    for (const candidate of grokMediaCandidates(reported, { cwd: run.cwd || cwd, sessionId: run.sessionId }, home, path.posix.join)) {
      const file = await runProcess("wsl.exe", ["-e", "cat", candidate], { timeoutMs: 60_000 });
      if (file.code === 0 && file.stdout.length > 0) return { buffer: file.stdout, mime: mimeForMedia(candidate) };
    }
    throw new Error("Grok reported a file Forge could not find.");
  } finally {
    runProcess("wsl.exe", ["-e", "rm", "-rf", cwd], { timeoutMs: 20_000 }).catch(() => {});
  }
};

// ---------------------------------------------------------------------------
// The xAI API (API-key route)

const download = async (url: string, signal?: AbortSignal): Promise<GrokMedia> => {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Downloading the result failed (${res.status}).`);
  const type = res.headers.get("content-type")?.split(";")[0] ?? "";
  return { buffer: Buffer.from(await res.arrayBuffer()), mime: type || mimeForMedia(new URL(url).pathname) };
};

const xaiPost = async (apiKey: string, endpoint: string, body: unknown, signal?: AbortSignal) => {
  const res = await fetch(`${XAI_API}${endpoint}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`xAI refused the request (${res.status}): ${text.slice(0, 300)}`);
  return JSON.parse(text) as Record<string, any>;
};

const imageViaApi = async (prompt: string, options: GrokImageOptions): Promise<GrokMedia> => {
  const data = await xaiPost(
    options.apiKey as string,
    "/images/generations",
    { model: IMAGE_MODEL, prompt, n: 1, aspect_ratio: options.aspectRatio ?? "16:9", response_format: "b64_json" },
    options.signal
  );
  const item = data?.data?.[0] ?? {};
  if (typeof item.b64_json === "string") return { buffer: Buffer.from(item.b64_json, "base64"), mime: "image/png" };
  if (typeof item.url === "string") return download(item.url, options.signal);
  throw new Error("xAI returned no image.");
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(new Error("Grok was stopped."));
    }, { once: true });
  });

const videoViaApi = async (prompt: string, options: GrokVideoOptions): Promise<GrokMedia> => {
  const apiKey = options.apiKey as string;
  const started = await xaiPost(
    apiKey,
    "/videos/generations",
    { model: VIDEO_MODEL, prompt, duration: Math.min(Math.max(Math.round(options.durationS ?? 8), 2), 15) },
    options.signal
  );
  const id = started.request_id ?? started.id;
  if (typeof id !== "string") throw new Error("xAI did not start the video.");
  const deadline = Date.now() + (options.timeoutMs ?? VIDEO_TIMEOUT_MS);
  while (Date.now() < deadline) {
    await sleep(5000, options.signal);
    const res = await fetch(`${XAI_API}/videos/${encodeURIComponent(id)}`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: options.signal,
    });
    if (!res.ok) throw new Error(`Checking the video failed (${res.status}).`);
    const job = (await res.json()) as Record<string, any>;
    if (job.status === "failed" || job.status === "expired") throw new Error(`The video ${job.status}.`);
    const url = job.video?.url ?? job.url;
    if (typeof url === "string" && (job.status === "done" || !job.status)) return download(url, options.signal);
  }
  throw new Error("The video took too long.");
};

// ---------------------------------------------------------------------------
// Entry points

const cliRunner = async (binPath?: string) => {
  const cli = await findGrokCli(binPath);
  if (!cli) throw new Error("The Grok CLI was not found. Install it, or switch Grok to an API key in Settings.");
  return cli;
};

export const generateGrokImage = async (prompt: string, options: GrokImageOptions): Promise<GrokMedia> => {
  if (options.auth === "api-key") {
    if (!options.apiKey) throw new Error("Add an xAI API key in Settings first.");
    return imageViaApi(prompt, options);
  }
  return generateViaCli(await cliRunner(options.binPath), ["image_gen"], grokImagePrompt(prompt, options.aspectRatio), {
    timeoutMs: options.timeoutMs ?? IMAGE_TIMEOUT_MS,
    maxTurns: 6,
    signal: options.signal,
  });
};

export const generateGrokVideo = async (prompt: string, options: GrokVideoOptions): Promise<GrokMedia> => {
  if (options.auth === "api-key") {
    if (!options.apiKey) throw new Error("Add an xAI API key in Settings first.");
    return videoViaApi(prompt, options);
  }
  return generateViaCli(
    await cliRunner(options.binPath),
    ["image_gen", "reference_to_video"],
    grokVideoPrompt(prompt, options.durationS),
    { timeoutMs: options.timeoutMs ?? VIDEO_TIMEOUT_MS, maxTurns: 10, signal: options.signal }
  );
};
