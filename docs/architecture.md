# Architecture and trust boundaries

Forge is a local-first Electron application. There is no Forge
backend: the app talks only to the local database, local tools, and the
external services the user configures.

## Runtime map

```mermaid
flowchart LR
  UI[React renderer] -->|allow-listed contextBridge methods| MAIN[Electron main process]
  MAIN --> DB[(Local SQLite)]
  MAIN -->|JSON over stdio| LABS[Python lab runner: RDKit, Vina, SymPy, circuit solver]
  MAIN -->|JSONL over stdio| CODEX[Codex app-server]
  CODEX -->|managed ChatGPT sign-in| OPENAI[OpenAI]
  MAIN -->|explicit API key| API[OpenAI Platform API]
  MAIN -->|explicit API key| ANT[Anthropic API]
  MAIN -->|loopback HTTP| LOCAL[Local model gateway]
  MAIN -.->|only if configured| TOOLS[Patent search, image, 3D and simulation services]
```

The renderer has no Node.js integration and does not read local credential
files. Production assets load through the private `forge-app://`
protocol. Privileged work is performed in the Electron main process through a
narrow preload bridge, and packaged builds disable Node runtime switches,
enforce ASAR integrity, and remove extra `file://` privileges (see
`electronFuses` in `electron-builder.yml`).

## Source layout

| Path | Role |
| --- | --- |
| `apps/desktop-main/src/main.ts` | App lifecycle, window, custom protocols |
| `apps/desktop-main/src/preload.cts` | The allow-listed bridge exposed to the renderer |
| `apps/desktop-main/src/ipc.ts` | IPC handlers: projects, settings, exports, media, GPU runtime |
| `apps/desktop-main/src/pipeline.ts` | Staged analysis runner with progress, cancellation, logs, scorecard and verdict |
| `apps/desktop-main/src/analysis-agents.ts` | Stage implementations and mock (demo) equivalents |
| `apps/desktop-main/src/quant-sim.ts` | Monte-Carlo engine for the numerical tests stage, and the reachability diagnosis behind the verdict |
| `apps/desktop-main/src/labs/agent.ts` | Domain routing and the real-tool runs for the real-world simulations stage |
| `apps/desktop-main/src/labs/explorer.ts` | Autonomous candidate explorer: proposes, measures, scores and refines |
| `apps/desktop-main/src/labs/lab-runner.ts` | Wrapper around the Python lab runner, with capability probing |
| `apps/desktop-main/src/research-browser.ts` | Headed research browser, and the "are you human" wait-or-skip policy |
| `apps/desktop-main/src/simulation-manager.ts` | Scenario simulation orchestration |
| `apps/desktop-main/src/cad-engine.ts` | Primitive, text-to-CAD and Trellis model generation |
| `apps/desktop-main/src/db.ts` | SQLite schema, migrations and queries |
| `apps/desktop-main/src/env.ts` | Config file handling and secret protection |
| `apps/desktop-main/src/integrations/` | Provider clients (Codex, OpenAI, Anthropic, patent search, images, external simulation) |
| `apps/desktop-renderer/src/` | React interface |
| `apps/web/` | Loopback-only browser adapter for development |
| `tools/lab-runner/` | The Python labs themselves: cheminformatics, docking, circuits, physics and maths checks, materials, economics |
| `tools/` | Optional external simulation engine and Trellis adapter |
| `scripts/package.mjs` | Packaging wrapper around `electron-builder` |

## Analysis pipeline

One analysis run executes eleven stages in order, defined in
`apps/desktop-main/src/pipeline.ts`. Each stage records a status (`running`,
`completed`, `skipped`, `failed` or `cancelled`) and log entries that the
interface shows as they happen.

