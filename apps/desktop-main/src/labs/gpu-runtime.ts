// Managed GPU runtime.
//
// The problem: Boltz-2 and RFdiffusion are PyTorch models. Telling an ordinary
// person to "pip install boltz" is the kind of friction that stops them using
// the feature at all — games don't ask you to install DirectX by hand.
//
// The fix: Forge provisions its own isolated Python runtime on demand, the way
// Ollama and LM Studio do. We download `uv` (a single ~15 MB static binary that
// can install CPython itself), let it build a venv inside the app's own data
// directory, and install the PyTorch wheel that matches the GPU we actually
// detected. The person clicks one button and watches a progress bar.
//
// Nothing touches their system Python. Removing the runtime is `rm -rf` on one
// directory. The classical labs (Vina, circuits, physics, materials, economics)
// never need any of this — they stay CPU-only and dependency-light.

import { spawn } from "node:child_process";
import { createWriteStream, existsSync } from "node:fs";
import { chmod, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { findLabRunner } from "./lab-runner.js";
import { powershellExpandArchiveArgs } from "../exec-guards.js";

const UV_VERSION = "0.13.13";
const PYTHON_VERSION = "3.12";

export type GpuInfo = {
  vendor: string;
  name: string;
  vram_mb: number;
  driver?: string;
  compute_capability?: string | null;
  unified_memory?: boolean;
};

export type GpuReport = {
  gpus: GpuInfo[];
  primary: GpuInfo | null;
  backend: "cuda" | "rocm" | "mps" | "directml" | "cpu";
  platform: string;
  machine: string;
  wsl: boolean;
  torch_index_url: string | null;
  /** uv's --torch-backend token, e.g. "cu124". Null where the default index is correct. */
  uv_torch_backend: string | null;
  extra_packages: string[];
  can_run_boltz2: boolean;
  can_run_rfdiffusion: boolean;
  advice: string;
};

export type RuntimeState = {
  version: 1;
  backend: string;
  torchIndexUrl: string | null;
  uvTorchBackend: string | null;
  packages: string[];
  installedAt: string;
  pythonPath: string;
  gpuName?: string;
};

export type ProvisionProgress = {
  phase: "detect" | "uv" | "python" | "venv" | "torch" | "models" | "verify" | "done" | "error";
  message: string;
  /** 0-100 when we can estimate it, otherwise undefined for indeterminate work. */
  percent?: number;
  detail?: string;
};

/** Which uv release asset matches this machine. */
const uvAssetName = (): string | null => {
  const arch = process.arch;
  switch (process.platform) {
    case "linux":
      if (arch === "x64") return "uv-x86_64-unknown-linux-gnu.tar.gz";
      if (arch === "arm64") return "uv-aarch64-unknown-linux-gnu.tar.gz";
      return null;
    case "darwin":
      if (arch === "x64") return "uv-x86_64-apple-darwin.tar.gz";
      if (arch === "arm64") return "uv-aarch64-apple-darwin.tar.gz";
      return null;
    case "win32":
      if (arch === "x64") return "uv-x86_64-pc-windows-msvc.zip";
      if (arch === "arm64") return "uv-aarch64-pc-windows-msvc.zip";
      return null;
    default:
      return null;
  }
};

/**
 * Thrown when post-install verification proves the runtime is unusable. Named
 * so the catch around the verify block can tell a deliberate rejection from
 * merely unparseable output.
 */
class RuntimeVerificationError extends Error {}

export const gpuRuntimeDir = (userDataPath: string) => join(userDataPath, "gpu-runtime");
const uvBinPath = (userDataPath: string) =>
  join(gpuRuntimeDir(userDataPath), "bin", process.platform === "win32" ? "uv.exe" : "uv");
const venvDir = (userDataPath: string) => join(gpuRuntimeDir(userDataPath), "venv");
export const managedPythonPath = (userDataPath: string) =>
  process.platform === "win32"
    ? join(venvDir(userDataPath), "Scripts", "python.exe")
    : join(venvDir(userDataPath), "bin", "python");
const statePath = (userDataPath: string) => join(gpuRuntimeDir(userDataPath), "state.json");

/**
 * Environment for every uv call.
 *
 * The defaults assume a fast, reliable connection. A GPU runtime is ~3 GB spread
 * over a dozen NVIDIA packages, and on a domestic connection the default 30 s
 * HTTP timeout expires mid-wheel — we saw exactly that on nvidia-nvtx-cu12. A
 * generous timeout plus reduced parallelism trades a little speed for actually
 * finishing.
 */
const uvEnvFor = (userDataPath: string): NodeJS.ProcessEnv => ({
  UV_PYTHON_INSTALL_DIR: join(gpuRuntimeDir(userDataPath), "python"),
  UV_CACHE_DIR: join(gpuRuntimeDir(userDataPath), "cache"),
  UV_NO_PROGRESS: "1",
  UV_HTTP_TIMEOUT: "300",
  UV_CONCURRENT_DOWNLOADS: "4",
  // Without this, `uv venv --python 3.12` happily satisfies the request with
  // whatever 3.12 is already on the machine — on a dev box that means conda,
  // which destroys the isolation this module exists to provide. only-managed
  // restricts uv to the interpreter it downloaded for us.
  UV_PYTHON_PREFERENCE: "only-managed",
});

/** Network failures deserve a retry; a bad package name does not. */
const isTransient = (error: unknown): boolean => {
  const text = error instanceof Error ? error.message : String(error);
  return /timed out|operation timed out|Request failed after|error sending request|connection reset|temporarily unavailable|502|503|504/i.test(
    text
  );
};

/**
 * Retry on transient network errors. uv caches completed downloads, so each
 * attempt resumes where the last left off rather than starting the 3 GB again.
 */
const withRetries = async <T>(
  attempt: (tryIndex: number) => Promise<T>,
  options: { tries: number; onRetry?: (tryIndex: number, error: unknown) => void; signal?: AbortSignal }
): Promise<T> => {
  let lastError: unknown;
  for (let index = 0; index < options.tries; index += 1) {
    if (options.signal?.aborted) throw new Error("Cancelled.");
    try {
      return await attempt(index);
    } catch (error) {
      lastError = error;
      if (!isTransient(error) || index === options.tries - 1) throw error;
      options.onRetry?.(index + 1, error);
      await new Promise((resolve) => setTimeout(resolve, 2000 * (index + 1)));
    }
  }
  throw lastError;
};

/** Run a command, streaming stdout lines to onLine. Rejects on non-zero exit. */
const exec = (
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; signal?: AbortSignal; onLine?: (line: string) => void } = {}
): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: { ...process.env, ...options.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const onAbort = () => child.kill("SIGTERM");
    options.signal?.addEventListener("abort", onAbort, { once: true });

    const feed = (chunk: string, store: "out" | "err") => {
      if (store === "out") stdout += chunk;
      else stderr += chunk;
      if (!options.onLine) return;
      for (const line of chunk.split("\n")) {
        const trimmed = line.trim();
        if (trimmed) options.onLine(trimmed);
      }
    };
    child.stdout?.on("data", (chunk) => feed(String(chunk), "out"));
    child.stderr?.on("data", (chunk) => feed(String(chunk), "err"));
    child.on("error", (error) => {
      options.signal?.removeEventListener("abort", onAbort);
      reject(error);
    });
    child.on("close", (code) => {
      options.signal?.removeEventListener("abort", onAbort);
      if (code === 0) resolve(stdout);
      // uv writes its progress to stderr, so include it: it is where the
      // actual reason for a failure lives.
      else reject(new Error(`${command} exited ${code}: ${(stderr || stdout).slice(-600)}`));
    });
  });

