import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

// gpu_detect.py is dependency-free on purpose, so these tests run the real
// script rather than mocking it. Picking the wrong PyTorch wheel is the failure
// mode that matters most here: it either wastes gigabytes on CUDA libs a Mac
// cannot use, or silently hands a CPU-only build to someone with a 4090.

const LAB_RUNNER = resolve(__dirname, "..", "..", "..", "..", "tools", "lab-runner");
const SCRIPT = join(LAB_RUNNER, "gpu_detect.py");

const findPython = (): string => {
  const candidates = [`${process.env.HOME}/miniconda3/bin/python3`, "/usr/bin/python3", "python3"];
  return candidates.find((candidate) => candidate === "python3" || existsSync(candidate)) ?? "python3";
};

type Report = {
  gpus: { vendor: string; name: string; vram_mb: number }[];
  primary: { vendor: string; name: string; vram_mb: number } | null;
  backend: string;
  torch_index_url: string | null;
  extra_packages: string[];
  can_run_boltz2: boolean;
  can_run_rfdiffusion: boolean;
  advice: string;
};

const runDetect = (): Report => {
  const stdout = execFileSync(findPython(), [SCRIPT], { encoding: "utf8", timeout: 30_000 });
  return JSON.parse(stdout) as Report;
};

describe("gpu_detect.py", () => {
  it("is bundled with the lab runner", () => {
    expect(existsSync(SCRIPT)).toBe(true);
  });

  it("reports a coherent hardware picture on whatever machine runs the tests", () => {
    const report = runDetect();
    expect(["cuda", "rocm", "mps", "directml", "cpu"]).toContain(report.backend);
    expect(Array.isArray(report.gpus)).toBe(true);
    expect(typeof report.advice).toBe("string");
    expect(report.advice.length).toBeGreaterThan(0);
    // A backend other than cpu means we claimed to see a GPU, so there must be one.
    if (report.backend !== "cpu") expect(report.primary).not.toBeNull();
    // And the converse: no GPUs at all can only mean the cpu backend.
    if (report.gpus.length === 0) expect(report.backend).toBe("cpu");
  });

  it("pairs each backend with the wheel index that backend actually needs", () => {
    const report = runDetect();
    switch (report.backend) {
      case "cuda":
        expect(report.torch_index_url).toContain("/cu");
        break;
      case "rocm":
        expect(report.torch_index_url).toContain("/rocm");
        break;
      case "cpu":
        expect(report.torch_index_url).toContain("/cpu");
        break;
      case "mps":
        // The default PyPI wheel carries Metal support; a custom index would be wrong.
        expect(report.torch_index_url).toBeNull();
        break;
      case "directml":
        expect(report.torch_index_url).toBeNull();
        expect(report.extra_packages).toContain("torch-directml");
        break;
    }
  });

  it("never promises a deep-learning lab the hardware cannot run", () => {
    const report = runDetect();
    if (report.backend === "cpu") {
      expect(report.can_run_boltz2).toBe(false);
      expect(report.can_run_rfdiffusion).toBe(false);
    }
    const vram = report.primary?.vram_mb ?? 0;
    if (report.can_run_boltz2 && report.backend !== "mps") expect(vram).toBeGreaterThanOrEqual(8000);
    if (report.can_run_rfdiffusion && report.backend !== "mps") expect(vram).toBeGreaterThanOrEqual(10000);
    // RFdiffusion is strictly heavier than Boltz-2, so it can never be the only
    // one available — a report claiming otherwise has its gates the wrong way round.
    if (report.can_run_rfdiffusion) expect(report.can_run_boltz2).toBe(true);
  });
});

