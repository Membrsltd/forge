"""Detect the GPU and the best available ML acceleration backend.

Zero dependencies — shells out to vendor tools that are already present when a
driver is installed, exactly like a game querying the display adapter. Nothing
here needs pip, torch or CUDA toolkits to run.

The point: Forge needs to know what hardware a person actually has BEFORE it
provisions a runtime, so it can fetch the right PyTorch wheel (cu124 vs rocm
vs cpu vs Metal) instead of making the user guess.

Backends, best first:
  cuda     NVIDIA, Linux/Windows. Fastest. Needs an NVIDIA driver (not CUDA toolkit).
  rocm     AMD, Linux only. Needs amdgpu driver.
  mps      Apple Silicon. Built into macOS, nothing to install.
  directml Windows, any vendor (Intel/AMD/NVIDIA). Built into Windows 10+.
  cpu      Always works. Slow but correct.
"""

from typing import Any, Dict, List, Optional
import json
import os
import platform
import re
import shutil
import subprocess


def _run(cmd: List[str], timeout: int = 8) -> Optional[str]:
    try:
        completed = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        if completed.returncode != 0:
            return None
        return completed.stdout
    except (subprocess.TimeoutExpired, FileNotFoundError, OSError):
        return None


def _driver_cuda_version() -> Optional[float]:
    """The CUDA version the installed driver supports, from nvidia-smi's header.

    This is the driver's ceiling, not the toolkit version, and it is what decides
    which wheel sets can run here.
    """
    if not shutil.which("nvidia-smi"):
        return None
    out = _run(["nvidia-smi"])
    if not out:
        return None
    match = re.search(r"CUDA Version:\s*([0-9]+\.[0-9]+)", out)
    if not match:
        return None
    try:
        return float(match.group(1))
    except ValueError:
        return None


def _detect_nvidia() -> List[Dict[str, Any]]:
    """nvidia-smi ships with the NVIDIA driver on every platform including WSL2."""
    if not shutil.which("nvidia-smi"):
        return []
    out = _run(["nvidia-smi", "--query-gpu=name,memory.total,driver_version,compute_cap", "--format=csv,noheader,nounits"])
    if not out:
        return []
    gpus = []
    for line in out.strip().splitlines():
        parts = [part.strip() for part in line.split(",")]
        if len(parts) < 3:
            continue
        try:
            vram_mb = int(float(parts[1]))
        except ValueError:
            vram_mb = 0
        gpus.append({
            "vendor": "nvidia",
            "name": parts[0],
            "vram_mb": vram_mb,
            "driver": parts[2],
            "compute_capability": parts[3] if len(parts) > 3 else None,
        })
    return gpus


def _detect_amd_linux() -> List[Dict[str, Any]]:
    if platform.system() != "Linux":
        return []
    # rocm-smi is the AMD equivalent of nvidia-smi
    if shutil.which("rocm-smi"):
        out = _run(["rocm-smi", "--showproductname", "--showmeminfo", "vram", "--json"])
        if out:
            try:
                data = json.loads(out)
                gpus = []
                for key, value in data.items():
                    if not key.startswith("card"):
                        continue
                    name = value.get("Card Series") or value.get("Card model") or "AMD GPU"
                    vram_bytes = value.get("VRAM Total Memory (B)")
                    gpus.append({
                        "vendor": "amd",
                        "name": str(name),
                        "vram_mb": int(int(vram_bytes) / 1024 / 1024) if vram_bytes else 0,
                        "driver": "rocm",
                    })
                if gpus:
                    return gpus
            except (json.JSONDecodeError, ValueError, TypeError):
                pass
    # Fall back to sysfs: an amdgpu-driven card exposes its driver symlink
    gpus = []
    drm_root = "/sys/class/drm"
    if os.path.isdir(drm_root):
        for entry in sorted(os.listdir(drm_root)):
            if not re.fullmatch(r"card\d+", entry):
                continue
            driver_link = os.path.join(drm_root, entry, "device", "driver")
            try:
                driver = os.path.basename(os.readlink(driver_link))
            except OSError:
                continue
            if driver == "amdgpu":
                gpus.append({"vendor": "amd", "name": "AMD GPU (amdgpu)", "vram_mb": 0, "driver": "amdgpu"})
    return gpus