/**
 * Ask gpu_detect.py what hardware is present. It has zero dependencies, so any
 * Python 3 on the machine can run it — including the one we are about to replace.
 */
export const detectGpu = async (options: { pythonPath?: string; signal?: AbortSignal } = {}): Promise<GpuReport> => {
  const runner = findLabRunner();
  if (!runner) throw new Error("Could not locate the bundled lab runner.");
  const python = options.pythonPath || (process.platform === "win32" ? "python" : "python3");
  const stdout = await exec(python, [join(runner.root, "gpu_detect.py")], { signal: options.signal });
  return JSON.parse(stdout) as GpuReport;
};

/**
 * Why readRuntimeState returned null when a state file was there.
 *
 * unreadable: the file exists but could not be read (permissions, EISDIR...).
 * corrupt: it was read but is not JSON, or has no interpreter path.
 * stale: it names an interpreter that has since been deleted.
 *
 * No state file at all is not a problem: it is what "never installed" looks like.
 */
export type RuntimeStateProblem = {
  kind: "unreadable" | "corrupt" | "stale";
  path: string;
  message: string;
};

export const readRuntimeState = async (
  userDataPath: string,
  options: { onProblem?: (problem: RuntimeStateProblem) => void } = {}
): Promise<RuntimeState | null> => {
  const path = statePath(userDataPath);
  // Every path below returns null exactly as the old bare catch did; the
  // difference is only that a caller can now learn which null it got.
  const problem = (kind: RuntimeStateProblem["kind"], message: string) => {
    options.onProblem?.({ kind, path, message: message.slice(0, 200) });
    return null;
  };
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return null;
    return problem("unreadable", error instanceof Error ? error.message : String(error));
  }
  let state: RuntimeState | null;
  try {
    state = JSON.parse(raw) as RuntimeState | null;
  } catch (error) {
    return problem("corrupt", `The state file is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!state || typeof state.pythonPath !== "string" || !state.pythonPath) {
    return problem("corrupt", "The state file has no interpreter path.");
  }
  // A state file whose interpreter has been deleted is stale, not valid.
  if (!existsSync(state.pythonPath)) return problem("stale", `The runtime's interpreter is missing: ${state.pythonPath}`);
  return state;
};

/**
 * Total bytes the managed runtime occupies, for the Settings pane.
 *
 * uv hardlinks packages from its download cache into the venv rather than
 * copying them, so the same bytes appear under two paths — libtorch_cuda.so
 * alone is 900 MB with two links. Counting naively reported 11 GB for a runtime
 * that really occupies 5.7 GB, so we deduplicate by inode the way `du` does.
 *
 * Windows does not give stable inode numbers through fs.stat (ino is often 0),
 * and uv copies rather than links there, so an unusable ino is simply counted.
 */
export const runtimeDiskUsage = async (userDataPath: string): Promise<number> => {
  const root = gpuRuntimeDir(userDataPath);
  if (!existsSync(root)) return 0;
  const { readdir } = await import("node:fs/promises");
  const seenInodes = new Set<string>();

  const walk = async (dir: string): Promise<number> => {
    let total = 0;
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return 0;
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        total += await walk(full);
      } else if (entry.isFile()) {
        try {
          const info = await stat(full);
          if (info.nlink > 1 && info.ino) {
            const key = `${info.dev}:${info.ino}`;
            if (seenInodes.has(key)) continue;
            seenInodes.add(key);
          }
          total += info.size;
        } catch {
          /* a file vanishing mid-walk is not worth failing the whole report */
        }
      }
    }
    return total;
  };
  return walk(root);
};

