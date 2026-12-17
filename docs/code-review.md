# Code review: an honest list of weaknesses

A reviewer's pass over the whole repository at commit `aa4d235`, written for
the people who work on Forge rather than for anyone being sold it. It lists
what is wrong, weak, unproven or unverifiable. It deliberately does not list
what is good, so it reads worse than the project is; the balance is in the
README, not here.

Everything below was read in the source. Where a claim is about behaviour that
was not executed during this review, it says so.

Scope: 52,182 lines of TypeScript, TSX, Python and shell across
`apps/desktop-main`, `apps/desktop-renderer`, `apps/web`, `packages/*`,
`tools/*` and `scripts/*`; 30 test files, all in `apps/desktop-main`.

---

## 1. Documentation that contradicts the code

**1.1 The pipeline has eleven stages; the documents say eight.**
`apps/desktop-main/src/pipeline.ts:179-191` lists `parse`, `evidence`,
`technical`, `novelty`, `modelling`, `realworld`, `scoring`, `review`,
`prototype`, `cad`, `simulation`. `docs/architecture.md:51` said "eight
stages" and its table omitted `modelling`, `realworld` and `review` — the
three stages that do the actual measurement, and the ones that most
distinguish this product. Fixed in this commit. The same wrong number is still
live on the public site at `site/index.html:243` ("Eight stages run in
order"), which is the first technical claim a visitor reads.

**1.2 The architecture document describes a module that does not exist.**
`docs/architecture.md` listed `apps/desktop-main/src/licensing/` as "Offline
licence verification and free-tier rules", and the runtime diagram carried a
`LIC[Offline licence check]` node. There is no `licensing` directory. The
product is free and unlimited, so the document was describing a removed
paywall. Fixed in this commit.

**1.3 The stage table was wrong even for the stages it listed.** It numbered
`scoring` as 5 and `cad` as 7; they are 7 and 10. Anyone using the document to
navigate a run log would have mismatched every entry.

**1.4 No document describes the autonomous explorer at all.** It is the most
expensive thing the app does (up to 100 candidate runs, each potentially a
five-minute docking job) and the most novel, and it appears in
`docs/architecture.md` nowhere. A new contributor reading the docs would not
learn it exists.

---

## 2. Module size and structure

**2.1 `ProjectDetails.tsx` is 6,409 lines with 86 `useState` calls.**
`apps/desktop-renderer/src/features/projects/ProjectDetails.tsx` is the single
worst maintainability problem in the repository. No single person can hold 86
pieces of component state in mind; every change to it is a guess about what
else re-renders. It has no tests.

**2.2 `ipc.ts` is 4,894 lines and registers 78 handlers.**
`apps/desktop-main/src/ipc.ts` is the main process's entire API surface in one
file: projects, settings, exports, media, GPU runtime provisioning, model
listing, research browser control. The security boundary of the application is
therefore a file nobody reviews in full.

**2.3 Four more renderer files over 1,400 lines.** `ReportViewer.tsx` (2,764),
`AnalysisProgress.tsx` (1,818), `Settings.tsx` (1,505), `ProjectResult.tsx`
(1,456). Together with `ProjectDetails.tsx` that is 13,952 lines — 82% of the
renderer — in five files.

**2.4 `packages/*` are nearly empty.** `packages/agents`, `packages/shared`
and `packages/integrations` exist as workspaces with 5, 3 and 4 files. The
monorepo structure implies shared code that has not been extracted; almost
everything lives in `apps/desktop-main`.

**2.5 The secondary-domain fan-out duplicates the primary blocks.**
`apps/desktop-main/src/labs/agent.ts:612-674` (`runSecondary`) re-implements
the business, engineering and physics blocks that already exist at lines
380-439, 482-543 and 319-348, with slightly different behaviour — the
secondary paths swallow errors silently, the primary paths record them in
`results.skipped`. Two copies that have already drifted.

---

## 3. The analysis pipeline

**3.1 A stage failure is detected by matching English prose.**
`pipeline.ts:266-275` decides whether a stage failed by running regular
expressions over the message a stage returned:
`/patent api not configured|skipping evidence/i` and
`/\b(?:analysis|assessment|scorecard|prototype plan) (?:failed|skipped)\b|simulation fallback used/i`.
The stage functions return structured results; they should return a status
field. As written, rewording a log message in `analysis-agents.ts` can silently
convert a failure into a success, and a message that happens to contain
"analysis failed" in another sense fails a stage that worked.

**3.2 Two scoring systems are computed and only one is used.**
`pipeline.ts:921-942` computes `measured` and then `computedScore`
(buildability, originality, confidence from `scoring.ts`), puts them in the
report, and the verdict ignores them entirely — `buildDecision` takes
`scorecard` and `diagnosis`. The code comment at `pipeline.ts:906-920` admits
this and explains it as deliberate caution. The result is that the report shows
a reader two different sets of numbers for the same idea, computed by different
methods, without saying which one produced the verdict.

**3.3 The verdict path is three overlapping policies.** `buildDecision`
(`pipeline.ts:711-856`) resolves a verdict through: the simulation diagnosis
kind (`mechanism_fails` / `over_constrained` / reachable), then the mean
per-requirement pass rate against `GO_MEAN_REQUIREMENT_PCT = 85`
(`pipeline.ts:695`), then — if there is no diagnosis at all — the old score
bands at 78 and 55 (`pipeline.ts:825-836`). The comments document two
successive rounds of fixing the previous policy. The old bands are still
reachable and still carry the defect the comments describe: with `noveltyRisk`
at 0 the weighted score cannot exceed 75, so an unoriginal but perfectly
buildable idea with no numerical model can never reach Go.

**3.4 The Go threshold is a judgement presented with statistics.** The comment
at `pipeline.ts:667-694` is unusually honest — it gives the measured spread
(sd 8.8 on the mean per-target rate across five runs of one unchanged idea) and
says plainly that 85 is a judgement. But 85 is still a constant nobody has
tuned against outcomes, and sd 8.8 means the same idea can land either side of
it. The comment itself says the honest fix is to stop regenerating the model
for an unchanged idea; that fix has not been made.

**3.5 Monte-Carlo inputs are sampled independently.**
`quant-sim.ts:424-432` draws every input from its own triangular distribution
with no correlation structure. Real uncertain quantities covary — a cheap
component is usually also the less efficient one. Independent sampling
understates the tails, so pass rates are optimistic in exactly the cases that
matter. Nothing in the report tells the reader this.

**3.6 The default seed is fixed.** `quant-sim.ts:412` defaults to seed
`20_240_601`. Two runs of the same model give identical results, which hides
sampling noise from anyone sanity-checking a run by repeating it.

**3.7 `parseDimensions` reads the first three numbers it finds.**
`pipeline.ts:511-550` scrapes `\d+(mm|cm|m)` out of the summary and
constraints and assigns them to width, height and depth in order of
appearance, clamped to 20–500 mm. "A 2 m bridge deck spanning a 300 mm gap"
becomes a 500×300×400 box. This feeds the CAD stage's fallback model.

**3.8 A failed report-bundle export is logged as `completed`.**
`pipeline.ts:1016-1021` appends a log entry with status `"completed"` whose
message is "Report bundle export failed: …". Any consumer filtering the log by
status sees a success.

---

## 4. The autonomous explorer

**4.1 Every scoring constant is invented.** `labs/explorer.ts:105-210` and
`594-628` award points on hand-chosen thresholds: docking ≤ −9 kcal/mol gives
+30, QED ≥ 0.67 gives +15, LTV/CAC ≥ 3 gives +30, safety factor ≥ 2 gives +30,
and every domain starts at a base of 40 or 50. None of these are calibrated
against any outcome. The scores are presented to the model (and through
`describeLabResults` to the report) as "scored X/100 with real tools", which
reads as a measurement. The measurements underneath are real; the number on
top is a hand-written rubric.

**4.2 Scores across domains are not comparable but look it.** A physics
candidate at 70 and a business candidate at 70 come from different rubrics
with different bases. Nothing in the data model marks them as incommensurable.

**4.3 Unscored domains tie at 50.** `explorer.ts:642` returns a flat 50 for any
domain without a rubric. The comment at 586-593 records that this exact
problem produced a twelve-way tie for chemistry and was then fixed for
chemistry only — `software`, `general` and any future domain still tie.
`describeLabResults` has mitigation for a total tie
(`agent.ts:824-826`), which is honest, but the fix is in the renderer-facing
prose rather than in the scoring.

**4.4 Candidates run strictly sequentially.** `explorer.ts:745-776` is a plain
`for` loop with `await` inside. In deep mode — 4 rounds × 25 candidates
(`analysis-agents.ts:1458-1462`) — that is 100 sequential lab runs, each
allowed up to 300 s by `lab-runner.ts:117`, and Boltz-2 up to 1,800 s
(`lab-runner.ts:970`). The worst case is hours. There is no concurrency, no
overall budget, and no stage-level timeout above the per-call one.

**4.5 Cancellation is checked only between candidates.** The abort signal is
passed down to `runPython`, but the loop's own check is
`if (inputs.signal?.aborted) break;` after a candidate finishes
(`explorer.ts:775`). Whether a half-hour Boltz-2 call actually dies on abort
depends on the spawn handling in `lab-runner.ts`; it was not exercised in this
review.

**4.6 Round 2+ prompts only the winners, with no diversity term.**
`explorer.ts:721` feeds the top `keepTopPerRound` candidates back and asks for
"REFINED variants … changing one thing per variant". With a rubric this coarse
and no novelty pressure, later rounds converge on whatever the rubric already
likes. This is hill-climbing on an uncalibrated score.

**4.7 `novel` is the model's own word.** `isInvented` (`explorer.ts:215`)
trusts a boolean the model set about itself. The guard it drives is important —
it stops an invented analogue inheriting its parent's ChEMBL and FAERS records
(`explorer.ts:283`, `337`) — but a model that omits or mis-sets the flag
defeats it silently. Nothing cross-checks the SMILES against a structure
database to see whether the compound is in fact known.

**4.8 Explorer output is injected into the judging prompt as instructions.**
`agent.ts:834-836` appends a paragraph telling the scoring model how to weigh
the candidates ("judge the BEST candidate here … Do not mark the idea down
for…"). That text is assembled from explorer results and placed in the same
channel as untrusted search snippets. It is the app instructing itself, but it
sits inside a string that elsewhere carries third-party content.

---

## 5. Real lab tools and the Python boundary

**5.1 Capability detection decides silently.** `probeLabs` gates every lab;
when a toolkit is missing the run continues and records a line in
`results.skipped`. A report produced on a machine without RDKit and a report
produced with it look structurally the same, and the difference is a note
rather than a flag on the verdict. `labResults.ran` records which labs fired,
and `measured.labsRan` counts them (`pipeline.ts:932-934`), but the count never
reaches the verdict.

**5.2 The model picks its own test.** For every domain the model supplies both
the thing to test and the test — the netlist, the formula and its substitutions,
the beam dimensions, the market ranges. The tools then evaluate that input
exactly. This is the design, and `physics_check.py` and `math_check.py` are
properly hardened against it as code (AST walking, no `eval`, fixed
vocabulary), but it means "we tested it with real tools" guarantees arithmetic
and not relevance. A favourable formula gives a favourable, genuinely computed
answer.

**5.3 `requirements` are grounded by quoting; `inputs` are not.** The modelling
prompt (`analysis-agents.ts:1126`) requires each requirement to quote the words
from the idea that state the target, and `unquotedRequirements`
(`analysis-agents.ts:113`) enforces it. The input *ranges* — which decide every
pass rate — need only a free-text `basis` that may be the word "estimate".
The grounding effort stops at the half of the model that is easier to check.

**5.4 The receptor set is five bundled proteins.** Anything outside it falls
back to an AlphaFold-predicted structure downloaded at run time
(`explorer.ts:256-274`). Docking into a predicted apo structure is materially
weaker evidence than docking into a crystal structure, and the candidate's
score does not distinguish the two: `scoreDrug` reads
`bestAffinityKcalPerMol` without looking at `receptorSource`.

**5.5 Boltz-2 numbers are handled carefully and still shipped.** The code
around `explorer.ts:844-901` is the most epistemically careful in the
repository — it refuses to call the output a potency, records
`boltz2NotCalibrated`, and reports agreement on ordering rather than a
threshold, citing measured values that would have misclassified two marketed
drugs. The weakness is upstream of that care: a number this uncalibrated
reaches a user-facing report at all, where "Boltz-2 ranked this first" will be
read as validation.

**5.6 Lab timeouts are per-call constants.** 60 s default in `runOneShot`
(`lab-runner.ts:642`), 300 s for docking, 90 s for ngspice, 1,800 s for
Boltz-2. None are configurable, none adapt to the machine, and the user sees
"The lab ran out of time after 300s" with no way to raise it.

---

## 6. Error handling

**6.1 Ten empty catch blocks.** `catch {}` appears 10 times in
`apps/desktop-main/src`, concentrated in `labs/agent.ts` (5) and
`labs/explorer.ts` (4) — exactly the files whose output drives the verdict. In
`runSecondary` (`agent.ts:627`, `642`, `653`, `660`, `671`) a failed secondary
lab leaves no trace at all: not in `results.skipped`, not in the log, not in
the report. The reader cannot distinguish "the business check said nothing"
from "the business check crashed".

**6.2 Failure is routinely expressed as a message string.** Most stage helpers
return `{ message: "X failed: …" }` rather than throwing or returning a status,
which is what forces the prose-matching in 3.1.

**6.3 The research-browser ask/skip path is unit-tested but unobserved.**
`research-challenge.ts` and its test cover the waiting and skipping policy; the
behaviour it exists for — the window coming forward against a real block — has
not been seen in a real run.

---

## 7. Types

**7.1 `any` appears 150+ times in application code**, led by
`ProjectResult.tsx` (27), `labs/agent.ts` (25) and `Settings.tsx` (22). In
`agent.ts` it is systemic: `data`, `secondaryData` and every per-domain
payload are `Record<string, any>`, so the schema the prompt promises is
enforced nowhere in the type system. The comment at `agent.ts:585-587` records
a real incident where `(found as any).x` reads silently became null when the
lab's field names changed — one call site was typed in response; the rest were
not.

**7.2 `global.d.ts` is 1,132 lines of hand-maintained bridge types.**
`apps/desktop-renderer/src/global.d.ts` duplicates by hand the shape of
everything `preload.cts` exposes. Nothing checks the two against each other, so
they drift silently.

**7.3 `strict` is not verified here.** The typecheck passes, but several
`as any` casts in `agent.ts` and `explorer.ts` exist specifically to get past
it, which is the same thing as not having it in those paths.

---

## 8. Testing

**8.1 Zero renderer tests.** All 30 test files are in
`apps/desktop-main/src/__tests__`. The 16,924 lines of React — every form,
every report view, every piece of state in that 6,409-line component — have no
automated coverage of any kind.

**8.2 Zero tests for `ipc.ts`.** The 78-handler security boundary is untested.

**8.3 No end-to-end test.** Nothing exercises a full pipeline run, in any mode,
including demo mode where it would need no network and no API key. Demo mode
makes a deterministic full-run test easy and it has not been written.

**8.4 The real labs are tested against fixtures, not the tools.**
`docking-accuracy.test.ts`, `physics-check.test.ts`, `math-conjecture.test.ts`
and the rest test the TypeScript wrappers and parsers. Whether RDKit, Vina or
ngspice are present and behave is a runtime probe, not a test. CI
(`.github/workflows/ci.yml`) installs no Python at all, so no lab code runs in
CI, including the Python in `tools/lab-runner/`.

**8.5 No Python tests.** `tools/lab-runner/` is 3,000+ lines of Python —
including `physics_check.py` and `math_check.py`, the two files explicitly
hardened against untrusted input — with no test files of its own. The security
properties are tested from the TypeScript side in `untrusted-input.test.ts`,
which is better than nothing but tests the wrapper's inputs rather than the
parser's behaviour directly.

**8.6 No linter.** `package.json:43` defines `"lint": "npm run typecheck"`.
There is no ESLint config in the repository. Unused variables, floating
promises, `no-await-in-loop`, exhaustive-deps on hooks — none of it is checked,
which is part of how 4.4 and 7.1 arrived.

**8.7 CI runs on Ubuntu only.** Typecheck, test and build run on
`ubuntu-latest`. The Windows and macOS paths — including the new window-frame
code, `safeStorage` behaviour, and the native module rebuild — are exercised
only at release time.

---

## 9. Cost, performance and resource use

**9.1 A deep run's cost is unbounded and unshown.** Eleven stages, each making
at least one model call; the explorer adds `rounds` more proposal calls and up
to 100 lab runs. Nothing estimates or caps spend, and the user is never told
what a run will cost on their own API key before it starts.

**9.2 Nothing is parallel.** Stages are sequential by design, but so are the
independent per-candidate lab runs (4.4) and the per-compound database lookups
in `agent.ts:192-298`, which are plain awaits in a loop against five different
public APIs.

**9.3 No rate limiting or backoff against public APIs.** PubChem, ChEMBL,
openFDA, ClinicalTrials.gov, Open Targets, UniProt, CrossRef, arXiv, EuropePMC,
SEC EDGAR, GitHub and the World Bank are all called directly. A deep run on a
drug idea can issue several hundred requests to these services with no delay
between them and no retry policy. GitHub and SEC EDGAR in particular will rate-
limit, and the code treats that as "the lookup found nothing".

**9.4 `better-sqlite3` is synchronous on the main process.** Every database
call blocks the Electron main process. At current data sizes this is invisible;
with a few hundred reports and their media rows it will not be.

---

## 10. Security

The security posture is genuinely better than typical for an Electron app —
context isolation, sandbox, no node integration, a narrow preload, custom
protocols with path containment, fuses in the packaged build, AST-walking
instead of `eval` in the Python that evaluates model output. The weaknesses
that remain:

**10.1 Secrets fall back to plaintext.** Where `safeStorage` is unavailable
(common on Linux without a keyring), provider API keys are written to an
owner-only file unencrypted. This is documented in `docs/architecture.md` and
is the right trade-off to have made, but it is a plaintext API key on disk and
the Settings UI does not say so at the moment the key is entered.

**10.2 The web adapter is one flag from being exposed.** `apps/web` binds to
`127.0.0.1` by default but reads `HOST` from the environment
(`apps/web/src/server.ts:24`). Its defences — origin check, CSRF header,
launch key, session cookie — are real but were designed for a loopback threat
model. `HOST=0.0.0.0` is a single environment variable away and nothing refuses
to start.

**10.3 The launch key is reusable for the life of the process.** Documented
previously; still true.

**10.4 Untrusted content and instructions share one channel.** Search results,
page text and explorer output all arrive in the same prompt string, separated
only by `UNTRUSTED_SOURCES_NOTE` and some wording. That is the state of the art
for this problem and it is not a defence; a sufficiently well-crafted page can
still change what the model writes about an idea.

**10.5 No dependency scanning.** No `npm audit` step, no Dependabot config in
`.github/`.

---

## 11. Product honesty

**11.1 "Real-world simulations" is doing heavy lifting as a phrase.** What the
app runs is real: RDKit, Vina, an MNA circuit solver, SymPy, closed-form beam
and buckling formulas, real public databases. What it simulates is a model the
AI wrote minutes earlier. Both halves are stated somewhere in the interface;
the name of the stage states only the first.

**11.2 The report shows invented molecules next to measured drugs.** The
`novel` flag and the prose around it (`agent.ts:830`, `835`) handle this
carefully. It still asks a non-expert reader to hold a distinction that the
layout does not make for them.

**11.3 A skipped stage and a passed stage look similar in the log.** Both are
terminal statuses with a message; the verdict does not weight a run where four
labs were unavailable differently from one where they all ran.

---

## 12. Priorities

If only five things are fixed, these:

1. **Replace prose-matching stage status with a status field**
   (`pipeline.ts:266-275`). It is the one defect that can silently turn a
   failed analysis into a published verdict.
2. **Stop the silent `catch {}` in the lab paths** (`agent.ts`, `explorer.ts`).
   A reader cannot currently tell a null result from a crash.
3. **Write one end-to-end test through demo mode.** No network, no key,
   deterministic, and it would cover eleven stages that nothing covers now.
4. **Add a linter and a `no-floating-promises` rule.** Most of section 7 and
   part of section 9 are the absence of this.
5. **Decide between the two scoring systems** (`pipeline.ts:921-942`). Showing
   a user two numbers and using one is worse than showing either alone.

Then: break up `ProjectDetails.tsx` and `ipc.ts`; calibrate or demote the
explorer's rubric; put Python in CI.

**Milestone 9 status:** Margin sweeps (`apps/desktop-main/src/labs/margin.ts`,
Milestone 8) and the combined-condition stress mix (`apps/desktop-main/src/labs/stress-mix.ts`,
Milestone 9: worst-case corner per measured subsystem judged by its own lab,
seeded reproducible sample with Wilson 95% interval labelled `"share of sampled
combinations within these ranges"` and explicitly not a real-world failure rate,
`stressMix` persistence, and app/export display) are implemented.

**Milestone 10 status:** Hardening (`apps/desktop-main/src/labs/harden.ts`,
Milestone 10: triggered when a measured subsystem's worst-case corner breaks with
`corner.held` false and a real lab, testing one lever at a time with a paired
seed over the same ranges, keeping changes only on a corner flip or
non-overlapping Wilson 95% intervals, persisting as `hardening`, and displaying
in the app and exports as computational predictions rather than tested builds
with no re-measured ranges or real-world failure rate) is implemented.

Two things the keep rule has to get right, both of which cost a test to find.
`StressMixCorner.held` means "no worse than the design as proposed", not
"passes": on a design whose nominal verdict already fails, an untouched corner
comes back `held: true` with the same failing verdict. And a lab that draws no
line reports the verdict `"unknown"`, which ranks in the middle and so also
reads as held. A flip therefore requires the corner to hold, the verdict not to
be `"unknown"`, and the lab to actually say something different from before.
Overlapping Wilson intervals are reported as "not shown to help" and never as
an improvement, because a share measured on a couple of dozen trials moves on
its own.
