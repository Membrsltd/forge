# Changelog

All notable changes to Forge are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/).

Each released version is source-available (FSL-1.1, converts to MIT after two years), counted from its release date
(see [LICENSE](LICENSE)).

## [Unreleased]

## [0.4.4] - 2026-12-19

**In plain words:** 0.4.3 was built but never published, so this is the first
public release since 0.4.2 and it includes everything in 0.4.3 below. The lab no
longer gives up on a slow ChEMBL and quietly runs without molecules, and on top
of that two things on its screen are now right: the setup line says what it is
actually doing, and the page no longer scrolls sideways.

### Fixed

- **The Simulator Lab's setup line now describes what it is doing.** Two steps
  never announced themselves, so for up to two minutes the screen kept saying
  "Reading the measured potency range" while it was actually building new
  molecules and checking each against ChEMBL. It now says "Building new
  molecules from 10 measured ones" and then counts through the checks.
- **The Simulator Lab no longer makes the whole window scroll sideways.** Its
  archive table gets a column for every mechanism a run tries, and with long
  names that was about 4,500px in a 960px panel, which dragged the page along
  with it, so a horizontal scrollbar ran along the foot of the screen even when
  the table was out of sight. The table now scrolls inside its own box.

## [0.4.3] - 2026-12-19

**In plain words:** the Simulator Lab used to give up on ChEMBL after fifteen
seconds and carry on without any molecules, which looked exactly like "this
target has no data". ChEMBL is sometimes slow, so on a bad afternoon the lab
quietly became a much weaker tool and said nothing. It now waits as long as the
question needs, keeps a saved copy of the last good answer, and tells you
plainly what happened.

### Fixed

- **The Simulator Lab no longer quietly runs without molecules when ChEMBL is
  slow.** ChEMBL's sorted queries answer in a few seconds on a good day and a
  minute or two on a bad one. The lab gave each lookup 15 seconds, abandoned
  the slow ones without a word, and ran with no molecules at all, which looked
  identical to "this target has no data". Lookups now get time that fits the
  query, one retry for failures that might pass, and the three potency bands
  are fetched together instead of one after another.
- **A saved copy of the last good answer.** A copy under a week old is used
  directly, which is also kinder to a free public service; if ChEMBL cannot be
  reached, an older copy is used instead of nothing. Either way the panel names
  it: "Measured bioactivity (ChEMBL, saved copy from 19 Dec 2026)".
- **The panel says what actually happened.** "ChEMBL returned no measurement,
  or could not be reached" was one sentence for two situations whose remedies
  are opposite. It now says whether ChEMBL timed out, asked us to slow down,
  could not be reached, or genuinely holds nothing for the target, and says so
  when no potency can be predicted because the measured range could not be read.
- **A built molecule is no longer called "not in ChEMBL" when ChEMBL was never
  asked successfully.** A failed lookup returns the same nothing as a lookup
  that finds no record, so a timeout used to be written up as "nobody has made
  or tested it". A molecule that could not be checked now says so, and is left
  out of the rediscovery rate instead of counted as a miss.
- **The stage animates on a finished run.** It switched every animation off once
  a run ended, but setup takes longer than the run, so the panel almost always
  opens on a finished one and nothing on it ever moved. It now plays its entrance
  once, the falling lines draw in, and only the endlessly pulsing marker on a met
  target is switched off when the run ends.
- A new run no longer opens on the previous run's last setup message.

## [0.4.2] - 2026-12-19

**In plain words:** this is the first public release with the Simulator Lab.
0.4.1 was built and tagged but never published, because a probe of the lab's
own arithmetic found that a result that was not a number could be reported as a
measurement. 0.4.2 is 0.4.1 with that fixed, so everything described under
0.4.1 below ships here.

### Fixed

- **A result that is not a number is no longer reported as a measurement.** The
  Monte-Carlo formulas are written by a language model, and a logarithm of a
  non-positive draw or nought divided by nought gives NaN or an infinity. These
  produced a distance of NaN beside "not met", negative infinity was reported
  as meeting a "no more than" target, and over the app's internal channel NaN
  arrived as a lab's name beside no value and no reason. Such a value now
  becomes an absence that says why: "the calculation gave no number (NaN),
  which is not a measurement".

### Added

- **Property tests for the lab's arithmetic.** Thousands of generated cases
  check that "met" holds exactly when the distance is zero, that a distance is
  never negative or NaN, that a target never gets closer when its measurement
  moves the wrong way, and that the lab's grading of its own predictions
  behaves under any ordering. Each was confirmed able to fail by planting a bug
  and checking it was caught.


## [0.4.1] - 2026-12-19

**In plain words:** when a report comes back "Hold" or "No-go", Forge can now
keep working on it. The Simulator Lab searches for a design that would meet
the targets — and for a drug idea it searches real chemistry, not a
description of it: molecules that have actually been measured against the
target, and new ones built from their fragments. It says what each of its own
numbers is worth, refuses to guess where it has no evidence, and shows the
search as it happens rather than only describing it afterwards.

### Added

- **The Simulator Lab.** After a Hold or a No-go, the lab hunts for a design
  that meets the report's own targets. It searches three ways at once: the
  report's numerical model, molecules measured against the target in ChEMBL,
  and molecules it builds itself. Pause, resume and stop at any point; the run
  is reproducible from a fixed seed.
- **It aims at confidence, not averages.** A target counts as met when 95% of
  trials meet it. Judging on the median is a coin flip, and the lab used to
  call a design "met" that missed in nearly half the runs.
