import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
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
