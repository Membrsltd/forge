# Engineering notes

Working notes on performance. Each section records what was measured, how,
and on what, so a later change can be compared against it number for number.

## Summary

Branch `lily/team-185407980-1`. The baseline is `05b68a5`; this work is every
commit after it on the branch. Nothing is pushed.

**Method.** Measured on one machine throughout: Intel Core i7-13700K, 24
logical CPUs, 31 GiB, WSL2, Node v22.22.2.

- **Benchmarks:** `npm --workspace apps/desktop-main run bench`. Offline and
  with no LLM: the labs and the model are stubs, and `fetch` and every
  child-process call throw. 3 untimed warm-up runs, then 15 timed runs; the
  figure is the median. Sub-millisecond lab benchmarks use 51 runs, and
  `exploreCandidates` deep uses 7.
- **Test suites:** each suite alone, wall-clock time of the Jest process,
  median of 3, old and new run alternately in one session.

**Hotspots.** "Baseline" and "After" are as recorded in each section.
"Final run" is the bench run made for this summary, at load average 2.0.

| Hotspot | Baseline | Change made | After | Final run | Status |
|---|---|---|---|---|---|
| Explorer seed selection, `selectDiverseSeeds` 1000 keep 8 | 152.63 ms | Each candidate's distance inputs computed once per call; each candidate's distance to the nearest seed updated incrementally, O(n·keep²) → O(n·keep), identical picks | 20.11 ms | 17.70 ms | **Deferred, not signed off** (see below) |
| Explorer seed selection, 200 keep 8 | 30.91 ms | (same) | 3.63 ms | 3.52 ms | (same) |
| `runAutonomousExplorer`, 200 candidates | 13.35 ms | (same) | 7.59 ms | 6.36 ms | (same) |
| `runAutonomousExplorer`, 50 candidates | 3.50 ms | (same) | 1.91 ms | 1.77 ms | (same) |
| Demo-mode pipeline, `runAnalysisPipeline` (warm process) | 32.80 ms | The fixed sample model is simulated once per process, and each caller gets a deep copy | 0.16 ms | 0.24 ms | Done. The first run in a process is unchanged, at about 41 ms. |
| `untrusted-input.test.ts` | 15.77 s | One Python parses every formula, instead of one Python per formula (21 → 2 processes) | 2.18 s | — | Done |
| `renderer-contract.test.ts` | 8.20 s | Parsed source files shared between the drift tests' programs; overrides never shared | 2.47 s | — | Done |

Notes on the table:

- **Pipeline figures.** The pipeline section also records a same-day
  "before" of 46.80 ms, because the machine drifted after the baseline.
- **Test-suite figures** come from one session at load 10.4–19.4. An
  earlier, quieter session gave 12.10 → 1.54 s and 4.97 → 1.47 s. The new
  suite that guards the shared setup, `slow-suite-setup.test.ts`, costs
  5.02 s in the same session. The three suites take 9.67 s, against 23.97 s
  for the two before.
- **Each row has a section below**, with its profile, its tests (written
  red first) and its full before-and-after.

**The explorer item is deferred, not done.** The seed-selection change is in
(`c5e593f`, `8d2a6a1`) and measured above. Its equivalence suite passes, and
both commands the item names pass locally:

- `jest --runInBand src/__tests__/explor`: 95 tests;
- `run bench`.

But the item's owner's check still reports it as failing, and the cause was
not found. Nothing in the repo implements that check. This branch is not
pushed, and neither explorer commit is on `main`, so a check against either
would not see the work. On 2026-12-17 the owner chose to come back to it
later. Not done either: the next explorer cost, `featureDistance`, about 28%
of the engine's self time at the end of this work. Its two throwaway arrays
per call could go, with bit-identical results.

**Also done, with no timing to report:**

- **Error handling.** 14 fixes, test-first, to swallowed errors and fragile
  error paths in the labs, data sources and pipeline.
- **Shared helpers and types.** Duplicated numeric and text helpers moved
  into `labs/util.ts`, with 219 unit tests. The `any` types and
  `as unknown as` casts in `explorer.ts`, `lab-runner.ts` and `pipeline.ts`
  are gone; the parser counts 0 of each.

**Known follow-ups, left alone with reasons in their sections:**

- the repeated `quant-sim` simulations on the LLM path;
- the repeated lab calls in the survival chain, which existing tests define
  by call count;
- `candidateDistance` over all pairs, which nothing calls pairwise any more.

**Tests.**

| | Suites | Tests |
|---|---|---|
| Baseline (`05b68a5`) | 54 | 763 |
| End of this work | 72 | 1205 |

- No test was deleted, skipped or weakened.
- No pinned value in `core-characterization.test.ts` changed after it was
  written (`982b31e`, guards tightened in `681f516`).

## Baseline

Measured on 2026-12-17, on branch `lily/team-185407980-1` at `05b68a5`. The
benchmark harness had just been added and nothing had been refactored yet.

### Environment

| | |
|---|---|
| Node | v22.22.2 (`~/.nvm/versions/node/v22.22.2`) |
| OS | Linux 6.18.58.1-microsoft-standard-WSL2 x64 (WSL2) |
| CPU | 13th Gen Intel Core i7-13700K, 24 logical CPUs |
| Memory | 31 GiB |
| Runner | Jest 29 + ts-jest, `--runInBand` |

### Method

- `npm --workspace apps/desktop-main run bench` runs
  `jest -c jest.bench.config.cjs --runInBand`. That config matches only
  `src/__bench__/**/*.bench.ts`. `jest.config.cjs` is unchanged, so
  `npm test` never runs a benchmark.
- Each benchmark makes **W untimed warm-up runs, then N timed runs**, timed with
  `performance.now()`. The figure reported is the **median** of the N runs,
  with p90, min, max and mean also in the JSON. Defaults: N = 15, W = 3.
  Override them with `BENCH_RUNS` / `BENCH_WARMUP`. Some benchmarks set their
  own counts: the sub-millisecond lab benchmarks use N = 51, and
  `exploreCandidates/deep` uses N = 7, W = 1.
- Each benchmark checks the result of its first timed run: the candidate count
  matches, the job completed, the margins were measured and so on. If the
  workload silently shrinks, the run fails instead of reporting a fast number.
- Everything is offline and deterministic. The labs are stubs that do the same
  arithmetic as the fakes in `src/__tests__`: beam bending, Euler buckling,
  Fourier conduction and unit economics. The language model is a stub that
  reads the requested count and domain from the prompt. All values come from a
  seeded PRNG (mulberry32). The explorer, pipeline and labs bench files
  install a guard that makes `fetch` and every `child_process` spawn/exec
  throw. If any of them is called, the suite fails. `ranking.bench.ts` has no
  guard because it only runs pure functions on in-memory candidates.
- Output: one JSON summary on stdout, with one line per benchmark, and the full
  JSON in `apps/desktop-main/.bench/results.json` (gitignored; override the
  path with `FORGE_BENCH_OUT`).

### Results (median of N, ms)

**Explorer** (`labs/explorer.ts`, `runAutonomousExplorer`, concurrency 3, keepTopPerRound 5)

| Workload | N | median | p90 |
|---|---|---|---|
| 50 candidates: engineering, 2 rounds × 25 | 15 | 3.50 | 3.99 |
| 200 candidates: engineering 5 × 25 plus business secondary 3 × 25 | 15 | 13.35 | 14.72 |
| 54 candidates: drug, 2 × 25 plus 4 crossover (SMILES distance path) | 15 | 3.90 | 4.37 |

The explorer clamps a single domain at 5 rounds × 25 candidates, so the 200 run
adds a secondary domain to reach 200 candidates.

**Ranking and diversity** (synthetic, already-measured candidates)

| Workload | N | median | p90 |
|---|---|---|---|
| `compareCandidates`, sort 200 | 15 | 0.198 | 0.226 |
| `compareCandidates`, sort 1000 | 15 | 1.384 | 1.512 |
| `compareCandidates`, sort 5000 | 15 | 8.902 | 9.524 |
| `candidateDistance`, all 7,750 pairs of 125 | 15 | 43.35 | 44.01 |
| `candidateDistance`, all 19,900 pairs of 200 | 15 | 112.18 | 115.20 |
| `selectDiverseSeeds`, 50 keep 5 | 15 | 2.652 | 2.990 |
| `selectDiverseSeeds`, 125 keep 5 | 15 | 6.886 | 7.043 |
| `selectDiverseSeeds`, 200 keep 8 | 15 | 30.91 | 35.70 |
| `selectDiverseSeeds`, 1000 keep 8 | 15 | 152.63 | 153.56 |

**Pipeline / analysis path** (`pipeline.ts`, `analysis-agents.ts`)

| Workload | N | median | p90 |
|---|---|---|---|
| `runAnalysisPipeline.execute`, demo mode (`useMockAgents`): 10 stages complete, `realworld` is skipped | 15 | 32.80 | 35.59 |
| `exploreCandidates` fast (2 × 6, crossover 2, business secondary) | 15 | 1.377 | 1.664 |
| `exploreCandidates` deep (4 × 25, crossover 3, business secondary) | 7 | 9.50 | 10.27 |

**Lab layer** (`lab-runner.ts`, `variation.ts`, `margin.ts`, `stress-mix.ts`, with stub labs)

| Workload | N | median | p90 |
|---|---|---|---|
| `findLabRunner` + `listTargets` (reads receptor `site.json` from disk) | 51 | 0.040 | 0.042 |
| `runVariations`, engineering: beam, column, conduction, 5 alternative materials | 51 | 0.072 | 0.093 |
| `runVariations`, business: unit economics | 51 | 0.025 | 0.028 |
| `runMargin`, engineering: 3 axes, 21 lab calls | 15 | 0.051 | 0.075 |
| `runStressMix`, engineering, 24 trials | 15 | 0.228 | 0.261 |
| `runStressMix`, engineering, 200 trials (425 lab calls) | 15 | 1.218 | 1.444 |
| `runStressMix`, business, 24 trials | 15 | 0.112 | 0.125 |