- **Real chemistry.** Where a report names a protein, the lab reads what has
  actually been measured against it, with the assay and the paper behind every
  figure, and puts each molecule through the cheminformatics toolkit.
- **New molecules.** CReM swaps fragments for others seen in the same chemical
  context across ChEMBL, giving roughly ten times the scaffold variety of
  fragment reassembly. Every structure is checked against ChEMBL: known means
  the lab rediscovered real chemistry, unknown means nobody has tested it.
- **Predictions that carry their own error.** Potency is predicted from the
  target's own measurements, with the neighbour count chosen inside the
  validation rather than on the same data, and a distribution-free interval
  beside it: "nine times in ten the real figure would fall between x and y".
- **The run, seen.** Distance to each target falling as the search closes,
  molecules drawn with the atoms that changed picked out, and the archive
  lighting cell by cell. The first two work for any domain; only the
  structures are chemistry.
- **A list of the science tools, shipped.** `tools/lab-runner/requirements.txt`
  travels inside every build, so a missing toolkit names the remedy and the
  versions a release was tested against are the versions a person installs.

### Honest limits

- The lab refuses to predict for a molecule with nothing measured near it, and
  says that rather than producing a number anyway.
- Where a molecule's selectivity against the thing it must avoid has never
  been published, the lab says so and will not call the molecule good.
- The potency model's error on this target sits near the measurement noise of
  public assay data, and the lab reports that as a lower bound rather than an
  accuracy.
- Nothing the lab assembles has been synthesised or assayed. These are
  candidates to test, and every one says so.
- Molecular docking still needs AutoDock Vina, which publishes no Windows
  build; it degrades by name rather than guessing.

### Fixed

- `npm run native:node` had never worked on Windows, which made the main test
  suite unrunnable there and left the native module built for neither runtime.
- The Python test dependencies pinned a numpy that RDKit's wheels cannot load,
  which resolved cleanly and then failed at import.
- The Simulator Lab panel could be dragged sideways by its own content.


## [0.4.0] - 2026-12-18

**In plain words:** Forge no longer stops at "the best idea it found". It now
tests the winner under changing real-world conditions, finds how much room it
has before it breaks, tries every stressor at once, and tries to make it
sturdier, then tells you honestly what held and what did not. A multi-part
invention is judged part by part, so a strong frame can't hide an untested
motor. You can export the design as a 3D model (glTF/GLB), a dimensioned
blueprint (SVG or PDF) and animations, and make concept images and short
concept videos with Grok. Many fixes make the app steadier and safer.

### Added

- **Concept images and videos with Grok Imagine.** Settings → AI → *Images and
  video (Grok)* connects Grok in one of two ways: the person's own signed-in
  Grok CLI ("Grok Build", run headless with only the Imagine tools; on Windows
  it is also found inside WSL), or an xAI API key against the xAI API. Grok can
  be the concept-image provider, and the report's Media tab gains *Generate
  concept video (Grok)*, saved as report media. The xAI key is stored encrypted
  and scrubbed from errors; Forge reads only the CLI's sign-in email, never its
  tokens. The CLI route is marked experimental: it depends on xAI continuing to
  allow its sign-in to be used this way. New IPC channels: `grok:status`,
  `media:generate-video`.
- **Make the winner sturdier (Milestone 10).**
  - **Hardening pass (`labs/harden.ts`):**
    - *What it does:* Runs when a measured subsystem's worst-case corner breaks (`corner.held` is `false` with a real lab). Tries one controllable design lever at a time on the repaired winning candidate and re-runs the stress-mix corner and a paired-seed sample over the same operating ranges. Keeps a change only if it passes the keep rule — either flipping the worst-case corner to held or producing non-overlapping Wilson 95% confidence intervals in the right direction — and persists the result as `hardening`, shown in the app and exports.
    - *What it does not do:* It does not re-measure operating ranges, does not report a real-world failure rate, and any kept changes are computational predictions rather than tested builds.
