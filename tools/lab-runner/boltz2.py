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

Returns (field meanings verified against a real run, not documentation):
    {"backend": "boltz2",
     "log_ic50_um": -1.2,          # log10(IC50) in uM; LOWER IS STRONGER
     "ic50_um": 0.063,             # derived concentration
     "pic50": 7.2,
     "affinity_kcal_per_mol": -9.8,  # negative, comparable with Vina
     "binder_probability": 0.91,   # 0..1, is it a binder at all
     "ligand_iptm": 0.71, "seconds": 820}
    or
    {"error": "...", "needs": "msa"}
"""

from typing import Any, Dict, Optional
import json
import os
import pathlib
import shutil
import subprocess
import sys
import tempfile
import time


def _boltz_executable() -> Optional[str]:
    """Locate the boltz console script.

    Forge runs this file with the managed runtime's interpreter directly, e.g.
    `<venv>/bin/python runner.py`, without activating the venv. That leaves
    `<venv>/bin` off PATH, so shutil.which("boltz") finds nothing even though
    boltz is installed right next to the interpreter. Look there first, then
    fall back to PATH for a system-wide install.
    """
    here = pathlib.Path(sys.executable).parent
    for name in ("boltz", "boltz.exe"):
        candidate = here / name
        if candidate.exists():
            return str(candidate)
    return shutil.which("boltz")


_TORCH_HEALTH: Optional[bool] = None


def torch_healthy() -> bool:
    """Can PyTorch actually be imported in this runtime?

    Deliberately run in a SUBPROCESS. A mismatched torch build — the kind you
    get if the cu124 wheels are partly replaced by generic ones — does not raise
    ImportError; it aborts the interpreter with a native error such as
    "munmap_chunk(): invalid pointer". An in-process import would therefore kill
    the whole capability probe rather than returning False. Out of process, the
    crash is just a non-zero exit code we can report honestly.

    Cached, because importing torch takes seconds and the probe is not rare.
    """
    global _TORCH_HEALTH
    if _TORCH_HEALTH is not None:
        return _TORCH_HEALTH
    try:
        completed = subprocess.run(
            [sys.executable, "-c", "import torch; print(torch.__version__)"],
            capture_output=True, text=True, timeout=120,
        )
        _TORCH_HEALTH = completed.returncode == 0 and bool(completed.stdout.strip())
    except (subprocess.TimeoutExpired, OSError):
        _TORCH_HEALTH = False
    return _TORCH_HEALTH


def boltz_available() -> bool:
    """Is Boltz-2 genuinely runnable, not merely installed?

    The console script existing is not enough. A runtime whose torch build got
    replaced by an incompatible one still has the script on disk and would have
    been advertised as a working capability, then crashed on first use. Claiming
    a lab works when it does not is worse than saying it is unavailable.

    Note this does not require the fused CUDA kernels: without them run_boltz2
    passes --no_kernels, which is slower but gives the same answers. What it does
    require is that torch itself works, because nothing runs otherwise.
    """
    if _boltz_executable() is None:
        return False
    return torch_healthy()


def _cuda_kernels_present() -> bool:
    """Is boltz's optional 'cuda' extra installed?

    Installing it is what `pip install boltz[cuda]` does. Without it boltz still
    runs, but only via --no_kernels; the fused path raises ModuleNotFoundError
    partway through inference.
    """
    try:
        import importlib.util

        return importlib.util.find_spec("cuequivariance_torch") is not None
    except (ImportError, ValueError):
        return False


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
    # Measured, not guessed: a complete Boltz-2 cache came to 8.0 GB on disk.
    required = 9 * 1024**3
    if not root.exists():
        return {"present": False, "path": str(root), "bytes": 0, "required_bytes": required}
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
        # A partial download is treated as absent so an interrupted fetch is
        # retried rather than trusted; the full cache is ~8 GB.
        "present": total > 6 * 1024**3,
        "path": str(root),
        "bytes": total,
        "required_bytes": required,
    }


def download_weights(args: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Pre-fetch the model weights by running the smallest possible prediction.

    Boltz has no explicit "download only" command, so the reliable way to warm
    the cache is to ask it to predict something tiny. A short peptide with a
    small ligand costs little GPU time and pulls every weight file needed.
    """
    if not boltz_available():
        return {"error": "boltz is not installed; set up GPU acceleration first.", "backend": "none"}

    # The warm-up below sends a test protein to the public MSA server. With
    # research off nothing may be looked up online, so it does not run.
    if (args or {}).get("offline"):
        return {
            "skipped": True,
            "message": "Research is off in Settings, so the Boltz-2 weights were not downloaded: the download "
                       "runs a short warm-up prediction that sends a test protein sequence to the public MSA "
                       "server. Turn research on in Settings to download them.",
            "backend": "boltz2",
        }

    before = weights_status()
    if before["present"] and not (args or {}).get("force"):
        return {"ok": True, "already_present": True, **before}

    free = shutil.disk_usage(str(_cache_root().parent)).free
    if free < 12 * 1024**3:
        return {
            "error": f"Only {free / 1024**3:.1f} GB free where the model weights go ({_cache_root()}). "
                     "The weights are about 8 GB, so roughly 12 GB is needed to download and unpack them safely.",
            "backend": "boltz2",
        }

    result = run_boltz2({
        "sequence": "GIVEQCCTSICSLYQLENYCN",  # insulin A chain: short, real, folds fine
        "smiles": "CCO",                        # ethanol: trivial ligand
        "label": "weight cache warm-up",
        # A 21-residue warm-up against a two-carbon ligand is not a scientific
        # result, so sending it to the MSA server costs nothing in privacy terms
        # and pulls every weight file the real runs will need.
        "allow_msa_server": True,
        "fast": True,
        "timeout_s": int((args or {}).get("timeout_s") or 2400),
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
        msa_line = ""
        provided_msa = str(args.get("msa_path") or "").strip()
        if provided_msa:
            if not pathlib.Path(provided_msa).exists():
                return {"error": f"msa_path does not exist: {provided_msa}", "backend": "boltz2"}
            msa_line = f"      msa: {provided_msa}\n"

        yaml_path.write_text(
            "version: 1\n"
            "sequences:\n"
            "  - protein:\n"
            "      id: A\n"
            f"      sequence: {sequence}\n"
            f"{msa_line}"
            "  - ligand:\n"
            "      id: L\n"
            f"      smiles: '{smiles.replace(chr(39), chr(92) + chr(39))}'\n"
            "properties:\n"
            "  - affinity:\n"
            "      binder: L\n"
        )

        # Boltz needs a multiple-sequence alignment for the protein. Generating
        # one locally needs a sequence database nobody wants to download, so the
        # practical route is the public MMseqs2 server — which means the protein
        # sequence LEAVES THE USER'S MACHINE. For a tool people may point at an
        # unpublished target, that cannot be the silent default, so the caller
        # has to ask for it explicitly and Forge says so in the result.
        allow_msa_server = bool(args.get("allow_msa_server"))
        msa_path = str(args.get("msa_path") or "").strip()
        if not allow_msa_server and not msa_path:
            return {
                "error": "Boltz-2 needs a multiple-sequence alignment for the protein. Either pass "
                         "msa_path pointing at your own .a3m file, or set allow_msa_server to send the "
                         "protein sequence to the public MMseqs2 server (colabfold.com). The sequence "
                         "leaves this computer if you do.",
                "backend": "boltz2",
                "needs": "msa",
            }

        boltz_bin = _boltz_executable() or "boltz"
        command = [
            boltz_bin, "predict", str(yaml_path),
            "--out_dir", str(workdir_path),
            "--model", "boltz2",
            "--accelerator", str(args.get("accelerator") or "gpu"),
            "--output_format", "pdb",
        ]
        if allow_msa_server and not msa_path:
            command.append("--use_msa_server")
        # Fewer diffusion samples trades a little accuracy for a lot of time;
        # the defaults (200 steps, 5 samples) are slow on a consumer card.
        if args.get("fast"):
            command += ["--sampling_steps_affinity", "64", "--diffusion_samples_affinity", "2", "--recycling_steps", "1"]
        if args.get("affinity_mw_correction"):
            command.append("--affinity_mw_correction")

        # Boltz's fused CUDA kernels live in the optional "cuda" extra. If that
        # extra is absent the model imports fine and only fails deep inside a
        # triangular-multiplication layer, so check up front and ask boltz to
        # use its portable path instead. Slower, same numbers.
        if not _cuda_kernels_present():
            command.append("--no_kernels")

        timeout_s = int(args.get("timeout_s") or 1800)
        started = time.time()
        try:
            completed = subprocess.run(
                command,
                capture_output=True, text=True, timeout=timeout_s,
                env={**os.environ, "BOLTZ_NO_PROGRESS": "1"},
            )
        except subprocess.TimeoutExpired:
            return {"error": f"boltz timed out after {timeout_s // 60} min", "backend": "boltz2"}

        if completed.returncode != 0:
            tail = (completed.stderr or completed.stdout or "")[-400:]
            return {"error": f"boltz failed: {tail}", "backend": "boltz2"}

        # Find the affinity JSON wherever boltz put it.
        #
        # The original code looked only in out_dir/boltz_results_input/, a path
        # taken from documentation and never tested. Hardcoding one layout means
        # a version that nests its output differently reads as "the model
        # produced nothing", which is both wrong and impossible to debug once
        # the temporary directory is gone. A recursive search costs nothing and
        # survives upstream reorganising its output.
        affinity_files = sorted(workdir_path.rglob("affinity*.json"))
        if not affinity_files:
            # Preserve the evidence. Returning only "no JSON was produced"
            # destroys the one artefact needed to work out why, because the
            # caller's temporary directory is removed on the way out.
            produced = [
                str(path.relative_to(workdir_path))
                for path in sorted(workdir_path.rglob("*"))
                if path.is_file() and path.name != "input.yaml"
            ][:40]
            return {
                "error": "boltz finished but produced no affinity JSON. The run may have predicted a "
                         "structure without the affinity head; check that the input requested an "
                         "affinity property for the ligand.",
                "backend": "boltz2",
                "files_produced": produced,
                "stdout_tail": (completed.stdout or "")[-600:],
                "stderr_tail": (completed.stderr or "")[-600:],
            }
        try:
            data = json.loads(affinity_files[0].read_text())
        except json.JSONDecodeError as error:
            return {"error": f"Could not parse boltz output: {error}", "backend": "boltz2"}

        # Boltz-2's actual output contract, verified against a real run and the
        # upstream docs rather than assumed:
        #
        #   affinity_pred_value         log10(IC50) with IC50 in MICROMOLAR, and
        #                               LOWER MEANS STRONGER. -3 is roughly a
        #                               nanomolar binder, 0 micromolar, +2 weak.
        #   affinity_probability_binary 0..1, probability the ligand binds at all
        #
        # The earlier code read "affinity_pKd" (a field that does not exist) and
        # treated bigger as better. Both halves were wrong, and the direction
        # error is the dangerous one: it would rank the weakest candidates top.
        raw_value = data.get("affinity_pred_value")
        probability = data.get("affinity_probability_binary")

        log_ic50_um = float(raw_value) if raw_value is not None else None
        ic50_um = 10.0 ** log_ic50_um if log_ic50_um is not None else None
        # pIC50 = -log10(IC50 in M); IC50 given in uM contributes the factor 6.
        pic50 = (6.0 - log_ic50_um) if log_ic50_um is not None else None
        # 1.364 kcal/mol is RT*ln(10) at 298 K. Reported negative, the convention
        # for a binding free energy, so it is directly comparable with the Vina
        # scores the classical docking lab produces.
        kcal_per_mol = -(pic50 * 1.364) if pic50 is not None else None

        confidence_path = affinity_files[0].parent / f"confidence_{affinity_files[0].stem.replace('affinity_', '')}_model_0.json"
        iptm = None
        if confidence_path.exists():
            try:
                iptm = json.loads(confidence_path.read_text()).get("ligand_iptm")
            except (json.JSONDecodeError, OSError):
                pass

        return {
            "backend": "boltz2",
            "log_ic50_um": log_ic50_um,
            "ic50_um": ic50_um,
            "pic50": pic50,
            "affinity_kcal_per_mol": kcal_per_mol,
            "binder_probability": float(probability) if probability is not None else None,
            "ligand_iptm": float(iptm) if iptm is not None else None,
            "seconds": round(time.time() - started, 1),
            "used_fused_kernels": _cuda_kernels_present(),
            "raw": data,
        }


if __name__ == "__main__":
    if "--self-test" in sys.argv:
        print("boltz_available:", boltz_available())
        print("boltz2 wrapper: OK (no model run)")
        sys.exit(0)
    print(json.dumps(run_boltz2({
        "sequence": "MKTIIALSYIFCLVFADYKDDDDK",
        "smiles": "CC(=O)OC1=CC=CC=C1C(=O)O",
    }), indent=2))