| # | Stage id | Label | Notes |
| --- | --- | --- | --- |
| 1 | `parse` | Parsing | Structures the idea brief |
| 2 | `evidence` | Evidence retrieval | Patent search API if configured, otherwise online research (web or the research browser). **Skipped** whenever research is switched off, even with patent search set up (QA-042) |
| 3 | `technical` | Technical reasoning | Model call: physics and engineering feasibility, TRL, sub-problems, risks |
| 4 | `novelty` | Novelty check | Model reasoning over the retrieved evidence, if any |
| 5 | `modelling` | Numerical tests | The model writes a small quantitative model (inputs with ranges, formulas, targets quoted from the idea); the app runs it over 20,000 Monte-Carlo trials in `quant-sim.ts`. Also names compounds for PubChem lookup |
| 6 | `realworld` | Real-world simulations | Routes the idea to a domain and runs real tools and databases for it (`labs/agent.ts`): RDKit, AutoDock Vina, circuit solver, SymPy unit checks, materials table, closed-form engineering, Monte-Carlo economics, plus public databases. Then runs the autonomous explorer (`labs/explorer.ts`) |
| 7 | `scoring` | Scoring | Produces the scorecard behind the verdict, given everything measured above |
| 8 | `review` | Critical review | A sceptical reviewer raises objections and an adjudicator rules on them; standing objections adjust the scorecard |
| 9 | `prototype` | Prototype plan | Roadmap, BOM and build steps |
| 10 | `cad` | 3D generation | Primitive, text-to-CAD (OpenSCAD) or Trellis, per settings |
| 11 | `simulation` | Simulation | AI-assisted by default; external HTTP engine, mock or disabled per settings |

### Autonomous explorer

Inside the `realworld` stage, once a domain has been chosen, the explorer asks
the model for several concrete candidate approaches, runs the real lab tools
against each one individually, scores them on the numbers that come back,
keeps the best and asks for refined variants of those in a further round
(`apps/desktop-main/src/labs/explorer.ts`). Depth is set in settings: fast
(2 rounds × 6 candidates), standard (3 × 12) or deep (4 × 25). Where the
person described a goal rather than a mechanism, these candidates are the
mechanism the app invented, and the best of them is what the scoring and
review stages judge. A candidate the model marks as a structure of its own
invention is reported as a computational prediction and is not given the
database records of any existing compound.

When demo mode is on (`useMockAgents`), every stage uses bundled mock output
and makes no network request.

### Explorer → variation → redesign → redesign-path → margin → stress-mix → harden → build-route

Inside `realworld`, the lab stages follow an eight-step loop across every measurable part of a candidate (not just its first matching subsystem):