- **Combined-condition stress mix (Milestone 9).**
  - **Worst-case corner and sampled combinations (`labs/stress-mix.ts`):** For each measured subsystem (primary and secondary) of the repaired winning candidate, runs a worst-case corner (every stressor at its worst at once, judged by that subsystem's own lab) and a seeded, reproducible sample of combined conditions inside the shared wall-clock budget, persisted as `stressMix` (rather than `variation.combined`) and shown in the app and exports.
  - **Wilson 95% interval:** Summarizes the sampled combinations with a Wilson 95% confidence interval labelled `"share of sampled combinations within these ranges"`, explicitly marked as not a real-world failure rate.
- **How much room before it breaks (Milestone 8).**
  - **Breaking points (`labs/margin.ts`):** Sweeps each measured subsystem's operating axes with coarse steps (up to 12 steps across `0.1×–4×`) and bisection to 1% tolerance inside a 3-minute budget, using that subsystem's own lab verdict rather than an invented threshold. Records `noAxes` / `noLine` where there is no operating parameter or pass/fail line (such as `drug` or `conduction` without a stated limit), and reports out-of-range sweeps as `searchedTo` rather than claiming infinite margin.
  - **Combined faults:** Tests pairs of axes within the same subsystem at half of each axis's measured headroom (never pairing across subsystems that share no verdict) to surface faults that are survivable alone but fail together.
  - **Persistence (`db.ts`, `analysis-agents.ts`):** Runs `runMargin` after `runRedesignPath` on the repaired inputs when a repair was kept, and persists `StoredMarginReport` on `LabResults["explorer"]["margin"]` and `SecondarySurvivalEntry.margin`.
- **Real-world CAD exports: glTF/GLB, blueprint SVG/PDF and animations.** The
  report viewer's 3D generation panel and Media tab (next to Export STL) can
  now export the design:
  - **glTF 2.0:** `.gltf` with the buffer embedded, and `.glb`.
  - **Dimensioned blueprint:** top, front and side views to scale, mm
    dimension lines, a title block and a numbered BOM from the simulation's
    materials. As an SVG, or as a multi-page A3 vector PDF written in plain
    TypeScript (no `printToPDF`).
  - **Animations:** a 360° turntable `.glb`, and an animated SVG build
    sequence that reveals each part and plan step, then the dimensions.

  New IPC channels: `cad:export-gltf`, `cad:export-blueprint-svg`,
  `cad:export-blueprint-pdf` and `cad:export-animation`. Files are saved to
  `userData/exports` and recorded as report media (GLB and glTF as `model`,
  the PDF as a new `document` kind); re-exporting replaces the earlier entry.
  The `forge-media://` and `/media-abs` routes now also serve
  `userData/exports`. The web build builds the files in the browser and
  downloads them without recording media. See
  [docs/real-world-exports.md](docs/real-world-exports.md); MP4/WebM video via
  ffmpeg is planned and not implemented.

- **Whole-device survival across subsystems (Milestone 7).** A multi-part
  invention is now presented by subsystem so a passing primary structure cannot
  hide an untested or skipped companion discipline:
  - **Subsystem grouping and explicit `untested` parts:** `SurvivalPanel`,
    `RedesignPanel`, and `redesignFormat.ts` group varied-condition outcomes,
    broken figures, and single-lever or multi-step repairs (including
    cross-subsystem paths) by subsystem, and render `untested[]` parts loudly
    rather than omitting them.
  - **Candidate tree and exports:** `CandidateTree` flags candidates whose
    other discipline was skipped for time or never stressed (`secondarySurvival[]`),
    and `JobExport` (Markdown/JSON) and `JobExportPdf` carry the same
    per-subsystem grouping, `untested` callouts, and secondary-discipline status
    so exported files match the screen.
  - **Shared IPC contract and demo fixture:** Extended `global.d.ts` and
    `apps/desktop-main/src/__tests__/renderer-contract.test.ts` with
    `outcome.subsystem`, `broke[].subsystem`, `subsystems[]`, `untested[]`, and
    `explorer.secondarySurvival[]`, and added a two-subsystem (structure plus
    circuit) whole-device demo candidate to `demoProject.ts`.
- **Circuits can now break, and be fixed.** Circuit candidates get honest
  pass/fail lines and bounded design levers when re-run under varied supply and
  tolerance conditions.

  What it does: judges the circuit's output voltage against the window the
  proposal itself states (`target_voltage` with `output_tolerance_pct`, or an
  explicit `circuitRequirements` block), checks the hottest single resistor's
  dissipation against the rating the proposal states, and re-runs a broken
  circuit through the solver using three bounded levers -- shunt resistor value
  up or down 20%, series resistor value up 20%, roughly one E12 step each,
  identified from the netlist's own topology. A change is kept only if it
  lowers breaks without regressing a figure that held, and kept changes are
  labelled computational predictions, not tested builds.

  What it does not do: **it does not assume a default rating.** A proposal that
  states no output window and no resistor rating gets no pass/fail line at all,
  and every circuit figure says so rather than being quietly judged against a
  number nobody chose. There is no thermal model (ambient rise, self-heating
  and copper derating are not modelled), no semiconductor ratings, and no
  part-number substitution.

- **One design change, tried against the real tools.** When the winning
  candidate breaks under the varied conditions above, Forge now changes one
  design variable, puts the changed design back through the same real labs
  under the same conditions, and keeps the change only if it breaks under
  fewer of them.

  What it does: changes exactly one input field and names it, re-measures from
  the lab's formulae rather than scaling the earlier answer, and refuses a
  change that fixes one figure by breaking another that held, or that leaves
  the design worse where it started. The levers are bounded -- dimensions
  within 15%, price within 10% -- because a redesign free to move a variable
  without limit would always "survive" and would mean nothing.

  What it does not do: it will not invent a design variable the lab does not
  take as an input, and it will not redesign a molecule, because changing one
  atom is a different compound and nothing here can judge that from a docking
  score. Engineering and business are the only domains with levers; the rest
  refuse by name and say why.

  **Multi-step path to survival.** When a run records a multi-step
  `redesignPath` (chaining up to three bounded single-variable changes on top
  of the last kept state, each re-measured by the same real labs under the same
  conditions and kept only if it lowers breaks without regressions), Forge
  surfaces both the ordered path and any material lever as **computational
  predictions** from the lab tools, **not tested builds**, and leaves any
  unfixed figures open.

  **What the app now shows.** In the project result view, `RedesignPanel`
  renders under the candidate tree and build route alongside `SurvivalPanel`,
  showing single-lever attempts (kept, rejected, or not run), the ordered
  multi-step path with each step's variable, from/to values, break counts, and
  fixed figures, plus either survival across every tested condition or the
  remaining breaks and stop reason. Never-run or failed panels are shown
  plainly as not run rather than as passes. In the project workshop's run logs
  view, the Markdown, JSON (`JobExport`), and renderer-generated run PDF
  (`JobExportPdf`) exports include varied-condition survival, single-lever
  attempts, and multi-step redesign paths when present on the run's report (the
  separate main-process `analysis:export-pdf` report export is unchanged).

  A worked refusal, from the real labs: a steel beam safe at a safety factor of
  3.21 breaks only when the supplier substitutes ABS plastic (0.56, which the
  lab calls "fails"). Making the section 15% deeper improves the steel figure to
  4.24 and leaves ABS at 0.75 -- still failing -- so the change is refused
  rather than reported as progress because one number moved.