def _detect_apple() -> List[Dict[str, Any]]:
    if platform.system() != "Darwin":
        return []
    machine = platform.machine()
    if machine != "arm64":
        return []
    out = _run(["system_profiler", "-json", "SPDisplaysDataType"])
    name = "Apple Silicon GPU"
    cores = None
    if out:
        try:
            data = json.loads(out)
            displays = data.get("SPDisplaysDataType") or []
            if displays:
                name = displays[0].get("sppci_model") or name
                cores = displays[0].get("sppci_cores")
        except (json.JSONDecodeError, TypeError):
            pass
    # Apple Silicon uses unified memory: the GPU can address most of system RAM.
    total_ram_mb = 0
    mem_out = _run(["sysctl", "-n", "hw.memsize"])
    if mem_out:
        try:
            total_ram_mb = int(int(mem_out.strip()) / 1024 / 1024)
        except ValueError:
            pass
    return [{
        "vendor": "apple",
        "name": name,
        "vram_mb": total_ram_mb,  # unified
        "driver": "metal",
        "gpu_cores": cores,
        "unified_memory": True,
    }]


def _detect_windows_any() -> List[Dict[str, Any]]:
    """Any Windows GPU via WMI — covers Intel iGPUs that have no vendor CLI."""
    if platform.system() != "Windows":
        return []
    out = _run([
        "powershell", "-NoProfile", "-Command",
        "Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion | ConvertTo-Json -Compress",
    ], timeout=20)
    if not out:
        return []
    try:
        data = json.loads(out)
    except json.JSONDecodeError:
        return []
    if isinstance(data, dict):
        data = [data]
    gpus = []
    for entry in data:
        name = str(entry.get("Name") or "GPU")
        adapter_ram = entry.get("AdapterRAM") or 0
        lowered = name.lower()
        vendor = "nvidia" if "nvidia" in lowered or "geforce" in lowered else \
                 "amd" if "radeon" in lowered or "amd" in lowered else \
                 "intel" if "intel" in lowered else "unknown"
        gpus.append({
            "vendor": vendor,
            "name": name,
            # WMI reports AdapterRAM as a signed 32-bit value, so anything over
            # 4 GB wraps and is useless. Treat those as unknown rather than wrong.
            "vram_mb": int(adapter_ram / 1024 / 1024) if 0 < adapter_ram < 2**32 - 1 else 0,
            "driver": str(entry.get("DriverVersion") or ""),
        })
    return gpus


def _in_wsl() -> bool:
    if platform.system() != "Linux":
        return False
    try:
        with open("/proc/version") as handle:
            return "microsoft" in handle.read().lower()
    except OSError:
        return False


def detect_gpus() -> List[Dict[str, Any]]:
    """All GPUs we can see, de-duplicated by name, discrete cards first."""
    gpus = _detect_nvidia() + _detect_amd_linux() + _detect_apple()
    if not gpus:
        gpus = _detect_windows_any()
    else:
        # On Windows, merge in WMI results for adapters the vendor CLI missed
        # (an Intel iGPU alongside a discrete NVIDIA card, for example).
        known = {gpu["name"].lower() for gpu in gpus}
        for extra in _detect_windows_any():
            if extra["name"].lower() not in known:
                gpus.append(extra)
    seen = set()
    unique = []
    for gpu in gpus:
        key = gpu["name"].lower()
        if key in seen:
            continue
        seen.add(key)
        unique.append(gpu)
    # Integrated GPUs last — they're the fallback, not the target.
    unique.sort(key=lambda gpu: (gpu.get("vendor") == "intel", -(gpu.get("vram_mb") or 0)))
    return unique


def best_backend(gpus: List[Dict[str, Any]]) -> str:
    system = platform.system()
    vendors = {gpu.get("vendor") for gpu in gpus}
    if "nvidia" in vendors:
        return "cuda"
    if "apple" in vendors:
        return "mps"
    if "amd" in vendors and system == "Linux":
        return "rocm"
    if system == "Windows" and vendors - {"unknown"}:
        return "directml"
    return "cpu"


# PyTorch wheel index per backend. This is the whole reason we detect hardware:
# installing the wrong wheel either wastes 2.5 GB on CUDA libs a Mac can't use,
# or silently gives a CPU-only build to someone with a 4090.
TORCH_INDEX = {
    "cuda": "https://download.pytorch.org/whl/cu124",
    "rocm": "https://download.pytorch.org/whl/rocm6.2",
    "mps": None,            # default PyPI wheel has Metal support built in
    "directml": None,       # torch-directml is a separate package, plain index
    "cpu": "https://download.pytorch.org/whl/cpu",
}

EXTRA_PACKAGES = {
    "directml": ["torch-directml"],
}