1. **Explorer** (`labs/explorer.ts`): proposes, measures with real lab tools, scores, and refines candidate approaches across primary and secondary domains, keeping each candidate's inputs alongside its results.
2. **Variation** (`labs/variation.ts`): re-runs the winning candidate under varied real-world operating conditions across every measurable subsystem (`subsystems[]`), attributes each outcome (`outcome.subsystem`) and broken figure (`broke[].subsystem`) to the part it came from, and records any unmeasurable part in `untested[]` rather than omitting it (silence must never read as survival). Secondary disciplines can also be stressed and recorded in `explorer.secondarySurvival[]`.
3. **Redesign** (`labs/redesign.ts`): when the winning candidate breaks under varied conditions, adjusts one controllable design variable at a time in the broken part's own levers (such as a beam's section, span, or material; subscription price, acquisition cost, or churn; or a circuit's E24 resistor value, resistor power rating, or supply/component trim — never external conditions or unmodelled domains such as docking) and re-runs the same real tools under the same conditions, keeping a change only if it strictly lowers breaks without regressing held figures or the nominal verdict.
4. **Redesign path** (`labs/redesign-path.ts`): when no single change clears every break, chains bounded single-variable changes into a path of up to 3 steps — a path may cross subsystems (for example, repairing a structure step and then a circuit step) while keeping each step attributed to its subsystem. Each step is re-measured by the same real labs under the same conditions and kept only if it lowers breaks without regressions, recording either survival across every tested condition or what still breaks and why the path stopped. Both the multi-step path and any material lever are computational predictions from the lab tools, not tested builds.
5. **Margin** (`labs/margin.ts`): measures each subsystem's **breaking point** on the repaired design (when a repair was kept) by sweeping each operating axis with coarse steps up to `DEFAULT_MAX_STEPS` (12 steps across `0.1×–4×`) and bisecting to 1% (`BISECTION_TOLERANCE` = 0.01) using that subsystem's own lab verdict (`safe`/`marginal`/`fails` for beams, `stands`/`buckles` for columns, `healthy`/`risky`/`underwater` for unit economics, or the proposal's stated output voltage window and/or resistor power rating for circuits), bounded by `DEFAULT_MARGIN_BUDGET_MS` (3 minutes) and the cancel signal. Domains with no operating parameter to sweep (such as `drug`) return `stoppedBecause: "no-axes"` with `noAxes`, and individual axes without a pass/fail line (such as `conduction` without a stated limit, or a column without a stated `axial_load_kN`) record `noLine` rather than inventing a threshold; a sweep that reaches the end of its range reports `searchedTo` rather than claiming infinite margin. Pairwise combined faults (`CombinedFault`) are then tested at half of each axis's measured room (`fractionOfEachMargin = 0.5`), strictly inside one subsystem at a time because two subsystems share no verdict. Persisted as `StoredMarginReport` on `LabResults["explorer"]["margin"]` and `SecondarySurvivalEntry.margin` (`explorer.secondarySurvival[].margin`) in `db.ts`.
6. **Stress mix** (`labs/stress-mix.ts`): for each measured subsystem (primary and secondary) of the repaired winning candidate (when a repair was kept), runs inside the shared wall-clock budget a **worst-case corner** (every stressor at its worst at once, judged by that subsystem's own lab) and a **seeded, reproducible sample** of combined conditions across the operating ranges, persisted as `stressMix` (rather than `variation.combined`) and shown in the app and exports. The sampled combinations are summarized with a **Wilson 95% confidence interval** labelled *"share of sampled combinations within these ranges"*, which is explicitly a summary of the sampled parameter box and not a real-world failure rate.
7. **Harden** (`labs/harden.ts`): when a measured subsystem's worst-case corner breaks (`corner.held` is `false` with a real lab), tries one controllable design lever at a time and re-runs the worst-case corner plus a paired-seed sample over the same operating ranges. Keeps a change only when the corner flips to held or the Wilson 95% intervals do not overlap, persisting the result as `hardening` and displaying it in the app and exports (as a computational prediction, not a tested build, with no re-measured ranges or real-world failure rate).
8. **Build-route** (`labs/build-route.ts`): turns the winning design into a concrete build route for the prototype and reporting stages.

#### Bounded design levers

| Domain | Controllable levers | What is refused / not modelled |
| --- | --- | --- |
| `engineering` | Section / depth, span, material | External loads; changes that regress a held figure or leave a breaking case failing |
| `business` | Subscription price, acquisition cost, monthly churn | Market-response behaviour not present in the unit-economics inputs |
| `circuit` | Shunt resistor value up or down 20%, series resistor value up 20% (roughly one E12 step) | Anything the design does not state a requirement for: with no stated output window or resistor rating there is no pass/fail line, so nothing is called broken and no lever is tried | Thermal rise / self-heating, semiconductor ratings, and part-number substitution; E24 steps that overload another part |
| `drug` / other | None | Refused by name (changing one atom is a different compound) |

Across the IPC boundary, `apps/desktop-main/src/__tests__/renderer-contract.test.ts` guards the hand-written renderer declarations in `apps/desktop-renderer/src/global.d.ts` against `labs/variation.ts`, `labs/redesign.ts`, `labs/redesign-path.ts`, and `db.ts` (`LabResults["explorer"]`), including `outcome.subsystem`, `broke[].subsystem`, `subsystems[]`, `untested[]`, and `explorer.secondarySurvival[]`, so renderer and main types cannot drift silently.

## AI connections

The analysis provider is chosen in settings (`llmProvider`).

| Provider id | What it is | Endpoint |
| --- | --- | --- |
| `codex` | Codex CLI sign-in through `codex app-server` | Managed by the Codex CLI |
| `openai` | OpenAI Platform API key | `https://api.openai.com/v1` |
| `anthropic` | Anthropic API key | `https://api.anthropic.com/v1` |
| `omniroute` | Local OpenAI-compatible server (Ollama, LM Studio, OmniRoute or similar) | User-set server address; main-process default `http://127.0.0.1:20128/v1` |
| `meridian` | Local Anthropic-compatible proxy | Default `http://127.0.0.1:3456` |

If no provider is selected, the resolver uses an Anthropic key if one is
stored, then an OpenAI key, and otherwise falls back to the local `meridian`
endpoint. A fresh install with nothing configured therefore attempts a
loopback connection only.

### Codex connection

- Forge starts `codex app-server` over its documented
  standard-input/output transport.
- App-server owns ChatGPT browser login, credential persistence, refresh, and
  logout.
- `account/read` provides a sanitised account state, including an existing
  local Codex login when available.
- Only account status and analysis text cross the renderer bridge. OAuth
  tokens and raw app-server messages do not.
- Analysis turns use an isolated working directory, read-only sandboxing, and
  non-interactive approvals.

Codex sign-in and OpenAI Platform API keys are intentionally separate. A
ChatGPT session is not copied into an `Authorization` header for direct API
calls.

## Outbound network calls

The complete list of destinations the main process (and the lab runner it starts) can contact. With online research off, none of the lookups is contacted, and neither is patent search; the AI provider and the other services the person set up still are:

| Destination | When |
| --- | --- |
| The selected AI provider (table above) | During analysis and AI-assisted features |
| Patent search API (`patentBaseUrl`) | Evidence stage, only if key and URL are configured and online research is on (it is sent the idea's summary) |
| Wikipedia and Crossref | Online research "basic" and above: short search phrases only |
| Web search: the built-in research browser, or Tavily (`api.tavily.com`, the person's key) | Online research "browser" or "web" respectively |
| The labs' public databases: UniProt, AlphaFold (EBI), openFDA, Crossref and arXiv, World Bank, SEC EDGAR, GitHub Search, Europe PMC, ChEMBL (EBI), ClinicalTrials.gov, Open Targets, Wikidata (material lookup) | Real-world stage and explorer, only while online research is on; short named terms only |
| PubChem | Numerical stage, compound names only, only while online research is on |
| The public MSA server (ColabFold) | Boltz-2, only while online research is on; this includes the weight download's warm-up prediction, which does not run with research off |
| Boltz-2's model host (the weights, about 8 GB) | Only while online research is on: when the person downloads the weights from Settings (a warm-up prediction that also uses the MSA server), or on the first Boltz-2 run if they have not been downloaded and the MSA server is allowed |
| Python package indexes (PyPI, `download.pytorch.org`) | Only when the person installs the GPU runtime from Settings (the lab runner itself installs nothing) |
| GitHub downloads: the `uv` installer (`github.com/astral-sh/uv/releases`), a private CPython that `uv python install` fetches (python-build-standalone releases), and RFdiffusion (`git+https://github.com/RosettaCommons/RFdiffusion`) | Only when the person installs the GPU runtime from Settings |
| GitHub releases API (`api.github.com/repos/…/releases/latest`) | Update check at startup, unless "check for updates" is switched off in Settings; it compares version numbers and offers a link, and downloads nothing |
| OpenAI images API | Concept renders, only if OpenAI is the image provider |
| Stable Diffusion WebUI (default `http://127.0.0.1:7860`) | Only if selected as image provider |
| `nano-banana` CLI (spawned locally; it calls Google Gemini with the user's key) | Only if selected as image provider |
| External simulation engine (`simulationBaseUrl`) | Only if the simulation engine is set to external |
| Trellis adapter (`trellisBaseUrl`) | Only if Trellis is the CAD provider |

There is no telemetry, analytics, crash reporting or licence activation server
in the application. The update check above only reads the latest release's
version number and shows a link; there is no updater that downloads or
installs anything. `electron-builder.yml` carries a GitHub `publish` block for
release uploads, which the app does not read.

## Local data

- Project records, drafts, evidence, reports, and run logs are stored in
  SQLite (`forge.db`) under the application user-data directory.
- Generated media and exports stay under controlled user-data or
  user-selected export paths.
- Desktop provider secrets are encrypted with Electron `safeStorage` when the
  operating system makes it available; the config file is written atomically
  with owner-only permissions. Where `safeStorage` is unavailable (some Linux
  sessions without a keyring), secrets are stored in that owner-only file
  without encryption.
- Decrypted provider values are replaced with a non-secret placeholder before
  configuration crosses the renderer bridge; custom simulator keys are
  likewise redacted.
- The `forge-media` protocol accepts only files contained by the media
  root.

## Browser adapter

`apps/web` exists for local development and reuses the Electron IPC handlers
through a Fastify adapter. It is loopback-only, validates the host and origin,
requires JSON plus a per-process CSRF header for IPC calls, issues its first
session only to a browser opened from the address it prints at startup (that
address carries a one-process launch key in its fragment), and protects
API/media routes with a same-site, HTTP-only local session cookie. Media is
constrained to the media root and served with a sandboxing CSP. Its data
directory is separate from the desktop app. It is not a hosted version of the
product and must not be exposed to an untrusted network.

## Packaging

`npm run dist` runs `scripts/package.mjs`, which builds the renderer and main
process, rebuilds `better-sqlite3` for the Electron ABI, runs
`electron-builder` with `electron-builder.yml`, and finally rebuilds
`better-sqlite3` for the local Node ABI. Targets: NSIS installer (Windows),
DMG (macOS) and AppImage (Linux). The native module is built for the host
architecture only, so each platform and architecture is packaged on a matching
machine; `.github/workflows/release.yml` does this with a build matrix.

## Product boundary

Model-generated feasibility output is advisory. Evidence, scores, and scenario
results are designed to make assumptions reviewable and to recommend real
validation work. External engineering, legal, safety, medical, certification,
and patent review remain necessary where applicable.