- **Varied conditions: which of the winning candidate's numbers survive, and
  which break.** Every figure Forge measures comes from one operating point --
  the load the proposal named, the nominal supply, the acquisition cost
  someone assumed. There is now an engine that re-runs the winning candidate
  through the same real tools at other operating points and reports what holds
  and what does not.

  In live (AI-connected) analyses, the `realworld` stage keeps each
  candidate's proposal (`inputs`) alongside its results, re-measures the
  winning candidate under varied conditions when those inputs are present, and
  displays in `SurvivalPanel` and the run exports which numbers survive, which
  break, and which conditions are not modelled (demo and offline runs skip
  real-world simulations).

  On the first real candidate it was tried on -- a UK direct-to-consumer
  subscription scoring 85/100, at 18/month, 72% gross margin, 6% monthly churn
  and 45 to acquire a customer -- the verdict was:

  | Number | Verdict | What happened |
  | --- | --- | --- |
  | Lifetime value (216) | **survives** | Untouched by acquisition cost; falls with churn (144 at 9%, 108 at 12%) but never past a line the lab draws |
  | Payback period (3.5 months) | **survives** | Worst case 6.9 months, still inside the lab's 18-month requirement |
  | Lifetime value over acquisition cost (4.8) | **breaks** | Holds at 50% higher acquisition cost (3.2), breaks when that cost doubles (2.4) or churn doubles (2.4) |

  In both breaking cases the business lab stops calling the economics healthy
  and calls them risky; that verdict is the lab's own, not Forge's. A 10% price
  cut (lifetime value 194.40) and a five-point margin squeeze (201.00) were
  both absorbed. Two figures provably cannot move and are checked for it:
  acquisition cost never touches lifetime value, and churn never touches
  payback.

  So the single sentence a reader needs: **this business survives a price cut,
  a margin squeeze and moderately worse acquisition costs, and fails if
  acquisition cost doubles or if churn doubles.**

  Two rules keep this honest. Forge only varies what a tool genuinely models,
  so a compound is not given a figure at 80 degrees -- AutoDock Vina's scoring
  function has no temperature term, and that is said plainly rather than
  estimated from a coefficient nobody measured. And the pass/fail line comes
  from the lab, not from Forge: a beam "breaks" when the engineering lab's own
  safety verdict turns over, not when a percentage chosen here is exceeded.
  Where a tool draws no line at all, Forge says so, which is not the same as
  passing.

- Line-art beside the home screen's heading on a wide window, in a dark and a
  light version. On the website, a slow looping background behind the headline
  (a still image when "reduce motion" is on) and an illustration for each of
  the three steps. All of it is decoration made with an image generator; every
  picture of Forge itself remains a real screenshot.

## [0.3.1] - 2026-12-14

### Added

- **A real menu.** File > New idea (Ctrl/Cmd+N), Settings (Ctrl/Cmd+comma, in
  the app menu on a Mac and under File elsewhere), View > Show or hide sidebar
  (Ctrl/Cmd+B), and Help > About Forge on Windows and Linux.
- **Right-click works.** Copy for selected text; cut, copy, paste and select
  all in text boxes; spelling suggestions and "Add to dictionary" for a
  misspelt word. Before this a right-click did nothing.
- **The window is remembered.** Forge reopens at the size and place it was
  closed, and maximised if it was. A window last used on a monitor that is no
  longer attached opens on a screen that is.
- **Progress on the taskbar or Dock** while an analysis runs. When one finishes
  while you are in another window, the icon asks for attention and the system
  shows a notification. The old in-page notification relied on a permission
  the app itself refuses, so it never appeared.

### Changed

- **The window on Windows and Mac.** The page now runs to the top of the
  window, with only the system's own buttons drawn over it, in place of a
  separate title bar. Linux keeps its ordinary frame. This has been checked as
  a layout but **not yet opened on a real Mac**; on Windows it is checked from
  the installer build.
- **The theme chosen in Settings now reaches the system**, so the window frame,
  menus and dialogs match it, and the next launch opens in the right colour
  instead of flashing the system's.
- **Text sizes follow the platform**: 13px body text on a Mac, 14px on Windows
  and Linux. The sidebar and buttons use the system's own typeface; headings,
  results and reports keep IBM Plex.
- The desktop window can no longer be narrowed into the phone layout (minimum
  900 by 600; it was 480 by 560).
- Sidebar labels and buttons are no longer selectable as text, and the sidebar
  steps back when another window has focus.
- Windows High Contrast (forced colours) and "reduce transparency" are
  respected.

- The research browser no longer gives up on a site the moment it answers with
  a "checking you are human" page. It waits up to twelve seconds for the check
  to clear by itself. If the check wants an answer, the desktop app brings the
  research window forward and asks the person, with a **Skip this site**
  button. Answered, the research carries on from that page; skipped or left for
  ninety seconds, it moves to the next source. After one unanswered request it
  stops asking for ten minutes, so a run left alone is not held up page after
  page. A search asks only when every search engine came back empty. Nothing
  solves or sidesteps a check: the browser waits, or a person answers.

## [0.3.0] - 2026-12-14

Rebrand from FeasibilityAI → **Forge**. Universal invention simulator with
autonomous candidate exploration, multi-domain fan-out, and 11 live public
APIs.