# uv's --torch-backend token for each backend. This has to be passed on EVERY
# install that can touch the torch ecosystem, which is what keeps the whole
# dependency graph on one consistent set of wheels. Using --index-url on the
# torch step alone is not enough: a later `pip install boltz[cuda]` re-resolves
# torch against plain PyPI, silently replaces the cu124 build with a generic
# one, and leaves an ABI mismatch against the already-installed nvidia-*
# libraries that crashes `import torch` with munmap_chunk(): invalid pointer.
# Boltz's GPU kernels (cuequivariance-ops-torch-cu12) are published for CUDA 12
# ONLY. Two CUDA major runtimes cannot share a process, so torch has to be a
# cu12x build or `import torch` dies with "munmap_chunk(): invalid pointer".
#
# That rules out both of the obvious choices. uv's --torch-backend auto reads
# the driver and, on a CUDA 13.3 machine, installs torch 2.15+cu132 — which
# collides with the cu12 kernels. Hardcoding an old cu124 avoids the collision
# but pins torch to 2.6, and that old torch drags boltz down to 2.0.3, a release
# with no "cuda" extra at all. What is actually wanted is the NEWEST CUDA 12
# build the driver supports: new enough for boltz 2.2, still cu12.
#
# CUDA drivers are backward compatible within and across majors, so a 13.x
# driver runs cu12 wheels perfectly well.
CUDA12_LADDER = [(12.8, "cu128"), (12.6, "cu126"), (12.4, "cu124"), (12.1, "cu121")]


def _cuda_wheel_tag(driver_cuda: Optional[float]) -> str:
    """Newest cu12x wheel set this driver can run."""
    if driver_cuda is None:
        return "cu124"  # conservative: runs on almost any CUDA 12 era driver
    for minimum, tag in CUDA12_LADDER:
        if driver_cuda >= minimum:
            return tag
    return "cu121"


UV_TORCH_BACKEND = {
    "cuda": None,      # computed from the driver; see _cuda_wheel_tag
    "rocm": "auto",
    "cpu": "cpu",
    "mps": None,       # the default PyPI wheel already carries Metal support
    "directml": None,  # plain index
}


def gpu_report(args: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    gpus = detect_gpus()
    backend = best_backend(gpus)
    primary = gpus[0] if gpus else None
    vram = (primary or {}).get("vram_mb") or 0

    # VRAM gates, from each project's own documented minimum.
    can_boltz2 = backend in ("cuda", "rocm") and vram >= 8000
    can_rfdiffusion = backend in ("cuda", "rocm") and vram >= 10000
    if backend == "mps":
        # Unified memory: the GPU shares system RAM, so the usable share is
        # roughly half before the OS starts swapping.
        can_boltz2 = vram >= 16000
        can_rfdiffusion = vram >= 32000

    driver_cuda = _driver_cuda_version() if backend == "cuda" else None
    return {
        "gpus": gpus,
        "primary": primary,
        "backend": backend,
        "platform": platform.system(),
        "machine": platform.machine(),
        "wsl": _in_wsl(),
        "torch_index_url": TORCH_INDEX.get(backend),
        "driver_cuda": driver_cuda,
        "uv_torch_backend": _cuda_wheel_tag(driver_cuda) if backend == "cuda" else UV_TORCH_BACKEND.get(backend),
        "extra_packages": EXTRA_PACKAGES.get(backend, []),
        "can_run_boltz2": can_boltz2,
        "can_run_rfdiffusion": can_rfdiffusion,
        "advice": _advice(backend, primary, vram),
    }


def _advice(backend: str, primary: Optional[Dict[str, Any]], vram: int) -> str:
    if backend == "cpu":
        return ("No GPU acceleration was found, so the deep-learning labs would run on CPU — "
                "minutes per prediction instead of seconds. Classical docking (AutoDock Vina), "
                "circuits, physics, materials and economics all run full speed on CPU and need nothing installed.")
    name = (primary or {}).get("name", "your GPU")
    if backend == "mps":
        return f"{name} with {vram // 1024} GB unified memory. Metal acceleration is built into macOS — nothing to install."
    if vram and vram < 8000:
        return (f"{name} has {vram // 1024} GB VRAM. That runs the classical labs well, but the "
                "deep-learning models want 8 GB or more — they would fall back to CPU.")
    return f"{name} with {vram // 1024} GB VRAM. Enough for the deep-learning labs via {backend.upper()}."


if __name__ == "__main__":
    print(json.dumps(gpu_report(), indent=2))
