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

Model **weights** (~8 GB for Boltz-2) are not downloaded during setup, so setting
up stays quick. Settings then offers a **Download model weights** button, which
checks free disk space first and shows progress. If you skip it, the first
binding-affinity run fetches them instead — which makes that one analysis take
far longer with nothing on screen to explain why, hence the button.

**Disk use.** uv hardlinks packages from its download cache into the environment
rather than copying them, so the same bytes appear at two paths. A CUDA runtime
is ~3 GB of download and ~6 GB on disk; the figure in Settings deduplicates by
inode, the way `du` does, so it reflects real usage rather than double-counting.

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

## 3. Circuits: AC and transient need nothing installed

Forge has its own AC and transient solver in `circuit_dynamic.py` — pure Python
and NumPy, no native binary, no `sudo`. All three analyses are always available:

| Analysis | What you get |
| --- | --- |
| `op` | DC operating point: node voltages, element currents, power |
| `ac` | Frequency sweep with magnitude, dB and phase per node, plus the −3 dB corner, roll-off and filter shape |
| `tran` | Time-domain response with min/max/mean/final, peak-to-peak ripple and settling time. Sources can be `dc`, `sine`, `pulse`, `step` or `pwl` |

It covers linear RLC networks with independent sources and ideal op-amps, which
is the overwhelming majority of what gets proposed at the feasibility stage.
Integration is backward Euler by default (never rings on stiff circuits) with
trapezoidal available for more accuracy.

Accuracy is checked against closed-form answers in
`apps/desktop-main/src/__tests__/circuit-dynamic.test.ts`: the RC corner
frequency lands within 1% of `1/(2πRC)`, the step response matches
`V(1−e^{−t/τ})` to better than 0.1%, and a series RLC peaks at its *damped*
resonance `f₀√(1−1/2Q²)` rather than the undamped `f₀`.

### ngspice (optional, for semiconductor device models)

The one thing the NumPy solver cannot do is non-linear devices — diodes, BJTs,
MOSFETs and the manufacturer model libraries that come with them. Install
ngspice if you need those:

```bash
sudo apt install ngspice     # Debian / Ubuntu
sudo dnf install ngspice     # Fedora
brew install ngspice         # macOS
choco install ngspice        # Windows
```

Forge detects it automatically (`can_ngspice` in the probe). Nothing breaks
without it.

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
