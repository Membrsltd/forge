# UX review — baseline ("before") walkthrough

Branch `lily/team-1804353db-2` @ `e26bd9b`, 2026-12-16. Browser adapter
(`FORGE_WEB_LAUNCH_KEY=uxreview PORT=3000 npm run dev:web`), headless Chrome 133 at
1440×900, driven over the DevTools protocol. Raw notes, not yet prioritised into fixes.

**Setup used for a true first run:** the server was started with `HOME` pointed at an
empty scratch folder, so the profile had no AI, no ideas and no saved settings. The user's real
`~/.config/@feasibilityai` profile would otherwise be carried over on start. Everything
was done in **demo mode**, because no AI was connected. Global `claude` / `meridian` / `codex`
binaries on this machine still showed through (see S-3, ST-2).

Severity: **H** = blocks or seriously misleads a non-expert · **M** = slows them down or
confuses them · **L** = polish.
Symptom tags: `lost` · `too-much-text` · `confusing-label` · `cluttered` · `broken`.

## Baseline checks (before any change)

| Check | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm test` on the shell default Node 20.18.2 | **2 suites fail** (`migrations.test.ts`, `analysis-subsystems.test.ts`): `better-sqlite3` was built for NODE_MODULE_VERSION 127 (Node 22). This existed before our changes and comes from the environment: `package.json` requires `node >=22.12`. |
| `npm test` on Node 22.22.2 | **53/53 suites, 748/748 tests pass** |
| `npm run build` on Node 22.22.2 | pass (Vite only warns about a chunk over 500 kB) |

Note: `node_modules` in this worktree is a symlink to the main checkout, so I did not rebuild it.

## Screenshots

| File | Screen |
|---|---|
| 01-home.png | First launch: lands on the AI setup screen, not a home page |
| 02-setup.png | Setup with "Sign in with Claude" expanded |
| 03-create.png | "What do you want to invent?" with an example filled in (demo mode) |
| 03b-brief.png | "Review your idea" brief |
| 03c-brief-detail.png | Brief with "Add detail for a sharper result" expanded |
| 04a-progress-transition.png | The only moment a run is "in progress" in demo mode: a cross-fade frame |
| 04-progress.png | Progress screen (already "Analysis finished") |
| 05-results.png / 05b-results-scores.png | Result page, top and scoring breakdown |
| 06-report.png | Full report |
| 07-workshop.png / 07b-workshop-advanced.png | Prototype workshop, top and "Advanced provider settings" |
| 08-export.png | Run history → Run logs, the only place with Export JSON / Markdown |
| 08b-export-pdf-browser.png | The main "Export PDF" button fails in the browser |
| 09-settings.png / 09b-settings-advanced.png | Settings: AI connection tab, top and GPU / lab packs |

---

## 1. First launch / Home (01)

- **H-1** `lost` — Forge never says what it is before asking for an AI. The
  first screen is "Choose the AI that will check your ideas"; the explanation of
  what Forge does only appears after setup. Someone opening it for the first time has to
  pick a billing model before knowing what the product does.
- **M-1** `confusing-label` — The options use "API key", "OpenAI-compatible", "Claude
  Code", "Ollama, LM Studio, OpenRouter, a company gateway". "Easiest" and "Most flexible"
  badges compete with each other.
- **M-2** `lost` — The path a newcomer should take, "Try demo mode first", is a
  secondary button with the same weight as "Skip for now". The primary button ("Test and
  connect") stays disabled until a radio is picked, so the one clear-looking
  action does nothing.
- **L-1** — "Skip for now" and "Try demo mode first" look the same; it isn't clear how
  they differ.

## 2. Setup (02)

- **H-2** `lost` / `too-much-text` — "Sign in with Claude" asks a non-expert to open a
  terminal and run `npm install -g @anthropic-ai/claude-code`, then `claude`, then
  `npm install -g @rynfar/meridian`. That's a developer workflow inside a consumer
  onboarding.
- **M-3** `confusing-label` — **Not reproduced (unconfirmed).** In my run the status disagreed
  with itself: the top of the page said "Nothing found yet. That is normal on a new computer.",
  while steps 1 and 3 in the expanded panel said "— done". A second, independent run showed no
  "— done" markers. `claude` and `meridian` are installed on this machine, so it probably depends
  on when helper detection finishes. Re-check before fixing.
- **M-4** `cluttered` — There are two "Look again" controls (a link at the top and a button in
  the panel). Opening a panel pushes the primary "Test and connect" button below the
  fold (02-setup.png).
- **L-2** — The command in step 1 wraps mid-token (`claude-` / `code`).
- **L-3** — The "Another AI server" form pre-fills `http://127.0.0.1:11434/v1` and
  asks for a "Model name" (example `openai/gpt-4o`) with no hint where to find it.

## 3. Demo-mode entry and first-run disclaimer (home-after-setup, not saved)

- **H-3** `broken` / `confusing-label` — Clicking "Try demo mode first" opens
  "Before your first analysis" at once, with the button **"I understand — start
  analysis"**. The user hasn't asked to analyse anything yet. Clicking it
  **starts analysing the built-in "Solar cold-chain monitor demo" project** in the
  background and moves to its finished result. The user arrives at a result for an
  idea they never created.
