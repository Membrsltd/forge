# QA findings

Node 22.22.2, Jest 29.7.0, desktop-main suite, 2026-12-16.

## Flaky tests

Repeated runs in default order, plus runs with Jest's `--randomize` (which
shuffles the order of tests inside each file), looking for tests that pass or
fail depending on timing or order.

### Before the fix (commit fb9a794)

| Run | Command | Result |
|-----|---------|--------|
| 1 | `npm run test:main` | 54 suites, 774 tests passed |
| 2 | `npm run test:main` | 54 suites, 774 tests passed |
| 3 | `npm run test:main` | 54 suites, 774 tests passed |
| 4 | `npm run test:main -- --randomize --showSeed` (seed -242006156) | 1 failed, 773 passed: QA-001 |
| 5 | `npm run test:main -- --randomize --seed=11` | 1 failed, 773 passed: QA-001 |
| 6 | `npm run test:main -- --randomize --seed=12` | 774 passed |
| 7 | `npm run test:main -- --randomize --seed=13` | 774 passed |

With stress-mix-contract.test.ts run alone under `--randomize`, seeds 7, 8 and
-242006156 failed and seeds 1 to 6 passed.

### After the fix

`cd apps/desktop-main && npx jest --runInBand --randomize --seed=<seed>`, whole suite:

| Seed | Result |
|------|--------|
| -242006156 | 55 suites, 776 tests passed |
| 11 | 55 suites, 776 tests passed |
| 1 | 55 suites, 776 tests passed |
| 7 | 55 suites, 776 tests passed |
| 8 | 55 suites, 776 tests passed |
| 2024 (new) | 55 suites, 776 tests passed |
| 31337 (new) | 55 suites, 776 tests passed |
| 777 (new) | 55 suites, 776 tests passed |

### No other flaky tests were found

Beyond the runs above, every test file was searched for the usual sources of
flakiness, and each use was checked:

- **Timers:** `explorer-budget.test.ts` uses real `setTimeout` waits of 5 ms
  (bounded concurrency) and 25 ms (wall-clock budget).
  The concurrency test's peak of 2 is reached before any timer fires, so
  timing cannot change it. `db-persistence.test.ts` uses Jest fake timers
  only to set the clock, and restores real timers in `afterEach`.
- **Clock:** the only test on the real clock is explorer-budget's "enforces
  real wall-clock budgetMs using default Date.now" (35 ms budget, 25 ms per
  candidate). Load can only make it cut short sooner, which its assertions
  allow. It passed 25 of 25 runs in a row while four CPU-bound processes
  competed with it. `pipeline-e2e.test.ts` uses `new Date()` only for record
  timestamps it never compares. `stress-mix.test.ts` injects its clock.
  `db-persistence.test.ts` sets the clock explicitly where it compares order.
- **Ports:** no test opens a socket or listens on a port. The `127.0.0.1:…`
  addresses in `llm`, `local-models` and `setup` tests are strings that are
  parsed, never connected to.
- **Network:** no test reaches the network. `pipeline-e2e.test.ts` replaces
  `fetch` with a stub that throws and asserts it was never called;
  `updates`, `research` and `setup` tests pass in their own fake `fetchImpl`.
  The whole suite also passed with no network at all:
  `unshare -rn npx jest --runInBand --randomize --seed=2718` (no interface
  up) gave 55 suites, 776 tests passed.
- **Temp dirs:** `db-persistence`, `userdata-migration` and `shell` create a
  unique `mkdtemp` directory per test and delete it. No two tests share a
  path.
- **Spawn:** `circuit-dynamic`, `gpu-labs`, `gpu-runtime` and `untrusted-input`
  run Python with `execFileSync`/`spawnSync` and 30 to 120 s timeouts. Each
  call is synchronous, and none shares state with another test. All passed in
  every run above.
- **Python tests that skip:** `circuit-dynamic.test.ts` skips its tests
  (`describe.skip`) when the Python it finds has no numpy, and
  `untrusted-input.test.ts` skips its live Python tests (`it.skip`) when
  sympy or scipy is missing. That depends on the machine, not the run, so it
  gives the same result every time on one machine and is not flakiness. On a
  machine without those packages these tests report as skipped, not passed.
- **Order across files:** `--randomize` only shuffles the tests inside each
  file; it does not change the order of files. Running all 55 files one at a
  time, each in its own Jest process (done during review), gave 776 passed
  with no failures, so no file depends on another having run first.

