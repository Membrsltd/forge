<p align="center">
  <img src="docs/brand/banner.png" alt="Forge: test any invention idea against reality" width="100%">
</p>

# Forge

[![CI](https://github.com/Membrsltd/forge/actions/workflows/ci.yml/badge.svg)](https://github.com/Membrsltd/forge/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/Membrsltd/forge)](https://github.com/Membrsltd/forge/releases/latest) [![Licence: source-available (FSL-1.1, converts to MIT after two years)](https://img.shields.io/badge/licence-source--available%20(FSL--1.1%2C%20converts%20to%20MIT%20after%20two%20years)-blue)](LICENSE)

**An imagination studio for real-world inventions.**
Any idea. Any human. Any domain. Tested with real tools against reality — locally, on your own machine.

![Forge demo: typing a migraine-drug idea, starting the analysis, the 11 stages running live with real tools, then a Hold verdict of 24/100 with the top candidate from 6 approaches tried](docs/screenshots/demo.gif)

*A real run of the idea "A new oral small-molecule for acute migraine targeting COX-2, delivered as a fast-dissolving tablet, onset under 20 minutes, UK NHS price under £8", sped up (about 8 minutes shown in under 30 seconds). **[Watch the 2-minute video with the Simulator Lab](https://github.com/Membrsltd/forge/releases/download/v0.4.4/Forge-demo.mp4)** (narrated, with captions).*

Describe anything — a new drug, a boost converter, a solar sail, a SaaS product,
a steel bridge, a maths claim — and Forge runs it through real simulations
against real public databases, scores many candidate approaches autonomously,
and gives you a **Go / Hold / No-go** verdict with every number the real tools
produced along the way.

![Forge home screen](docs/screenshots/home.png)

> **What you need:** the installer for your platform, and an AI to talk to: Claude or ChatGPT sign-in, an API key, or a local model through Ollama or LM Studio. For the first educational circuit test, you also need Python 3.10+ and NumPy ([circuit-only setup](#circuit-only-preflight)). Python is not bundled. Idea parsing, scoring, research and reports do not require Python.

[Download](#download) · [What makes it different](#what-makes-it-different) · [Try it in 60 seconds](#try-it-in-60-seconds) · [What it costs](#what-it-costs) · [What leaves your machine](#what-leaves-your-machine) · [Build from source](#build-from-source) · [Contributing](#contributing)

> Forge is decision support. It is not legal, patent, freedom-to-operate
> or engineering certification advice. See [Limits](#limits-and-disclaimer).

---

## What makes it different

Most "AI idea validator" tools return a model's opinion. Forge has the model propose, then runs **real scientific tools locally on your laptop** against each proposal, and scores on what those tools measure:

| Domain | Real tool Forge runs |
| --- | --- |
| **Drug / biology** | AutoDock Vina molecular docking against 5 bundled real protein receptors (COX-2, SARS-CoV-2 Mpro, Acetylcholinesterase, EGFR kinase, MAO-B); RDKit cheminformatics (QED, Lipinski, PAINS/BRENK); ChEMBL measured bioactivity; openFDA drug labels + FAERS adverse-event counts; UniProt; ClinicalTrials.gov; Open Targets. |
| **Circuit** | AI writes a SPICE-style netlist; Forge solves it with Modified Nodal Analysis in pure Python + NumPy. Returns node voltages, element currents, power dissipation. |
| **Physics** | AI writes formulas with named SI units and physical constants (`c_light`, `g_earth`, `h_planck`, `k_B`, `N_A`, `R_gas`, `sigma_SB`…); SymPy + scipy.constants check dimensions and numerical match against a target. |
| **Business** | 20,000-trial Monte-Carlo market sizing (TAM / SAM / SOM with p5 / median / mean / p95); unit economics (LTV / CAC / payback months / healthy-risky-underwater verdict); World Bank country indicators; SEC EDGAR full-text search for US public-company filings; GitHub repository landscape. |
| **Math / statistics** | SymPy equation solver, integrator, differentiator, limit, simplifier; SciPy sample-size calculator for two-sample t-tests and difference-of-proportions clinical trials; distribution probabilities and percentiles. |
| **Engineering** | Simply-supported beam bending (stress, deflection, safety factor); Euler column buckling; 1D Fourier conductive heat flow. |
| **Chemistry / materials** | RDKit descriptors for any molecule you can name as SMILES (molecular weight, Crippen logP, polar surface area, QED, Lipinski and Veber breaks, PAINS/BRENK/NIH structural alerts); curated materials datasheet lookup with provenance (density, Young's modulus, yield and tensile strength, thermal conductivity, melting point). For reagents, sensors, coatings and new materials, as distinct from drugs. |
| **Every idea** | CrossRef and arXiv scholarly papers; EuropePMC (papers + preprints + patents) for prior-art context. |

### Autonomous candidate exploration

On top of the single-pass labs, Forge explores candidates on its own:
once it has classified your idea's domain, it **asks the AI for 6 genuinely
different concrete approaches**, runs **every real lab tool against each
candidate**, scores them on actual numbers (not opinion), picks the top two,
then asks for 6 refined variants of those and runs them too. You get a ranked
leaderboard of 12 candidates with real molecular docking affinities, real
circuit solve voltages, real Monte-Carlo market medians, real safety factors.

![A real run: "find a better treatment for migraine". Twelve candidates, each docked with AutoDock Vina and scored on the result](docs/screenshots/explorer-migraine.png)

That picture is one real run, not a mock-up. The idea typed in was "find a
better treatment for migraine"; Forge proposed twelve molecules over two rounds
and docked every one. Seven were structures it invented, and those carry the
label *newly designed — predicted, never made* and no database records, because
nothing has ever been measured on them.

| What each compound was measured with | What the whole run came to |
| --- | --- |
| ![Docking poses, RDKit properties and ChEMBL bioactivities for celecoxib and rofecoxib](docs/screenshots/realworld.png) | ![The verdict for the migraine run: Hold, 30 out of 100, with the reasons](docs/screenshots/result.png) |
| AutoDock Vina against the bundled COX-2 structure (PDB 5KIR), RDKit properties, measured bioactivities from ChEMBL, hazard data from PubChem. | **Hold, 30/100.** The docking was fine; the idea lost on being a me-too against an approved celecoxib solution. Forge is built to say so. |
| ![The eleven stages of an analysis, six done and real-world simulations in progress](docs/screenshots/analysis.png) | ![ClinicalTrials.gov, Open Targets and UniProt results for the migraine run](docs/screenshots/data-sources.png) |
| Eleven stages, each shown as it runs. This one took about ten minutes. | Live public data: ClinicalTrials.gov, Open Targets, UniProt, openFDA, Europe PMC. |

**How much room before it breaks (`labs/margin.ts`, `labs/stress-mix.ts`, `labs/harden.ts`).** For each measured subsystem of a winning candidate (on the repaired design when a repair was kept), Forge sweeps individual operating axes to find the breaking point where that subsystem's own lab verdict flips and tests pairwise combined faults within the same subsystem (`labs/margin.ts`), and runs a worst-case corner plus a seeded, reproducible sample of combined conditions (`labs/stress-mix.ts`, persisted as `stressMix` and shown in the app and exports) inside the shared budget with a Wilson 95% interval labelled *"share of sampled combinations within these ranges"* (explicitly not a real-world failure rate). When a measured subsystem's worst-case corner breaks, `labs/harden.ts` tries one lever at a time with a paired seed over the same ranges, keeping a computational-prediction change (persisted as `hardening` and shown in the app and exports) only if the corner flips to a genuinely different verdict or the Wilson intervals do not overlap.

> **What to trust in a numerical test, and what not to.** The Monte Carlo runs
> 20,000 trials over a model the AI writes for your specific idea: it chooses
> the uncertain variables, their plausible ranges and the formulas connecting
> them, and Forge then samples that model and reports pass rates, percentiles
> and a sensitivity ranking.
>
> The sampling is deterministic arithmetic, and at 20,000 trials the numbers it
> produces are statistically tight. **The model is not fixed, though.** Run the
> same idea twice and the AI may pick a different set of variables, so the
> pass rates move and the "most sensitive to" attribution can name a different
> cause. Measured on one idea run twice: both runs returned the same verdict
> and the same requirement failing (0% of trials met all targets, cost
> comfortably met), but one attributed the failure mainly to reuse degradation
> and the other mainly to the perceptual limit — two real and related causes,
> ranked differently because the two models were not the same model.
>
> So read the pass rates and which requirement fails as the finding, and the
> sensitivity ranking as a strong hint rather than a settled decomposition.
> Where two causes are within 0.1 of each other Forge now says so instead of
> naming a single winner.

---

### The Simulator Lab: what happens after "Hold"

A Hold or a No-go is not the end. The Simulator Lab keeps working on the idea,
looking for a design that would meet the report's own targets.

![The Simulator Lab running: distance to each target falling, six molecules drawn with the atoms that changed picked out, and the archive filling cell by cell, then the run ending and saying that no way was found to meet every target](docs/screenshots/simulator-lab.gif)

*A real run on the migraine idea above. Distance to each target, the molecules
it is trying (the atoms that differ from the parent are highlighted), and the
archive of where it has looked.*

It searches three ways at once: the report's own numerical model, molecules that
have actually been **measured** against the target in ChEMBL (with the assay and
the paper behind each figure), and new molecules it builds itself by swapping
fragments for others seen in the same chemical context. It is reproducible from
a fixed seed, and you can pause, resume or stop it at any point.

What it does that is unusual is **refuse**:

- A target counts as met when 95% of trials meet it, not on the average.
- It will not predict potency for a molecule with nothing measured near it.
- It will not call a molecule good when its selectivity against the thing it
  must avoid has never been published.
- Every prediction carries a 90% interval, and where the model's error falls
  below the noise in the data it learned from, Forge calls that a lower bound
  rather than an accuracy.
- Nothing it assembles has been made or tested, and every one says so.

It finds candidates worth testing. It does not find cures. On the migraine
example the 90% interval on a predicted potency is a factor of thirty or more
either way, which is triage, not precision.

**Not cures, not yet.** Nothing Forge produces is a drug, and nothing it builds
has been made or tested. The direction is to make that triage sharper, with more
measured data behind each prediction, docking where AutoDock Vina is installed,
and a clearer line between "predicted" and "measured". A cure is something that
has been through a real trial. Forge's job is to help decide what is worth taking
to one, and to say so plainly when nothing is.

---

## Try it in 60 seconds

**Start with a circuit you can check by hand.** Forge is decision support, not legal, patent, medical or engineering certification. Its validation has limits: EGFR docking ranked inhibitors backwards (ρ = −0.253), and Boltz-2 affinity predictions were roughly 400× off measured values.

1. [Download Forge](https://github.com/Membrsltd/forge/releases/latest) for your platform and open it.
2. In **Settings → AI connection**, find **Local AI on this computer** and choose **Set up** (or **Change**). With Ollama or LM Studio already running, choose **Find models**, select your model, then **Save and use**. For this local test set **Online research** to **Off**. See [local AI setup](#use-your-own-ai-model-on-your-own-machine) if your model isn't detected.
3. **Circuit preflight:** still in **AI connection**, scroll to **Lab packs (real-world simulations)**. The **Circuit simulation** row should show a NumPy version. If not, follow the [circuit-only Python setup](#circuit-only-preflight). Use **Python interpreter path (optional)** at the bottom of the card if Forge picked the wrong interpreter; save, and reopen settings or restart if needed. If the badge still says NumPy is missing, report that as the first blocker in Discussion #11. Python is not bundled with Forge.
4. Paste this prompt:

   > Model an ideal 5 V DC voltage divider with two 10 kΩ resistors in series and no load on the midpoint. Report the midpoint voltage and the current through the resistors. Show the circuit and assumptions so I can check them.

The hand-calculated answer is **2.5 V at the midpoint and 0.25 mA through each resistor**. Check the reported circuit and solver output, not just the verdict. For this first-run test, [report in Discussion #11](https://github.com/Membrsltd/forge/discussions/11) with your OS, model, whether it connected, whether the circuit solver ran and the solver output (or the first step where you got stuck). Please do not include credentials or private data.

Prefer a hosted model? Use the supported sign-in or an OpenAI-compatible API key instead.

## Download

Get the latest installer from
**[GitHub Releases](https://github.com/Membrsltd/forge/releases/latest)**.

On a Mac you can install with Homebrew instead:

```sh
brew install --cask membrsltd/forge/forge
```

A `winget` package for Windows has been submitted and is waiting for Microsoft's
review; until it is accepted, use the installer below.

Each platform gets two formats, because they fail in different places. Take
whichever suits the machine you are on.

| Platform | File | Notes |
| --- | --- | --- |
| Windows 10/11 (x64) | `Forge-<version>-setup.exe` | Standard installer. Early builds may trigger publisher or reputation warnings; verify the source and follow your organisation’s security policy. |
| Windows 10/11 (x64) | `Forge-<version>-win-x64.zip` | Portable package format. Use only where permitted; it is not an exemption from operating-system or workplace security controls. |
| macOS (Apple silicon) | `Forge-<version>-mac-arm64.dmg` | Open the DMG and drag the app to Applications. |
| macOS (Intel) | `Forge-<version>-mac-x64.dmg` | Same, for pre-2020 Macs. Built on a genuine Intel runner, not cross-compiled. |
| macOS (either) | `Forge-<version>-mac-<arch>.zip` | For anyone who prefers a zip to a disk image. |
| Linux (x64) | `Forge-<version>.AppImage` | `chmod +x Forge-*.AppImage`, then run it. Works on any distribution. |
| Linux (x64) | `Forge-<version>.deb` | For Debian and Ubuntu: `sudo apt install ./Forge-*.deb`. |

Verify any download against `SHA256SUMS.txt`, which is attached to every release:
`sha256sum -c SHA256SUMS.txt --ignore-missing`.

### If your operating system blocks Forge

Download only from the official GitHub release. Compare the published checksums
and verify provenance; a matching checksum is not publisher-signature evidence.
Windows or macOS security controls may stop an early build. Leave protections in
place and follow your organisation’s IT policy. If installation stops,
[report your OS and where it stopped](https://github.com/Membrsltd/forge/discussions/11);
an install block is useful first-run feedback. Please do not share passwords,
credentials or private logs.

### Use your own AI model, on your own machine

Forge runs against a model on your computer, with nothing sent to anyone. Point
it at any server that speaks the OpenAI chat format — **Ollama**, **LM Studio**,
**llama.cpp**, **vLLM**, **LocalAI**, **OmniRoute** or your own.

Ollama and LM Studio are found automatically if they are already running when
you first set Forge up. Otherwise, go to **Settings → AI connection → Local AI on this computer → Set up** (or **Change**):

1. Enter the address. Ollama is `http://127.0.0.1:11434/v1`, LM Studio is
   `http://127.0.0.1:1234/v1`. With or without the `/v1` both work.
2. Press **Find models**. Forge asks the server what it has and offers them,
   so a model name never has to be typed from memory. One model is selected for
   you; if the server lists none you can still type a name.
3. **Save and use.**

Two things worth knowing before you rely on it:

- **Small models cope with less.** Forge asks for up to 9000 tokens when it
  builds the numerical model, which is more than the 4096-token context Ollama
  and llama.cpp use by default. Rather than fail the stage, Forge reads the
  limit out of the server's refusal and asks again within it. A model with more
  context still does better work: the numerical stage writes formulas and JSON,
  and that is where small models struggle first.
- **Nothing leaves your machine, and Forge will not pretend otherwise.** If
  Local AI is selected with no address set, it refuses outright rather than
  quietly falling back to a public API. Online research is a separate switch;
  with it off, nothing is looked up online: no web search, patents, papers or
  public databases. A service you set up yourself, such as an external
  simulation engine, has its own switch, and research mode does not turn it
  off.

### The science tools need Python

The labs — cheminformatics, docking, the symbolic maths — run through Python,
and Python is **not** bundled with the installers. Forge looks for a usable
interpreter in the usual places (Miniconda, Anaconda, Miniforge, Homebrew,
python.org, your system Python) and uses the first that answers. If it finds
none, it says so plainly and points at the fix rather than failing with a
`spawn ENOENT`. You can also set the exact path in **Settings**.

Everything else — the idea parsing, scoring, research and reports — works
without Python.

Each release ships the list of Python packages the labs were built and tested
against, as `tools/lab-runner/requirements.txt`. If a tool is missing, Forge
shows the command to install it from that file, so you get the versions that
were tested rather than whatever is newest.

### GPU acceleration — nothing to install  *(experimental)*

**Settings → GPU acceleration → "Set up GPU acceleration".** Forge detects your
graphics card, downloads the matching PyTorch build, and installs the
deep-learning labs into its own private folder. One button, a progress bar, no
terminal. Your system Python is never touched, and removing it is one button.

Two packs are offered, and they are not in the same state:

- **Boltz-2** (binding affinity) — installs and runs. Verified end to end on an
  RTX 4070 Ti. Read the calibration note below before trusting a number.
- **RFdiffusion** (designing new molecules) — **untested, opt-in.** It is not
  published as a normal Python package, so Forge installs it from its git
  repository, and its dependency tree (dgl, e3nn, SE3Transformer) does not build
  on every machine. Forge has never completed a design run with it. If the
  install fails, everything else keeps working and Forge says so plainly rather
  than failing the whole setup.

> **What Boltz-2's affinity numbers can and cannot tell you.** Measured here
> against mature COX-2 with its heme cofactor, full sampling, on an RTX 4070 Ti:
>
> | ligand | measured IC50 | Boltz-2 estimate |
> |---|---|---|
> | celecoxib | 0.04 µM | 17.3 µM |
> | rofecoxib | ~0.5 µM | 39.9 µM |
> | glucose (non-binder) | — | 136.6 µM |
>
> The **ranking is right** — the true potency order, with the sugar last — and
> that is what the model is documented to support: comparing candidate molecules
> against each other. The **absolute values are not potencies**; they came out
> roughly 400× weaker than measurement, and that did not change with a larger
> sampling budget or with corrected inputs.
>
> So Forge uses Boltz-2 to **re-rank** the shortlist its docking pass produces,
> and never presents its output as a predicted concentration. If you need a real
> potency figure, you need an assay. This is one target and three ligands, so
> treat even the ranking claim as indicative rather than established.

Supported backends, picked automatically: **CUDA** (NVIDIA), **ROCm** (AMD on
Linux), **Metal** (Apple silicon), **DirectML** (any GPU on Windows), **CPU**
everywhere else. See [docs/lab-pack-hooks.md](docs/lab-pack-hooks.md) for what
happens under the bonnet.

### Circuit-only preflight

For the simple voltage-divider test, NumPy is the only lab package needed. In **Settings → AI connection → Lab packs (real-world simulations)**, check the **Circuit simulation** row. If NumPy is missing, use the Python 3.10+ executable Forge will use, not necessarily the shell default. With that exact executable, run `-m pip install numpy` and confirm `-c "import numpy; print(numpy.__version__)"`. If your system Python is managed or you are unsure which interpreter Forge found, use a dedicated virtual environment and set **Python interpreter path (optional)** to its executable. Keep system and workplace security controls in place. Save, reopen Settings, and confirm the NumPy badge. If a step stops you, [report the first blocker](https://github.com/Membrsltd/forge/discussions/11).

### Optional lab packs (unlocks the classical tools)

The classical labs — molecular docking, circuits, physics, materials, economics —
are CPU-only and need no GPU. They do need a few scientific Python libraries.

Install them into the interpreter Forge itself uses: the one under
**Settings → Python** (`pythonPath`), or whatever `python` means in your shell
if you have left that setting empty. Writing the command as `python -m pip`
rather than a bare `pip` is what makes it land in *that* interpreter, which
matters on Windows and on any machine with more than one Python:

```sh
python -m pip install --user rdkit numpy sympy scipy
```

On Windows, use the same line with `py -m pip install --user ...` if `python`
is not on your PATH.

Docking needs three more packages, and these are Linux and macOS only:

```sh
python -m pip install --user vina openbabel-wheel gemmi
python -m pip install --user --force-reinstall "meeko @ git+https://github.com/forlilab/Meeko@develop"
```

AutoDock Vina has no Windows build, so docking is Linux/macOS-only. On Windows
everything else still works — RDKit descriptors, circuits, physics, materials,
economics — and Forge says so under Lab packs in Settings rather than failing
quietly. Keep these off the line above: a combined line fails partway through
on Windows and leaves you without RDKit either.

AC and transient circuit analysis need nothing extra — Forge has its own solver
in NumPy, validated against closed-form answers. Install ngspice only if you
need non-linear semiconductor device models (diodes, BJTs, MOSFETs).

---

## What it costs

Nothing, and there is no limit on how much you can use it.

Forge runs on your own machine and talks to **your** AI account — Claude
sign-in, an OpenAI key, or a local model you host yourself. Nobody is paying
per analysis on your behalf, so there is nothing to meter. Every feature, every
lab pack and every API is available to everyone.

Your ideas, your results and your usage never leave your computer except in the
calls you configure yourself.

---

## What leaves your machine

The public databases and search services Forge looks things up in get short
named terms only, never the full idea, and only while online research is on.

Per lookup:
compound names → PubChem/ChEMBL/openFDA; disease name → Open Targets; a research
phrase → CrossRef/arXiv/EuropePMC; `GBR` + `SP.POP.TOTL` → World Bank; a
company term → SEC EDGAR / GitHub Search. Your compound structures, netlists
and numerical models are never sent to any of them.

Services you choose and set up yourself get more, because their job needs it:

- **The AI provider** (Claude Code / OpenAI / Ollama) sees the analysis
  prompts, which carry the idea. That is your account acting on your behalf.
- **Patent search**, if you set it up, is sent the idea's summary (only while
  online research is on).
- **An external simulation engine**, if you set one up, is sent the whole
  parsed idea. Research mode does not switch it off; its own switch does.
- **An image provider**, if you choose one, is sent a picture prompt built
  from the idea.
- **The public MSA server** (ColabFold), only while online research is on and
  you allow it in Settings: Boltz-2 binding runs send it the protein sequence
  they fold. Downloading the Boltz-2 weights sends it a short test protein,
  so with research off the weights are not downloaded.

Forge itself also asks GitHub for the latest release's version number when it
starts, to tell you about an update; switch that off in Settings. It sends
nothing about you or your ideas, and downloads nothing by itself. Installing
the GPU runtime from Settings downloads its packages (PyPI, PyTorch, GitHub).

Everything else stays local.

---

## Build from source

Requirements: Node 22.12+ and Python 3.10+ for the lab runner. The repo pins
Node 22 in `.nvmrc`, so `nvm use` with no version picks it. Node 20 doesn't
work: electron's installer `require()`s an ESM module, which needs Node 22.12,
and `engines` in `package.json` enforces this.

```sh
git clone https://github.com/Membrsltd/forge.git
cd forge
nvm use                    # reads .nvmrc → Node 22
npm ci                     # clean install from package-lock.json
npm run typecheck          # TypeScript for the main process and renderer
npm run test:main          # main-process Jest suite (`npm test` runs the same)
npm run build              # compile main process + renderer
npm run check:placeholders # no unset placeholders outside the checklist
npm run dev                # launch the Electron app in dev mode
```

### better-sqlite3: Electron vs Node builds

better-sqlite3 is a native module, and its compiled binary works with one
runtime at a time. Electron and Node 22 need different builds. With the wrong
build, the desktop window fails during startup before anything is drawn, or
the tests fail with "Module did not self-register" or a `NODE_MODULE_VERSION`
error. Rebuild for the runtime you're about to use:

```sh
npm run native:electron    # before the desktop app (npm run dev)
npm run native:node        # before npm run test:main (and the web adapter)
```

`npm ci` builds it for Node, so the tests run straight after install. Switch
to the Electron build before launching the app:

```sh
npm run native:electron
npm run dev                # renderer dev server + Electron (there is no `npm start`)
npm run native:node        # switch back before running tests again
```

To package a signed desktop build (Node 22.12+). `dist` builds better-sqlite3
for Electron itself and switches it back to Node when it finishes:

```sh
npm run dist -- --linux dir --publish never   # or --mac / --win
```

---

## Contributing

We welcome lab packs, receptors, API integrations, and UI improvements. See
[CONTRIBUTING.md](CONTRIBUTING.md) for the full guide. Good starter tasks:

- **Add a receptor**: `tools/lab-runner/prep_receptor.py <key> <pdb> <chain>` is one command.
- **Add a new API in `apps/desktop-main/src/labs/external-data.ts`**: Reactome, AlphaFold DB, bioRxiv, Materials Project are high-value targets.
- **Add a new lab**: `tools/lab-runner/*.py` for the Python side, `apps/desktop-main/src/labs/lab-runner.ts` for the TS wrapper, `apps/desktop-main/src/labs/agent.ts` for the domain routing.

---

## Licence

Forge is **source-available (FSL-1.1, converts to MIT after two years)**: use it, modify it, run it, learn from it.
The only restriction: don't resell it as a hosted service against the
maintainers. See [LICENSE](LICENSE) for details.

The `skills/feasibility-rnd` folder is a standalone agent skill, **MIT-licensed
from day one** — it works without Forge and is free for any use.

---

## Limits and disclaimer

- **Decision support only.** Output is not legal advice, a patent or
  patentability opinion, a freedom-to-operate opinion, or engineering, safety,
  medical or regulatory certification. Use qualified professionals for those.
- **Models make mistakes.** Scores, costs, part choices and prior-art
  statements can be wrong or out of date. Treat them as hypotheses to check.
- **Prior-art coverage is partial.** Novelty results are a screening aid, not
  a patent search.
- **Docking ranks well on some targets and backwards on others — measured.**
  Against ChEMBL binding assays (one median value per molecule, stratified
  across the whole potency range, Vina at exhaustiveness 8):

  | receptor | Spearman rho | p | molecules | what it means |
  |---|---|---|---|---|
  | MAO-B | **+0.662** | 0.0003 | 25 | ranks reliably |
  | Mpro | +0.365 | 0.048 | 30 | weak, marginally significant |
  | AChE | +0.327 | 0.14 | 22 | weak, not significant |
  | COX-2 | +0.303 | 0.10 | 30 | weak, not significant |
  | EGFR | **−0.253** | 0.18 | 30 | **ranks backwards — do not use** |
  | *pooled* | *+0.273* | *0.001* | *137* | *significant, but see below* |

  **The spread is the point, not the pooled figure.** Use the per-target number:
  MAO-B gives a shortlist worth acting on and EGFR gives a misleading one, and
  an average over both describes neither. The pooled value is also the least
  trustworthy of them, because Vina's scores rise with molecular size and the
  five targets have different size distributions, so pooling can manufacture
  correlation that no single target shows.

  The structures explain most of it. MAO-B is a small, enclosed, largely rigid
  hydrophobic cavity — what this method handles best. EGFR ships as 1M17, one
  active conformation, while much of its measured inhibitor set is type-II or
  covalent, so the pose this box can find is not the pose those molecules adopt.
  Mpro refuted a prediction worth recording: it should have ranked badly, since
  its potent inhibitors are covalent and Vina models no covalent bond, and it
  came third of five instead. The reason is the set, not the method — no
  molecule in it reaches pChEMBL 8.5, so the covalent drugs are simply absent.

  Forge shows the measured figure beside every docking result, and says "not
  measured" where there is none rather than letting silence read as a good
  result. Real drug discovery still takes a wet lab, not a laptop.
- **The built-in circuit solver handles linear parts only.** DC, AC and
  transient analysis of resistors, capacitors, inductors and sources are built
  in. Diodes and transistors need ngspice installed, which Forge uses when it
  finds it.
- **Engineering formulas are textbook closed-form.** Not FEA; not CFD.
- **You are responsible** for what you send to your AI provider and for that
  provider's terms.

## Support and contributing

If Forge was useful, a star on GitHub helps other people find it.

Open an [issue on GitHub](https://github.com/Membrsltd/forge/issues), or email
isla@membrs.ai. For security issues see [SECURITY.md](SECURITY.md).
To contribute, start with [CONTRIBUTING.md](CONTRIBUTING.md).