const downloadUv = async (userDataPath: string, signal?: AbortSignal): Promise<string> => {
  const target = uvBinPath(userDataPath);
  if (existsSync(target)) return target;

  const asset = uvAssetName();
  if (!asset) throw new Error(`No uv build is available for ${process.platform}/${process.arch}.`);

  const binDir = join(gpuRuntimeDir(userDataPath), "bin");
  await mkdir(binDir, { recursive: true });
  const archivePath = join(binDir, asset);
  const url = `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${asset}`;

  await withRetries(
    async () => {
      const response = await fetch(url, { signal, redirect: "follow" });
      if (!response.ok || !response.body) throw new Error(`Downloading uv failed: HTTP ${response.status}`);
      await pipeline(response.body, createWriteStream(archivePath));
    },
    { tries: 3, signal }
  );

  if (asset.endsWith(".zip")) {
    // PowerShell's Expand-Archive is present on every supported Windows build.
    // The paths are quoted with their own quotes doubled (SR-29).
    await exec("powershell", powershellExpandArchiveArgs(archivePath, binDir), { signal });
  } else {
    await exec("tar", ["-xzf", archivePath, "-C", binDir, "--strip-components=1"], { signal });
  }
  await rm(archivePath, { force: true });

  if (!existsSync(target)) throw new Error("uv was downloaded but the binary is not where expected.");
  if (process.platform !== "win32") await chmod(target, 0o755);
  return target;
};