Bench wall time: 8.0 s for 4 suites and 22 benchmarks.

### Test suite baseline

`npm test` (Node 22.22.2): **54 suites, 763 tests, all passing, 33.3 s** wall time.

### Profiles of the slowest suites

Each suite was run alone with
`node --cpu-prof ../../node_modules/jest/bin/jest.js --runInBand <file>` and
the profile's self time summarised.

**`untrusted-input.test.ts`**: 9.6 s sampled (15.3 s inside the full run).
- 94.5% of the time (9.07 s) is spent blocked in `spawnSync`. The suite makes
  21 `spawnSync` calls (counted with a preloaded wrapper), about 430 ms each.
  One is the `sympy, scipy` probe; the rest are one `python -c` per checked
  expression, and each of them imports SymPy again. Another 1.6% goes to
  `spawn`, which is Jest's own file crawl. Almost none of the time is spent in
  JavaScript.
- Likely lever: check all the expressions in a single Python process, or keep
  one warm worker for the suite. Either removes about 20 SymPy imports.

**`renderer-contract.test.ts`**: 3.9 s sampled.
- 67% of the time is in the `typescript` package: `scan`, `doJSDocScan`,
  `bind`, `createSymbolTable`, `declareSymbol`. Another 14.5% is GC.
- `createContractProgram()` builds a fresh `ts.createProgram` over the same
  file set at least 9 times: once for the shared context and once for each
  synthetic-drift test. Only one file differs between those programs. Every
  build parses and binds all of the files again from scratch.
- Likely lever: cache the parsed `SourceFile`s for the files that did not
  change in the compiler host, or pass the previous program as `oldProgram`.

### What the baseline says

- With the labs stubbed, the explorer engine is cheap. 200 candidates take
  about 13 ms, so at the current limits (at most 125 per domain) a real run's
  time is the labs and the model, not the engine.
- The pure functions are what grows superlinearly. `candidateDistance` costs
  about 5.6 µs per pair because it re-tokenises the title, the rationale and
  the SMILES trigrams on every call. `selectDiverseSeeds` calls it
  O(candidates × keep²) times without caching, so it takes 153 ms at 1000 keep 8.
  If the explorer's limits are raised, this is where the time will go first.
- The demo pipeline's 33 ms is the floor for an analysis with no AI or labs
  behind it.

## Explorer

`apps/desktop-main/src/labs/explorer.ts`: diversity seeding (`selectDiverseSeeds`).

**Status: deferred, not signed off.** The change below is in and measured,
but the item's owner's check still reports it as failing, for a reason not
found. See "## Summary".
Measured 2026-12-17 on the same machine, Node v22.22.2, and the same harness
and method as the baseline: `npm --workspace apps/desktop-main run bench`,
15 timed runs after 3 warm-ups, median.

### Hotspot

`node --cpu-prof` on the ranking and explorer benchmarks, self time:

| Bench | Function | Share of samples |
|---|---|---|
| ranking | `candidateDistance` | 44.6% |
| ranking | `tokenize` (plus 3.2% in its `[^a-z0-9]+` regex) | 29.3% |
| ranking | `compareCandidates` | 3.0% |
| explorer | `candidateDistance` + `tokenize` | 22% (the largest engine cost; most of the rest is Jest start-up) |

`selectDiverseSeeds` greedily picks `keep` seeds. For every pick it measured
every remaining candidate against every seed picked so far, and each of those
`candidateDistance` calls lower-cased and tokenised both candidates' title and
rationale, rebuilt both SMILES trigram sets and re-normalised every
categorical value. That is O(n · keep²) distance calls, each doing all of the
string work again. Sorting was not a factor: there is one
`sort(compareCandidates)` per round, never inside a loop.

### Change

- Each candidate's distance inputs are computed once per `selectDiverseSeeds`
  call by `distanceFeatures`: the token set, the SMILES trigrams, the
  normalised categorical values, the material key and the finite numeric
  entries in insertion order. `featureDistance` then does the same arithmetic
  as `candidateDistance`: the same parts, in the same order, with the same
  left-to-right sums, numeric entries driven by the first argument and looked
  up on the second.
- Each remaining candidate keeps its distance to the nearest seed picked so
  far. A pick adds one seed, so only the distance to that seed is computed.
  The running minimum applies the same `dist < minDist` comparisons in the
  same seed order as the full recomputation, so every minimum, objective and
  tie-break (`> best + 1e-9`, first in ranked order wins) is bit-identical.
  Distance calls drop from O(n · keep²) to O(n · keep).
- Nothing is cached across calls: the features are rebuilt for each call, so
  a candidate changed between calls is seen as changed.
- `candidateDistance` itself keeps its original body, unchanged. An interim
  version routed it through the feature records too, and an interleaved A/B
  showed that 40–55% slower for one-off pairs, because it built features for
  both sides even where the old code skipped work. So the feature path is used
  only where the same candidates are measured many times.

Equivalence is enforced by `src/__tests__/explorer-seed-equivalence.test.ts`.
It keeps a verbatim copy of the old algorithm and compares against it on
tie-heavy pools of 400, 250 and 200 candidates, with exact duplicates,
reversed key order, padded and cased labels, NaN, Infinity and -0
measurements, unscored leaders and empty text. It checks ranking (same
objects, same order), every ordered pair of distances by `Object.is` on both
the direct and the feature path, and seed selection for keep 1 to 60 across
the diversity weights, including NaN and out-of-range values. To check the
test itself, three deliberate bugs were introduced: the last tied candidate
winning, overwriting the running minimum, and dropping label trimming. Each
one fails it. `core-characterization.test.ts` passes unchanged.

### Before and after (median, ms)

"Before" is the `## Baseline` run; "after" is the same command after the change.

| Benchmark | Before | After | Speed-up |
|---|---|---|---|
| `runAutonomousExplorer`, 50 candidates | 3.50 | 1.91 | 1.8× |
| `runAutonomousExplorer`, 200 candidates | 13.35 | 7.59 | 1.8× |
| `runAutonomousExplorer`, 54 drug candidates + crossover | 3.90 | 2.50 | 1.6× |
| `selectDiverseSeeds`, 50 keep 5 | 2.65 | 0.79 | 3.4× |
| `selectDiverseSeeds`, 125 keep 5 | 6.89 | 1.68 | 4.1× |
| `selectDiverseSeeds`, 200 keep 8 | 30.91 | 3.63 | 8.5× |
| `selectDiverseSeeds`, 1000 keep 8 | 152.63 | 20.11 | 7.6× |
| `candidateDistance`, all pairs of 200 (code unchanged) | 112.18 | 130.40 | — |
| `compareCandidates`, sort 5000 (code unchanged) | 8.90 | 10.76 | — |

The last two rows run byte-identical code, yet read 16–21% slower than at
baseline. The machine is slower today, so day-to-day comparisons understate
the gains. The fairer measure is an interleaved A/B in one session: the old
and new `explorer.ts` swapped in alternately, two rounds each, same harness.

| Benchmark (A/B, median per run) | Old | New |
|---|---|---|
| `runAutonomousExplorer`, 50 | 4.84 / 4.44 | 2.28 / 1.93 |
| `runAutonomousExplorer`, 200 | 20.68 / 19.28 | 9.81 / 12.93 |
| `selectDiverseSeeds`, 200 keep 8 | 56.86 / 35.83 | 3.95 / 4.27 |
| `selectDiverseSeeds`, 1000 keep 8 | 219.70 / 224.39 | 21.17 / 21.89 |

In a second A/B with the run order reversed, the unchanged `compareCandidates`
and `candidateDistance` measured equal or slightly faster on the new file. The
gap on those rows is run-order drift, not a regression.

### Still open

`candidateDistance` over all pairs (130 ms at 200 candidates) is still
quadratic with per-call tokenising, but nothing in the explorer calls it
pairwise; seeding now uses the feature path. At the explorer's current limits
(at most 125 candidates per domain) the engine costs single-digit
milliseconds, and real runs are dominated by the labs and the model.

## Pipeline and lab-runner

