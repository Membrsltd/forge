# Engineering notes

Working notes on performance. Each section records what was measured, how,
and on what, so a later change can be compared against it number for number.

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