## QA-001: stress-mix contract test failed depending on test order

**Status:** fixed. Regression test:
`apps/desktop-main/src/__tests__/contract-union-order.test.ts`.

**Where:** `apps/desktop-main/src/__tests__/stress-mix-contract.test.ts`, test
"still names every field the renderer contract declares".

**Raw failure before the fix (seed -242006156):**

```
FAIL src/__tests__/stress-mix-contract.test.ts
  ● the stored stress-mix types match what the module emits › still names every field the renderer contract declares

    expect(received).toBe(expected) // Object.is equality

    Expected: "StoredStressMixReport.stoppedBecause: \"complete\" | \"budget\" | \"cancelled\" | \"no-axes\""
    Received: "StoredStressMixReport.stoppedBecause: \"budget\" | \"cancelled\" | \"complete\" | \"no-axes\""

      at Object.<anonymous> (src/__tests__/stress-mix-contract.test.ts:132:54)
```

**Cause:** the file builds one TypeScript program shared by all its tests, and
TypeScript prints a union's members in the order the checker first created
them. Resolving `SecondarySurvivalEntry` first (the "carries stressMix" test does)
creates the `"budget"` and `"cancelled"` literals early, through the redesign-path
report's `stoppedBecause: "saved" | "stalled" | "depth" | "budget" | "cancelled"`
(db.ts:690). After that, `StoredStressMixReport.stoppedBecause` prints in a
different order. The test compared the printed text with a fixed string, so it
passed or failed by test order. The product types were correct throughout.

A probe with a fresh program each time, outside Jest:

```
fresh program                     : "complete" | "budget" | "cancelled" | "no-axes"
after SecondarySurvivalEntry      : "budget" | "cancelled" | "complete" | "no-axes"
after runtime StressMixReport     : "complete" | "budget" | "cancelled" | "no-axes"
after StoredStressMixSubsystem    : "complete" | "budget" | "cancelled" | "no-axes"
```

**Fix:** stress-mix-contract.test.ts now sorts the top-level members of each
printed union (`sortUnion`) before comparing, on both sides of every
comparison: stored against runtime, and stored against the renderer contract's
list. Only the order changes. Every member, field, optionality check and
assertion is kept.

**Proof it still catches drift:** with `"no-axes"` temporarily removed from
`StoredStressMixReport.stoppedBecause` in db.ts, two tests failed, and db.ts was
restored afterwards:

```
    ✕ StoredStressMixReport mirrors StressMixReport field for field (4 ms)
    ✕ still names every field the renderer contract declares (4 ms)
    Expected: "StoredStressMixReport.stoppedBecause: \"budget\" | \"cancelled\" | \"complete\" | \"no-axes\""
    Received: "StoredStressMixReport.stoppedBecause: \"budget\" | \"cancelled\" | \"complete\""
Tests:       2 failed, 5 passed, 7 total
```

**Regression test:** `contract-union-order.test.ts` builds fresh programs with
different lookup histories. It checks that `stoppedBecause` has exactly the
renderer contract's four members whatever was resolved first, and that every
field of the five stored stress-mix types reads the same on a fresh program
and after `SecondarySurvivalEntry`. The same `"no-axes"` drop makes it fail too.

## Persistence (db.ts)

`apps/desktop-main/src/__tests__/db-persistence.test.ts` was extended from 26
to 68 tests, written from the item spec before any code change. Each runs on
its own `mkdtemp` database, deleted afterwards. 11 of the new tests failed
first. Two failures were mistakes in the tests, not bugs, and were corrected:
- the version-0 fixture dropped tables with foreign keys on;
- the attempt de-duplication test expected inner spaces to be ignored, which
  the code never promised.

The other 9 failures were real bugs, QA-002 to QA-005 below. Each regression
test failed before its fix and passes after it.

Checked and found correct, no bug:
- create, read, update and delete for drafts, jobs, job logs, reports, media,
  export bundles, evidence, experiments, decisions and simulation providers;
- listing order (newest first) for each of them;
- changes to a job that does not exist are refused;
- a job for a project that does not exist is refused;
- queued and running jobs are failed on restart;
- migrations from every older `user_version` (0 to 12) to 13 keep every row,
  and re-running them changes nothing;
- with the OS keychain available, simulation provider keys and configuration
  secrets never reach the database, its journal or `config.json` in plain
  text.