Scope: `pipeline.ts`, `analysis-agents.ts`, `labs/lab-runner.ts`,
`labs/variation.ts`, `labs/stress-mix.ts`. Measured 2026-12-17, same machine,
Node v22.22.2, same harness and method as the baseline (15 timed runs after 3
warm-ups, median; the bench's own `runs` overrides where it sets them).

### Hotspot

`node --cpu-prof` over `pipeline.bench.ts` and `labs.bench.ts` (40 timed runs
each). Self time:

| Bench | Where | Share of samples |
|---|---|---|
| pipeline | `quant-sim.ts` (the 20,000-trial loop, `triangular`, `evaluate`, `meets`) | 65.6% |
| pipeline | module loading, `spawn` from Jest's own start-up, GC | ~20% |
| pipeline | `explorer.ts` | 2.5% |
| pipeline | `analysis-agents.ts` | 1.5% |
| labs | module loading and Jest start-up | ~65% |
| labs | `stress-mix.ts` / `variation.ts` / `margin.ts` | 2.6% / 1.0% / 4.1% |

Inclusive time attributed to the five files shows that the whole quant-sim
cost comes from one caller: `modelling` in `analysis-agents.ts`, at 66.8% of
the pipeline bench. With no LLM (demo mode, or no key configured), `modelling`
builds a fixed sample model and simulates it. The model is a constant and
`runSimulation` is seeded, so every pipeline run simulated the same 20,000
trials to the same answer. In the labs bench no target-file function reaches
10% inclusive (`runStressMix` 9.1%, including the margin sweep it runs itself).

### Change

- `analysis-agents.ts`: the sample model is simulated once per process, on
  first use, and each caller receives its own deep copy.
- The copy is a small plain-data copier (`copyPlainData`), not a JSON round
  trip and not `structuredClone`. The result has keys that hold `undefined`
  (`source`) and a `mainDriver` that is the same object as `drivers[0]`. JSON
  would drop the first and split the second. `structuredClone` was tried first
  and the new test rejected it: under Jest it builds its copy with the outer
  realm's `Object.prototype`, which a caller can observe.
- Nothing else changed. The real-LLM path in `modelling`, the stages, the
  labs and their order are untouched.

Tests: `src/__tests__/pipeline-e2e-sample-model.test.ts` (7 tests), written
first.

- Red on the old code: 3 of the 7 tests fail, all on the simulation count.
  "Once per process" gets 4 simulations for 4 calls where 1 was expected, the
  no-key path gets 2 for 2, and the whole-demo-pipeline test, which also
  asserts a single simulation, gets 2 for 2 runs. The other 4 tests (shape,
  equivalence, isolation, missing brief) pass on the old code, as equivalence
  tests should.
- Green after the change.
- It keeps a verbatim copy of the old mock branch as the reference, simulated
  afresh each time.
- Every comparison uses a fingerprint stricter than `toEqual`: key order,
  undefined-valued keys, NaN/-0, prototypes, and which objects are shared.
- It covers the first call and the cached calls, the no-key route, two agent
  instances, deep mutation of one result never reaching the next, a full demo
  pipeline run twice (the cold and the cached run save byte-identical
  reports), and a missing brief never touching the sample.

Six planted mutations, each applied alone to `analysis-agents.ts` and then
reverted with `git checkout`:

| Mutation | Tests failed |
|---|---|
| hand out the cached object itself | 1 of 7 |
| JSON round-trip copy | 3 of 7 |
| shallow spread copy | 1 of 7 |
| `structuredClone` | 3 of 7 |
| deep copy that splits shared objects | 3 of 7 |
| cache a 2,000-trial simulation instead of 20,000 | 4 of 7 |

`core-characterization.test.ts` passes unchanged, including its pinned
demo-pipeline output.

### Before and after (median, ms)

"Before" is the same command run today immediately before the change; the
`## Baseline` figure is shown for reference, as the machine has drifted.

| Benchmark | Baseline | Before | After |
|---|---|---|---|
| `runAnalysisPipeline`, demo mode (warm process) | 32.80 | 46.80 | 0.16 |
| `exploreCandidates`, fast | 1.38 | 1.98 | 1.41 |
| `exploreCandidates`, deep | 9.50 | 7.08 | 6.37 |
| `runVariations`, engineering (code unchanged) | 0.072 | 0.153 | 0.137 |
| `runStressMix`, engineering, 24 trials (code unchanged) | 0.228 | 0.278 | 0.280 |
| `runStressMix`, engineering, 200 trials (code unchanged) | 1.218 | 1.358 | 1.910 |
| `findLabRunner` + `listTargets` (code unchanged) | 0.040 | 0.077 | 0.075 |

The bench's warm-up runs fill the cache, so the "after" pipeline figure is the
steady state of a process that has already run one analysis. A process's
first run still pays for the one simulation. An interleaved A/B with fresh
module registries (15 runs each, median), old and new `analysis-agents.ts`
swapped in alternately:

| | Old (round 1 / 2) | New (round 1 / 2) |
|---|---|---|
| first demo run in a process | 40.80 / 43.47 | 41.55 / 43.72 |
| every later run | 37.30 / 39.96 | 0.17 / 0.17 |

The `exploreCandidates` and lab rows run code this item did not change. Their
movement is run-to-run noise.

### Looked at and not changed

- **Lab calls repeated across the survival chain.** The survival stages send
  the same input to the same lab more than once, because each stage
  re-measures the design as proposed. In production every one of those calls
  is a Python spawn. Measured with the bench's stub labs, and identical on the
  code before and after this item, which changed no lab code:
  - Stages composed by hand (variation → redesign → margin → stress mix
    handed that margin; no redesign path), one design each: 12 of 95 calls
    repeat a previous input for a sound engineering design, 22 of 171 for one
    with a weak beam, 7 of 62 for unit economics.
  - The real chain, through `exploreCandidates` with the bench's stub model
    (primary and secondary domains together): 6 of 108 at "fast" depth, 26
    of 139 at "deep".

  `src/__tests__/stress-mix-lab-call-counts.test.ts` pins all five. It passes
  on the old and new code alike, since neither changes lab calls. Three
  planted mutations fail it:
  - a memo in `runSurvivalChain` gives 102/0 and 113/0 on the real chain;
  - stress mix ignoring the margin it is handed fails all five;
  - variation measuring the beam baseline twice fails the four runs with a
    beam.

  A per-chain memo would remove the repeats, but the existing tests define
  behaviour by lab-call count. For example,
  `analysis-subsystems.test.ts` exhausts the budget "on the 6th beam call,
  inside runRedesign", and `stress-mix.test.ts` aborts after N calls. Fewer
  calls moves those points and changes the outcome, so this is a behaviour
  change by the repo's own contract and needs a decision first.
- **Sequential awaits.**
  - Pipeline stages run in order, with a cancellation check and a status
    emit between each.
  - Variation conditions and stress-mix trials check `signal.aborted` and the
    budget between lab calls.
  - Report images are saved in completion order, under a `Date.now()` file
    name.

  Running any of these concurrently changes log or event order, partial
  results on abort or budget, or media order, so none were parallelised.
- **JSON clone/parse.** None is repeated: `runPython` parses each reply once,
  `parseJsonFromResponse` parses once, and the five files contain no JSON
  clone.
- **lab-runner per call.** Before each spawn, `guessPython` and
  `findLabRunner` run up to about 20 `existsSync` checks. That cost is microseconds
  against a Python start-up, and caching it would stop a newly installed
  Python or runner from being picked up.

### Known follow-up (not done)

Deliberately left alone: `quant-sim.ts` is outside the five files in scope,
and the path below only runs with an LLM configured, so it cannot be
benchmarked offline with the harness used here.

The largest remaining analysis cost is in `quant-sim.ts`, outside this item's
files. With an LLM configured, `modelling` runs the model, then `diagnose`,
then `findLevers`. By the code that is 4 + 4n simulations of 20,000 trials for
n inputs, and half of them are exact repeats:

- `diagnose` and `findLevers` each re-run the baseline that `modelling`
  already ran.
- Both compute the same favourable end of every input, at two simulations per
  input.

For a 4-input model this measured 626 ms against 36 ms for one simulation
(17.4×). Sharing those results inside `quant-sim.ts` would remove about half
of it with identical output.

## Error handling

Two passes. The first (fixes 1–4) audited `labs/lab-runner.ts`,
`labs/explorer.ts`, `labs/variation.ts` and `labs/stress-mix.ts` for fragile
error paths: swallowed errors, unguarded
`JSON.parse`, a throwing lab aborting a whole run, unchecked inputs and
missing abort handling. Each fix was test-first: the test was written and run
red against the unchanged code, then the fix turned it green. Line numbers
are for the code after the fix; "was" gives the line before it. All current
line numbers in this section were re-mapped to the final code of this work
(the commit that adds "## Summary"), after the shared-helpers and slow-suite
changes moved lines in `explorer.ts`, `lab-runner.ts`, `stress-mix.ts` and
`labs/util.ts`. Each re-mapped line was checked to be the same statement.

### Fixed

| # | Fragility | Where | Fix | Tests |
|---|---|---|---|---|
| 1 | Missing abort handling: a signal already aborted before the call never fires `"abort"`, so the lab still started, ran to completion and returned a result for a cancelled run (measured: a real child ran 737 ms and its reply came back). | `lab-runner.ts:262` (`runPython`; was 251) | Reject with the existing `"The lab was stopped."` before spawning. | `labs-error-handling.test.ts`: "rejects with the lab's own stop message and never starts Python"; guard: "still runs normally when the signal is live, and when there is none" |
| 2 | Unhandled `EPIPE`: when Python exits before reading its input, a payload larger than the pipe buffer fails with `EPIPE` on `child.stdin`, which had no `"error"` listener. That is an uncaught exception in the main process; reproduced with a real child (`UNCAUGHT: EPIPE write EPIPE`). | `lab-runner.ts:340` (was 316) | Attach a no-op `"error"` listener to stdin. The `"close"` handler still reports the real outcome: the exit code, or a reply the child wrote before it went. | "listens for stdin errors, so a failed write cannot become an uncaught exception"; "reports the child's own failure instead of crashing the process"; "still returns a reply the child managed to write before the pipe broke" |
| 3 | A throwing lab aborts a whole run: `listTargets` read the receptors folder unguarded, so a folder that exists but cannot be read (a file in its place, no permission) threw out of every caller. The explorer calls it once per run (`explorer.ts:1386`), so the whole exploration ended. | `lab-runner.ts:460` (was 418; 446 before fix 13) | Unreadable folder returns `[]`, the same answer as no runner at all. Fix 13 later added the reason, which this catch had dropped. | "returns no targets rather than throwing (receptors is a file, not a folder)"; guard: "still lists the bundled receptors normally" |
| 4 | A throwing lab aborts a whole run: each subsystem's first lab call (and the circuit's reply parsing) ran unguarded. A lab that *answered* with an error was contained to its subsystem; one that *threw* (timeout, crash, spawn failure) went to the catch at the bottom, and every other subsystem's measurements were discarded with the bare message "Varying the conditions failed". | `variation.ts:469` (`guardSubsystem`), `variation.ts:1014`; catch at 1023 (was 996), first unguarded call was 509 | Each subsystem runs inside `guardSubsystem`: a throw becomes that subsystem's `error` and the others are still measured. Two cases keep the old report exactly: a cancelled run still ends the whole run, and when no subsystem measured anything the report is the one the first throw produced. | `variation-error-handling.test.ts`: "keeps every other subsystem's measurements and names the one that failed"; "gives the same report as a lab that answered with an error, apart from the reason"; "contains a lab that throws synchronously, not only one that rejects"; guards: "is unchanged when nothing else was measured: the old whole-run message, exactly", "is unchanged on cancellation: a lab stopped by the abort still ends the whole run" |