describe("torch wheel consistency", () => {
  // The bug this guards: torch was installed with --index-url cu124, then
  // boltz[cuda] was installed with no index at all. uv re-resolved torch
  // against plain PyPI, replaced the cu124 build with a generic newer one, and
  // left it ABI-mismatched against the already-installed nvidia-* libraries.
  // `import torch` then died with a native "munmap_chunk(): invalid pointer" —
  // a runtime that passed every capability probe and crashed on first use.
  const source = readFileSync(join(__dirname, "..", "labs", "gpu-runtime.ts"), "utf8");

  it("passes the torch backend to every install that can touch the torch ecosystem", () => {
    // Each uv pip install of a package must carry torchBackendFlags, otherwise
    // that command gets its own independent resolver decision.
    const installs = source.match(/exec\(\s*uv,\s*\["pip",\s*"install"[\s\S]*?\]/g) ?? [];
    expect(installs.length).toBeGreaterThanOrEqual(2);
    for (const install of installs) {
      expect(install).toContain("torchBackendFlags");
    }
  });

  it("maps each GPU backend to a wheel variant that matches its index", () => {
    const detect = readFileSync(join(__dirname, "..", "..", "..", "..", "tools", "lab-runner", "gpu_detect.py"), "utf8");
    // GPU backends must ask uv to detect the driver rather than naming a
    // version. A hardcoded cu124 held torch at 2.6 on a CUDA 13.3 driver, and
    // that old torch silently dragged boltz down to a version with no GPU
    // kernels — so "auto" is the correctness requirement, not a convenience.
    // Boltz's kernels (cuequivariance-ops-torch-cu12) are CUDA 12 only, and two
    // CUDA majors cannot share a process. So the CUDA wheel tag must come from
    // a cu12 ladder chosen against the driver's ceiling — never "auto" (which
    // picks cu13x on a modern driver and crashes on import) and never a
    // hardcoded old version (which drags boltz below the cuda extra).
    expect(detect).toMatch(/CUDA12_LADDER/);
    expect(detect).toMatch(/\(12\.8,\s*"cu128"\)/);
    expect(detect).not.toMatch(/"cuda":\s*"auto"/);
    for (const tag of detect.match(/"cu1\d+"/g) ?? []) {
      expect(tag).toMatch(/"cu12\d"/); // every CUDA tag stays in the 12 family
    }
    expect(detect).toMatch(/"cpu":\s*"cpu"/);
  });

  it("proves the runtime can compute, not merely that it imports", () => {
    // cuda.is_available() can be true on a wheel set that fails the first real
    // kernel launch, so verification runs an actual matmul and checks the value.
    expect(source).toContain("262144");
    expect(source).toMatch(/compute_error/);
  });

  it("fails the install when verification rejects the runtime", () => {
    // These throws must survive the catch around the verify block; swallowing
    // them would reinstate the silent-success bug they exist to prevent.
    expect(source).toContain("class RuntimeVerificationError");
    expect(source).toMatch(/instanceof RuntimeVerificationError\) throw error/);
  });
});

describe("capability honesty", () => {
  it("does not claim Boltz-2 works just because its script is on disk", () => {
    const boltz = readFileSync(join(__dirname, "..", "..", "..", "..", "tools", "lab-runner", "boltz2.py"), "utf8");
    // A runtime with a broken torch still has the console script, and was
    // advertised as a working capability before crashing on first use.
    expect(boltz).toMatch(/def boltz_available[\s\S]*?torch_healthy\(\)/);
    // The health check must be out of process: a mismatched wheel aborts the
    // interpreter natively rather than raising, which would kill the probe.
    expect(boltz).toMatch(/def torch_healthy[\s\S]*?subprocess\.run/);
  });
});

describe("model pack version floor", () => {
  const source = readFileSync(join(__dirname, "..", "labs", "gpu-runtime.ts"), "utf8");

  it("pins boltz above the version that lacks GPU kernels", () => {
    // boltz 2.0.3 has no "cuda" extra. Asking for boltz[cuda] without a floor
    // lets the resolver pick it, warn, and exit 0 with no kernels installed.
    expect(source).toMatch(/boltz\[cuda\]>=2\.2/);
    expect(source).toMatch(/boltz>=2\.2/);
  });

  it("treats a skipped extra as a failed install rather than a warning", () => {
    expect(source).toMatch(/does not have an extra named/);
    expect(source).toMatch(/missingExtra/);
  });
});
