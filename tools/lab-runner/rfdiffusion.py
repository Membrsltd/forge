"""RFdiffusion wrapper: generative protein / binder design.

RFdiffusion (Baker lab, Rosetta Commons) generates novel protein structures by
diffusion. Given a target (a receptor you want to bind), it proposes de novo
binders. This is the actual "Spider-Man cross-species-DNA" step — Forge stops
screening existing compounds and starts designing new ones.

GPU lab pack. Requires:
  - CUDA-capable GPU, 12+ GB VRAM preferred
  - RFdiffusion model weights (install script fetches ~4 GB)
  - Rosetta dependencies

Install:
    git clone https://github.com/RosettaCommons/RFdiffusion
    cd RFdiffusion
    pip install -e .
    bash scripts/download_models.sh ./models

    export FORGE_RFDIFFUSION_DIR=/absolute/path/to/RFdiffusion

Calling convention (args):
    {
      "target_pdb": "/path/to/receptor.pdb",
      "target_hotspots": ["A30", "A33", "A101"],   # residues on receptor to bind
      "binder_length": 80,
      "n_designs": 4,
      "out_dir": "/tmp/forge-rfd/run1"
    }

Returns:
    {"backend": "rfdiffusion", "designs": [{"pdb_path": "...", "plddt": 0.84}, ...],
     "seconds": 420}
    or
    {"error": "rfdiffusion not installed. See docs/lab-pack-hooks.md"}
"""

from typing import Any, Dict, List, Optional
import json
import os
import pathlib
import shutil
import subprocess
import sys
import time


def _rfdiffusion_script() -> Optional[pathlib.Path]:
    """Find RFdiffusion's run_inference.py.

    Checked in order: the explicit env var, the site-packages of the interpreter
    running this file (where a `pip install` of the repo puts it), then PATH.
    The site-packages check matters because Forge runs its managed interpreter
    directly without activating the venv, so PATH alone misses it.
    """
    env_dir = os.environ.get("FORGE_RFDIFFUSION_DIR")
    if env_dir:
        candidate = pathlib.Path(env_dir) / "scripts" / "run_inference.py"
        if candidate.exists():
            return candidate
        direct = pathlib.Path(env_dir) / "run_inference.py"
        if direct.exists():
            return direct

    for base in sys.path:
        if not base:
            continue
        for relative in ("rfdiffusion/run_inference.py", "scripts/run_inference.py"):
            candidate = pathlib.Path(base) / relative
            if candidate.exists():
                return candidate

    found = shutil.which("run_inference.py")
    return pathlib.Path(found) if found else None


def rfdiffusion_available() -> bool:
    return _rfdiffusion_script() is not None


def run_rfdiffusion(args: Dict[str, Any]) -> Dict[str, Any]:
    if not rfdiffusion_available():
        return {
            "error": "RFdiffusion is not installed. GPU lab pack: git clone RosettaCommons/RFdiffusion, "
                     "pip install -e ., bash scripts/download_models.sh, then set "
                     "FORGE_RFDIFFUSION_DIR=/path/to/RFdiffusion. "
                     "Needs 12+ GB VRAM. Classical docking (Vina) and Boltz-2 still work without it.",
            "backend": "none",
        }

    target_pdb = str(args.get("target_pdb") or "").strip()
    if not target_pdb or not pathlib.Path(target_pdb).exists():
        return {"error": "target_pdb (absolute path to receptor PDB) is required"}

    hotspots: List[str] = list(args.get("target_hotspots") or [])
    if not hotspots:
        return {"error": "target_hotspots (list of residues like ['A30','A33']) required to guide binder design"}

    binder_length = int(args.get("binder_length") or 80)
    n_designs = min(int(args.get("n_designs") or 2), 10)
    out_dir = pathlib.Path(args.get("out_dir") or (pathlib.Path.home() / ".cache" / "forge" / "rfdiffusion" / f"run_{int(time.time())}"))
    out_dir.mkdir(parents=True, exist_ok=True)

    script = _rfdiffusion_script()
    if script is None:
        return {"error": "RFdiffusion's run_inference.py could not be located.", "backend": "none"}

    hotspot_str = f"[{','.join(hotspots)}]"
    cmd = [
        "python3", str(script),
        f"inference.output_prefix={out_dir / 'design'}",
        f"inference.input_pdb={target_pdb}",
        f"ppi.hotspot_res={hotspot_str}",
        f"contigmap.contigs=[\"{binder_length}-{binder_length}/0 B1-{binder_length}\"]",
        f"inference.num_designs={n_designs}",
    ]

    started = time.time()
    try:
        completed = subprocess.run(cmd, capture_output=True, text=True, timeout=3600)
    except subprocess.TimeoutExpired:
        return {"error": "RFdiffusion timed out after 60 min", "backend": "rfdiffusion"}

    if completed.returncode != 0:
        tail = (completed.stderr or completed.stdout or "")[-500:]
        return {"error": f"RFdiffusion failed: {tail}", "backend": "rfdiffusion", "cmd": " ".join(cmd)}

    designs = []
    for pdb_file in sorted(out_dir.glob("design*.pdb")):
        trb_file = pdb_file.with_suffix(".trb")  # RFdiffusion's trajectory/metadata file
        plddt = None
        if trb_file.exists():
            try:
                import numpy as _np
                data = _np.load(trb_file, allow_pickle=True).item()
                plddt = float(data.get("plddt", {}).get("mean", 0)) if isinstance(data.get("plddt"), dict) else None
            except Exception:
                pass
        designs.append({"pdb_path": str(pdb_file), "plddt": plddt})

    return {
        "backend": "rfdiffusion",
        "designs": designs,
        "n_designs_requested": n_designs,
        "n_designs_produced": len(designs),
        "out_dir": str(out_dir),
        "seconds": round(time.time() - started, 1),
    }


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        print("rfdiffusion_available:", rfdiffusion_available())
        print("rfdiffusion wrapper: OK (no model run)")
        sys.exit(0)
    print(json.dumps(run_rfdiffusion({
        "target_pdb": "./receptors/cox2/receptor.pdb",
        "target_hotspots": ["A119", "A355"],
        "binder_length": 80,
        "n_designs": 1,
    }), indent=2))