Red before the fixes: 8 of the 12 new tests failed; the four guards passed, as
they should, since they pin behaviour that must not change. Green after: 12
of 12. `core-characterization.test.ts` passes unchanged. Its scripted child
has a `stdin` with only `end()`, which is why fix 2 checks that `on` exists
before calling it.

### Found and left as they are

| Where | What | Why not changed |
|---|---|---|
| `lab-runner.ts:273`–`274` | Abort does not clear the timeout: the timer stays armed and sends a second `SIGKILL` when it fires. | Pinned by `core-characterization.test.ts` (`d.labRunner.abort`: `timersLeftArmed: 1`, two kills). Fixing it means editing a pinned value. |
| `stress-mix.ts:514` (was 533 before fix 10) | A refused sample trial is counted in `notRun`, but the lab's reason is dropped. | Recording it would add a field to the sample, and a sample with `notRun: 3` is pinned field by field. The counts are still honest; when every trial is refused the subsystem's `error` says so, and since fix 10 it also gives the lab's reason. |
| `lab-runner.ts:484` (464 before fix 13) | A receptor whose `site.json` does not parse is skipped silently. | Deliberate and commented: it would fail at docking time anyway. Fix 3 covers the folder itself. |
| `lab-runner.ts:413` | The managed-runtime probe's failure is swallowed. | Deliberate and commented: a broken GPU runtime must not fail the main probe. |
| `explorer.ts:442` | `raceAbort` swallows the lab's rejection after an abort has won the race. | Deliberate: it only stops an unhandled rejection for a result nobody is waiting for. |
| `labs/util.ts:89` (was `explorer.ts:201`) | `JSON.parse` of the model's reply, in `extractJsonObject`, which the explorer imports as `parseJsonLoose`. | Both callers (`explorer.ts:1514`, `:1668`) are inside `try` and log the failure for that round. |

Unchecked inputs: none found with a realistic failure, but this was not
tested input by input, so it is not a claim that none exist. Unguarded
`JSON.parse`: none. `runPython` already guards its own parse, and the
core-characterization tests pin the broken-JSON and no-JSON replies.

### Second pass: bare catches and swallowed errors in the remaining files

The second pass covered `labs/gpu-runtime.ts`, `labs/agent.ts`,
`labs/biomed.ts`, `labs/external-data.ts`, `labs/stress-mix.ts` and
`pipeline.ts`. Every `catch` in them was listed and read:

```
$ grep -nE "catch\s*(\(|\{)|\.catch\(" labs/gpu-runtime.ts labs/agent.ts labs/biomed.ts labs/external-data.ts labs/stress-mix.ts pipeline.ts
```

That gave 7 in gpu-runtime, 24 in agent (1 bare and 23 `catch (error)`), 1 each
in biomed and external-data, 3 in stress-mix and 4 in pipeline. There were no
`.catch(` calls. Line numbers below are before the fix ("was") and for the
code as it stands after fixes 12 and 13 (the review follow-up below), which
moved some lines in `agent.ts`, `external-data.ts` and `lab-runner.ts`.

Each fix had the same constraint: a swallowed error that hid a failure now
carries a typed reason through a shape the code already had, and **no value
returned for an input that succeeds changes**. Concretely, the fetchers
still return null or `[]` exactly when they did before. `readRuntimeState`
still returns null for every bad state file, and stress-mix keeps its existing
sentence word for word. The pipeline stage and the job still complete.

#### Fixed

| # | Swallowed error | Where (was → now) | Fix | Tests |
|---|---|---|---|---|
| 5 | **biomed.ts.** `safe()` was a bare `catch {}` returning the "no data" value, and `if (!response.ok) return null`. A network failure, an HTTP error and a non-JSON reply all looked exactly like "this compound has no ChEMBL record". | `biomed.ts:24` (`safe`) → removed. Every request now goes through `guardedRequest` (`labs/source-failure.ts:46`); non-2xx replies at `biomed.ts:58, 73, 132, 200, 219` | A new `SourceFailure` type, `{ source, kind: "network" \| "http" \| "parse", status?, message }`. Every fetcher takes an optional `onFailure`. A non-2xx reply throws `HttpStatusError` inside the guard, whose fallback is the same value the old `return null` / `return []` gave. A request stopped by its own signal is not reported. | `biomed-error-handling.test.ts` (14): network, HTTP and parse failures for ChEMBL, ClinicalTrials.gov and Open Targets; "keeps the compound when only the activity request fails, and says why it has no activities"; guards: success returns the same record, a stopped request, no usable term, a search with no hits |
| 6 | **external-data.ts.** Same `safe()` and `!response.ok` pattern across UniProt, openFDA (label and adverse events), CrossRef, arXiv, World Bank, SEC EDGAR, GitHub and Europe PMC. Also, a failed openFDA total-count request silently became `totalReports: 0`. | `external-data.ts:18` (`safe`) → removed; non-2xx at `:45, 124, 152, 201, 230, 284, 339, 389, 427`; total count at `:159`–`160` (`:131` before fix 12 added the openFDA no-match check) | Same as 5. The total-count failure is reported, not thrown, so the reaction counts are kept and the total stays 0 as before. | `external-data-error-handling.test.ts` (25): network, HTTP and parse failures for each of the 7 fetchers (`describe.each`); "reports a failed openFDA total-count request and keeps the count at 0, as before"; "keeps an openFDA label when only the adverse-event request fails, and says which one failed"; guards: a World Bank code that is never sent, a UniProt success |
| 7 | **agent.ts, data sources.** Every database call sat in a `try` that wrote the reason to `labResults.skipped`, but those catches could never fire, because of 5 and 6. A ChEMBL outage left no trace. World Bank, SEC EDGAR, GitHub and Europe PMC were not wrapped at all. | 12 fetcher calls, `agent.ts:368`–`810`; `sourceFailed` at `:321` | Each call passes `onFailure: sourceFailed`. That writes `describeSourceFailure(...)` into `skipped`, the field the report already reads, once per distinct reason. | `agent-error-handling.test.ts`: "records each failed source in skipped with the reason"; "records sources the agent calls outside any try block"; "records the same failure once, not once per request"; guard: "adds nothing to skipped" |
| 8 | **agent.ts, the domain router.** A reply with no JSON, or a router call that threw (rate limit, network), fell through a bare `catch {}` into "general" mode. Every domain lab was then skipped with nothing said. | `agent.ts:275` → `:288`; recorded at `:308` (`:297` before fix 13 added one line above it) | The message is kept, and `skipped` gets "Domain routing failed (…), so only the general checks ran." A run stopped by its signal is not recorded as a routing failure. | "records a reply with no JSON in it"; "records a router call that failed outright" |
| 9 | **gpu-runtime.ts.** `readRuntimeState` was one bare `catch { return null }`. "Never installed", "state file unreadable", "state file corrupt" and "interpreter deleted since" were all the same null, so Settings showed an installed runtime as absent. | `gpu-runtime.ts:222` → `:230`–`259` | A new type, `RuntimeStateProblem { kind: "unreadable" \| "corrupt" \| "stale", path, message }`, passed through an optional `onProblem`. A missing file (ENOENT) is not a problem. Callers: `ipc.ts` `gpu:detect` adds `stateProblem` to its reply only when there is one; `main.ts` logs it at startup. Both now go through `labs/gpu-runtime-status.ts` (fix 14). The renderer does not show it yet. | `gpu-runtime-error-handling.test.ts` (8): not JSON, no interpreter path, JSON `null`, deleted interpreter, unreadable (EISDIR); guards: no file, a good file, no options |
| 10 | **stress-mix.ts, the trial loop.** A refused trial was counted in `notRun` and its error dropped, so "The lab refused all N sampled combinations" never said why. | `stress-mix.ts:533` → catch at `:514`, first refusal kept at `:516`; message at `:534` | The first refusal's message (cut to 140 characters, as the corner's is) is kept. Only the all-refused `error` carries it: " The lab said: …." is appended, and the existing sentence is unchanged. | `stress-mix-error-handling.test.ts`: "says why the lab refused, in the record and in the text"; "gives the first refusal's message when the messages differ"; "cuts a very long lab message to the same 140 characters the corner uses"; guard: "is reported exactly as before: counts only, no reason field" |
| 11 | **pipeline.ts, report images.** Each concept render sat in a bare `catch {}`. The job log, which the user and the export read, showed a clean run with no images and no reason. | `pipeline.ts:536` | Each failed image adds one `warning` entry to the job log: `Report image "<label>" was not generated: <reason>`. The stage and the job still complete. A cancelled run stops the loop without a warning, and the next cancellation check reports it as cancelled, as before. | `pipeline-image-error-handling.test.ts`: "logs one warning per failed image, with its label and reason, and still completes"; "logs only the images that failed"; guards: "logs nothing extra when every image is generated", "does not log a cancelled render as a failed image" |

**Red and green.** All 61 new tests were run against the unchanged code
(commit `946476f`, copied out with `git archive`).

- **Red:** 46 failed and 15 passed. The 15 that passed are the guards, which
  pin behaviour that must not change.
- **Every red was an assertion failure** (`toEqual`, `toHaveLength`, `toBe`,
  `toContain`), with no compile errors. The tests pass options as a
  variable, or `as never`, so that they compile against the old signatures.