The rebrand now reaches the application itself. `productName` becomes `Forge`,
`appId` becomes `com.forge.app`, and the installer artifacts are named
`Forge-<version>`. Electron derives its user-data directory from `productName`,
so that directory moves; nothing has been released (there are no tags), so no
user has data to migrate, but a local development install will start from a
fresh directory.

The rename then went all the way down, once the source was published and the
old name was the first thing a reader of the code met. Workspace packages are
`@forge/*`, the preload bridge is `window.forge`, the protocols are
`forge-app://` and `forge-media://`, the database is `forge.db`, and the
environment variables are `FORGE_PYTHON`, `FORGE_LAB_ROOT`, `FORGE_BROWSER`
and `FORGE_HEADLESS`. An existing profile is carried over on first start: the
previous directory is copied (never moved), and a database still under its old
name is renamed together with its journal files. Two things do not carry over.
Preferences the interface keeps in the browser's own storage (theme, the notice
acknowledgement, roadmap and parts-list tick marks) start fresh, because that
storage belongs to the page's address and the address changed. And the old
`FEASIBILITYAI_*` variable names are no longer read. "Feasibility" as an
ordinary word, in scores and prose, is unchanged.

### Added

- **GPU acceleration with nothing to install.** Settings → GPU acceleration →
  one button. Forge detects the graphics card (`nvidia-smi` / `rocm-smi` /
  `system_profiler` / WMI / sysfs), picks the right backend (CUDA, ROCm, Metal,
  DirectML, CPU), downloads `uv`, installs a private CPython 3.12 and the
  matching PyTorch wheel, then verifies `torch.cuda.is_available()` before
  declaring success. Lives entirely under `<userData>/gpu-runtime`; the user's
  own Python is never touched and removing it is one button.
  Network-hardened: 300 s HTTP timeout, reduced parallelism, retry with backoff
  on every network step, and because `uv` caches completed downloads a retry
  resumes rather than restarting the ~3 GB. Verified on an RTX 4070 Ti.
- **AlphaFold DB integration.** Dock any ligand against any AlphaFold-predicted
  protein — not just the 5 bundled receptors. AI gives a UniProt accession or
  gene name (PPARG, SCN1A, P37231), Forge fetches the latest predicted structure
  from EMBL-EBI, converts to rigid PDBQT, auto-computes a 28 Å docking box, caches
  under `$HOME/.cache/forge/alphafold`. Verified: celecoxib vs AF-COX-2 (P35354)
  → −8.77 kcal/mol (biologically correct for a known strong COX-2 inhibitor).
- **Materials lab.** Curated table of 36 common engineering materials (steels,
  Al/Ti/Cu alloys, polymers, composites, ceramics, semiconductors, batteries,
  woods) with density / E / yield / σ_u / k / c_p / Tm / Poisson / bandgap and
  datasheet provenance. Wikidata fallback for unknown materials. Explorer's
  engineering candidates now get real material properties instead of AI-guessed
  defaults.
- **ngspice backend (AC + transient circuits).** Optional native-binary lab pack.
  When ngspice is installed, the explorer's circuit candidates can request `.op`,
  `.tran` (switching regulators, oscillators) or `.ac` (filter response). Pure-Python
  DC MNA stays as the always-available fallback. Parser has a self-test against
  captured ngspice output for dev boxes without ngspice.
- **Boltz-2 hook.** GPU lab pack for 2026 state-of-the-art deep-learning affinity.
  When `boltz` is on PATH, drug candidates can be scored with Boltz-2 alongside Vina.
- **RFdiffusion hook.** GPU lab pack for de novo binder design. When
  `FORGE_RFDIFFUSION_DIR` is set, the loop can generate novel binders against a
  receptor's hotspot residues — the first real generative drug-design step in Forge.
- **Exploration depth setting.** Fast (12 candidates, 10 min) / Standard (36, 30 min)
  / Deep (100, 90 min). Deep mode explores the solution space the way a Jarvis-style
  research lab would.
- **Per-candidate SEC EDGAR lookup** for business candidates — "is this market real?"
  becomes an evidence question per variant, not a one-time pre-fetch.
- **Autonomous candidate explorer.** After the realworld stage classifies the
  idea's domain, the explorer asks the AI for 6 genuinely different concrete
  approaches (compounds, netlists, formulas, market segments, geometries),
  runs each through the real lab tools individually, scores them on actual
  numbers, picks the top two, then asks for 6 refined variants of those and
  runs them too. Returns a ranked leaderboard of 12 candidates with real
  Vina affinities, real Monte-Carlo medians, real safety factors.
- **Multi-domain fan-out.** The AI can now tag an idea with a primary domain
  plus up to 2 secondaries (a satellite thruster = physics + engineering +
  business), each with its own schema. Real labs fire for every tagged
  domain.
- **Software/general fallback for the explorer.** Previously silent for
  non-scientific ideas; now runs the business schema so SaaS/consumer-gadget
  ideas still get Monte-Carlo market + unit-economics exploration.
- **Invention-simulator framing.** The system prompt now presents Forge as
  a universal simulator for "any idea a human can imagine — a drug, a
  gadget, a business, a piece of software, a bridge, a new material, a
  formula", not a feasibility checker.

### Changed

- Rebrand FeasibilityAI → Forge in every user-visible string, README,
  CONTRIBUTING, SECURITY, docs/\*, licence error messages, User-Agents sent
  to third-party APIs, and — completing what that first pass missed — the
  application's own `productName` and `appId`, the installer artifact names,
  the GitHub release title, the issue templates, and all nine occurrences on
  the landing page, including the `<title>` and the Open Graph tags that
  appear in a browser tab and in link previews.