- **M-5** `too-much-text` — The home hero explains the tools as "molecular docking, circuit
  solvers, dimensional physics, Monte-Carlo economics, closed-form engineering, symbolic
  maths". That's a lot of jargon in the first sentence a newcomer reads.

## 4. Create an idea / brief (03, 03b, 03c)

- Good: the example chips, the "Review your idea" brief and the "What you will get"
  panel are the clearest screens in the app.
- **M-6** `confusing-label` — The button "Check this idea" doesn't check anything. It opens
  a review step, and the actual start is a second button ("Start analysis"). The labels
  could set that expectation ("Next: review").
- **L-4** — The placeholders in "Add detail" don't match the chosen example ("Who is it for?" shows
  "Commuter cyclists in cities…" while the idea is a herb planter).
- **L-5** — "Optional · takes two minutes" sits on a collapsed panel; it's fine, but "1 of 4
  filled in" only appears after typing.

## 5. Analysis / progress (04, 04a)

- **M-7** `lost` — In demo mode a run finishes in about 20 ms, so the progress screen is never
  seen running (04a is a cross-fade frame). A newcomer never sees what a real
  run looks like or how long it takes.
- **M-8** `broken` — The live "Activity log" on the progress screen **repeats every entry,
  and the repeat count varies**: 2× on the demo project (48 entries for 24 events) and 4× on
  the self-watering planter idea (96 entries for 24 events), on its first run, a re-run and
  after a page reload. The saved log has no duplicates: Workshop → Run history and the
  exported JSON hold 24 entries each.
- **M-9** `confusing-label` — Log lines use internal names: "Started Parsing", "Novelty
  and FTO assessment", "Mock evidence generated", "(mock mode)", next to "(demo
  mode)". "Mock" and "Demo" are used for the same thing.
- **L-6** — The progress screen lists 11 steps with Done / Skipped; "Real-world simulations —
  Skipped" has no inline reason (it's only in the log).

## 6. Results / project details (05, 05b)

- **H-4** `confusing-label` — Several numbers for "buildable" disagree: "Buildable 72/100"
  in *How it scored* vs "Can it be built? 52/100" in *Numerical tests*. The overall score
  is 75, yet "How much was actually checked? 26/100". A non-expert can't tell which number to
  trust.
- **H-5** `confusing-label` — The demo targets ignore what the user typed. The user wrote "under
  £25… a year on one coin cell"; the result says "2 of 2 targets use a threshold the app chose,
  because the idea does not give one: Unit cost under £15, six months on one charge". It also says
  "Similar monitors are already on sale" for a planter. Even as sample data, this reads as
  the app not listening.
- **M-10** `too-much-text` — The scoring breakdown shows raw internals: "requirement satisfaction
  20.3 / 45", "adjacent prior art judgement −10 / 0", "labs that returned a result
  judgement 0 / 40", "1 limit(s)", "0 assumption(s)", "Go from 78 · Hold from 55".
- **M-11** `cluttered` — The page is about 3,300 px tall. The left column ends early and leaves a large
  empty area while the right column ("Numerical tests") keeps going (05b).
- **M-12** `confusing-label` — "Explore scenarios … last run with Mock (offline)" leaks the
  internal provider name.
- **L-7** — "Technology readiness Level 3 of 9" isn't explained. Sources show "ID:
  mock-self-watering-planter-for-apartment-herbs-2" and "No link".
- **L-8** — The "Analysed" time changed from 6:12 PM to 6:13 PM between visits with no re-run
  (seen after visiting the report, the workshop and an export; cause not checked).

## 7. Full report (06)

- **H-6** `lost` — Four sections are dead ends: "Executive brief / Competitive intelligence /
  Scenario analysis / Hiring plan & burn — Generate a build roadmap to see …", with no
  button to do that here. "Hiring plan & burn" makes no sense for a planter.
- **M-13** `confusing-label` — Three different confidence figures: "Medium confidence"
  (result), "Hold (64%)" / "Confidence 64%" (report), "52% confidence" (next action).
  "Scenario check 52/100" vs "The scenario check raised the buildability score by 3
  points".