export type ProvisionOptions = {
  userDataPath: string;
  /** Which model packs to install. Defaults to boltz-2 only; RFdiffusion is much heavier. */
  packs?: ("boltz2" | "rfdiffusion")[];
  /** Force a backend instead of using the detected one — for users who know better. */
  forceBackend?: GpuReport["backend"];
  onProgress?: (progress: ProvisionProgress) => void;
  signal?: AbortSignal;
  /** Python used only to run the dependency-free GPU probe. */
  probePythonPath?: string;
};

/**
 * Provision the managed runtime. Idempotent: re-running after a failure resumes
 * from whatever step is still missing rather than starting over.
 */
export const provisionGpuRuntime = async (options: ProvisionOptions): Promise<RuntimeState> => {
  const { userDataPath, signal } = options;
  const packs = options.packs?.length ? options.packs : (["boltz2"] as const).slice();
  const report = (progress: ProvisionProgress) => options.onProgress?.(progress);

  report({ phase: "detect", message: "Looking for a GPU…", percent: 2 });
  const gpu = await detectGpu({ pythonPath: options.probePythonPath, signal });
  const backend = options.forceBackend ?? gpu.backend;
  report({
    phase: "detect",
    message: gpu.primary ? `Found ${gpu.primary.name}` : "No GPU found — will install the CPU build",
    percent: 5,
    detail: gpu.advice,
  });

  report({ phase: "uv", message: "Downloading the package manager (15 MB)…", percent: 8 });
  const uv = await downloadUv(userDataPath, signal);

  report({ phase: "python", message: `Installing a private Python ${PYTHON_VERSION}…`, percent: 15 });
  const uvEnv = uvEnvFor(userDataPath);
  await withRetries(() => exec(uv, ["python", "install", PYTHON_VERSION], { env: uvEnv, signal }), {
    tries: 3,
    signal,
    onRetry: (attempt) => report({ phase: "python", message: `Retrying the Python download (attempt ${attempt + 1})…`, percent: 15 }),
  });

  report({ phase: "venv", message: "Creating an isolated environment…", percent: 22 });
  const python = managedPythonPath(userDataPath);
  if (!existsSync(python)) {
    // --allow-existing so a retry after a failed package install reuses the
    // directory instead of refusing outright. Skipped entirely when the
    // interpreter is already there, which is what makes a resume cheap.
    await exec(uv, ["venv", "--allow-existing", "--python", PYTHON_VERSION, venvDir(userDataPath)], { env: uvEnv, signal });
  }
  if (!existsSync(python)) throw new Error("The isolated environment was created but its Python is missing.");

  const torchIndexUrl = options.forceBackend ? null : gpu.torch_index_url;
  /**
   * Passed to every install that could touch the torch ecosystem, not just the
   * torch step. uv then routes torch, nvidia-* and cuequivariance-* to the
   * matching PyTorch index, so one resolver decision governs the whole graph.
   *
   * Installing torch with --index-url and then installing boltz[cuda] without
   * it looks harmless and is not: uv re-resolves torch against plain PyPI,
   * replaces the cu124 build with a generic newer one, and leaves it mismatched
   * against the nvidia-* libraries already in the venv. `import torch` then
   * dies with a native "munmap_chunk(): invalid pointer" — a broken runtime
   * that still passes every capability probe.
   */
  const torchBackendFlags = gpu.uv_torch_backend && !options.forceBackend ? ["--torch-backend", gpu.uv_torch_backend] : [];
  const torchArgs = ["pip", "install", "--python", python, "torch", ...torchBackendFlags];
  if (torchIndexUrl && !torchBackendFlags.length) torchArgs.push("--index-url", torchIndexUrl);
  report({
    phase: "torch",
    message: backend === "cpu" ? "Installing PyTorch (CPU build, ~200 MB)…" : `Installing PyTorch for ${backend.toUpperCase()} (~2.5 GB)…`,
    percent: 28,
    detail: torchIndexUrl ?? "default package index",
  });
  // The big one: ~3 GB of CUDA packages. Retried generously because a single
  // timed-out wheel should not throw away the gigabytes already fetched.
  await withRetries(
    () =>
      exec(uv, torchArgs, {
        env: uvEnv,
        signal,
        onLine: (line) => {
          if (/Prepared|Installed|Downloading|Resolved/i.test(line)) {
            report({ phase: "torch", message: "Installing PyTorch…", percent: 45, detail: line.slice(0, 120) });
          }
        },
      }),
    {
      tries: 4,
      signal,
      onRetry: (attempt) =>
        report({
          phase: "torch",
          message: `A download timed out — retrying (attempt ${attempt + 1} of 4)…`,
          percent: 45,
          detail: "Already-downloaded packages are kept, so this resumes rather than starting over.",
        }),
    }
  );

  for (const extra of gpu.extra_packages) {
    report({ phase: "torch", message: `Installing ${extra}…`, percent: 55 });
    await exec(uv, ["pip", "install", "--python", python, extra, ...torchBackendFlags], { env: uvEnv, signal });
  }

  const installed: string[] = ["torch", ...gpu.extra_packages];
  let percent = 60;
  for (const pack of packs) {
    // RFdiffusion is not published to PyPI, so it has to come from the git
    // repository. Its dependency tree (dgl, e3nn, hydra, SE3Transformer) does
    // not resolve cleanly on every platform, which is why a failure here is
    // tolerated rather than fatal — see the catch below.
    // Boltz ships its fused CUDA kernels as the "cuda" extra
    // (cuequivariance_torch and friends). Plain `pip install boltz` succeeds and
    // the weights download fine, but inference then dies with
    // ModuleNotFoundError: cuequivariance_torch the first time it reaches a
    // triangular-multiplication layer. Only a real prediction surfaces that, so
    // CUDA hosts get the extra up front.
    // The version floor is load-bearing. Without it the resolver is free to
    // satisfy "boltz[cuda]" by walking back to 2.0.3, which predates the cuda
    // extra entirely — uv then prints "does not have an extra named cuda" as a
    // warning, exits 0, and leaves the fused kernels uninstalled. Pinning >=2.2
    // turns that silent downgrade into a resolution error we can report.
    const spec =
      pack === "boltz2"
        ? backend === "cuda"
          ? "boltz[cuda]>=2.2"
          : "boltz>=2.2"
        : "git+https://github.com/RosettaCommons/RFdiffusion";
    report({
      phase: "models",
      message: pack === "boltz2" ? "Installing Boltz-2…" : "Installing RFdiffusion…",
      percent,
      detail: "Model weights download on first use, not now.",
    });
    let missingExtra = "";
    try {
      await withRetries(
        () =>
          exec(uv, ["pip", "install", "--python", python, spec, ...torchBackendFlags], {
            env: uvEnv,
            signal,
            onLine: (line) => {
              // uv reports a missing extra as a warning and still exits 0, so
              // the only way to notice is to watch the output. An install that
              // skipped the CUDA kernels must not be recorded as a success.
              if (/does not have an extra named/i.test(line)) missingExtra = line.trim();
              if (/Prepared|Installed|Resolved/i.test(line)) {
                report({ phase: "models", message: `Installing ${spec}…`, percent, detail: line.slice(0, 120) });
              }
            },
          }),
        {
          tries: 3,
          signal,
          onRetry: (attempt) => report({ phase: "models", message: `Retrying ${spec} (attempt ${attempt + 1})…`, percent }),
        }
      );
      if (missingExtra) {
        throw new Error(
          `${spec} resolved to a version without the GPU kernels (${missingExtra}). The prediction would fail partway through, so this is treated as a failed install.`
        );
      }
      installed.push(pack === "boltz2" ? "boltz" : "rfdiffusion");
    } catch (error) {
      // One pack failing must not void a runtime that is otherwise good: if
      // RFdiffusion will not build, Boltz-2 and the whole classical stack are
      // still perfectly usable. Report it and carry on.
      report({
        phase: "models",
        message:
          pack === "rfdiffusion"
            ? "RFdiffusion could not be installed automatically — everything else is ready."
            : "Boltz-2 could not be installed.",
        percent,
        detail:
          pack === "rfdiffusion"
            ? "It is not published as a normal package and its dependencies do not build on every system. See docs/lab-pack-hooks.md for the manual route."
            : error instanceof Error
              ? error.message.slice(0, 200)
              : "unknown error",
      });
    }
    percent += 15;
  }

  report({ phase: "verify", message: "Checking the GPU is reachable from PyTorch…", percent: 92 });
  let verified = "";
  try {
    verified = await exec(
      python,
      [
        "-c",
        // Not just "does torch import and see a device" but "can it actually
        // compute on it". A mismatched wheel set can import, report
        // cuda.is_available() == True, and then fail on the first real kernel
        // launch — so the check does a small matmul on the device and reads the
        // answer back. It is the cheapest possible end-to-end proof.
        "import torch,json,sys\n" +
          "info={'torch':torch.__version__,'cuda':torch.cuda.is_available()," +
          "'mps':getattr(torch.backends,'mps',None) is not None and torch.backends.mps.is_available()," +
          "'base':sys.base_prefix,'compute':None}\n" +
          "dev='cuda' if info['cuda'] else ('mps' if info['mps'] else 'cpu')\n" +
          "try:\n" +
          "    a=torch.ones((64,64),device=dev); info['compute']=float((a@a).sum().item()); info['device']=dev\n" +
          "except Exception as exc:\n" +
          "    info['compute_error']=str(exc)[:200]\n" +
          "print(json.dumps(info))",
      ],
      { signal }
    );
  } catch (error) {
    throw new Error(`The runtime installed but PyTorch will not import: ${error instanceof Error ? error.message : "unknown"}`);
  }
  // The venv must sit on top of the interpreter we downloaded. If it was built
  // on the user's own Python instead, deleting or upgrading that Python silently
  // breaks the runtime later — so treat it as a failed install now.
  try {
    const parsed = JSON.parse(verified.trim());
    // 64x64 matrix of ones squared and summed is 64^3 = 262144. A wrong answer
    // means the maths is broken even though everything imported, which is worth
    // failing the install over rather than discovering mid-analysis.
    if (parsed.compute_error) {
      throw new RuntimeVerificationError(
        `PyTorch imported but could not compute on the ${parsed.cuda ? "GPU" : "processor"}: ${parsed.compute_error}. ` +
          "Remove the runtime in Settings and set it up again."
      );
    }
    if (typeof parsed.compute === "number" && Math.abs(parsed.compute - 262144) > 1) {
      throw new RuntimeVerificationError(
        `PyTorch returned ${parsed.compute} for a calculation whose answer is 262144, so this runtime cannot be trusted. ` +
          "Remove it in Settings and set it up again."
      );
    }
    const base = String(parsed.base ?? "");
    if (base && !base.startsWith(gpuRuntimeDir(userDataPath))) {
      throw new RuntimeVerificationError(
        `The environment was built on ${base} instead of Forge's private Python, which would break if that interpreter changes. Remove the runtime in Settings and set it up again.`
      );
    }
  } catch (error) {
    // Only genuinely unreadable verify output is tolerated. The checks above
    // throw RuntimeVerificationError deliberately, and swallowing those would
    // reinstate the exact problem they exist to catch: an install that reports
    // success while the runtime cannot compute.
    if (error instanceof RuntimeVerificationError) throw error;
    /* unparseable verify output is not itself a reason to fail the install */
  }

  const state: RuntimeState = {
    version: 1,
    backend,
    torchIndexUrl,
    uvTorchBackend: gpu.uv_torch_backend ?? null,
    packages: installed,
    installedAt: new Date().toISOString(),
    pythonPath: python,
    gpuName: gpu.primary?.name,
  };
  await writeFile(statePath(userDataPath), JSON.stringify(state, null, 2), "utf8");

  report({ phase: "done", message: "GPU runtime ready.", percent: 100, detail: verified.trim() });
  return state;
};

/** Delete the managed runtime. Reversible — the user can reinstall any time. */
export const removeGpuRuntime = async (userDataPath: string): Promise<void> => {
  await rm(gpuRuntimeDir(userDataPath), { recursive: true, force: true });
};
