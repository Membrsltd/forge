# Forge lab-pack hooks

Forge ships with CPU-only labs that work on any laptop (molecular docking with
AutoDock Vina against bundled receptors, circuit MNA, physics checks, materials
curated table, business calcs). This doc covers the **optional GPU lab packs**
that unlock state-of-the-art 2026 capabilities when you have the hardware.

Everything here is scanned by Forge's capability probe on startup. A GPU lab pack
that isn't installed simply stays dark — Forge won't invoke it. No fictional
code paths, no mocks.

---

## 1. Boltz-2 (deep-learning affinity)

**What it does.** Replaces or complements AutoDock Vina. Boltz-2
(Wohlwend et al. 2026, MIT licensed) predicts protein-ligand binding affinity
directly from sequence + SMILES using a deep model. More accurate than classical
scoring functions for most novel-ligand tasks.

**Hardware.** CUDA GPU, 8 GB VRAM minimum, ~5 GB disk for weights.

**Install.**

```bash
pip install boltz -U
# first invocation auto-downloads the model weights
boltz --help
```

Verify Forge sees it:

```bash
cd tools/lab-runner
python3 -c "from boltz2 import boltz_available; print(boltz_available())"
# → True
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

**Hardware.** CUDA GPU, 12+ GB VRAM recommended, ~4 GB disk for weights.

**Install.**

```bash
git clone https://github.com/RosettaCommons/RFdiffusion
cd RFdiffusion
pip install -e .
bash scripts/download_models.sh ./models

# Tell Forge where it lives:
export FORGE_RFDIFFUSION_DIR=$(pwd)
# or add to ~/.bashrc / ~/.zshrc
```

Verify:

```bash
cd $FORGE_RFDIFFUSION_DIR
python3 -c "import os; print(os.path.exists('scripts/run_inference.py'))"
# → True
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

Look for the `can_*` flags.