- A chemistry/materials domain. The domain router offered no route for a
  chemical sensor or a new material, so such ideas were classified under
  whichever domain fitted least badly and never reached RDKit or the materials
  table. Found by running a real idea end to end.
- `npm run check:placeholders`, which fails while any owner placeholder is
  unset and names each file and line.

### Removed

- The licence system and the three-analysis free tier: key verification, the
  vendor tooling, the settings panel, the usage counter and every upgrade
  prompt. The limit was enforced on the user's own machine, so it could be
  reset by deleting rows in a local table before the source was public and by
  a one-line edit after. It also protected no cost: every analysis runs on the
  user's own AI account. Forge is free to use without limit. The code stays
  source-available (FSL-1.1, converts to MIT after two years).
- `docs/PRIVACY.md` and `docs/TERMS.md`. Both were templates with unfilled
  legal fields, and the landing page footer linked to them as though they were
  settled policies. A privacy notice naming no one is worse than none at all.
  They are recoverable from git history, and are needed before taking payment
  rather than before open-sourcing the code.

### Fixed

- An invented molecule no longer inherits the records of the drug it is named
  after. Bioactivity, adverse-event and trial records are found by name, and a
  structure the model invents is usually named after its parent, so a real run
  credited "celecoxib sulfone swap" with celecoxib's 25 ChEMBL bioactivities
  and 2,045,362 adverse-event reports. Invented structures are now measured
  only by what can be computed from the structure itself.
- A symbol with a digit in it (`v0`, `x1`) is kept whole by the maths lab. It
  was being read as a product, so `v0` became zero and vanished from the answer.

- The landing page's "Buy Personal" and "Buy Pro" buttons linked to
  `https://YOUR_PERSONAL_CHECKOUT_URL`. They rendered as working purchase
  buttons and failed at the click. Now inert until a checkout URL exists.
- `tools/trellis-adapter/` hardcoded one developer's home directory in every
  path, so the adapter could only run on that machine, and published that
  account name. Paths now derive from the script's own location, with
  overridable environment variables for anything machine-specific.
- The misleading lab-runner hint that told people to reinstall when the files
  were present and only a working-directory-relative path lookup had missed
  them.
- `project:create` and `parsed:save` leaked a raw `TypeError` and a raw SQLite
  error to callers instead of explaining the actual problem.
- The `tar` advisory, via an `overrides` pin to `^8.1.6`, verified by a full
  native rebuild and a real packaging run rather than assumed.
- README claimed Node 20+ for development while `engines` requires 22.12.
  Node 20 cannot install the dependencies at all.
- Home screen hero: "What do you want to invent?" plus a one-paragraph pitch
  listing the real tools.
- **Node 22.12 is now the minimum.** Electron's installer `require()`s
  `@electron/get`, which is now an ES module, and `require()` of ESM only works
  from Node 22.12. Node 20 cannot complete `npm install`, so the previous
  `>=20.18` was inaccurate rather than merely generous.
- The binding-affinity lab is labelled **experimental**, and both the README and
  Settings now state what its numbers mean. Boltz-2 ranks candidate molecules
  correctly but its affinity values are not calibrated potencies: against
  COX-2, celecoxib (assay 0.04 µM) predicts 17.3 µM, rofecoxib (~0.5 µM)
  predicts 39.9 µM and glucose predicts 136.6 µM. The order is right, the
  magnitudes are not, so Forge re-ranks shortlists with it and never presents
  its output as a predicted concentration.
- RFdiffusion is marked untested and opt-in. It is not published on PyPI, is
  installed from git, and has never completed a run here.
- Boltz-2 weight download is described as ~8 GB needing ~12 GB free, measured
  rather than estimated; the earlier "~5 GB" understated it.

### Security

- Formulas returned by the language model were executed rather than parsed.
  The maths lab passed them to SymPy's `parse_expr`, which evaluates with
  Python's built-ins in scope, so a formula could be a function call. They are
  now checked against a fixed vocabulary, may not contain attribute access, and
  are evaluated with no built-ins. Found by review on the day of publication;
  no released build contained it.
- The browser version's session check could be skipped by percent-encoding the
  path (`/%61pi/...`), because the check read the raw URL and the router
  matched the decoded one. Requests are now classified by the route they
  matched.
- The browser version handed its session to any local program that asked. The
  first session now requires a key carried in the address printed at startup.
  **Open the browser version from that printed address**; the bare
  `http://127.0.0.1:<port>` shows a notice instead of the app.
- A stored key for the patent, simulation or Trellis service no longer follows
  a change of that service's address.
- Dependency advisories reduced from 53 to 31, with critical 4 → 0 and
  high 18 → 2: `@fastify/static` 9.1.1 → 11.0.0 (authorization bypass via
  non-canonical URL paths, which mattered because the web adapter does guard
  routes with a session token), `fastify` 5.10.0 → 5.12.8 (schema validation
  bypass), `vite` 6.4.3 → 6.4.6, `electron` 41.7.1 → 41.10.7,
  `concurrently` 9.2.4 → 9.2.5.
- Remaining known advisories are disclosed in [SECURITY.md](SECURITY.md) rather
  than left to be discovered, including why Electron's outstanding high is not
  fixed yet and why npm's proposed `jest`/`ts-jest`/`electron-builder` "fixes"
  are downgrades that would regress the build.