- **Green:** 61 of 61 on the fixed code.
- **core-characterization** passes, and `git diff` shows no change to it.

#### Review follow-up (fixes 12 and 13)

A review of the second pass found two gaps.

| # | Gap | Where | Fix | Tests |
|---|---|---|---|---|
| 12 | **A regression from fix 6.** openFDA answers a search with no matches with HTTP 404 `{"error":{"code":"NOT_FOUND","message":"No matches found!"}}`, its documented empty result, which any uncommon compound gets. Fix 6 made every non-2xx a reported failure. A successful drug run therefore gained "openFDA: the service answered HTTP 404." in `skipped`, so output changed for an input that succeeds. | `external-data.ts:97` (`isOpenFdaNoMatch`); label `:123`, adverse events `:151`, total count `:159` | On all three openFDA requests, a 404 whose body has `error.code === "NOT_FOUND"` is no record: the request returns null (total stays 0) and nothing is reported. Any other 404 is still a reported HTTP failure, including one whose body is not JSON, so `isOpenFdaNoMatch`'s own catch hides nothing. | `openfda-no-match.test.ts`: "label and adverse events both NOT_FOUND: null, nothing reported"; "label NOT_FOUND, adverse events found: adverse kept, nothing reported"; "label found, adverse events NOT_FOUND: label kept, nothing reported"; "total count NOT_FOUND: total stays 0, nothing reported"; "has the same skipped list as before the error-handling pass, with no openFDA note"; guard: "a 404 that is not openFDA's NOT_FOUND is still a reported failure" |
| 13 | **A silent catch added by fix 3.** `listTargets` returned `[]` for an unreadable receptors folder with no reason. The agent then offered no receptor, and the router's receptor allowlist was empty, with nothing said. | `lab-runner.ts:442` (`listTargets`, new `TargetsProblem` type), reason at `:461`; `agent.ts:218` (call), `:313` (note) | `listTargets` takes an optional `onProblem` and reports `{ kind: "unreadable", path, message }`. It still returns `[]`. The agent records "Docking targets: the receptors folder could not be read (…), so no receptor was offered." in `skipped`, for every domain, since the empty list also went into the router prompt. The message is read structurally, because fs errors from another realm (Jest's sandbox) fail `instanceof Error`. The explorer's call (`explorer.ts:1386`) passes no options and is unchanged. | `lab-targets-error-handling.test.ts`: "reports an unreadable receptors folder, and still returns no targets"; "says in skipped why no docking target was offered"; guards: "lists a readable folder exactly as before and reports nothing", "is unchanged with the bundled, readable folder" |

**Red and green for 12 and 13.**

- **Red:** run against `6864ea5`, 7 failed and 3 passed. The 3 that passed
  are guards, and every failure was an assertion.
- **The "same as the old code" values are the real old values.** The same
  10 tests were also run against `946476f`, the code before fix 6. There the
  two whole-run checks pass: a drug run's `skipped` is
  `["Docking tools (RDKit, Vina, Open Babel) are not installed."]` in both the
  openFDA no-match run and the bundled-folder run. That shows these are the
  values the old code produced.
- **Green:** 10 of 10.

The review also noted two harmless catches in `lab-runner.ts` that were
missing from the tables. They are listed with the others below.

#### Wiring follow-up (fix 14)

The second review found that fix 9's two consumers had no test. They were
inline in `ipc.ts` and `main.ts`, which cannot be loaded under Jest
(Electron, native sqlite).

| # | Gap | Where | Fix | Tests |
|---|---|---|---|---|
| 14a | The `gpu:detect` reply's `stateProblem` field was untested. | `labs/gpu-runtime-status.ts` `gpuDetectReply`; `ipc.ts` `gpu:detect` now only returns `gpuDetectReply(app.getPath("userData"), config.pythonPath)` | Moved unchanged into a function whose dependencies can be passed in. The key is present only when the state file is there but unusable. A good state, no runtime, and a detection failure give exactly the reply they gave before. | `gpu-runtime-wiring.test.ts`: "carries stateProblem when the state file is corrupt"; "carries stateProblem when the runtime's interpreter was deleted"; "passes the configured Python to detection"; guards: "is exactly report, state and diskBytes for a good state: no stateProblem key", "is exactly report, null state and 0 bytes when nothing was ever installed", "keeps the old error reply when detection fails" |
| 14b | The startup warning was untested. | `labs/gpu-runtime-status.ts` `loadStartupRuntime`; `main.ts` now only calls `loadStartupRuntime(app.getPath("userData"))` | Moved unchanged. An unusable state file gives one `console.warn`, "GPU runtime state ignored (<kind>): <message>", and registers no managed Python. A good state registers its interpreter and logs nothing. A rejected read registers none. | "warns once, naming the problem, and registers no managed Python for a corrupt state"; "warns for an interpreter that was deleted"; guards: "registers the interpreter and logs nothing for a good state", "logs nothing when nothing was ever installed", "still registers no managed Python if reading the state rejects outright". With the real default `warn` (no `warn` passed, `console.warn` spied): "writes the problem to console.warn for a corrupt state"; guard: "writes nothing to console.warn for a good state" |
| 14c | Nothing held the app to using the tested functions. | `ipc.ts`, `main.ts` | Source-level checks, the same approach `gpu-runtime.test.ts` uses for install commands. | `gpu-runtime-wiring-source.test.ts`: "answers with gpuDetectReply, passing the user data folder and the configured Python"; "does not build the reply itself"; "loads the runtime through loadStartupRuntime"; "does not read the runtime state itself"; guard: "is registered" |

**Red, green and mutations.**

- **Red:** run against `aa30b04`.
  - `gpu-runtime-wiring-source.test.ts` failed 4 of 5 on assertions. The one
    that passed is the "is registered" guard.
  - `gpu-runtime-wiring.test.ts` could not run, because
    `labs/gpu-runtime-status.js` did not exist yet.
- **Why the mutations were needed:** the behaviour these tests check already
  shipped in `6864ea5`. A test of it could not fail on assertions before the
  extraction, so the tests were checked against planted mutations after green.
  Each mutation was restored from a byte-identical backup:
  - Dropping `stateProblem` from the reply: 2 failed.
  - Always adding a `stateProblem` key: 1 failed (the good-state guard).
  - Silencing the startup warning: 2 failed.
- **Green:** 16 of 16.
- **The default `warn`:** the third review found that every startup test
  passed its own `warn`, so a no-op default `warn` would pass all 16. Two
  tests now leave `warn` out and spy on `console.warn`. Run with the
  default planted as a no-op: "writes the problem to console.warn for a
  corrupt state" failed (expected 1 call, received 0), and the good-state
  guard passed. With the file restored byte for byte: 18 of 18 across the
  two wiring suites.

#### Found in the second pass and left as they are

| Where (now) | What | Why not changed |
|---|---|---|
| `gpu-runtime-status.ts:67` | `loadStartupRuntime`'s `.catch(() => use.registerManagedPython(null))` drops a rejection from reading the state without a word. | This is the old `main.ts` catch, moved unchanged in fix 14. `readRuntimeState` turns every file problem into null plus an `onProblem` report, which `loadStartupRuntime` already warns about. So this catch only fires if `readRuntimeState` itself throws unexpectedly. The outcome is the safe one: no managed Python is registered, the classical labs do not need it, and Settings' `gpu:detect` still reports the state. Pinned by "still registers no managed Python if reading the state rejects outright". |
| `gpu-runtime-status.ts:38` | `gpuDetectReply` catches a detection failure. | Not swallowed: the message goes into the reply's `error` field, the old `gpu:detect` reply exactly. Pinned by "keeps the old error reply when detection fails". |
| `lab-runner.ts:30`, `:175` | The `import.meta` fallback for the module directory, and a missing python.org install folder while looking for Python. | Neither hides a failure. `:30` falls back to `process.cwd()` where `import.meta` does not exist (CommonJS, Jest), and the runner search then tries its other candidates. `:175` only means no guesses come from that folder; the other guesses follow, and a Python that is never found is reported by the probe's install hint. |
| `stress-mix.ts:514` (partial refusals) | When only some trials are refused, the sample still has counts and no reason. | Pinned: `d.stressMix.labThrowsMidway` has `notRun: 3` and no reason field, compared with `toEqual`. Fix 10 covers the all-refused case, which no pin reaches. |
| `gpu-runtime.ts:284` (was 249) | `runtimeDiskUsage`: an unreadable directory counts as 0 bytes. | The result is a byte count for the Settings pane, with nowhere to put a reason. The root's existence is checked first, so this only undercounts a subfolder. |
| `gpu-runtime.ts:300` (was 265) | A file vanishing mid-walk is skipped. | Deliberate and commented. |
| `gpu-runtime.ts:584` (was 549) | Unparseable verify output does not fail the install. | Deliberate and commented. The `RuntimeVerificationError` checks are rethrown, and `gpu-runtime.test.ts` pins that. |
| `gpu-runtime.ts:508` (was 473) | A failed model pack is reported through progress. For RFdiffusion, the progress detail is a fixed sentence rather than the error. | Not swallowed: the user is told it failed and why it often does. Changing the sentence would change user-visible text. |
| `gpu-runtime.ts:152`, `:555` (was 520) | `withRetries`, and PyTorch import during verification. | Both rethrow. |
| `agent.ts`, the 23 `catch (error)` blocks around lab calls | Each lab call's failure. | Already written to `skipped`, with the message. |
| `stress-mix.ts:419`, `:464` | The nominal read and the corner. | Already recorded as `entry.error` and `corner.error`. |
| `pipeline.ts:296`, `:1066` (was 1118), `:1082` (was 1134) | Stage failure, bundle export, whole run. | Each already writes a log entry with the message. |
| `explorer.ts:573`–`714` | The explorer calls the same fetchers without `onFailure`, so its catches there still never fire. | `explorer.ts` belonged to the first pass, and its candidates' `failures` are pinned in core-characterization (for example `"sec_edgar: SEC EDGAR (offline) is not installed"`). A follow-up could pass `onFailure` and push to `failures`. |

