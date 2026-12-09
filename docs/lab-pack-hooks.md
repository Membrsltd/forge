# Forge lab-pack hooks

Forge ships with CPU-only labs that work on any laptop (molecular docking with
AutoDock Vina against bundled receptors, circuit MNA, physics checks, materials
curated table, business calcs). This doc covers the **GPU labs** that unlock
state-of-the-art 2026 capabilities when you have the hardware.

Everything here is scanned by Forge's capability probe on startup. A GPU lab
that isn't available simply stays dark — Forge won't invoke it. No fictional
code paths, no mocks.

---

## The short version: you don't install anything

**Settings → GPU acceleration → "Set up GPU acceleration".**

Forge detects your graphics card, downloads the matching PyTorch build, and
installs Boltz-2 into a private environment under its own data directory. One
button, a progress bar, no terminal. The same way a game finds your GPU without
asking you to install DirectX by hand.

What it does under the bonnet:

1. Runs `gpu_detect.py` (zero dependencies) to find your GPU, VRAM and driver.
2. Picks the right acceleration backend — CUDA (NVIDIA), ROCm (AMD on Linux),
   Metal (Apple Silicon), DirectML (any GPU on Windows), or CPU.
3. Downloads [`uv`](https://github.com/astral-sh/uv) (~15 MB static binary) into
   `<userData>/gpu-runtime/bin/`.
4. Has `uv` install a private CPython 3.12 — your system Python is never touched.
5. Installs the PyTorch wheel matching your hardware, from the right index
   (`cu124`, `rocm6.2`, default for Metal, or `cpu`).
6. Installs the model packages.
7. Verifies `torch.cuda.is_available()` before declaring success.

Why detection first, rather than bundling everything in the installer: shipping
every PyTorch variant would add gigabytes for builds most people can't use, and
guessing wrong means silently giving a CPU-only build to someone with a 4090.

**Where it lives.** `<userData>/gpu-runtime/` — on Linux
`~/.config/Forge/gpu-runtime`, on macOS
`~/Library/Application Support/Forge/gpu-runtime`, on Windows
`%APPDATA%\Forge\gpu-runtime`. Removing it is one button in Settings, or
`rm -rf` on that one directory. Nothing else on your system changes.

Model **weights** (several GB) are not downloaded during setup — they arrive the
first time you actually run a deep-learning lab, so setting up stays quick.

---

## 1. Boltz-2 (deep-learning affinity)

**What it does.** Complements AutoDock Vina. Boltz-2 (Wohlwend et al. 2026, MIT
licensed) predicts protein-ligand binding affinity directly from sequence +
SMILES using a deep model. More accurate than classical scoring functions for
most novel-ligand tasks.

**Hardware.** 8 GB VRAM minimum (16 GB unified on Apple Silicon), ~5 GB disk for
weights.

**Install.** Settings → GPU acceleration. Nothing manual.

If you would rather manage it yourself, Forge also uses a system install when it
finds one on `PATH`:

```bash
pip install boltz -U
```

**How Forge uses it.** The explorer's drug branch calls `runBoltz2({sequence, smiles})`
when `canBoltz2` is true. The sequence can come from AlphaFold DB (auto-fetched)
or a bundled receptor's FASTA. Results are returned as a pKd + confidence score.

Boltz-2 and Vina are complementary: Vina gives kcal/mol for ranking, Boltz-2
gives pKd with a confidence estimate. Running both against the same ligand gives
a two-oracle signal that's much more reliable than either alone.

---

## 2. RFdiffusion (de novo binder design)

**What it does.** Instead of screening existing compounds against your receptor,
RFdiffusion (Baker lab / Rosetta Commons) generates novel protein binders by
diffusion. Give it a target PDB and the hotspot residues you want to bind, it
proposes de novo binders (80-200 AA typical).

This is the "Spider-Man cross-species DNA" step: Forge stops evaluating what
exists and starts designing what doesn't yet exist.

**Hardware.** 10+ GB VRAM, ~4 GB disk for weights.

**Install.** Tick "Also install RFdiffusion" in Settings → GPU acceleration
before pressing the button.

RFdiffusion is not reliably pip-installable on every platform. If the managed
install fails, Forge keeps the rest of the runtime (Boltz-2 still works) and you
can fall back to a manual clone:

```bash
git clone https://github.com/RosettaCommons/RFdiffusion
cd RFdiffusion
pip install -e .
bash scripts/download_models.sh ./models
export FORGE_RFDIFFUSION_DIR=$(pwd)
```

**How Forge uses it.** Call `runRfdiffusion({target_pdb, target_hotspots: ['A119','A355'], binder_length: 80, n_designs: 4})`.
Each design is saved as a PDB with a per-design pLDDT confidence score. Chain
with Boltz-2 to then predict affinity of each novel binder against the target.

The full generative drug-design loop looks like:

1. Target spec: either a bundled receptor or an AlphaFold-predicted protein by UniProt accession.
2. RFdiffusion → N de novo binders.
3. ProteinMPNN (sequence design, bundled with RFdiffusion) → fill in the sequence.
4. Boltz-2 → predicted affinity per binder.
5. Rank and present the top few for wet-lab synthesis.

---

## 3. ngspice (AC + transient circuits)

Not GPU, but still an optional pack because it's a native binary.

**Install.**

```bash
# Debian / Ubuntu
sudo apt install ngspice

# Fedora
sudo dnf install ngspice

# macOS (Homebrew)
brew install ngspice

# Windows (Chocolatey)
choco install ngspice
```

Verify:

```bash
ngspice --version
```

**How Forge uses it.** When present, the explorer circuit branch accepts
`analysis.type = "tran"` or `"ac"`. Needed for switching regulators, oscillators,
RF filters, power electronics. DC-only MNA stays as the always-available fallback.

---

## Writing your own lab pack

The pattern is simple:

1. Add a Python module under `tools/lab-runner/` with a single entry function:
   ```python
   def run_my_lab(args: dict) -> dict: ...
   def my_lab_available() -> bool: ...
   ```
2. Register it in `tools/lab-runner/runner.py` under `COMMANDS`.
3. Add a `can_my_lab` flag to the `probe` command.
4. Add a `runMyLab` wrapper in `apps/desktop-main/src/labs/lab-runner.ts`.
5. Call it from the explorer domain branch when its capability flag is true.

Pure additive — Forge's CPU-only path keeps working regardless of what you add.

---

## Checking what's installed right now

```bash
cd tools/lab-runner
python3 runner.py <<< '{"command":"probe","args":{}}' | python3 -m json.tool
```

Look for the `can_*` flags. To see what hardware Forge thinks you have:

```bash
python3 gpu_detect.py
```

That prints your GPU, VRAM, chosen backend, the PyTorch index it would use, and
whether each deep-learning lab can run. It needs no dependencies, so it works
before any runtime is provisioned.