### QA-002: legacy drafts and parsed ideas read back with fields missing

- **Severity:** low. The renderer and the pipeline both guard with `?? ""`,
  so nothing crashed, but `DraftRecord` and `ParsedIdeaRecord` promise every
  field.
- **Status:** fixed.
- **Description:** `getDraft` and `getParsedIdea` built a default record, then
  replaced it outright with the parsed JSON. A row saved before a field
  existed, or stored as JSON `null`, came back with that field `undefined`.
- **Repro:** insert into `idea_drafts` a row whose `data_json` is
  `{"title":"Old idea","summary":"s","constraints":"c"}`. `getDraft(...).description`
  is `undefined`.
- **Fix:** the parsed object is merged over the defaults.
- **Regression tests:** "fills the fields a legacy draft never stored with
  empty strings", "reads a draft stored as JSON null as an empty draft, not
  one missing every field", "fills the lists a legacy parsed idea never
  stored with empty lists".

### QA-003: a job with damaged logs stops interrupted jobs being failed on restart

- **Severity:** medium.
- **Status:** fixed.
- **Description:** if a job's `logs_json` held valid JSON that is not a list
  (e.g. `null`), `failInterruptedJobs` threw on `logs.push`. `registerIpcHandlers`
  swallows that error, so every interrupted job after the damaged one stayed
  marked "running" for ever. `getJob` returned `logs: null`, and the next
  `appendJobLog` threw "job.logs is not iterable". A `stages_json` that was
  not an object came back as a string.
- **Repro:** create two running jobs, set the first one's `logs_json` to
  `'null'`, restart, call `failInterruptedJobs(db)`. It throws
  `TypeError: Cannot read properties of null (reading 'push')`, and the
  second job is still "running".
- **Fix:** logs that are not a list, and stages that are not an object, are
  read as empty.
- **Regression tests:** "fails every interrupted job on the next start even
  when one of them has damaged logs", "reads a job whose logs or stages are
  not a list or object as empty, and can still log to it".

### QA-004: one damaged row breaks the whole list of attempts, experiments or decisions

- **Severity:** low.
- **Status:** fixed.
- **Description:** `listSimulationAttempts`, `listExperiments` and
  `listDecisionLog` called `JSON.parse` with no guard. One unreadable row
  threw a `SyntaxError`, so the project's whole list failed to load. Drafts,
  reports, jobs and evidence already tolerated damaged rows.
- **Repro:** save two experiments and set one row's `data_json` to `'{oops'`.
  `listExperiments(db, projectId)` throws `SyntaxError: Expected property name
  or '}' in JSON`.
- **Fix:** an unreadable row is skipped and the rest are listed.
- **Regression tests:** "still lists the other simulation attempts", "still
  lists the other experiments", "still lists the other decisions".

### QA-005: a refreshed patent search never answers from the cache again

- **Severity:** low. Each analysis repeats the external patent search for
  that query; no data is lost.
- **Status:** fixed.
- **Description:** `getPatentCache` treats an entry older than 72 hours as a
  miss, and the caller then saves fresh results. But `savePatentCache`'s
  upsert updated only `results_json` and `last_used_at`, not `created_at`, so
  the entry stayed "stale" for ever after.
- **Repro:** `savePatentCache(db, "q", hits)`, move the clock 4 days on;
  `getPatentCache` returns `null`, as it should. Then
  `savePatentCache(db, "q", fresh)` and `getPatentCache(db, "q")` still
  returns `null`.
- **Fix:** the upsert also resets `created_at`.
- **Regression test:** "answers from the cache again once stale results have
  been replaced with fresh ones".

### Observations, not fixed (no reachable bug)

- **Finished jobs can be rewritten:** `completeJob` will overwrite a job that
  has already finished. No caller does this today: each run writes its final
  status once, and cancelling only sets a flag and adds a log line. Whether
  `db.ts` should refuse it is a design decision, so no test asserts either
  behaviour.
- **A provider edit without a key would drop the stored key:**
  `saveSimulationProvider` with an existing `id` and no `apiKey` replaces the
  row with `api_key = null`. The renderer only ever creates providers and
  never sends an existing `id`, so this cannot happen from the UI today.
- **Keys are plain text without a keychain:** when the OS keychain is
  unavailable, `protectLocalSecret` stores keys as given, by design.
  Encryption is only promised where the keychain is available, and that is
  what the tests check.
