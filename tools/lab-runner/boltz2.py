"""Boltz-2 wrapper: 2026 state-of-the-art deep-learning protein-ligand affinity.

Boltz-2 (MIT licence, Wohlwend et al. 2026) predicts binding affinity directly
from a protein FASTA + ligand SMILES. It's more accurate than classical
scoring functions like AutoDock Vina for most drug-discovery tasks, especially
for novel ligands outside Vina's training distribution.

This is a **GPU lab pack**. Forge only invokes it when `boltz` is on PATH and
a CUDA-capable GPU is visible. Pure classical docking (Vina + AlphaFold)
stays as the default — it's slower but CPU-only and needs no model weights.

Install (needs 8+ GB VRAM):
    pip install boltz -U
    boltz --help      # downloads weights on first run (~5 GB)

Calling convention (args):
    {
      "sequence": "MKTIIALSYIFCLVFADYKDDDDK...",  # protein FASTA (no header)
      "smiles": "CC(=O)OC1=CC=CC=C1C(=O)O",       # ligand SMILES
      "label": "aspirin vs COX-1"                  # optional display label
    }

Returns:
    {"backend": "boltz2", "affinity_pKd": 6.4, "confidence": 0.82,
     "iptm": 0.78, "seconds": 45}
    or
    {"error": "boltz not installed; pip install boltz. See docs/lab-pack-hooks.md"}
"""

from typing import Any, Dict, Optional
import json
import os
import pathlib
import shutil
import subprocess
import tempfile
import time


def boltz_available() -> bool:
    return shutil.which("boltz") is not None


def _cache_root() -> pathlib.Path:
    """Where boltz keeps its weights. Honours its own env var if set."""
    override = os.environ.get("BOLTZ_CACHE")
    return pathlib.Path(override) if override else (pathlib.Path.home() / ".boltz")


def weights_status(args: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Whether the model weights are already on disk, and how big they are.

    Boltz downloads several GB the first time it predicts anything. Without this
    check the app would appear frozen for many minutes on first use, so Forge
    fetches them deliberately, with a progress bar, instead.
    """
    root = _cache_root()
    if not root.exists():
        return {"present": False, "path": str(root), "bytes": 0, "required_bytes": 5 * 1024**3}
    total = 0
    for item in root.rglob("*"):
        try:
            if item.is_file():
                total += item.stat().st_size
        except OSError:
            continue
    # The published weights are a few GB; treat a mostly-empty cache as absent
    # so an interrupted download is retried rather than trusted.
    return {
        "present": total > 1024**3,
        "path": str(root),
        "bytes": total,
        "required_bytes": 5 * 1024**3,
    }


def download_weights(args: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Pre-fetch the model weights by running the smallest possible prediction.

    Boltz has no explicit "download only" command, so the reliable way to warm
    the cache is to ask it to predict something tiny. A short peptide with a
    small ligand costs little GPU time and pulls every weight file needed.
    """
    if not boltz_available():
        return {"error": "boltz is not installed; set up GPU acceleration first.", "backend": "none"}

    before = weights_status()
    if before["present"] and not (args or {}).get("force"):
        return {"ok": True, "already_present": True, **before}

    free = shutil.disk_usage(str(_cache_root().parent)).free
    if free < 8 * 1024**3:
        return {
            "error": f"Only {free / 1024**3:.1f} GB free where the model weights go ({_cache_root()}). "
                     "About 8 GB is needed to download and unpack them safely.",
            "backend": "boltz2",
        }

    result = run_boltz2({
        "sequence": "GIVEQCCTSICSLYQLENYCN",  # insulin A chain: short, real, folds fine
        "smiles": "CCO",                        # ethanol: trivial ligand
        "label": "weight cache warm-up",
    })
    after = weights_status()
    if result.get("error") and not after["present"]:
        return {"error": f"Could not download the weights: {result['error']}", "backend": "boltz2"}
    return {"ok": True, "already_present": False, **after}


def run_boltz2(args: Dict[str, Any]) -> Dict[str, Any]:
    if not boltz_available():
        return {
            "error": "boltz is not installed. GPU lab pack install: pip install boltz. "
                     "First run auto-downloads ~5 GB of model weights. Needs 8+ GB VRAM. "
                     "Pure Vina + AlphaFold works without it.",
            "backend": "none",
        }
    sequence = str(args.get("sequence") or "").strip().replace(" ", "").replace("\n", "")
    smiles = str(args.get("smiles") or "").strip()
    if not sequence or not smiles:
        return {"error": "sequence and smiles required"}

    with tempfile.TemporaryDirectory() as workdir:
        workdir_path = pathlib.Path(workdir)
        yaml_path = workdir_path / "input.yaml"
        # Boltz input format: sequences[].protein.sequence + sequences[].ligand.smiles
        yaml_path.write_text(
            "version: 1\n"
            "sequences:\n"
            "  - protein:\n"
            "      id: A\n"
            f"      sequence: {sequence}\n"
            "  - ligand:\n"
            "      id: L\n"
            f"      smiles: '{smiles.replace(chr(39), chr(92) + chr(39))}'\n"
            "properties:\n"
            "  - affinity:\n"
            "      binder: L\n"
        )

        started = time.time()
        try:
            completed = subprocess.run(
                ["boltz", "predict", str(yaml_path), "--out_dir", str(workdir_path), "--use_msa_server"],
                capture_output=True, text=True, timeout=600,
                env={**os.environ, "BOLTZ_NO_PROGRESS": "1"},
            )
        except subprocess.TimeoutExpired:
            return {"error": "boltz timed out after 10 min", "backend": "boltz2"}

        if completed.returncode != 0:
            tail = (completed.stderr or completed.stdout or "")[-400:]
            return {"error": f"boltz failed: {tail}", "backend": "boltz2"}

        # Boltz writes JSON output under out_dir/boltz_results_<name>/affinity_<name>.json
        results_dir = workdir_path / "boltz_results_input"
        affinity_files = list(results_dir.glob("affinity_*.json")) if results_dir.exists() else []
        if not affinity_files:
            return {"error": "boltz completed but no affinity JSON was produced", "backend": "boltz2", "stderr_tail": (completed.stderr or "")[-200:]}
        try:
            data = json.loads(affinity_files[0].read_text())
        except json.JSONDecodeError as error:
            return {"error": f"Could not parse boltz output: {error}", "backend": "boltz2"}

        # Standard boltz-2 fields
        affinity_pkd = data.get("affinity_pKd") or data.get("affinity_pkd")
        confidence = data.get("affinity_probability_binary") or data.get("confidence")
        iptm = data.get("iptm")

        return {
            "backend": "boltz2",
            "affinity_pKd": float(affinity_pkd) if affinity_pkd is not None else None,
            "affinity_kcal_per_mol": -1.364 * float(affinity_pkd) if affinity_pkd is not None else None,
            "confidence": float(confidence) if confidence is not None else None,
            "iptm": float(iptm) if iptm is not None else None,
            "seconds": round(time.time() - started, 1),
            "raw": data,
        }


if __name__ == "__main__":
    import sys
    if "--self-test" in sys.argv:
        print("boltz_available:", boltz_available())
        print("boltz2 wrapper: OK (no model run)")
        sys.exit(0)
    print(json.dumps(run_boltz2({
        "sequence": "MKTIIALSYIFCLVFADYKDDDDK",
        "smiles": "CC(=O)OC1=CC=CC=C1C(=O)O",
    }), indent=2))