- Verified by starting the web adapter: `/api/*` routes return 401 without a
  session token, path traversal returns the app shell rather than files outside
  the web root, and the server binds to `127.0.0.1` by default.
- Boltz-2 no longer sends protein sequences to the public MMseqs2 alignment
  server without explicit consent. The setting is off by default, because an
  unpublished target sequence must not leave the machine silently; with it off
  the fully-local docking lab is used instead.

## [0.2.0] - Unreleased

First public release of FeasibilityAI (pre-rebrand), source-available (FSL-1.1, converts to MIT after two years).

### Added

- **Real-world simulations (new step).** Every analysis now classifies the idea into a domain (drug / circuit / physics / biology / business / math / engineering / software / general) and runs the matching real tools and real public databases against it rather than AI opinion. Only short named terms leave the computer; the full idea text never does.
  - **Drug / biology**: AutoDock Vina molecular docking against 5 bundled receptors (COX-2, SARS-CoV-2 Mpro, acetylcholinesterase, EGFR kinase, MAO-B), RDKit cheminformatics, ChEMBL measured bioactivity, openFDA (drug label + FAERS adverse-event counts), UniProt, ClinicalTrials.gov, Open Targets.
  - **Circuit**: the AI writes a SPICE-style netlist and the app solves it with Modified Nodal Analysis in pure Python + NumPy, returning node voltages, element currents and power dissipation.
  - **Physics**: the AI writes formulas with named SI units and physical constants (`c_light`, `g_earth`, `h_planck`, `k_B`, `N_A`, `R_gas`, `sigma_SB`, …); SymPy + scipy.constants check dimensional consistency and numerical match against a target.
  - **Business**: Monte-Carlo market sizing (TAM/SAM/SOM with p5/median/mean/p95 from 20,000 triangular-distributed trials), unit economics (LTV/CAC, payback months, verdict healthy/risky/underwater), World Bank demographic/economic indicators, SEC EDGAR full-text search for US public-company filings mentioning the term, GitHub public-repository landscape.
  - **Math / statistics**: SymPy equation solver, integrator, differentiator, limit and simplifier; SciPy sample-size calculator for two-sample t-tests and difference-of-proportions clinical trials; distribution probabilities/percentiles.
  - **Engineering**: simply-supported beam bending (stress, deflection, safety factor), Euler column buckling (critical load for pin-pin/fixed-pin/fixed-fixed/fixed-free), 1D Fourier conductive heat flow.
  - **Every domain** also runs scholarly papers (CrossRef, arXiv) and EuropePMC (papers + preprints + patents) for prior-art context.