## Shared helpers and types

All shared numeric, text and shape helpers live in one module,
`apps/desktop-main/src/labs/util.ts`. Duplicates were first found with
`grep -rnE '^(export )?const <name> = '` per name and a sweep for every
top-level `const` defined in more than one file. Line numbers in the table
are where each copy was before it moved: at `50ba280`, or for copies found
by a later review, at the commit before that review's fix. That
first pass put them in `src/helpers.ts` and `src/cad-shape.ts`. A review
then found three copies under other names and two named helpers not moved
(see "Follow-up: one module in labs" below). Both files are now folded into
`labs/util.ts` and deleted.

| Helper | Copies (identical bodies), where they were | Now |
|---|---|---|
| `num` | `labs/margin.ts:50`, `labs/redesign.ts:141`, `labs/variation.ts:151` | `labs/util.ts` |
| `tidy` | `labs/margin.ts:55`, `labs/redesign.ts:147`, `labs/stress-mix.ts:56` | `labs/util.ts` |
| `round2` | `labs/build-route.ts:232`, `labs/constraints.ts:140` | `labs/util.ts` |
| `clampScore` | `labs/explorer.ts:204`, `pipeline.ts:579`, `simulation-manager.ts:57` (`clampConfidence`, found in the review) | `labs/util.ts` |
| `parseJson` / `parseJsonLoose` (first `{` to last `}`, throws "No JSON in reply") | `labs/agent.ts:129`, `labs/build-route.ts:496`, `labs/explorer.ts:198` | `labs/util.ts` `extractJsonObject`, imported under the old local names |
| `parseJsonFromResponse` | `analysis-agents.ts:383`, `simulation-manager.ts:96` | `labs/util.ts` |
| `delay` / `sleep` | `integrations/http.ts:10`, `simulation-manager.ts:80`, `research-browser.ts:48`, the inline default `sleep` in `research-challenge.ts:30` (found in the review) | `labs/util.ts` `delay` |
| `buildAttemptSignature` | `db.ts:2299`, `simulation-manager.ts:160` | `labs/util.ts`; one definition, since db writes the key and the simulation manager matches against it |
| `inferPrimitive`, `parseDimensions` | `cad-engine.ts:7`, `:23`; `pipeline.ts:581`, `:600`; `ipc.ts:236`, `:256` (keyed by project id, found in the review) | `labs/util.ts`, the pipeline's copies, which also accept `null`. `ipc.ts` keeps its project-keyed names as one-line wrappers, `inferPrimitiveOf(getParsedIdea(db, projectId))`, so each still reads the idea once |
| `makeRandom` (mulberry32) | `labs/stress-mix.ts:156`, `__bench__/fixtures.ts:15`, `quant-sim.ts:365` `seeded` (found in the fifth review) | `labs/util.ts`; stress-mix re-exports it, so the bench's import is unchanged |
| `words` / `queryWords` | `research.ts:57`, `research-parse.ts:25` (found in the fourth review) | `labs/util.ts` `significantWords`, imported under the old local names |
| FNV-1a hash | `__bench__/fixtures.ts:19` `hashString`, `labs/stress-mix.ts:146` `seedFromId` (found in the fourth review) | `labs/util.ts`; stress-mix re-exports it, and the bench imports it from there |
| rounding clamp with a fallback | `analysis-agents.ts:361` `clampInt` (fallback 0), `ipc.ts:1661` `clampNumber` (found in the fifth review) | `labs/util.ts` `clampRounded`; both keep their names and call it |
| `toNumber` | `integrations/simulationExternal.ts:32` (only copy) | `labs/util.ts`, same name |
| `clamp`, `round1` | `scoring.ts:141`, `:142` (only copies) | `labs/util.ts`, same names |

Two `num`s were different functions under the same name, so they were
renamed rather than merged. `quant-sim.ts:229` strips thousands separators
and passes `NaN` through. It is now `numIgnoringCommas`, which moved into
`labs/util.ts` in the second follow-up below. The bench's
`__bench__/fixtures.ts:58` takes the first finite of several keys and is now
`firstFiniteArg`; it stays in the bench, as bench-only code.
`grep -rhE '^(export )?const num =' apps/desktop-main/src` now finds only
`labs/util.ts`.

Left alone: same name, different code. `wasTruncated`, `summarizeResponse`
and `extractTextFromResponse` in `integrations/anthropic.ts` and `openai.ts`
read two different response shapes; `normalizeBaseUrl` in `local-image.ts`
has a default that `simulationExternal.ts` does not; `percentile` in
`quant-sim.ts` and `__bench__/harness.ts` use different index rules. Also kept
local because each differs from every shared helper: `ipc.ts`
`clampBlueprintNumber` (NaN for a unit string, the bound for Infinity; see
the fifth follow-up), `simulation-manager.ts` `truncate`, and `quant-sim.ts`
`round` (`toPrecision(4)`). `ipc.ts` `clampNumber` and `analysis-agents.ts`
`clampInt` were at first kept local too; the fifth follow-up found they are
one function and both now call `clampRounded`.

**Types in labs and pipeline.** `pipeline.ts` had no `any`. In labs:

- The three `LLMClient = { chat: (messages: any, options?: any) }` copies are
  one `LabChatClient` in `labs/util.ts`, with the message and option types both
  real clients take.
- `agent.ts`: the router's data is `Record<string, unknown>` (`RouterItem`)
  instead of `Record<string, any>`; each `as any` became the lab's real
  parameter or result type (`MathCalcOperation`, `StatsPowerKind`,
  `MathSolution`, `LabMarketSize`, `LabUnitEconomics`, `RouterMarketInput`),
  and the compound push needs no cast.
- `external-data.ts`: UniProt, CrossRef, World Bank and EDGAR reads use the
  shapes they read instead of `any`.
- `lab-runner.ts`: `import.meta` and `process.resourcesPath` are typed; the
  dynamic circuit summary is `CircuitNodeSummary`, taken from the fields
  `circuit_dynamic.py` writes.
- `gpu-runtime.ts`: the download stream needed no cast.
- `explorer.ts`: the model's proposal was at first one documented
  `Record<string, any>` alias. It is now the `ModelProposal` interface (see
  the third follow-up below).

**No behaviour change, checked on the emitted JavaScript.** Both `50ba280`
and this change were compiled with `tsc` and diffed. `gpu-runtime.js` and
`external-data.js` are byte-identical. Every other difference is an import, a
removed local copy, or a rename; the moved bodies (`num`, `tidy`,
`inferPrimitive`, `parseDimensions`) were diffed against the old copies and
are identical.

**Unit tests.** `__tests__/util-helpers.test.ts` (219 tests at the end of
this work; 153 after the second follow-up) imports from `labs/util` and
covers every function in it: `num`, `tidy`, `round2`, `clampScore`,
`clampRounded`, `seedFromId`, `makeRandom`, `extractJsonObject`,
`parseJsonFromResponse`, `delay`, `buildAttemptSignature`, `toNumber`,
`clamp`, `round1`, `significantWords`, `numIgnoringCommas`, `inferPrimitive`
and `parseDimensions`, plus one test for each of the 16 shape keywords. Every
expected value was produced by running the old copies on the same inputs:
verbatim from `50ba280`, and for `toNumber`, `clamp` and `round1`, from
`23f9f92`, where they were still local. They include the odd corners the old code had, which a
later tidy-up could easily "fix":

- `num("")`, `num(null)` and `num([])` are 0; `num("1,000")` is undefined;
  `num(-0)` is -0.
- `round2(1.005)` is 1, not 1.01.
- `clampScore`, `tidy` and `round2` pass NaN through.
- `extractJsonObject` throws "No JSON in reply" for a bare array, an
  unclosed object or no braces, but JSON.parse's `SyntaxError` for two
  objects in one reply. `parseJsonFromResponse` never throws "No JSON in
  reply", and it accepts a bare array.
- `toNumber` does not coerce: `toNumber("72", 7)` is 7, and 0 stays 0.
- `clamp` does not round (`clamp(100.5)` is 100, `clamp(0.5, 0, 1)` is
  0.5), and `round1(-1.25)` is -1.2, because `Math.round` rounds halves up.
- In `parseDimensions`, "1,500 mm" reads as 500 mm, more than three sizes
  keep the first three, and everything is clamped to 20–500 mm.

The cad-engine and pipeline copies of `inferPrimitive` and `parseDimensions`
gave the same result on every input; only the pipeline's also accepted
`null`.

A planted mutation, `extractJsonObject` matching lazily (`/\{[\s\S]*?\}/`),
failed 3 of the 88 tests (the fenced block, braces in strings, two objects).
With `helpers.ts` restored (`cmp` identical), all 88 passed. (That ran on
`helpers.ts` before the follow-up folded it into `labs/util.ts`.)

**Casts left in explorer, lab-runner and pipeline.**
`grep -nE 'as unknown as|: any|<any>|as any'` on the three files finds
nothing. A `Record<string, any>` alias in `explorer.ts`, which the grep did
not match, was later replaced by the `ModelProposal` interface (third
follow-up below). The TypeScript parser now finds no `any` type node in the
three files.

#### Follow-up: one module in labs

A review against the spec found the module outside `labs`, split across two
files, three duplicates under other names, and the named `toNumber` and
`clamp` not moved. All of it is fixed:

- `src/helpers.ts` and `src/cad-shape.ts` are folded into `labs/util.ts` and
  deleted. Every import is updated (16 files).
