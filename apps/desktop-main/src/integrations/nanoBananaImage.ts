import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";

export type NanoBananaConfig = {
  binPath?: string;
  apiKey?: string;
  model?: "flash" | "pro" | string;
  size?: "512" | "1K" | "2K" | "4K";
  aspect?: string;
  transparent?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
};

const DEFAULT_BIN = process.env.NANO_BANANA_BIN ?? "nano-banana";
const DEFAULT_TIMEOUT_MS = 180000;

const runCli = (
  bin: string,
  args: string[],
  options: { cwd: string; timeoutMs: number; signal?: AbortSignal; env: NodeJS.ProcessEnv }
): Promise<{ stdout: string; stderr: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      stdio: ["ignore", "pipe", "pipe"],
      cwd: options.cwd,
      env: options.env,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill("SIGKILL");
        reject(new Error(`nano-banana timed out after ${options.timeoutMs}ms`));
      }
    }, options.timeoutMs);

    const abortHandler = () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        child.kill("SIGTERM");
        reject(new Error("nano-banana aborted"));
      }
    };
    options.signal?.addEventListener("abort", abortHandler, { once: true });

    child.stdout.on("data", (c) => (stdout += c.toString("utf8")));
    child.stderr.on("data", (c) => (stderr += c.toString("utf8")));

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abortHandler);
      reject(err);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", abortHandler);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(stderr.trim() || `nano-banana exited ${code}`));
    });
  });

export const generateNanoBananaImage = async (
  prompt: string,
  config: NanoBananaConfig = {}
): Promise<{ buffer: Buffer; mime: string }> => {
  const bin = config.binPath ?? DEFAULT_BIN;
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "forge-nb-"));
  const outName = `nb-${Date.now()}`;
  // The prompt is the first argument. One that starts with "-" would be read
  // as an option, so it is given a leading space, which the model ignores.
  const args = [
    prompt.startsWith("-") ? ` ${prompt}` : prompt,
    "-o",
    outName,
    "-d",
    tmpDir,
    "-s",
    config.size ?? "1K",
    "-m",
    config.model ?? "flash",
  ];
  if (config.aspect) args.push("-a", config.aspect);
  if (config.transparent) args.push("-t");
  if (config.apiKey) args.push("--api-key", config.apiKey);

  try {
    await runCli(bin, args, {
      cwd: tmpDir,
      timeoutMs: config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      signal: config.signal,
      env: {
        ...process.env,
        ...(config.apiKey ? { GEMINI_API_KEY: config.apiKey } : {}),
      },
    });
    const files = await fs.readdir(tmpDir);
    const image = files.find((f) => f.startsWith(outName) && /\.(png|jpe?g|webp)$/i.test(f));
    if (!image) {
      throw new Error("nano-banana did not produce an image file.");
    }
    const fullPath = path.join(tmpDir, image);
    const buffer = await fs.readFile(fullPath);
    const ext = path.extname(image).toLowerCase();
    const mime =
      ext === ".jpg" || ext === ".jpeg"
        ? "image/jpeg"
        : ext === ".webp"
          ? "image/webp"
          : "image/png";
    return { buffer, mime };
  } finally {
    fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
};