- **5 bundled receptors.** The app ships with prepared COX-2 (PDB 5KIR, pain/inflammation/migraine), SARS-CoV-2 Mpro (PDB 6LU7, COVID antivirals), acetylcholinesterase (PDB 4EY7, Alzheimer's), EGFR kinase (PDB 1M17, cancer) and MAO-B (PDB 2V5Z, Parkinson's). More receptors can be added with `tools/lab-runner/prep_receptor.py`.
- **Settings > Lab packs.** A card shows which heavy tools are installed, what each one does, a copy-pasteable install command, and a field for the Python interpreter path when it is not on the default system path.
- Numerical tests. Every analysis now builds a small numerical model of the idea (the uncertain quantities, realistic low / likely / high ranges, the formulas linking them, and the idea's own targets) and the app runs it through 20,000 calculated trials. The result page shows how often each target is met, the typical value and range, and which quantity matters most, with the full model open to inspection. The AI designs the model; the app does the arithmetic with its own formula calculator, so nothing the AI writes is run as code.
- Compound checks. When an idea depends on named chemical compounds, their real properties and official hazard statements are looked up on PubChem, and each is screened against the standard rules of thumb for a medicine taken by mouth. Only compound names are sent, and only when online research is on.
- Critical review. After scoring, a sceptical reviewer attacks the result (physics, scale-up, safety, regulation, cost, prior art, the numerical tests) and an adjudicator rules on each objection. Objections that stand lower the scores; a fatal one costs at least 20 points. The result page lists every objection, the ruling, and the real-world tests that would settle it.
- Optional second opinion (Settings → AI connection): with keys saved for both OpenAI and Anthropic, the sceptical reviewer is a different AI from the one that did the analysis.
- Scoring is deliberately harder: unverified claims count against an idea, and a target met in fewer than 80% of trials is treated as not yet achievable.
- Guided setup on first launch, and from Settings → AI connection. It scans this computer for AI that is already set up (a ChatGPT sign-in, Ollama, LM Studio, `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`), lets you pick one or add another, and sends one test message before saving. A failed test saves nothing and never switches to another AI. You can skip it or start in demo mode.
- Built-in research browser: live web search with no account or key. It searches, opens the most relevant pages and reads them, and lets the AI run one follow-up round of searches for whatever is still missing. Results that do not match the search are discarded, several search engines are tried in turn, and the reader does not depend on any one site's page layout. Works in the desktop app (a hidden window of its own) and in the browser version (a windowless copy of Chrome, Edge or Chromium already installed). Settings has a "Try a search" button, and a way to open the research browser if a search engine asks for a human check.
- The built-in research browser is now headed in the desktop app: its window is shown, without taking focus, while the AI researches. A setting turns this off.
- Text collected from the web is marked as untrusted reference material in every AI prompt, so a web page cannot give the analysis instructions.
- Online research (Settings → AI connection). It starts on, using the built-in research browser, and the idea screen says so before each run with a link to change it. "Free sources" looks up Wikipedia and published research with no account; "Web search with a key" adds live web results with your own Tavily key. The AI writes up to three short search phrases; the full idea text is never sent to a search service. Results feed the originality check and are counted on the result page.
- Claude sign-in: use the Claude plan you already pay for, through Claude Code and the Meridian helper on your computer. Guided setup detects it, starts the helper for you and tests it; the helper is started automatically before each analysis and stopped when the app closes.
- "Another AI server" accepts any OpenAI-compatible address with an optional API key (for example OpenRouter). The key is stored with the other keys and is dropped if the address changes.
- New home screen: describe an idea in one box, or start from an example.
- Verdict-first result page: Go / Hold / No-go, the reasoning, next steps, score breakdown, risks and sources on one page.
- Settings screen with three tabs: AI connection, Licence, and Privacy & data.
- Sidebar listing every idea with its verdict, and a spinner on ideas still being analysed.
- The report now includes the AI's technical and originality reasoning, which was previously discarded.
- Desktop notification when an analysis finishes while you are on another screen.
- Light theme, with a Theme setting (System, Light or Dark) under Settings → Appearance.
- "New version available" notice. It asks GitHub for the latest release number only, and can be switched off under Settings → Privacy & data.
- App icon, a standard application menu, a minimum window size and single-instance behaviour.
- Offline licence keys (`FAI1.…`) with a free tier of three full AI analyses; demo mode is unlimited.
- macOS (DMG) packaging target alongside Windows (NSIS) and Linux (AppImage).
- CI, tagged-release and GitHub Pages workflows.
- Public documentation: privacy and terms templates, security policy, contribution guide, landing page.

### Changed

- The multi-step idea wizard and confirmation screen are replaced by a single editable brief with optional detail fields; drafts save automatically.
- Analysis progress uses plain-language stage names, shows elapsed time, and explains failures with a suggested fix.
- The research notice is acknowledged once per device instead of once per project.
- Demo results are clearly labelled as samples everywhere they appear.
- The old project page is now the "Prototype workshop", reached from the result page.
- Pop-up alerts are replaced by non-blocking messages.
- Exported PDF reports are saved to `Documents/FeasibilityAI` under the idea's name, with a "Show in folder" button, instead of a hidden application folder.
- The verdict always follows the published score bands. A weak scenario check can keep a high score at Hold, and the result page says so; it can no longer turn a Hold-band score into No-go.
- AI follow-up tools (scenarios, build plans, procedures) need a licence once the free analyses are used up.
- The prototype workshop and full report are restyled to match the rest of the app, with their many actions grouped.
- Minimum supported Node.js for development is 20.18.
- Bundled IBM Plex fonts; visible keyboard focus and reduced-motion support throughout the new screens.
- Licence changed to source-available (FSL-1.1, converts to MIT after two years).
- `npm run lint` now runs the TypeScript checks instead of a placeholder.

### Fixed

- **Privacy:** with "Local AI" selected, the analysis ignored the local address and sent requests to the public OpenAI address. Local AI now always uses the address you entered.
- **Privacy:** with no AI chosen, the app silently tried a gateway on 127.0.0.1:3456. It now asks you to connect an AI or use demo mode.
- The scenario stage ignored ChatGPT, Claude and Local AI connections, so it was skipped or used the wrong service. It now uses the same connection as every other stage.
- Sample data is never substituted into a real analysis when the AI cannot be reached; the step is recorded as "not run" instead.
- A scenario check that was switched off or failed to run no longer halves the confidence figure or blocks a Go verdict.
- A real analysis now stops with a clear message if the AI cannot produce a score, instead of presenting a formula-based number as an AI verdict.
- Running the built-in demo project no longer dead-ends with "Disclaimers must be accepted before analysis."
- The verdict shown on different screens could disagree; all screens now use the same thresholds (Go from 78, Hold from 55).
- The report labelled the originality score as "higher = more concern" when higher means more original.
- Typing a comma in the idea description no longer splits it into separate constraints.
- The browser version no longer depends on a hard-coded install path.
- An analysis that was still running disappeared from view after a page reload and showed as a draft. Running analyses are now restored, and one cut off by closing the app is marked as stopped instead of running forever.
- The browser version's live progress stream was rejected by its own same-origin check, so progress relied on polling.
- `npm run dist` now explains that it needs Node.js 22.12 or newer instead of failing with a module error, and can start its tools on Windows.

### Removed

- The mission/HUD overlays on the progress and project screens.
- Hackathon-era planning documents (`docs/backlog.csv`, `docs/sprint-sizing.md`, `docs/release-plan.md`, `docs/dependencies.mmd`).

## 0.1.0 - 2026

Initial hackathon build. Not publicly released, so there is no download for it.

### Added

- Guided idea intake and structured confirmation of constraints, assumptions and users.
- Staged analysis pipeline: parsing, evidence retrieval, technical reasoning, novelty check, scoring, prototype plan, 3D generation, simulation.
- Go / Hold / No-go verdict with scorecard, risks and evidence.
- Report viewer with PDF and ZIP exports, BOM CSV, and STL / OpenSCAD prototype assets.
- AI connections: Codex CLI sign-in, OpenAI API key, Anthropic API key, local gateway.
- Offline demo mode with mock analysis.
- Local SQLite storage; provider secrets encrypted with the operating system keychain where available.
- Standalone `feasibility-rnd` skill.

[0.2.0]: https://github.com/Membrsltd/forge/releases/tag/v0.2.0
[0.4.0]: https://github.com/Membrsltd/forge/releases/tag/v0.4.0