- `toNumber`, `clamp` and `round1` moved in under their own names.
- `simulation-manager.ts` `clampConfidence` became `clampScore`, which has
  the same body (7 calls).
- `ipc.ts`'s copy of `inferPrimitive` and `parseDimensions` became wrappers
  over the shared functions.
- `research-challenge.ts`'s inline default `sleep` became `delay`.

**Red and green.** The tests were rewritten first to import from
`labs/util` and to add `toNumber`, `clamp`, `round1` and one test per shape
keyword. Before the move, the suite failed to run ("Cannot find module").
To show that the pins are the old values and not the new ones, the same test
file, unchanged, was also run in a scratch copy of `23f9f92`. There,
`labs/util.ts` was a shim that re-exported the old `helpers.ts`,
`cad-shape.ts` and the verbatim local `toNumber`/`clamp`/`round1`. All 135
passed. After the move, all 135 pass against the real `labs/util.ts`.

**Emitted JavaScript, `23f9f92` against this change.** Every difference is an
import path, a removed copy, or a call renamed from `clampConfidence` to
`clampScore`. `util.js` is exactly the old `helpers.js` plus `cad-shape.js`,
with the three moved bodies added verbatim.

#### Follow-up: the last `num` copies

A second review found two more gaps, and one more weak spot in the tests:

- **`compound-check.ts:81` `number`.** This was a fifth copy of `num` under
  another name, with an identical body. The first sweep matched by name, so
  it missed it. Its 7 calls now use `num`.
- **`quant-sim.ts` `numIgnoringCommas`.** It was one of the four local
  `num`s the spec names, but it was renamed, not moved. It now lives in
  `labs/util.ts` under that name, with its behaviour unchanged. Its stale
  comment, which pointed to the deleted `helpers.num`, is gone.
- **Two near-copies.** `cad-engine.ts` `parseCadJson` repeated
  `parseJsonFromResponse` inside a try/catch that returns null; it now wraps
  it. `pipeline.ts` `boundScore` repeated `clampScore` after a coercion, and
  is now `clampScore(Number(value) || 0)`.
- **Left alone on purpose:** one-off inline expressions with the same
  arithmetic as `clampScore` or `delay`. These are in
  `integrations/simulationExternal.ts`, `ipc.ts`,
  `integrations/claude-signin.ts` and `labs/gpu-runtime.ts`. None is a named
  helper.

**Red and green.** 18 tests were added first:

- **16 for `numIgnoringCommas`.** They are pinned to the values the
  quant-sim copy returned: "1,500" is 1500, "" and null are 0, "abc" and
  "£1,000" are NaN, and Infinity passes through. Before the move all 16
  failed with `numIgnoringCommas is not a function`.
- **2 for `parseDimensions`.** "a rod 40 CM long" is a 400 mm cube, and a
  size given only in the title is ignored. They pin behaviour the code
  already had, so they passed. Their red was the two mutations that survived
  the review, each planted and restored (`cmp` identical). Dropping the
  regex's `i` flag failed the "40 CM" test; also reading the title failed the
  title-only test.

After the move, all 153 pass.

**Emitted JavaScript, `9ed3bef` against this change.** `util.js` gains only
`numIgnoringCommas`, verbatim. `compound-check.js` and `quant-sim.js` lose
their local copies and call the import. `parseCadJson` calls
`parseJsonFromResponse` inside the same try/catch. The brace slicing it
moved inside the `try` cannot throw on a string, so a parse failure still
returns null. `boundScore` calls `clampScore`.

#### Follow-up: `extractJsonBlock` and a typed `ModelProposal`

A third review found one more near-copy, and the one `any` left in the three
files.

**`ipc.ts` `extractJsonBlock` is gone.** Its only use was the blueprint
reader, `JSON.parse(extractJsonBlock(response) ?? response)` inside a try
whose catch returns null. That is exactly what `parseJsonFromResponse` does.
The reader now calls `parseJsonFromResponse<…>(response)` in the same try.

Tests in `util-helpers.test.ts`:

- **Behaviour.** Bare, fenced and prose-wrapped blueprint replies read to
  the same object. A refusal, an empty reply, truncated JSON and `} oops {`
  all throw a `SyntaxError`, so the caller's catch still returns null. Each
  case is compared against a verbatim copy of the old reader as well as a
  pinned literal. These passed before the change; a planted mutation
  (`parseJsonFromResponse` cutting at the first `}`) failed all three reads.