- **M-14** `cluttered` — The same next step ("Define the minimum viable prototype (MVP) scope
  for …") appears three times on one screen. "Top risk" appears twice.
- **M-15** `lost` — The report has **no demo-mode banner**, unlike the result page.
- **L-9** — "Engine: Primitive", "Primitive: box", "Choose export folder" (what folder, in a
  browser?), "showing highlights" vs "Show all detail".

## 8. Prototype workshop (07, 07b)

- **H-7** `cluttered` / `too-much-text` — The page is about 8,700 px tall with around 20 equally weighted
  buttons at the top (Check feasibility, Redo with AI, Try a simulation, Create build plan,
  Open report, Export PDF, Executive PDF, Executive reel bundle, Prototype pack, Business
  pack, Build roadmap, Export pitch / compliance / RFQ pack, Export BOM CSV / JSON, …). No
  clear "next thing to do".
- **H-8** `confusing-label` — Jargon throughout: "OpenSCAD OpenSCAD version 2021.01"
  (duplicated word), "Trellis mesh / Trellis disabled", RFQ, BOM, "Executive reel
  bundle", "Assumption lab", "Risk burn-down", "Experiment ledger", "Supplier scout".
- **H-9** `broken` / `confusing-label` — The workshop says "Build roadmap generated.", but
  six panels below still say "Generate a build roadmap to see milestones / budget /
  compliance …". "Readiness: All steps done" sits next to "Workshop progress 80/100".
- **M-16** `confusing-label` — "Advanced provider settings" sits inside a single idea's
  page but is global, and **contradicts the sidebar**. It shows "LLM provider:
  Meridian local proxy", while the app is in Demo mode, and the run panel says "API settings:
  Mock · Offline mock agents enabled". The provider names differ from setup and settings
  ("Codex OAuth" = "Sign in with ChatGPT", "Meridian local proxy" = "Sign in with Claude").
- **M-17** `confusing-label` — The empty state "No concept images yet…" is styled as a red
  error box.
- **L-10** — "Score 75/100. Scenario check 52/100." appears three times. Dates switch
  between "Dec 16, 2026, 6:12 PM" and "12/16/2026, 6:12:51 PM".

## 9. Export — JSON and PDF (08, 08b)

- **H-10** `lost` — **Export JSON is very hard to find**: Workshop → scroll about 8,000 px →
  Run history → "View logs" → Export JSON. The result and report pages have no JSON
  export.
- **H-11** `broken` — The **JSON export contains only the run log** (`id, projectId, status,
  startedAt, endedAt, logs, stages`). There's no verdict, scores, risks or report. It's named
  `run-<uuid>.json`, and no confirmation appears in the UI.
- **H-12** `broken` — The **main "Export PDF" button on the result page fails in the browser**
  with "PDF export needs the desktop app. In the browser version, open the full report and print it
  instead." (08b). The button is offered anyway. **Report → Export PDF also fails**, with only a
  generic "Unable to export PDF." and no hint about printing instead.
- **M-18** `confusing-label` — The run-logs "Export PDF" *does* download in the browser, but the
  file (`run-<uuid>.pdf`, 2 pages) is a raw technical log: UUIDs, ISO timestamps, stage
  codes ("modelling", "realworld"), "(mock mode)". No verdict or findings, so not something a user
  could share. The toast says "PDF exported as run-<uuid>.pdf" without saying where.
- **L-12a** `broken` — The "Unable to export PDF." error message stays on screen after you
  leave the report and move to another page (e.g. the idea brief), so it looks as if the new
  page failed.
- **L-11** — Report → "Exports" tab: "Export bundles — No bundles exported yet." with a
  "Zip bundle / Folder bundle" choice that only appears after "Show all detail".

(Harness note: Chrome blocked the second download until I used a real mouse event, so
the "nothing happens" I saw at first was my driver, not the app.)

## 10. Settings (09, 09b)

- **H-13** `cluttered` / `too-much-text` — The "AI connection" tab (about 3,500 px) also contains
  Online research, Exploration depth (12 / 36 / 100 candidates, 10–90 min), GPU acceleration
  (Boltz-2, RFdiffusion, PyTorch, "0.04 µM came back as 17 µM"), MMseqs2 / colabfold.com
  protein-sequence consent, Lab packs (ChEMBL, Open Targets, RDKit, AutoDock Vina) and
  "Use a second AI". These aren't AI connection settings, and most are expert-only.
- **M-19** `confusing-label` — Provider names and order differ from setup: "Sign in with
  Claude" → "Claude account"; "Another AI server (Most flexible)" → "Local AI on this
  computer (Most private)", which also mentions "OmniRoute".
- **M-20** `confusing-label` — Status disagrees with setup: settings says ChatGPT is "Installed. Not signed in
  yet.", while setup said "Nothing found yet" on the same machine a few minutes earlier.
- **M-21** `confusing-label` — "This build cannot detect a GPU." / "This build cannot probe
  the lab packs." appear in red, with a disabled button. They read like errors and offer no next step.
- **L-12** — "Watch a sample analysis" next to Demo mode "In use" isn't clear about what it does.

## Things that work well (keep)

- The idea brief (03b/03c) is a calm, well-structured screen, and "What you will get" is clear.
- Demo mode is labelled honestly on the result page (amber banner, "Sample …" prefixes).
- The sidebar's AI connection status pill is always visible.
- The first-run disclaimer copy itself is clear and short.

## Top 5 to fix first (suggested)

1. The export path: one obvious export on the result page that works in the browser, and JSON that
   contains the report (H-10, H-11, H-12).
2. Demo-mode entry starting an analysis of an idea the user never chose (H-3).
3. Conflicting numbers and confidences on result / report (H-4, M-13), plus the targets that ignore
   the brief (H-5).
4. Workshop overload and "generate a roadmap" dead ends (H-7, H-9, H-6).
5. Settings: split expert lab / GPU options out of "AI connection" and unify provider
   names across setup, settings and workshop (H-13, M-16, M-19).