- **Wiring.** A source check that `ipc.ts` no longer contains
  `extractJsonBlock` and that the blueprint reader calls
  `parseJsonFromResponse`. It failed on the old code ("Expected pattern: not
  /extractJsonBlock/") and passes now.

**`ModelProposal` is an interface, not `Record<string, any>`.** It lists
every field `explorer.ts` reads from a proposal, grouped by domain:

- **Read defensively, so `unknown`.** Any field read through `String()`,
  `Number()`, `typeof`, `Array.isArray` or a truthiness check. Those reads
  compile unchanged.
- **Handed to a lab, so the lab's type.** `market`'s ranges
  (`ProposalRange`), `measure_nodes` (`string[]`), physics `target`
  (`string`), the circuit `netlist` (`CircuitComponent | NgspiceComponent`)
  and `analysis` (the AC/transient solver's settings, or `{ type?: unknown }`
  for the DC path).

There is no index signature, because none is needed. Narrowing is needed at
two read sites, both type-only:

- The dynamic solver call is reached only when `analysisType` is "ac" or
  "tran", so `analysis` is asserted to the named solver type there.
- The netlist is asserted to the element type of the solver it goes to.

The shared `num` and `clamp` helpers were not used at the read sites. Every
read already narrows with `String()` or `Number()`, and `num` differs from
`Number()` (for example `Number("abc")` is NaN, while `num("abc")` is
undefined), so substituting it would change behaviour.

**No behaviour change.** Compiled to JavaScript and diffed against
`86f30e4`, `explorer.js` differs only in the parentheses left where the two
assertions were erased and `analysis: analysis` for the shorthand
`analysis`. `ipc.js` loses `extractJsonBlock` and calls the import.
`grep -nE '\bany\b' labs/explorer.ts` now matches only English in comments
and prompt strings. The TypeScript parser finds 0 `any` type nodes and 0
`as unknown as` in `explorer.ts`, `lab-runner.ts` and `pipeline.ts`.

#### Follow-up: the last two duplicate pairs

A fourth review verified every requirement. It then found two duplicate
pairs that did not copy any `labs/util.ts` export:

- **`research.ts` `words` and `research-parse.ts` `queryWords`.** They had
  identical bodies: lower-case, split on anything that is not a letter or
  digit, keep words longer than three characters. They are now
  `significantWords` in `labs/util.ts`, imported under the old local names.
- **`__bench__/fixtures.ts` `hashString`.** It was the same FNV-1a hash as
  `labs/stress-mix.ts` `seedFromId` (`2166136261` is `0x811c9dc5`, and
  `16777619` is `0x01000193`). The bench now imports `seedFromId`, as it
  already did `makeRandom`.

`research-parse.ts` is shared with `apps/web`. That is a Node (Fastify)
server, which also loads `ipc.ts` and `db.ts`, both already importing
`labs/util.ts`. So the new import, and `labs/util.ts`'s `node:crypto`
import, run on Node there too. The web app's own typecheck has one
pre-existing error (`labs/redesign.ts:1085`, from before `50ba280`). Its
output was identical before and after this change.

**Red and green.** Two kinds of test were added first:

- **7 `significantWords` cases**, pinned to what both old copies returned
  (they agreed on every input). All 7 failed with "significantWords is not
  a function".
- **6 `seedFromId` values**, pinned to what the bench's `hashString`
  returned. These passed, because the two are the same hash; that is what
  makes the swap safe. A source check that the bench imports `seedFromId`
  and defines no `hashString` failed on the old code ("Expected pattern:
  not /const hashString\b/").

After the move, all 175 util tests pass. The emitted JavaScript against
`36da201` differs only in the moved bodies, the imports and the bench's two
calls.

#### Follow-up: the random generator, the rounding clamp and two inline types

A fifth review verified every requirement. Its sweep compared every small
helper with every other, not only with `labs/util.ts`, and found:

- **A third copy of the random generator.** `quant-sim.ts` `seeded` was
  stress-mix's `makeRandom` (mulberry32) with a local variable renamed.
  `makeRandom` and `seedFromId` now live in `labs/util.ts`. `stress-mix.ts`
  re-exports them, so its importers (the bench among them) are unchanged.
  `quant-sim.ts` calls `makeRandom`.
- **One rounding clamp written twice.** `analysis-agents.ts` `clampInt` and
  `ipc.ts` `clampNumber` both coerce, fall back when the value is not
  finite, round and clamp. `clampInt` is the version whose fallback is 0.
  Both now call `clampRounded(value, low, high, fallback)` in
  `labs/util.ts`, and keep their names at their call sites.
- **Three casts to inline types.** The spec asks for named types. The two
  market-size casts in `labs/explorer.ts` now use `MedianSummary`, and the
  `import.meta` cast in `labs/lab-runner.ts` uses `ImportMetaLike`. Both
  are type-only: `explorer.js` and `lab-runner.js` compile identically.

**Not merged: `ipc.ts` `clampBlueprintNumber`.** It agrees with
`clampRounded` on every finite number, but not on what a model can put in a
blueprint's dimensions. A unit string such as `"120mm"` gives NaN there and
the fallback here. `Infinity` gives the bound there and the fallback here.
So merging would change behaviour. Tests in
`util-helpers.test.ts` pin both the agreement and these differences.

**Left alone:** the STL builders' `fmt`, `v` and `facet` closures in
`ipc.ts`. They are local to each builder and predate this work, and the box
builder's `fmt` rounds to 2 places, not 4.

**Red and green.** Every new test imports from `labs/util.ts` and pins the
values the old copies return today:

- `makeRandom`: the first five draws for 4 seeds.
- `seedFromId`: 3 ids.
- `clampRounded` as `clampInt`: 13 values.
- `clampRounded` as `clampNumber`: 10 values.

Before the move, 50 of 219 tests failed. The causes were "is not a
function" (`clampRounded` 33, `seedFromId` 9, `makeRandom` 4), and source
checks that `quant-sim.ts` no longer defines `seeded` and that `clampInt`
and `clampNumber` call `clampRounded`. After the move, all 219 pass. The
emitted JavaScript against `2260d37` differs only in the moved bodies,
imports, stress-mix's re-export, quant-sim's one call, and the two clamps'
calls to `clampRounded`. The `apps/web` typecheck output is unchanged.

## Slow test suites: untrusted-input and renderer-contract

Measured 2026-12-17 on the baseline machine (Intel Core i7-13700K, 24 logical
CPUs, 31 GiB, WSL2), Node v22.22.2, Jest 29, TypeScript 5.9.3, Python 3.12.9
with SymPy 1.13.1 and SciPy 1.15.2. "Before" is `d01cfad`.

### Where the time went

Both suites were slow because of **test setup that repeated work**, not
production code.

**`untrusted-input.test.ts`.** `jest --runInBand --verbose` put almost all of
the time in the live SymPy tests:

- "still does the mathematics it is for": 2.9 s.
- "reads the names of Python built-ins": 2.8 s.
- "refuses attribute access and reserved names": 2.3 s.
- "refuses a dot after a name that ends in a digit": 1.6 s.
- Three more tests: about 0.5 s each.
- The six source checks: 1 ms each.

`node --cpu-prof`, with `spawnSync` wrapped to count its calls, showed:

- **21 `spawnSync` calls took 13.4 s of the 13.6 s run**, and 95.4% of the
  CPU samples were spent blocked in `spawnSync`.
- The calls were one probe (`import sympy, scipy`), one Python per formula
  (19), and the physics script (1). Each started Python and imported SymPy,
  SciPy and `math_check` again, about 0.6 s apiece.

The production parser is not the cost. In one process, `_parse_math` takes
well under a millisecond per formula, after an 11.5 ms first call while
SymPy warms up. Its time grows about linearly with the input (0.1, 0.4 and
2.8 ms for 1, 8 and 64 terms), so there is no regex backtracking or repeated
parsing to fix there.

**`renderer-contract.test.ts`.** The 10 tests that build their own
`createContractProgram` took 320–380 ms each. The other 24 took 1–4 ms. In
the CPU profile:

- 65.5% of samples were in `typescript.js` (`scan`, `doJSDocScan`,
  `internIdentifier`, `createSymbolTable`, `bind`).
- 17.8% was garbage collection.

Counting at the compiler host showed that **every program parsed all 177 of
its source files again**: the six contract files, what they import, the
TypeScript libs and `@types/node`. Yet the drift tests only replace
`global.d.ts`, or for the Milestone 7 tests three files.

### Change

The setup moved, verbatim, into two helpers under `src/__tests__/helpers/`.
The suites call the helpers; their assertions are unchanged.

- **`python-math.ts` `runMathChecks`.** One Python parses every formula the
  suite uses. The batch script makes the same `math_check._parse_math` call
  and returns `str()` of the value or the error, in a separate `try` for
  each formula. The suite parses its 19 formulas up front, and each test
  reads its results. The physics script still runs in its own process.
  - Python processes per run drop from 21 to 2.
  - The suite skips its live tests only when SymPy or SciPy cannot be
    imported (the batch exits with code 3) or the interpreter is missing.
    Any other failure throws, so a broken `math_check` still fails the
    suite instead of quietly skipping it.
- **`contract-program.ts` `createContractProgram`.** Parsed `SourceFile`s are
  shared between the programs it builds, keyed by path and language version.
  Overridden files are always parsed fresh and never cached, so an override
  is seen only by the program it was given to. TypeScript's language service
  shares source files between programs in the same way: a file is bound once,
  and each program's checker keeps its own symbol links and merged globals.
  - Files parsed for each further program drop from 177 to the 1 to 3 that
    are overridden.
  - Measured outside Jest, 10 programs took 461 ms instead of 3,229 ms, and
    gave identical answers.

### Tests

`src/__tests__/slow-suite-setup.test.ts` counts work, so it does not depend on
the machine's speed.

**Red first.** The setup was moved into the helpers unchanged, and both
suites passed from them. Then the two tests that encode the findings failed:

- **One Python however many formulas, 1× and 8×.** 1 formula started 2
  processes, a probe plus a parse, where 1 was expected. 8 formulas would
  have started 9.
- **After the first program, only the overridden file is parsed, 1× and
  8×.** One more program parsed 177 files, where 1 was expected.

Guards that pass both before and after:

- Each formula gets its own result.
- The suite returns null (skips) only when SymPy or SciPy is missing.
- An interpreter without SymPy (the batch exits with 3) hands over to the
  next candidate, which is then used.
- Python returning a different number of results than formulas fails loudly.
- A missing interpreter falls through to the next candidate (a fake Python
  that returns what `spawnSync` returns for a missing command: status `null`,
  `error.code` `ENOENT`).
- A real `python3` that has SymPy but cannot import SciPy (a stub `scipy`
  package that raises `ImportError`, first on `PYTHONPATH`) makes the live
  tests skip.
- A broken parser throws.
- The batch's results equal those of a fresh Python per formula, running
  the old script verbatim, apart from the process id.
- A shared-file program answers exactly as a program parsed from scratch.
- An override never leaks into a later program.

Planted mutations, each caught:

- Caching override files fails "answers exactly as a program parsed from
  scratch" and "never in a later one".
- Treating any failed batch as "no SymPy" fails "fails loudly".
- Dropping the per-formula `try` makes `untrusted-input` fail to load, with
  the Python traceback.
- Dropping the "no such interpreter, try the next" line fails "falls through
  to the next interpreter when one is not installed".
- Checking only for SymPy (`import sympy` instead of `import sympy, scipy`)
  fails "returns null, so the live tests skip, for a real Python that has
  SymPy but not SciPy". `math_check` imports SciPy itself, so the batch then
  fails instead of skipping.
- Returning null at the first interpreter without SymPy, instead of moving
  on, fails "moves on to the next interpreter when the first has no SymPy".
- Removing the result-count check fails "fails loudly when Python returns a
  different number of results than formulas".

### Before and after (median of 3, s)

**Method.** Every figure in this subsection and in "What is left" comes from
one session, measured the same way:

- Each suite is run alone (`jest --runInBand <file>`), and timed as wall-clock
  time for the whole Jest process (`date` before and after), not Jest's own
  `Time:`.
- Old (`d01cfad`, from `git archive`) and new are run alternately, three
  rounds. Each round runs before/after untrusted-input, before/after
  renderer-contract, then the new suite.
- In the same rounds:
  - **Python time.** Each "after untrusted-input" run wraps `spawnSync`
    (`node --require`) to time its two Python processes.
  - **First-program time.** One program over the contract files is built
    outside Jest and timed: 177 files parsed, nothing shared.
- Machine: Intel Core i7-13700K, 24 logical CPUs, 31 GiB, WSL2. Node
  v22.22.2.

**Load.** The machine was busy with other sessions' work. The load average
was 12.2 at the start, then 10.4, 15.9 and 19.4 after rounds 1, 2 and 3. A
20-minute wait for it to fall below 3 did not succeed. Old and new ran
alternately in the same rounds and shared the load, so the before/after
ratios hold. The absolute times are higher than on an idle machine, and the
later rounds ran under more load.

| Suite | Before (runs) | Before median | After (runs) | After median |
|---|---|---|---|---|
| `untrusted-input.test.ts` | 12.36, 16.02, 15.77 | **15.77** | 1.78, 2.18, 4.13 | **2.18** |
| `renderer-contract.test.ts` | 8.20, 7.97, 8.69 | **8.20** | 1.50, 2.47, 2.78 | **2.47** |
| `slow-suite-setup.test.ts` (new) | — | — | 5.02, 7.16, 4.68 | **5.02** |
| **Total** | | **23.97** | | **9.67** |

The runs are listed in round order. Within the "after untrusted-input" runs,
Python took:

| Round | Wall-clock | Python (2 processes) |
|---|---|---|
| 1 | 1.78 s | 1.13 s |
| 2 | 2.18 s | 1.32 s |
| 3 | 4.13 s | 3.48 s |

The first program took 0.93, 1.00 and 0.55 s (median 0.93 s).

The new suite's cost is mostly its own equivalence checks, which start three
fresh Pythons the old way and build a program from scratch, on purpose.

Two earlier sessions, measured the same way, are kept for reference. They are
not mixed into the tables above:

- **A quieter session**, only for the two original suites: 12.10 → 1.54 s and
  4.97 → 1.47 s.
- **A session at load 11.7–15.5**, with the new suite: 16.33 → 1.73 s,
  5.65 → 1.75 s and 4.96 s, for a total of 21.98 → 8.44 s.

### What is left

All figures are from the session above.

- **The new suite has its own cost.** `slow-suite-setup.test.ts` takes 5.02 s
  alone (median). Net, the three suites take 9.67 s, against 23.97 s for the
  two before.
- **untrusted-input.** In the median run, 1.32 s of the 2.18 s was the two
  Python start-ups. One is the formula batch. The other is the physics
  script, which is kept in a process of its own so the attack it runs cannot
  touch the formula checks. The rest is Jest.
- **renderer-contract.** The first program still parses all 177 files (0.93 s
  median when built alone), and each further one still type-checks what its
  test asks about. Neither can be shared without sharing checker state,
  which would let one test's override reach another.
