# QA findings

Node 22.22.2, Jest 29.7.0, desktop-main suite, 2026-12-16.

## How this file is checked

`node scripts/verify-qa-findings.mjs` audits this file and the tests. Every
finding is a heading `QA-NNN: <title>` with these fields: Area, Severity,
Status (fixed or open), Repro, Expected, Actual and Regression test(s). The
regression field names each test exactly, as
`` `apps/desktop-main/src/__tests__/<file>.test.ts` › "<describe> › <test>" ``,
and the checker finds that test declared in the file's code (an `it`,
`test` or `describe` title, not words in a comment, a string or an expected
message), inside each describe named before it, in that order; outer
describes may be left out of the name. It also fails if
any test in `apps/desktop-main/src/__tests__` is marked `.skip`, `.only` or
`.todo`, or written `xit`, `xtest` or `xdescribe`.

**Open findings are pinned with:** it.failing

Each open finding names one `it.failing` test, with a comment naming the
finding just above it. The test asserts what should happen, so it fails while
the finding is open and `it.failing` counts that as a pass. Once the finding
is fixed, the test passes, `it.failing` reports that as a failure, and the
entry must be marked fixed and the test made an ordinary `it`. The checker
also refuses a fixed entry whose test is still `it.failing`.

The "Open" and "Observations" lists in each section hold review notes. Every
note that describes a bug has been given a number (QA-062 to QA-079, at the end
of this file) and its bullet now points to that entry. What is left under those
headings is design notes, decided rules, limits and untested details, not bugs;
each says why it is kept as a note. The checker counts them but does not audit
them. A note found to be a bug gets a number, every field and, while it is
open, an `it.failing` test.

## Flaky tests

One flaky test was found: QA-001 below, a contract test that passed or failed
depending on test order. The runs that found it, and the runs after the fix:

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
- **Python tests that used to skip:** `circuit-dynamic.test.ts` skipped its
  tests (`describe.skip`) when the Python it found had no numpy,
  `untrusted-input.test.ts` skipped its live Python tests (`it.skip`) when
  SymPy or SciPy was missing, and `gpu-labs.test.ts` skipped its UniProt
  tests (`it.skip`) when the lookup gave no answer. That depended on the
  machine, not the run, so it was not flakiness, but a machine without them
  reported fewer tests and no failure. Since the QA_FINDINGS audit they always
  run, and each file has a test that fails and names what is missing ("has
  numpy, which the AC and transient analyses need"; "finds a Python with SymPy
  and SciPy to run them against"; "gets an answer for COX-2 (P35354) from the
  lab's cache or UniProt"). The UniProt answer comes from the lab's cache on
  this machine; the test network block stops it being fetched.
- **Order across files:** `--randomize` only shuffles the tests inside each
  file; it does not change the order of files. Running all 55 files one at a
  time, each in its own Jest process (done during review), gave 776 passed
  with no failures, so no file depends on another having run first.

## QA-001: stress-mix contract test failed depending on test order

- **Area:** Test suite: the contract checks in stress-mix-contract.test.ts (no
  product code was wrong)
- **Severity:** low. Only the test was wrong: the product's types matched
  throughout, but the suite failed by chance.
- **Status:** fixed.
- **Repro:** `cd apps/desktop-main && npm run test:main -- --randomize
  --seed=11` (or seed -242006156), on the code of fb9a794.
- **Expected:** the contract test passes in any test order, because the stored
  and renderer types really do match.
- **Actual:** it failed under some `--randomize` seeds: `stoppedBecause`
  printed its union members in a different order once `SecondarySurvivalEntry`
  had been resolved first.
- **Regression tests:**
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/contract-union-order.test.ts` › "contract checks on union types do not depend on lookup order (QA-001) › gives stoppedBecause the renderer contract's four members whichever type was looked up first"
    - `apps/desktop-main/src/__tests__/contract-union-order.test.ts` › "contract checks on union types do not depend on lookup order (QA-001) › reads every stored stress-mix field the same way on a fresh program and after SecondarySurvivalEntry"
    - `apps/desktop-main/src/__tests__/stress-mix-contract.test.ts` › "the stored stress-mix types match what the module emits › still names every field the renderer contract declares"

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

**What the regression test checks:** `contract-union-order.test.ts` builds fresh programs with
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

**Correction (review of af1f6f2):** this section first said that create,
read, update and delete for reports had been checked and were correct, with
listing order correct for all of them. That was wrong. No test saved a
report twice for the same job, which is how the app updates a report, and
that path was broken (QA-006). The same review found QA-007 to QA-009 below.
The suite then grew to 77 tests: 8 new regression tests, plus one coverage
test that checks all nine configuration secrets, not three.

Checked and found correct, no bug:
- create, read and update for drafts, jobs, job logs and reports, with
  reports updated by saving again (correct since QA-006);
- create, read and update for media, export bundles, evidence, experiments,
  decisions and simulation providers;
- delete through deleting the project, for every entity that has no delete
  function of its own (drafts, jobs, job logs, reports, media, export
  bundles); `deleteSimulationProvider` for providers;
- listing order (newest first) for each of them, with ties broken by insertion
  order for jobs and reports (since QA-006 and QA-009). The project's latest
  report is the newest version of the latest analysis's report, not simply
  the report saved last (since QA-011);
- changes to a job that does not exist are refused;
- a job for a project that does not exist is refused;
- queued and running jobs are failed on restart;
- migrations from every older `user_version` (0 to 12) to 13 keep every row,
  and re-running them changes nothing;
- with the OS keychain available, simulation provider keys and all nine
  configuration secrets are never written to the database, its journal or
  `config.json` in plain text;
- exactly what is guaranteed for a provider key saved earlier, while no
  keychain was available: once `createDatabase` returns at the first start
  with a keychain, neither `forge.db` nor `forge.db-wal` holds it in plain
  text, with the database still open (since QA-008, corrected by the review
  of eb919d2). The same holds right after a provider is saved or deleted.
  The keychain is what is checked; a start without one still stores keys as
  given, by design. This holds when no other connection holds a read on the
  database; if one does, the checkpoint cannot finish, and that is logged
  rather than hidden (since QA-013). The app runs one connection and one
  instance, so that is not expected;
- a provider key deleted while it was stored in plain text is overwritten,
  not left in free space: for deletes made by this build onwards since
  QA-010, and for deletes an older build made since QA-012, which cleans
  them out at the first start after the upgrade.

**Correction (review of 22edafc):** two claims above were wrong as first
written. "Listing order … for each of them" counted the project's latest
report as correct, but re-saving an older analysis's report made it the
latest (QA-011). "A provider key deleted while it was stored in plain text
is overwritten" held only for deletes made by this build onwards; a key an
older build deleted stayed in `forge.db` (QA-012).

### QA-002: legacy drafts and parsed ideas read back with fields missing

- **Area:** Persistence (db.ts)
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
- **Expected:** a legacy draft or parsed idea reads back with every field,
  missing ones as empty strings or lists.
- **Actual:** fields the old row never stored came back undefined, and a draft
  stored as JSON null read as null.
- **Regression tests:** "fills the fields a legacy draft never stored with
  empty strings", "reads a draft stored as JSON null as an empty draft, not
  one missing every field", "fills the lists a legacy parsed idea never
  stored with empty lists".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "fills the fields a legacy draft never stored with empty strings"
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "reads a draft stored as JSON null as an empty draft, not one missing every field"
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "fills the lists a legacy parsed idea never stored with empty lists"

### QA-003: a job with damaged logs stops interrupted jobs being failed on restart

- **Area:** Persistence (db.ts)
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
- **Expected:** every interrupted job is marked failed at the next start,
  whatever its logs hold.
- **Actual:** one job with damaged logs or stages threw, and the jobs after it
  stayed running.
- **Regression tests:** "fails every interrupted job on the next start even
  when one of them has damaged logs", "reads a job whose logs or stages are
  not a list or object as empty, and can still log to it".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "fails every interrupted job on the next start even when one of them has damaged logs"
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "reads a job whose logs or stages are not a list or object as empty, and can still log to it"

### QA-004: one damaged row breaks the whole list of attempts, experiments or decisions

- **Area:** Persistence (db.ts)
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
- **Expected:** a damaged row is left out, and the other attempts, experiments
  and decisions are listed.
- **Actual:** one damaged row threw, and the whole list failed to load.
- **Regression tests:** "still lists the other simulation attempts", "still
  lists the other experiments", "still lists the other decisions".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "still lists the other simulation attempts"
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "still lists the other experiments"
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "still lists the other decisions"

### QA-005: a refreshed patent search never answers from the cache again

- **Area:** Persistence (db.ts)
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
- **Expected:** once stale patent results are replaced with fresh ones, later
  searches answer from the cache.
- **Actual:** after a refresh the cache never answered again, so every analysis
  repeated the external search.
- **Regression tests:** "answers from the cache again once stale results have
  been replaced with fresh ones".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "answers from the cache again once stale results have been replaced with fresh ones"

### QA-006: a report updated by saving it again reads back as the original

- **Area:** Persistence (db.ts)
- **Severity:** high. Updates the person asked for silently disappear from
  the report view and exports, and later updates build on the stale copy.
- **Status:** fixed.
- **Description:** the app updates a job's report by calling `saveReport`
  again for the same job: adding the build plan (ipc.ts:3516), the SOPs
  (ipc.ts:4223) and the assumption map (ipc.ts:4303). Each call adds a row.
  `getReportByJob` selected `WHERE job_id = ?` with no `ORDER BY`, so it
  returned the oldest row. The report view (`report:by-job`), the executive
  and pitch-pack PDFs, and the compliance and RFQ exports all read through
  `getReportByJob`, so all of them showed the original report. Each later
  update started from that original, dropping the earlier update.
  `getLatestReport` ordered by `created_at` alone, so two saves in the same
  millisecond came back in no defined order.
- **Repro:** save a report for a job, then save an updated one for the same
  job. `getReportByJob(db, jobId).payload` is the first one.
- **Fix:** `getReportByJob` takes the newest row, `ORDER BY created_at DESC,
  rowid DESC LIMIT 1`. `getLatestReport` uses the same tie-break. Nothing
  outside db.ts reads the reports table.
- **Expected:** a report saved again reads back as the newest version, in the
  view and in every export.
- **Actual:** the first saved version was read back, so the update seemed lost.
- **Regression tests:** "returns the newest report for a job whose report
  was saved again with more in it", "returns the one saved last when two
  reports for a job share a millisecond", and "reads a job's report for the
  view and every export through getReportByJob, never the table directly".
  The last one checks the ipc.ts source; it passed before the fix, and fails
  if the view stops using `getReportByJob`.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "returns the newest report for a job whose report was saved again with more in it"
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "returns the one saved last when two reports for a job share a millisecond"
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "reads a job's report for the view and every export through getReportByJob, never the table directly"

### QA-007: a finished job could be given any status, including a made-up one

- **Area:** Persistence (db.ts)
- **Severity:** medium.
- **Status:** fixed.
- **Description:** `completeJob` wrote whatever status it was given over
  whatever the job had: completed → failed, failed → running, or `"bogus"`.
  This file first said no caller does that. That claim was too strong. In
  pipeline.ts:1131-1146, `completeJob("completed")` is followed by
  `recordRun` and `emit` in the same `try`, and the `catch` calls
  `completeJob("failed")`. The simulation runner (ipc.ts:4842-4876) has the
  same shape, around `ensureSimulationArtifacts`. If anything after the first
  `completeJob` threw, a completed analysis with its report saved was turned
  into a failed one.
- **Repro:** `completeJob(db, id, "completed")`, then
  `completeJob(db, id, "failed")`. The job reads back as failed.
  `completeJob(db, id, "bogus")` is stored as given.
- **Fix:** `completeJob` accepts only `completed`, `failed` or `cancelled`
  and throws for anything else. Once a job has one of those statuses, it is
  returned unchanged and not rewritten. Refusing a second final status by
  returning, not throwing, keeps the pipeline's `catch` from failing in turn.
- **Expected:** a finished job keeps its status; unknown statuses are refused
  and the job is left as it was.
- **Actual:** a completed job could be failed later, a failed one moved back to
  running, and any made-up status was stored.
- **Regression tests:** "keeps a completed job completed when something
  later tries to fail it", "refuses to move a failed job back to running",
  "rejects a status it does not know, and leaves the job as it was".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "keeps a completed job completed when something later tries to fail it"
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "refuses to move a failed job back to running"
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "rejects a status it does not know, and leaves the job as it was"

### QA-008: a provider key saved without a keychain stayed in plain text for ever

- **Area:** Persistence (db.ts)
- **Severity:** medium.
- **Status:** fixed.
- **Description:** when the OS keychain is unavailable, a simulation
  provider's key is stored as given, by design. When the keychain later
  became available, `config.json` was encrypted on its next read, but the
  provider key in the database never was. It stayed readable in `forge.db`.
- **Repro:** with the keychain off, `saveSimulationProvider` with a key. Turn
  the keychain on and restart: the key is still in the raw bytes of
  `forge.db`.
- **Fix:** at startup, `createDatabase` encrypts any provider key still
  stored in plain text when the keychain is available, in one transaction,
  then runs `wal_checkpoint(TRUNCATE)`. `saveSimulationProvider` and
  `deleteSimulationProvider` checkpoint the same way.
- **Correction (review of eb919d2):** the first fix, in eb919d2, did not
  deliver what this entry claimed, "no plain text in the file". The database
  runs in WAL mode, so the encrypted value went to `forge.db-wal` while
  `forge.db` kept the old page with the plain-text key until a checkpoint.
  The app never closes the database and never checkpointed, so the key
  stayed in `forge.db` for the whole session, and after a crash. The test
  missed it because it closed the database, which checkpoints, before
  reading the bytes. It also said `secure_delete` was turned on only for the
  update; that is now set on every open (QA-010).
- **Guaranteed now:** once `createDatabase` returns, with the database still
  open, neither `forge.db` nor `forge.db-wal` holds the old plain-text key.
  Nothing is claimed for a start without a keychain, which stores keys as
  given by design.
- **Expected:** a key stored in plain text is encrypted once the keychain is
  available, and the plain text leaves the file.
- **Actual:** the key stayed in plain text in forge.db for ever.
- **Regression tests:** "encrypts a key stored in plain text once the keychain
  is available, leaving no plain text in the file". It now reads the raw
  bytes of `forge.db` and `forge.db-wal` while the database is still open,
  and looks for the provider key and all nine configuration secrets. It
  still checks all three files after closing. With the checkpoint removed it
  fails: `Received: "sk-live-plaintext-era-0123456789 in forge.db or WAL: true"`.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "encrypts a key stored in plain text once the keychain is available, leaving no plain text in the file"

### QA-010: a provider key deleted while in plain text stayed in the file

- **Area:** Persistence (db.ts)
- **Severity:** low. It needs a key saved while no keychain was available,
  then deleted; anyone who can read the user's files could then find it.
- **Status:** fixed for deletes made by this build onwards. Deletes an
  older build made are fixed by QA-012.
- **Description:** SQLite leaves deleted rows in free pages until they are
  reused. `secure_delete` was off (the default), so a provider key stored in
  plain text and then deleted stayed in `forge.db`. Turning the keychain on
  later did not remove it, because QA-008 only touches rows that still exist.
- **Repro:** with the keychain off, `saveSimulationProvider` with a key, then
  `deleteSimulationProvider`. Restart: the key is still in the raw bytes of
  `forge.db`.
- **Scope of this fix:** it covers deletes made by this build onwards only.
  `secure_delete` does not reach data an older build had already freed, so
  QA-010 alone left those keys in place. QA-012 closes that.
- **Fix:** `createDatabase` sets `PRAGMA secure_delete = ON` on every open,
  so deleted or replaced content is overwritten with zeros. The delete is
  followed by a checkpoint, so the WAL does not keep the key either.
- **Expected:** deleting a provider key removes its text from the database
  file.
- **Actual:** a key deleted while stored in plain text could still be read in
  forge.db.
- **Regression tests:** "overwrites a provider key deleted while no keychain
  was available, so forge.db no longer holds it". It checks `forge.db` and
  its WAL with the database open, then `forge.db` after reopening. With
  `secure_delete` removed (checkpoints kept) it fails.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "overwrites a provider key deleted while no keychain was available, so forge.db no longer holds it"

### QA-009: jobs started in the same millisecond had no defined order

- **Area:** Persistence (db.ts)
- **Severity:** low.
- **Status:** fixed.
- **Description:** `listJobs` and `getLatestJob` ordered by `started_at`
  alone, so jobs started in the same millisecond came back oldest first, and
  `getLatestJob` returned the oldest of them.
- **Repro:** with the clock fixed, create three jobs. `listJobs` returns them
  oldest first.
- **Fix:** both order by `started_at DESC, rowid DESC`.
- **Expected:** jobs started in the same millisecond list newest first, in a
  defined order.
- **Actual:** their order was whatever SQLite returned.
- **Regression tests:** "lists jobs started in the same millisecond newest
  first, the same way every time".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "lists jobs started in the same millisecond newest first, the same way every time"

### QA-011: re-saving an older analysis's report made it the project's latest

- **Area:** Persistence (db.ts)
- **Severity:** medium. The project page and the app's main view show the
  latest report, so after adding a build plan to an older analysis, they
  showed that older analysis instead of the newest one.
- **Status:** fixed.
- **Description:** `getLatestReport` ordered a project's reports by when the
  row was saved. The app updates a report by saving it again, and a user
  can open an older analysis from run history and click "Generate build
  plan". That saved the older job's report last, so it became the project's
  latest report.
- **Repro:** save a report for job 1, then one for job 2, then save job 1's
  report again with a build plan. `getLatestReport` returns job 1's.
- **Fix:** `getLatestReport` orders by the job's start time first (ties by
  job insertion order), then by the report's save time and insertion order.
  It returns the newest version of the latest analysis's report.
  `getReportByJob` still returns the newest version of a job's report.
- **Expected:** the newest analysis stays the project's latest report when an
  older one is saved again.
- **Actual:** re-saving an older analysis's report made it the latest.
- **Regression tests:** "keeps the newest analysis as the latest report when
  an older one gets a build plan". It also checks `getReportByJob` for both
  jobs.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "keeps the newest analysis as the latest report when an older one gets a build plan"

### QA-012: a key an older build deleted in plain text survived the upgrade

- **Area:** Persistence (db.ts)
- **Severity:** medium. A deleted API key stayed readable in `forge.db` for
  anyone who can read the user's files, with no way for the user to clear it.
- **Status:** fixed.
- **Description:** builds before QA-010 ran with `secure_delete` off, so a
  provider key deleted while it was stored in plain text (no keychain) stayed
  in free pages. QA-010's `secure_delete` only covers later deletes, and
  QA-008 only re-encrypts rows that still exist, so the upgrade left that key
  in the file.
- **Repro:** with `secure_delete` off, as an older build ran, insert a
  provider with a plain-text key and delete it. Open with the current build
  and a keychain: the key is still in the raw bytes of `forge.db`.
- **Fix:** at the first start after the upgrade, `createDatabase` rebuilds the
  file once with `VACUUM`, then checkpoints. Only if the checkpoint finished
  does it set a marker in the file's header (`PRAGMA application_id`), so it
  runs once. There is no app-wide settings table, and adding one would need a
  schema change, so the marker is kept in the header. It travels with the
  file, so a restored older copy is cleaned again. A blocked checkpoint or a
  failed `VACUUM` is logged, leaves the marker unset, and is retried at the
  next start. Neither stops the app starting.
- **Expected:** a plain-text key an older build deleted is cleared at the first
  start after the upgrade.
- **Actual:** it survived the upgrade, readable in the database file.
- **Regression tests:** "clears a plain-text key an older build deleted, at
  the first start after the upgrade". It checks `forge.db` and the WAL with
  the database open, all three files after closing, that the file is marked,
  and that the next start does not `VACUUM` again. Also "still starts, logs,
  and finishes the one-time cleanup at the next start when a read blocks it".
  That one failed while the marker was set before the checkpoint had
  finished, a flaw found while writing it.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "clears a plain-text key an older build deleted, at the first start after the upgrade"
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "still starts, logs, and finishes the one-time cleanup at the next start when a read blocks it"

### QA-013: a checkpoint that could not finish was silently ignored

- **Area:** Persistence (db.ts)
- **Severity:** low. It needs another connection holding a read on the
  database. The app runs one connection and one instance, so it is not
  expected in normal use.
- **Status:** fixed.
- **Description:** QA-008's checkpoint after a secret changes ran
  `wal_checkpoint(TRUNCATE)` and ignored the result. When another connection
  holds a read, SQLite does not throw; it returns `busy = 1`, and the old
  page can stay in `forge.db`. The "no plain text" guarantee then silently
  did not hold.
- **Repro:** hold a read transaction on a second connection, then
  `saveSimulationProvider`. The checkpoint returns `busy: 1` and nothing is
  reported.
- **Fix:** a checkpoint that does not finish logs a `[db] checkpoint did not
  finish` warning with SQLite's result, and does not throw. The save itself
  has already succeeded. The one-time cleanup (QA-012) uses the result to
  decide whether to set its marker. While another connection holds a read,
  the startup checkpoint waits SQLite's 5 s busy timeout before giving up.
- **Expected:** a checkpoint that cannot finish is logged, and the save still
  succeeds.
- **Actual:** it was silently ignored.
- **Regression tests:** "logs a blocked checkpoint after saving a provider,
  and the save still succeeds".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "logs a blocked checkpoint after saving a provider, and the save still succeeds"

### QA-014: a secret's write left in the WAL by a crash stayed there after restart

- **Area:** Persistence (db.ts)
- **Severity:** low. It needs no keychain (so the key is written in plain
  text) and a crash in the instant between the write and its checkpoint.
- **Status:** fixed.
- **Description:** QA-008 checkpoints right after every provider save or
  delete. A crash between the write and that checkpoint left the write,
  with the plain-text key, in `forge.db-wal`. The next start only
  checkpointed when it had a key to encrypt or a rebuild to do, so on an
  already upgraded database the key stayed in the WAL until the next save,
  delete or clean exit. Found by the review of d0aa278.
- **Repro:** with no keychain, save a provider with a key and delete it, and
  kill the app before the checkpoint (the test keeps a second connection open
  so closing the writer does not checkpoint). Start again: the key is still
  in `forge.db-wal` with the database open.
- **Fix:** `createDatabase` runs one `wal_checkpoint(TRUNCATE)` at every
  start, after re-encrypting keys and any one-time rebuild. That single
  checkpoint also replaces the two separate ones those steps ran, and the
  QA-012 marker is set only when it finishes. If blocked, it is logged
  (QA-013) and the app still starts.
- **Expected:** a plain-text key a crash left in the WAL is checkpointed away
  at the next start.
- **Actual:** it stayed in the WAL file after restart.
- **Regression tests:** "checkpoints at every start, so a plain-text key a
  crash left in the WAL is gone once the app is open". With the startup
  checkpoint removed it fails, and so do the QA-008, QA-012 and QA-012
  blocked-cleanup tests.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "checkpoints at every start, so a plain-text key a crash left in the WAL is gone once the app is open"

### Guard for QA-012: a blocked one-time rebuild

Not a new bug: a test for the guard added with QA-012. When another
connection holds a write lock, `VACUUM` throws `database is locked`. The
guard logs `[db] could not rebuild …`, leaves the marker unset, and lets the
app start; the next start rebuilds. Test: "logs a VACUUM another connection
blocks, still starts, and rebuilds at the next start". With the guard
removed it fails with `SqliteError: database is locked`. It covers the
catch lines that were uncovered at d0aa278.

### Coverage gap closed: all nine configuration secrets

Not a bug: the code already encrypted all nine `SECRET_FIELDS`, but the
secrets test named only three. The test "writes all nine API keys and tokens
to config.json encrypted, and reads every one back" covers each of them. It
passes now, and fails if any one field is dropped from `SECRET_FIELDS`
(checked with `trellisHfToken` removed, then restored).

### Open, not fixed

Logged from the reviews of eb919d2 and d0aa278. The bugs among them now have QA numbers (see each pointer); the rest are kept as notes, for the reason each gives.

- **A blocked start waits SQLite's busy timeout.** Kept as a note, a limit
  rather than a bug. Severity: low. If another connection holds the database, the startup checkpoint
  waits the default 5 s before giving up and logging. When a write lock
  also blocks the one-time `VACUUM`, that waits too, so that one start can
  take about 10 s. The app runs one connection and one instance, so this is
  not expected. Test: the blocked-cleanup and QA-012 guard tests exercise
  it (about 5 s and 10 s); none asserts a time limit.
- **`saveDraft` reported the wrong field names.** Now QA-062, fixed.
- **A provider edit without a key would drop the stored key.** Now QA-068,
  open, pinned with `it.failing`.
- **A damaged newest report hides older ones.** Kept as a note, by decision
  (see the observation below). Severity: low; it needs a damaged row. See the observation below. Test: "does not
  hand back a report it cannot read" covers a damaged report returning
  nothing; no test covers an older readable report being hidden.

- **An undecryptable configuration secret is dropped on read, then erased on
  save.** Now QA-069, open, pinned with `it.failing`.
- **Migrations are not run in a transaction.** Kept as a note: the next start
  re-runs a step safely, so nothing is left broken. Severity: low.
  `runMigrations` runs each step's DDL and the `user_version` update as
  separate statements. A crash part-way through one step could leave its
  tables created but the version not bumped. Each step uses
  `CREATE TABLE IF NOT EXISTS`, so the next start re-runs it safely. No test
  simulates a crash mid-migration.
- **A throw after completion still leaves a failure trail on a completed job.**
  Now QA-074, open, pinned with `it.failing`.

### Observations, not fixed (no reachable bug)

- **A provider edit without a key would drop the stored key:** now QA-068,
  open, pinned with `it.failing`.
- **Keys are plain text without a keychain:** when the OS keychain is
  unavailable, `protectLocalSecret` stores keys as given, by design. Since
  QA-008 they are encrypted at the first start with a keychain, and since
  QA-010 deleted ones are overwritten.
- **No tie-break in other lists:** `listProjects`, media, export bundles,
  experiments, decisions, attempts and evidence snapshots order by time
  alone, so rows saved in the same millisecond list oldest first. Not
  reachable at that speed from the UI.
- **A damaged newest report hides older ones:** if the newest report row for
  a job or project cannot be read, `getReportByJob` and `getLatestReport`
  return nothing, even when an older readable report exists. Not fixed: it
  needs a damaged row, and serving an older report silently could also
  mislead.

## IPC bridge (preload.cts, ipc.ts)

`apps/desktop-main/src/__tests__/ipc-bridge.test.ts` (70 tests; 27 when this section was first written) runs the real
preload against a mocked `contextBridge` and `ipcRenderer`, and the real
handlers from `registerIpcHandlers` against a mocked Electron, a real database
and a real config file in a fresh temp folder per test. The pipeline and the
Codex app server are mocked at their module boundary. The tests were written
from the item spec before any code change; 15 failed first. Two failures were
mistakes in the tests, not bugs, and were corrected:
- the config test saved a patent key without a patent server address, which
  `config:save` rightly refuses;
- the wrong-types test expected `project:delete(42)` to throw. It is a no-op:
  42 matches no project, and an array id binds like the string inside it, so
  it gains nothing. The test now asserts what matters, that no other project
  changes.

The other 13 failures were five real bugs, QA-015 to QA-019 below. Each
regression test failed before its fix and passes after it.

Checked and found correct, no bug:
- the preload exposes 83 methods and the platform string: `ping`, which
  calls no channel, 4 that listen for events, and 78 that each invoke one
  fixed channel. There is no generic `invoke`, `send` or `on`.
  Channel-shaped arguments never change the channel. The 78 invoked channels
  and 4 listened channels are exactly the allow-list in the test. Every
  allowed channel has a handler (`shell:set-theme` in main.ts). The one
  handler registered but not exposed is `idea:parse-freetext`, which the
  renderer cannot reach;
- `config:get` and `config:save` return all nine keys as the placeholder,
  and sending the placeholder back keeps the stored key. Simulation provider
  responses carry `apiKeyConfigured`, never the key. `setup:detect` and
  `setup:connect` do not echo keys from the environment or the one just
  saved;
- there is no live licence key in the config, the database or the
  handlers. Builds before 1b31a2f stored one, `licenseKey`, in config.json;
  since QA-022 it is dropped before config reaches the renderer. A test fails
  if a licence key appears anywhere else;
- `shell:show-export` reveals only files inside the two export folders,
  judged by where a file really is, so a link leading out is refused (since
  the review of 553e422);
- `analysis:start` refuses before the disclaimer is accepted and passes the
  job, project and options to the pipeline; `analysis:cancel` aborts the
  pipeline's signal and logs it; a cancel for an unknown or finished job
  answers `not-running` and changes nothing; an empty id is refused.

### QA-015: the Codex sign-in opened any address the app server gave, not only web pages

- **Area:** IPC bridge (ipc.ts, the handlers the renderer calls); the Codex
  sign-in
- **Severity:** medium. The address comes from the local Codex app server,
  not from a web page, so it needs a misbehaving or replaced Codex binary.
  But `shell.openExternal` with `file:`, `smb:` or another app's scheme
  opens a local file, a network share or another app.
- **Status:** fixed.
- **Description:** `codex:login` passed `login.authUrl` straight to
  `shell.openExternal`. Every other link the app opens (main.ts) is limited
  to http(s); this one was not.
- **Repro:** make `startChatGptLogin` return
  `{ authUrl: "file:///etc/passwd" }` and invoke `codex:login`. The address
  is handed to `shell.openExternal`.
- **Fix:** the address must parse as an http: or https: URL. Otherwise the
  login is cancelled and the call is refused with "The sign-in page must be
  an http(s) address."
- **Expected:** only an https sign-in page is opened; any other address is
  refused and the login cancelled.
- **Actual:** any address the app server gave was opened, including non-web
  schemes.
- **Regression tests:** "never opens %s, and cancels the login", for
  `file:///etc/passwd`, `javascript:alert(1)`, a `data:` page,
  `forge-app://index.html`, `smb://attacker.example/share`, `ms-settings:`
  and "not a url"; and "opens an https sign-in page".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "non-http(s) URLs to shell.openExternal › never opens %s, and cancels the login"
      (an `it.each` whose cases include "not a url")
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "opens an https sign-in page"

### QA-016: a bundle export wrote to any path the renderer named

- **Area:** IPC bridge (ipc.ts, the handlers the renderer calls); bundle export
- **Severity:** high. Any code running in the renderer could overwrite any
  file the user can write (for example `~/.bashrc`) with a zip, or create
  folders anywhere.
- **Status:** fixed for `destination` only at 7fa6497; fully fixed with
  QA-020. The review of 7fa6497 found the bundle's file name is built from
  `projectId`, so a hostile project id with a real job id still wrote outside,
  with no destination or inside a picked folder. QA-020 closes that.
- **Description:** `report:export-bundle` wrote to `payload.destination` as
  given. The renderer only ever sends the path the save dialog returned, but
  the handler did not check that.
- **Repro:** invoke `report:export-bundle` with `destination` set to an
  existing file outside any export folder. The file is replaced by the zip.
- **Fix:** `dialog:pick-export-destination` remembers each path the person
  chooses this session. `report:export-bundle` accepts only one of those, or
  no destination (the app's own folder), and refuses anything else with
  "Choose the export destination in the save dialog first." The renderer's
  flow and the web build, whose dialog goes through the same handler, work
  unchanged.
- **Expected:** a bundle is written only where the person chose in the save
  dialog.
- **Actual:** it was written to whatever path the renderer named.
- **Regression tests:** "writes a bundle only where the person chose in the
  save dialog, never to a path the renderer made up".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "writes a bundle only where the person chose in the save dialog, never to a path the renderer made up"

### QA-017: a model could be loaded from a sibling folder whose name starts the same

- **Area:** IPC bridge (ipc.ts, the handlers the renderer calls);
  media:load-model
- **Severity:** low. Only `.obj` and ASCII `.stl` files are read.
- **Status:** fixed.
- **Description:** `media:load-model` checked the path with
  `startsWith(userDataRoot)`. A sibling such as `…/Forge-other` next to
  `…/Forge`, reached directly or as `…/Forge/../Forge-other/model.obj`,
  passed the check.
- **Repro:** put `model.obj` in a folder next to the app's data folder whose
  name starts with the same name, and invoke `media:load-model` with that
  path. Its contents are returned.
- **Fix:** the check compares by path segments (`path.relative`), as
  `shell:show-export` and main.ts already do.
- **Expected:** a model is loaded only from inside the app's data folder.
- **Actual:** a sibling folder whose name starts the same (`<userData>-other`)
  was accepted.
- **Regression tests:** "loads a model only from inside the app's data
  folder, not a sibling whose name starts the same".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "loads a model only from inside the app's data folder, not a sibling whose name starts the same"

### QA-018: drafts and parsed ideas were stored with fields of any type

- **Area:** IPC bridge (ipc.ts, the handlers the renderer calls); drafts and
  parsed ideas
- **Severity:** low. The renderer sends the right shape; a wrong one later
  breaks the screens and the pipeline that read it (for example `.trim()` on
  a number, `.map` on a string).
- **Status:** fixed.
- **Description:** `draft:save` and `parsed:save` stored whatever object they
  were sent, as JSON, including numbers, objects and extra keys.
- **Repro:** invoke `draft:save` with `{ title: 42, summary: { nested: true } }`.
  `draft:get` returns `title: 42`.
- **Fix:** both handlers check the shape first. A draft's seven fields must
  be text; a parsed idea's title and summary must be text and its other five
  fields lists of text. A missing field is stored empty, unknown keys are
  dropped, and anything else is refused with a message naming the fields.
- **Expected:** fields that are not text, and lists that are not lists of text,
  are refused and nothing is stored.
- **Actual:** fields of any type were stored.
- **Regression tests:** "rejects a draft whose fields are not text, and
  stores nothing", "rejects a parsed idea whose lists are not lists of text,
  and stores nothing".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "rejects a draft whose fields are not text, and stores nothing"
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "rejects a parsed idea whose lists are not lists of text, and stores nothing"

### QA-019: no limit on the size of what the renderer sends

- **Area:** IPC bridge (ipc.ts, the handlers the renderer calls); request size
- **Severity:** low. It needs hostile code in the renderer; the effect is a
  bloated database and a stalled main process, not a leak.
- **Status:** fixed.
- **Description:** no handler limited the size of its input. A 2 MB project
  name or draft field was stored as given.
- **Repro:** invoke `project:create` with a 2,000,000-character name. The
  project is created with that name.
- **Fix:** inside `registerIpcHandlers`, `ipcMain` is a wrapper that checks
  every request before its handler runs. A text field over 1,000,000
  characters, or nesting deeper than 32 levels, is refused with "Request to
  <channel> is too large". Binary data (`media:save-video`) is not limited
  by it.
- **Expected:** an oversized name or field is refused and nothing is created or
  stored.
- **Actual:** there was no limit: a 2 MB project name or draft field was
  stored.
- **Regression tests:** "rejects a 2 MB project name, and creates no
  project", "rejects a 2 MB draft field, and stores nothing".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "rejects a 2 MB project name, and creates no project"
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "rejects a 2 MB draft field, and stores nothing"

### Corrections (review of 7fa6497)

The review found four claims in this section and in TEST_PLAN.md were false:
- QA-016 was marked fixed, but a hostile `projectId` still escaped (QA-020);
- E-27 said writing a bundle stays inside its folder, false for the same
  reason;
- E-26 said wrong-typed ids never start a job. `analysis:start` accepted
  `{ projectId: [id] }` once the disclaimer was accepted; the test passed only
  because it never accepted the disclaimer (QA-021). E-26 also said the size
  limit is refused "on every channel" while two channels were tested; a test
  now sends an oversized field to every registered channel;
- "there are no licence keys in the config" was false for config files from
  builds before 1b31a2f (QA-022).

The test "has no licence key anywhere to redact" asserted that false claim,
so it was corrected rather than kept: renamed "has no live licence key, and
the one old builds stored is only ever dropped", it still fails if a licence
key appears in ipc.ts or db.ts, and in env.ts allows only the retired-field
list, which it requires to be dropped. Two mistakes in the new tests were also
corrected before the fixes: a stray-file check walked all of `/tmp` and hit an
unreadable folder, and now checks the app's folder and its siblings.

The review also showed main.ts's link handling was correct but untested. It
now lives in `shell.ts` as `toWebUrl` and `openWebLink`, used by main.ts for
page links, new windows and menu items, and by `codex:login`; the tests run
it with file:, javascript:, data:, the app's schemes, smb:, other app schemes,
a malformed address and an empty string.

### QA-020: ids from the renderer steered files outside the app's folders

- **Area:** IPC bridge (ipc.ts, the handlers the renderer calls); file paths
  built from ids
- **Severity:** high. Code in the renderer could write files anywhere the
  user can write, some with bytes it chose (`media:save-video`).
- **Status:** fixed. First marked fixed at 553e422 for six channels; the
  review of 553e422 found three more that still wrote outside
  (`simulation:export-bom`, `simulation:generate-infographic`,
  `cad:generate-trellis`), now fixed with the same helpers.
- **Description:** nine handlers built file names from the project or job id
  they were sent: `media:save-video`, `media:generate-image`,
  `cad:export-stl`, `cad:generate-blueprint`, `cad:generate-preview`,
  `report:export-bundle`, `simulation:export-bom`,
  `simulation:generate-infographic` and `cad:generate-trellis`. The BOM and
  infographic fell back to the project's latest report when the job did not
  exist, so a made-up job id still produced a file; Trellis checked neither
  id. An id containing `../` segments led out of the
  media or export folder. Most failed only after the file was written, on a
  foreign key error.
- **Repro:** invoke `media:save-video` with a real project id and
  `jobId: "x/../../../<somewhere>/pwn"`. A `pwn-<time>.webm` holding the
  renderer's bytes is written there. For `report:export-bundle`, a real job
  id and a hostile `projectId` do the same with the zip.
- **Fix:** two shared helpers. `requireProjectJob` runs first in all nine
  handlers: both ids must be text and name a job that exists and belongs to
  that project. Real ids are UUIDs made by the app, so no id with `..`, a
  separator, a drive letter or an absolute path passes, and a real job paired
  with another project is refused. `confinedPath` is used for every file the
  nine write: the resolved path must stay inside its folder by path segments
  and by real path, and must not be a symbolic link a write would follow.
- **Other ids, checked:** the compliance and RFQ packs, the executive PDF
  and reel, the pitch pack, the analysis PDF, the SOP and the assumption map
  look the job or report up first and refuse an unknown id before writing
  (found by the review of 553e422).
- **Also:** `shell:show-export` checked a path by its name only, so a
  symbolic link inside the export folder that led out of it was revealed. It
  now also requires the file's real path to be inside a real export folder.
- **Expected:** a hostile or mismatched project or job id is refused and
  nothing is written; links in the export folder are not followed.
- **Actual:** ids such as `../..` steered writes outside the app's folders.
- **Regression tests:** "%s refuses a hostile or mismatched project or job
  id, and writes nothing outside" for each of the nine channels (two
  `it.each` tables), with `../`
  out to an absolute place, an absolute path, `a/b`, `a\b`, `C:\…`, `""`,
  42, null, `{}` and an array, as project id and as job id; "does not follow
  a symbolic link planted where an export is written", "%s does not write
  through a symbolic link planted at its file name" (the three later
  channels), "does not reveal a link in the export folder that points outside
  it"; and, as controls, "still saves a video and exports a model for a real
  project and job" and "still exports a bill of materials, an infographic and
  a Trellis mesh for a real project and job".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "%s refuses a hostile or mismatched project or job id, and writes nothing outside"

### QA-021: more handlers accepted payloads of the wrong type

- **Area:** IPC bridge (ipc.ts, the handlers the renderer calls)
- **Severity:** medium.
- **Status:** fixed.
- **Description:** QA-018 checked drafts and parsed ideas only. The review
  found:
  - `analysis:start({ projectId: [id] })` started a job and passed the array
    to the pipeline;
  - `decisions:add` and `experiments:save` stored any type, and any status,
    such as `"bogus"`;
  - `config:save("hello")` was treated as an empty config, resetting every
    setting except the keys;
  - `project:rename(id, 42)` renamed the project "Untitled project", losing
    its name.
- **Repro:** each of the calls above.
- **Fix:**
  - `analysis:start` requires a text project id;
  - `decisions:add` requires text for the decision, owner and rationale, and
    a status of approved, hold, rejected or needs-review;
  - `experiments:save` requires a title, a status of planned, running,
    passed or failed, text for its notes and a finite number for its cost.
    It still accepts the timestamps the renderer sends;
  - `config:save` refuses anything that is not an object;
  - `project:rename` refuses a name that is not text.
- **Expected:** payloads of the wrong type are refused, and nothing changes.
- **Actual:** several handlers accepted them: a job started for a non-text id,
  decisions, experiments and config stored with wrong types.
- **Regression tests:** "does not start a job for a project id that is not
  text, even with the disclaimer accepted", "refuses a decision with fields
  of the wrong type or an unknown status, and stores nothing", "refuses an
  experiment with fields of the wrong type or an unknown status, and stores
  nothing", "refuses a config that is not an object, and keeps the settings
  as they were", "refuses to rename a project to something that is not text,
  and keeps its name".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "does not start a job for a project id that is not text, even with the disclaimer accepted"
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "refuses a decision with fields of the wrong type or an unknown status, and stores nothing"
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "refuses an experiment with fields of the wrong type or an unknown status, and stores nothing"
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "refuses a config that is not an object, and keeps the settings as they were"
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "refuses to rename a project to something that is not text, and keeps its name"

### QA-022: an old build's licence key was sent to the renderer

- **Area:** IPC bridge (ipc.ts, the handlers the renderer calls); config:get
- **Severity:** low. Only for people who ran a build from before 1b31a2f,
  whose config.json still holds the key; the next settings save dropped it.
- **Status:** fixed.
- **Description:** builds before 1b31a2f stored `licenseKey` in config.json.
  The field was removed from the config type but not from old files, and
  `loadConfig` returns fields it does not know, so `config:get` returned it.
- **Repro:** write a config.json with `"licenseKey": "FAI1.…"` and invoke
  `config:get`. The key is in the response.
- **Fix:** `redactConfigSecrets`, which every config response passes through,
  drops retired fields (`licenseKey`).
- **Expected:** a legacy `licenseKey` from an old config.json is not returned
  to the renderer.
- **Actual:** it was sent to the renderer.
- **Regression tests:** "does not return a legacy licenseKey from an old
  config.json".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "does not return a legacy licenseKey from an old config.json"

### Tests added for what the review found untested

Not bugs; each passed when added, so each was shown to fail on a planted
defect instead (then restored):
- "saves and reads back a valid draft and a valid parsed idea through the
  handlers" (including a 280,000-character description) fails if a valid
  draft loses a field;
- "refuses an oversized text field on every registered channel, before its
  handler runs" fails if one channel skips the size check;
- "never opens %s" (ten addresses) and "opens http and https pages, and
  reports an opener that fails" fail if the link rule allows `file:`; "is
  what main.ts uses for page links, new windows and menu items" checks main.ts
  has one `shell.openExternal`, through the helper.

### Corrections (review of 553e422)

- QA-020 was marked fixed but covered six of the nine channels that build
  file names from ids; it now covers all nine.
- This section said the test file had 27 tests; it has 70.
- E-27 claimed every export stays inside its folder; that was true only for
  the channels it named. It now names all nine.
- The test "type-checks ipc.ts for the web build too" first only searched
  ipc.ts for the type name, which matched a comment. It was replaced, before
  the commit, by a real compile of ipc.ts with the web build's settings, a
  stronger check; it was shown failing on the old type first.

### QA-023: more wrong types: video bytes, run status, disclaimer id, settings values

- **Area:** IPC bridge (ipc.ts, the handlers the renderer calls)
- **Severity:** medium (the video case could fill the disk).
- **Status:** fixed.
- **Description:**
  - `media:save-video` passed `data` to `new Uint8Array(data)`, so a number
    became that many zero bytes (300,000,000 wrote a 300 MB file), a string a
    0-byte file and `{length: 3}` a 3-byte file. There was no size limit.
  - `run:record(id, 42)` stored the status 42.
  - `settings:accept-disclaimer([id])` accepted the disclaimer for `id`.
  - `config:save({anthropicApiKey: 42})` failed with "value?.trim is not a
    function".
- **Repro:** each call above.
- **Fix:**
  - The video must be an ArrayBuffer (what the renderer sends), a typed
    array, or the same bytes as base64 text; it must not be empty and at most
    100 MB (`MAX_VIDEO_BYTES`).
  - `run:record` takes only the statuses the pipeline records: completed,
    cancelled, failed.
  - `settings:accept-disclaimer` requires a text id.
  - `config:save` names the setting: "The setting anthropicApiKey must be
    text." Every setting is text, a number or true/false; no build has
    stored anything else, checked in the history of the config type.
- **Expected:** video bytes, run status, disclaimer id and settings values of
  the wrong type are refused with a message naming them.
- **Actual:** they were accepted; a video of any size could be written.
- **Regression tests:** "saves a video only from real bytes of a sane size,
  and writes nothing otherwise", "records a run only with a status the
  pipeline uses", "accepts the disclaimer only for a project id that is
  text", "names the setting when a value has the wrong type, and keeps the
  settings as they were".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "saves a video only from real bytes of a sane size, and writes nothing otherwise"
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "records a run only with a status the pipeline uses"
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "accepts the disclaimer only for a project id that is text"
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "names the setting when a value has the wrong type, and keeps the settings as they were"

### QA-024: the size limit was per field, not per request

- **Area:** IPC bridge (ipc.ts, the handlers the renderer calls); request size
- **Severity:** low.
- **Status:** fixed.
- **Description:** QA-019 limited each text field to 1,000,000 characters,
  but a request could hold many: a draft with seven fields of 999,999
  characters (about 7 MB) was accepted and stored.
- **Repro:** `draft:save(id, {title: "d".repeat(999_999), …seven fields})`.
- **Fix:** a request's text, field names included, may add up to at most
  2,000,000 characters (`MAX_IPC_TOTAL_TEXT`), checked on every channel
  before its handler runs. Binary video data is not counted; QA-023 limits it.
- **Expected:** a request whose text adds up to too much is refused, even with
  every field under its own limit.
- **Actual:** the limit was per field only.
- **Regression tests:** "refuses a request whose text adds up to too much,
  even with every field under the limit (QA-024)".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "refuses a request whose text adds up to too much, even with every field under the limit (QA-024)"

### QA-025: two videos saved in the same millisecond overwrote each other

- **Area:** IPC bridge (ipc.ts, the handlers the renderer calls);
  media:save-video
- **Severity:** low.
- **Status:** fixed.
- **Description:** video files were named `simulation-<job>-<time in ms>.webm`,
  so a second save in the same millisecond replaced the first file while
  both media records pointed at it.
- **Repro:** save two videos with `Date.now` fixed.
- **Fix:** the name has a random part, and the file is written with `wx`, so
  an existing file is never replaced.
- **Expected:** two videos saved in the same millisecond get different files.
- **Actual:** the second overwrote the first.
- **Regression tests:** "gives two videos saved in the same millisecond
  different files (QA-025)".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "gives two videos saved in the same millisecond different files (QA-025)"

### QA-026: ipc.ts did not compile for the web build

- **Area:** IPC bridge (ipc.ts, the handlers the renderer calls); the web
  build's type check
- **Severity:** low (the web server runs under tsx, which does not type-check;
  `npm run build:web` runs the type check and failed).
- **Status:** fixed.
- **Description:** 7fa6497 typed the handler's event as
  `Electron.IpcMainInvokeEvent`. The web build compiles ipc.ts against its
  Electron shim, which has no such type: "Namespace 'global.Electron' has no
  exported member 'IpcMainInvokeEvent'".
- **Repro:** `npm run typecheck:web`.
- **Fix:** the event type is taken from the `ipcMain` ipc.ts is built with.
- **Expected:** ipc.ts type-checks for the web build too.
- **Actual:** it did not compile under the web build's settings.
- **Regression tests:** "type-checks ipc.ts for the web build too". The web
  type check still fails on `labs/redesign.ts(1090)`, from 47bd4012, before
  this branch; not part of this item.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "type-checks ipc.ts for the web build too"

### QA-027: a video saved from the web build is empty

- **Area:** Web build: the web shim (web-shim.ts) and media:save-video
- **Severity:** medium (web build only).
- **Status:** open.
- **Description:** the web shim sends `media:save-video` as JSON, which turns
  the ArrayBuffer into `{}`. Before QA-023 that saved a 0-byte file; now it is
  refused with "The video must be sent as its bytes", which is at least
  visible. The handler accepts base64 text, but the shim cannot simply send
  it: a request's text is limited to 1,000,000 characters per field
  (QA-019), about 750 KB of video, and a real timelapse is larger. A proper
  fix is a binary upload route in the web server.
- **Repro:** in the web build, record and save a simulation video.
- **Expected:** a video saved from the browser version arrives with its bytes
  and is stored.
- **Actual:** the shim sends every call as JSON, which turns the ArrayBuffer
  into `{}`; the handler refuses it (HTTP 500, "The video must be sent as its
  bytes").
- **Regression test:** the open finding is pinned by the `it.failing` test
  below, with a comment naming QA-027 above it. It fails while the finding is
  open; once it is fixed the test passes, `it.failing` reports that as a
  failure, and this entry must be updated. It calls web-shim.ts's own
  `window.forge.saveReportVideo`, with the shim's fetch carried to the real
  server, so a fix in the shim or the server makes it pass: with a stand-in
  fix (the shim sending the bytes as base64) the plain `it` passed and the
  `it.failing` turned red. The handler's own refusal of
  anything but real bytes is covered, and passes, in "saves a video only from
  real bytes of a sane size, and writes nothing otherwise" (QA-023).
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/journeys-e2e.test.ts` › "QA-027: a video saved from the browser version arrives with its bytes and is stored"

### QA-028: loading a model follows a link that leads out of the app's folder

- **Area:** IPC bridge (ipc.ts, the handlers the renderer calls);
  media:load-model
- **Severity:** low. It only reads, the file must be a model the app can
  parse, and the renderer cannot create links: someone would need to place
  the link on disk first.
- **Status:** fixed. `media:load-model` now calls `isRealPathInside` after the
  check by name, so a link inside the folder is judged by where it really
  leads, as `shell:show-export` already did. The `it.failing` pin was removed
  when the test started passing.
- **Description:** `media:load-model` checked that the path it is given is
  inside the app's data folder by name (QA-017), but not where the file
  really is. A symbolic link inside the folder that points to a file outside
  it is read and returned. `shell:show-export` checks the real path since the
  review of 553e422; `media:load-model` does not yet.
- **Repro:** create `<userData>/media/link.stl` as a link to an `.stl` file
  outside the app's folder, then invoke `media:load-model` with that path. The
  outside file's contents are returned (found by the review of 83c4e84).
- **Expected:** a model whose real location is outside the app's folder is
  refused, as `shell:show-export` already does.
- **Actual:** a link inside the app's folder that points outside it is
  followed, and the outside file is read and returned.
- **Regression test:** the test below, named for QA-028, now guards the fix: it
  plants the link and expects the read to be refused.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "QA-028: refuses a model whose link inside the app's folder leads to a file outside it"

### Observations, not fixed

- **Base URLs are returned as entered.** If someone typed credentials into a
  server address (`https://user:pass@host`), `config:get` returns them; only
  the nine key fields are masked. Kept as a note, not a bug: the Settings
  screen shows the person the address they typed, and masking it would break
  editing it. The place it leaked, the network error, is QA-064 (fixed).
- **`shell:show-export` refuses a file whose name starts with two dots.** It
  tests `relative.startsWith("..")`, so `exports/..report.zip` is refused. It
  only errs on the safe side, and no export is named that way.
- **Some wrong-typed ids are still coerced, not refused.** `project:delete(42)`
  is a no-op and `project:create(42)` names the project "Untitled project".
  Neither changes anything it should not, which the tests check.
  `project:rename` no longer coerces (QA-021).
- **`media:load-model` follows a link inside the app's folder that leads
  out.** Was QA-028; now fixed, and guarded by the test named for it.
- **The three later channels' other file names still use the time in
  milliseconds** (BOM, infographic, Trellis). Now QA-075, open, pinned with
  `it.failing`.

## HTTP integrations (AI providers and online services)

`apps/desktop-main/src/__tests__/integrations-http.test.ts` (451 tests) replaces
global fetch in every test and runs the real clients:

- the AI providers: Anthropic; Meridian, the local Claude gateway that speaks
  Anthropic's API; OpenAI; and OmniRoute, the OpenAI-compatible route used for
  Ollama, llama.cpp and other local servers. There is no separate Gemini or
  Ollama client in this codebase; Codex talks to its app server over stdio,
  not HTTP, so it is not here;
- the connection tests for each provider;
- patent search, the external simulation engine (run and health check), the
  local image server (SD WebUI), OpenAI images (base64 and download), and the
  local Claude gateway's health check;
- the HTTP calls ipc.ts makes itself: `openai:list-models`, `cad:check-trellis`
  and `cad:check-trellis-auth`;
- a whole analysis in demo mode, with every online service configured;
- the public databases the labs read (labs/external-data.ts, labs/biomed.ts),
  the labs with research off, each feature's off switch, the token budget a
  local model is asked for, and the network guard every test runs under.

Retries and timeouts run in virtual time (Jest's fake timers), so the waits
between attempts are measured, not slept. After every test, everything
written to the console is checked for each test key.

### Checked and found correct

- each provider sends one request to the right address with the key in the
  right header, and returns the reply's text;
- 401 and 403 fail at once, without a retry, naming the status;
- 408, 409, 425, 429, 500, 502, 503 and 504 are retried, waiting 600 ms and then
  1,200 ms or more (plus jitter), and the last failure names the status. 529
  was not retried until QA-043. (This line said "429 and 5xx", which was
  broader than the list; corrected after the review of 59a8ac5.)
- a server that never answers times out on each attempt and fails with
  "Request timed out after …ms" after the retries;
- a cancel during a request stops it at once and sends nothing more;
- a reply with no text fails as "missing content";
- demo mode runs a whole analysis with an Anthropic and an OpenAI key, a second
  opinion, web research, patent search, an external simulation engine, OpenAI
  images and Trellis all configured, and makes no fetch call and opens no
  socket;
- nothing in these modules writes a key to the console.

### QA-029: a key the server echoed back ended up in errors and in what the renderer was sent

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients)
- **Severity:** medium. Errors from these calls are shown in the app, written
  to job logs, and returned to the renderer.
- **Status:** fixed.
- **Description:** every client put the server's error body into its error
  message as received: Anthropic, OpenAI and their connection tests, patent
  search, the external simulation engine and its health check, the OpenAI model
  list, and the Trellis checks, which also return the body to the renderer as
  `message`. Proxies, local gateways and self-hosted engines often echo the key
  they were sent ("Incorrect API key provided: sk-…", "token … rejected"), so
  the full key reached the error.
- **Repro:** answer any of these calls with 401 and a body containing the key.
  The key appears in the thrown message (or in `message` for the health checks).
- **Fix:** `readErrorBody(response, secrets)` in http.ts reads the body and masks
  each key the call sent; every call site above uses it with its own keys
  (both Trellis keys for the Trellis calls).
- **Expected:** no error, health check or model list shows the key, even when
  the server echoes it back.
- **Actual:** a key the server echoed appeared in errors and in what the
  renderer was sent.
- **Regression tests:** "never returns a key in an error, even when the server
  echoes it back" (each provider), "%s: passes on 200, fails on 401 without the
  key in the message" (connection tests), "fails on 401 at once, retries 429 and
  5xx, and never shows the key" (patent search), "fails on 401 at once and on
  5xx after retries, never showing the key" and "the health check reports up or
  down without the key in what it returns" (external simulation), "lists OpenAI
  models, and never returns the key in an error", "checks Trellis and its token
  without returning either key".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "never returns a key in an error, even when the server echoes it back"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "%s: passes on 200, fails on 401 without the key in the message"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "fails on 401 at once, retries 429 and 5xx, and never shows the key"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "fails on 401 at once and on 5xx after retries, never showing the key"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "the health check reports up or down without the key in what it returns"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "lists OpenAI models, and never returns the key in an error"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "checks Trellis and its token without returning either key"

### QA-030: a request went out with no key, carrying the idea with it

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients)
- **Severity:** medium. The idea's text was sent to the provider in a request
  certain to be refused.
- **Status:** fixed.
- **Description:** the Anthropic and OpenAI clients (chat and images), both
  connection tests and patent search sent their request with an empty or
  blank key (`x-api-key: ""`, `Bearer `). The usual path resolves no provider
  without a key, but these clients are also built directly (second opinion,
  connection tests, patent search), and each retried the refusal.
- **Repro:** `createAnthropicClient({ apiKey: "" }).chat([...])`: fetch is called
  with the prompt.
- **Fix:** each refuses before sending: "No Anthropic API key is set. Add one in
  Settings.", and the same for OpenAI and patent search. Local servers that need
  no key (Meridian, OmniRoute, SD WebUI) are unchanged and tested.
- **Expected:** with no key set, a provider that needs one is not called, and
  the idea is not sent.
- **Actual:** the request went out with no key, carrying the idea.
- **Regression tests:** "%s refuses without a key and sends nothing" (eight
  cases), and as a control "local servers that need no key still work without
  one".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "%s refuses without a key and sends nothing"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "local servers that need no key still work without one"

### QA-031: a cancel during the wait before a retry was ignored until the wait ended

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients)
- **Severity:** low. Cancelling an analysis while a provider was rate-limiting
  or failing took up to four seconds per call to take effect.
- **Status:** fixed.
- **Description:** `requestWithRetry` checked the cancel signal before and after
  the backoff wait, but the wait itself (`setTimeout`) did not listen to it.
- **Repro:** answer 503, cancel 50 ms later: the call ends 600 ms later, not at
  once.
- **Fix:** the wait rejects with an AbortError the moment the signal aborts.
- **Expected:** a cancel during the wait before a retry stops the call at once.
- **Actual:** it waited until the retry delay ended.
- **Regression tests:** "stops at once when cancelled while waiting to retry"
  (each provider).
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "stops at once when cancelled while waiting to retry"

### QA-032: Retry-After was ignored

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients)
- **Severity:** low. A rate-limited provider that asks for more than about two
  seconds was retried too early, and the call failed with 429 when waiting
  would have worked.
- **Status:** fixed.
- **Description:** on 429 and 503 the backoff was always 600 ms, then 1,200 ms,
  whatever the server's Retry-After said.
- **Repro:** answer 429 with `Retry-After: 3`, then 200: the second request
  came 600 ms later.
- **Fix:** the wait is the larger of the backoff and Retry-After, in seconds or
  as an HTTP date. Asked to wait more than 30 seconds (`maxRetryAfterMs`), the
  call returns the 429 at once instead of sitting there.
- **Expected:** the client waits as long as Retry-After asks, in seconds or as
  a date, and gives up past its limit.
- **Actual:** Retry-After was ignored.
- **Regression tests:** "waits as long as the server asks, in seconds or as a
  date, and gives up at once when that is too long".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "waits as long as the server asks, in seconds or as a date, and gives up at once when that is too long"

### QA-033: a reply that was not JSON failed without saying which service sent it

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients)
- **Severity:** low.
- **Status:** fixed.
- **Description:** a 200 with an HTML error page, an empty body or cut-off JSON
  failed with the parser's own message ("Unexpected token '<', \"<html>…\" is
  not valid JSON", "Unexpected end of JSON input"), which named no service and
  quoted the start of the body. An analysis calls several services, so the log
  did not say which one had failed.
- **Repro:** answer a provider call with 200 and `<html>…</html>`.
- **Fix:** `readJson(response, service)` in http.ts: "Anthropic sent a reply
  that could not be read: it is not valid JSON (status 200)." Used by every
  client above and by the OpenAI model list and Trellis in ipc.ts.
- **Expected:** a reply that is not JSON fails with the name of the service
  that sent it.
- **Actual:** it failed with a bare parser error.
- **Regression tests:** "rejects %s sent as a success, naming the service"
  (three bodies, each provider), "names the service when the reply is not
  JSON" (patent search), "names the service when the reply is not JSON, and
  treats JSON null as no result" (external simulation), "fails clearly on a
  missing image, a 5xx and a reply that is not JSON" (local image server).
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "rejects %s sent as a success, naming the service"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "names the service when the reply is not JSON"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "names the service when the reply is not JSON, and treats JSON null as no result"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "fails clearly on a missing image, a 5xx and a reply that is not JSON"

### Mistakes in the new tests, corrected before the fixes

- `respond()` first chose a reply by the number of calls in the whole test, so
  a second `respond()` in one test started part-way through its list; each
  `respond()` now counts its own calls.
- `Math.random` was fixed at 0 to remove jitter, which sent source-map's
  quicksort into endless recursion while building a stack trace. It was
  removed: the backoff checks are lower bounds, which jitter only raises.
- `toBeInstanceOf(Error)` failed for Node's own SyntaxError, which comes from a
  different realm than Jest's Error; the tests check that the call failed and
  what the message says instead.

### Observations, not fixed

- **The external simulation engine's progress stream puts the key in the
  address** (`…/stream?apiKey=…`). It goes only to the engine the person
  configured, but addresses are often written to server and proxy logs.
  Changing it needs the engine to accept the key another way.
- **The OpenAI image download has no timeout** (`fetch(item.url)` directly). It
  ends on cancel, not on a stalled server. *Fixed later: QA-041.*
- **The timeout covers the wait for the response's headers, not its body.** A
  server that sends headers and then stalls is not timed out. ~~Cancel still
  works.~~ Cancel did not work either: see "Corrections (review of 14cc1ee)".
  *Fixed later: QA-040.* (The labs' own lookups time out on the body too:
  QA-035.)

### Corrections (review of c77b9ec)

- **The "sends nothing" checks could not fail.** The fetch mock's default,
  used when a test sets no reply, threw without recording the call, so
  `expect(calls).toEqual([])` passed whether or not a request was made. That
  covered the eight "%s refuses without a key and sends nothing" tests,
  "refuses to list OpenAI models with no key, sending nothing" and the demo-mode
  run. The default now records the call before refusing, and each of those
  tests also asserts `expect(fetchMock).not.toHaveBeenCalled()`. Shown by
  planting a request in demo mode and in the Anthropic no-key path: the
  committed tests all passed (10 of 10); the corrected ones failed on every
  planted path (5 of 10, the other five being providers with no plant).
- **"Checked and found correct" said demo mode "makes no fetch call".** That
  was true, but the test could not have told; it now can, and still passes.
- **labs/external-data.ts was in the spec but not in the file, and research
  mode "off" was not tested.** Both are below (QA-034 to QA-037).

### QA-034: the labs' lookups kept their own copy of fetch, so no mock could see them

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); the labs' lookups
- **Severity:** medium. Tests and probes of the labs reached the live
  services, sending the idea's words to them: a review's probes reached the
  World Bank, SEC EDGAR, GitHub, CrossRef and arXiv.
- **Status:** fixed.
- **Description:** labs/external-data.ts and labs/biomed.ts copied `fetch`
  when they loaded (`const defaultFetch = fetch`). A test that replaces the
  global fetch afterwards, as every test here does, did not replace theirs.
- **Repro:** `jest.spyOn(globalThis, "fetch")`, then `fetchWorldBankIndicator`:
  the spy is not called and the request goes out.
- **Fix:** `labFetch` in the new labs/lab-fetch.ts looks fetch up when the
  request is made. A network guard,
  `apps/desktop-main/src/__tests__/setup/no-network.ts`, now runs before every
  test file (jest.config.cjs `setupFiles`). It refuses fetch and raw sockets to
  anything but this computer, and points Python's proxy settings at a dead
  local port, so lab scripts started by a test cannot go online either. Run
  across the whole suite with a logger in front of it, the only outside
  attempts were the guard test's own two, to the reserved address 192.0.2.1.
- **Expected:** the labs' lookups use whatever fetch is in place when called,
  so tests can mock and block them.
- **Actual:** they kept their own copy of fetch, which no mock could see.
- **Regression tests:** "reads a real reply, through whatever fetch is in
  place when it is called" (each of the ten lookups: UniProt, openFDA, CrossRef
  and arXiv, World Bank, SEC EDGAR, GitHub, Europe PMC, ChEMBL,
  ClinicalTrials.gov, Open Targets); "refuses fetch to any address that is not
  this computer, before anything is sent", "refuses a raw socket to any address
  that is not this computer", "sends Python's web requests to a proxy that does
  not exist, so a lab script cannot go online either".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "reads a real reply, through whatever fetch is in place when it is called"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "refuses fetch to any address that is not this computer, before anything is sent"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "refuses a raw socket to any address that is not this computer"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "sends Python's web requests to a proxy that does not exist, so a lab script cannot go online either"

### QA-035: a public database that stalled held up the real-world stage

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); the real-world stage's public databases
- **Severity:** medium. The real-world stage makes up to a dozen of these
  lookups one after another; one stalled service held the stage until the
  person cancelled the analysis.
- **Status:** fixed.
- **Description:** none of the lab lookups had a time limit, for the response
  or for its body.
- **Repro:** answer a lookup with a request that never completes, or with
  headers and a body that never ends.
- **Fix:** `labFetch` gives each request 15 seconds (`LAB_LOOKUP_TIMEOUT_MS`),
  body included: it reads the body itself within the limit. On timeout the
  lookup finds nothing, as on any other failure.
- **Expected:** a database that never answers, or stalls partway, is given up
  on after its time limit.
- **Actual:** a stalled database held up the real-world stage.
- **Regression tests:** "gives up on a server that never answers, or stalls
  partway through its reply" (each lookup).
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "gives up on a server that never answers, or stalls partway through its reply"

### QA-036: a cancel between two requests of one lookup still sent the second

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); the scholarly search
- **Severity:** low.
- **Status:** fixed.
- **Description:** the scholarly search asks CrossRef, then arXiv. Cancelled
  during the CrossRef request, it still sent the arXiv one.
- **Fix:** `labFetch` sends nothing once the signal is aborted.
- **Repro:** start a scholarly search and cancel it while the CrossRef request
  is in flight; watch the requests sent.
- **Expected:** nothing more is sent once cancelled.
- **Actual:** the arXiv request was still sent after the cancel.
- **Regression tests:** "stops when cancelled, finding nothing and sending
  nothing more" (CrossRef and arXiv; it passes for every lookup).
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "stops when cancelled, finding nothing and sending nothing more"

### QA-037: research mode "off" still sent the idea's words to public databases

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); research mode
- **Severity:** high. Settings promises that with research off "nothing is
  looked up". (This line first said "no part of an analysis reaches the
  internet beyond the chosen AI provider", which was broader than the code: see
  "Corrections (review of f37e8a4)".)
- **Status:** fixed.
- **Description:** the real-world stage and the explorer ran the labs as
  normal with research off. Depending on the idea, they asked the World Bank,
  SEC EDGAR, GitHub, CrossRef, arXiv, Europe PMC, UniProt, openFDA, ChEMBL,
  ClinicalTrials.gov and Open Targets, with the idea's title and terms in the
  query. The material lookup asked Wikidata, AlphaFold structures and UniProt
  sequences were downloaded, and Boltz-2 could use the public MSA server.
- **Repro:** research off, an AI provider set, an idea the router puts in
  business: eight lookups go out.
- **Fix:** with research off, analysis-agents.ts hands the labs
  `withoutOnlineLookups(...)` (new labs/offline.ts), which:
  - makes every database lookup find nothing, without calling it;
  - runs the material lookup on the curated table only (`offline: true`, which
    materials.py now honours by not asking Wikidata);
  - makes UniProt and AlphaFold downloads refuse, saying research is off;
  - runs Boltz-2 without the MSA server, and the explorer's own MSA switch is
    off too.
  Everything that runs on this computer is passed through.
- **Expected:** with research off, nothing is looked up online.
- **Actual:** the idea's words were still sent to public databases.
- **Regression tests:** "looks nothing up online when research is off" (with
  its control, "does look them up when research is on (so the check above can
  see them)"), "gives the labs a set of tools with every online lookup turned
  into 'nothing found', without calling it", "materials.py with offline=true:
  asked wikidata 0 time(s)" (and its control with offline=false).
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "looks nothing up online when research is off"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "does look them up when research is on (so the check above can see them)"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "gives the labs a set of tools with every online lookup turned into 'nothing found', without calling it"

### QA-038: a local model's context limit was read from the status code

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); local models
- **Severity:** medium. Every local model that refused a large request was
  asked again for 512 tokens, the floor, whatever its real context. A
  4096-token model could have taken 2703. Stages that need a long reply (the
  numerical model asks for 9000) then came back cut off.
- **Status:** fixed.
- **Description:** `budgetFromRefusal` in openai.ts took the smallest number of
  three or more digits in the error. The error starts "OpenAI error: 400", so
  that was always 400, raised to the floor of 512. A refusal that named no
  limit at all was retried at 512 too.
- **Repro:** answer 400 with "This model's maximum context length is 4096
  tokens. However, you requested 9000 tokens…": the retry asks for 512.
- **Fix:** only a figure the server labels as its context ("maximum context
  length is N", "context size (N tokens)", `"n_ctx": N`, "n_ctx is N") is
  read. Two thirds of it is asked for, as before. With no such figure the
  server's own error is returned instead of a guess.
- **Expected:** a refused oversized request is retried at two thirds of the
  limit the server names.
- **Actual:** the limit was read from the HTTP status code.
- **Regression tests:** "%s: retries asking for two thirds of the real limit,
  not of the status code" (vLLM/LM Studio, llama.cpp server, a plain n_ctx
  message); "gives up, with the server's message, when the refusal names no
  limit".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "%s: retries asking for two thirds of the real limit, not of the status code"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "gives up, with the server's message, when the refusal names no limit"

### QA-039: the words the app uses in place of a key were masked in errors

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); masking secrets in errors
- **Severity:** low. Errors from local servers became hard to read.
- **Status:** fixed.
- **Description:** with no key set, the app sends "meridian", "omniroute" or
  "local" to local servers that need none. QA-029's masking treated those as
  secrets, so "meridian gateway: not signed in" read "•••••••• gateway: not
  signed in", and every "local" in a message was masked.
- **Fix:** `redactSecrets` skips those placeholder values
  (`PLACEHOLDER_KEYS` in http.ts); real keys are masked as before.
- **Repro:** with no key set for Meridian or OmniRoute, get an error back from
  the local server, e.g. "meridian gateway: not signed in".
- **Expected:** the placeholder words the app sends in place of a key
  ("meridian", "omniroute", "local") are left in the message.
- **Actual:** they were masked as if secrets: "•••••••• gateway: not signed
  in".
- **Regression tests:** "%s: an error from %s keeps its words" (OmniRoute and
  Meridian, set up as the app sets them up), "masks real keys and leaves the
  placeholder words the app fills in itself".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "%s: an error from %s keeps its words"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "masks real keys and leaves the placeholder words the app fills in itself"

### Tests added for each feature's off switch

Each test checks that the feature, switched off with its service fully set up,
sends nothing (`fetchMock` never called). A control then switches it on and
sees the request go out:

- no AI provider and research off: "no AI provider, research off, nothing else
  set up: a whole analysis sends nothing";
- research off: "research off with a search key set: evidence searches
  nothing; research on searches";
- patent search: "a patent key with no patent URL: the patent service is not
  asked; with a URL it is";
- simulation engine: "simulation engine %s with an external engine set up: it
  is not asked; set to external it is" (disabled, mock);
- CAD: "CAD set to %s, with an AI and Trellis set up: the CAD stage sends
  nothing; set to text-to-cad it asks the AI" (primitive, disabled);
- second opinion: "second opinion off, with both AI keys set: the review asks
  only the main AI; on, it asks the second";
- image provider: "image provider mock, with an OpenAI key set: no image is
  requested; set to openai one is".

The code behind these switches was already right, so these tests passed at
once. To show they are not hollow, each switch was broken in turn in the
source (then restored), and its test failed: 7 of 7. Research and the patent
URL each have two guards, and both had to be removed for the test to fail.

### More observations, not fixed

- **The Trellis button converts whatever the CAD setting.** The automatic
  conversion runs only when CAD is set to Trellis; the button on the project
  page sends the concept image to the Trellis address whenever one is set. It
  is an explicit request, so this is noted, not changed.
- **materials.py's Wikidata lookup lets an OSError through.** Now QA-077, open,
  pinned with `it.failing`.
- **With research off, the redesign stage's material catalogue is not cached.**
  It caches only when it is given the real lookup, and the offline one is a
  wrapper, so the catalogue is read again for each design. It is slower, not
  wrong.

### Corrections (review of 14cc1ee)

- **"Cancel still works" was false.** The observation above said a server
  that sends headers and then stalls is not timed out, but that "cancel still
  works". It did not: `requestWithRetry` stopped listening for the cancel once
  the headers arrived, so the call hung through both. A real server on
  127.0.0.1 that sent headers and stopped was still pending 2 seconds after
  the cancel. Fixed as QA-040.
- **TEST_PLAN E-30 said a cancel during a request ends the call at once.** It
  did only before the headers arrived. E-30 now covers the body, and it is
  true (QA-040).
- **TEST_PLAN E-29 said the last 429 names its status, but only 5xx was
  tested.** "names the status when 429 lasts through every retry" (each
  provider) and the simulation engine's 429 test now check it.
- **One test's control changed with the patent-search decision.** In "a patent
  key with no patent URL: the patent service is not asked; with a URL it is",
  the second half set research to "off" and expected patent search to run.
  Research off now skips patent search (QA-042), so that half sets research to
  "basic". It still checks that a patent URL turns patent search on, the thing
  it is there to check.

### QA-040: a reply that stalled after its headers was never timed out or cancelled

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients)
- **Severity:** medium. An AI provider, patent search or the external
  simulation engine that sent headers and then stopped held the stage for
  ever. Cancelling the analysis did not end it.
- **Status:** fixed.
- **Description:** `requestWithRetry` cleared its timer and stopped listening
  for a cancel as soon as the headers arrived, and returned the response. The
  body was read later, by the caller, with neither guard.
- **Repro:** a server on 127.0.0.1 that answers 200, writes `{"partial": ` and
  stops: `requestWithRetry(url, {}, { timeoutMs: 300 })` never settles, and
  neither does a call cancelled at 200 ms.
- **Fix:** `requestWithRetry` reads the whole body itself, under the same time
  limit and cancel, and returns a response built from it. A body that stalls
  is a timeout, which is retried like one; a cancel ends the call at once.
  Nothing in the app streams a reply through it, so nothing loses by this.
- **Expected:** a reply whose body stalls after its headers is timed out, and a
  cancel during the body stops at once.
- **Actual:** it was never timed out or cancelled.
- **Regression tests:** "times out a reply whose body stalls after the
  headers, after its retries" and "stops at once when cancelled while the body
  is arriving, and sends nothing more" (Anthropic, Meridian, OpenAI,
  OmniRoute); "times out a reply whose body stalls after the headers, and stops
  when cancelled during it" (patent search, external simulation engine);
  "times out" and "stops when cancelled" (a real server on 127.0.0.1 that
  sends headers and then stops).
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "times out a reply whose body stalls after the headers, after its retries"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "stops at once when cancelled while the body is arriving, and sends nothing more"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "times out a reply whose body stalls after the headers, and stops when cancelled during it"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "times out"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "a real server on 127.0.0.1 that sends headers and then stops › times out"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "a real server on 127.0.0.1 that sends headers and then stops › stops when cancelled"

### QA-041: the OpenAI image download had no time limit

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); the OpenAI image download
- **Severity:** low. A stalled download held the concept render until the
  person cancelled.
- **Status:** fixed (it was listed above as an observation).
- **Description:** the image was downloaded with a bare `fetch(item.url)`,
  with no time limit and no retry.
- **Fix:** the download goes through `requestWithRetry` with the image
  request's own limit (`imageTimeoutMs`), retries and cancel. It still sends no
  key to the download address.
- **Repro:** render a concept with OpenAI images while the download address
  never answers, or stalls after its headers.
- **Expected:** the download is timed out and can be cancelled.
- **Actual:** it waited with no limit until the person cancelled the render.
- **Regression tests:** "times out a download that never answers", "times out
  a download that stalls after the headers"; with "stops at once when
  cancelled during %s" (the image request, the download, the download's body),
  "fails on 401 at once and on 429 and 5xx after its retries, never showing
  the key" and "names the service when the image reply is not JSON".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "stops at once when cancelled during %s"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "fails on 401 at once and on 429 and 5xx after its retries, never showing the key"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "names the service when the image reply is not JSON"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "times out a download that %s"

### QA-042: research off still sent the idea's summary to the patent service

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); research mode and patent search
- **Severity:** high. The README and Settings say research off means no
  online lookup. With patent search set up, the evidence stage still sent the
  idea's summary to the patent service.
- **Status:** fixed. Decision: patent search is an online lookup, so research
  off skips it.
- **Fix:** with research off the evidence stage skips patent search and says
  so ("Research is off in Settings, so patents were not searched."). The
  pipeline marks evidence as skipped. The patent client takes the research
  mode too, and finds nothing without a request when it is off.
- **Repro:** set research off in Settings with patent search fully set up, then
  run an analysis; watch the requests sent.
- **Expected:** the patent service is not asked, and evidence is marked
  skipped.
- **Actual:** the evidence stage sent the idea's summary to the patent service.
- **Regression tests:** "research off, with patent search fully set up: the
  patent service is not asked"; "research off with patent search set up: a
  whole analysis sends nothing, and says evidence was skipped"; "with research
  off, finds nothing and sends nothing" (patent search).
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "research off, with patent search fully set up: the patent service is not asked"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "research off with patent search set up: a whole analysis sends nothing, and says evidence was skipped"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "with research off, finds nothing and sends nothing"

### Tests added where the code was right

These passed at once. Each was shown to bite by breaking the code it guards
(then restoring it):

- "research off: the numerical stage looks no compound up on PubChem; research
  on, it does". With the research-off gate removed, it fails; before, the whole
  suite passed without that gate.
- "names the service when the reply is %s" (empty body, cut-off JSON) for
  patent search and for the simulation engine. With `readJson` replaced by
  `response.json()`, those fail.
- "retries 429, and names the status when it lasts through every retry"
  (simulation engine), and "names the status when 429 lasts through every
  retry" (each provider). With 429 not retried, those fail, along with older
  429 tests: 12 in all. (At f37e8a4, with the tests added since, the same
  broken copy fails 14.)
- "stops at once when cancelled during the download" and "… during the
  download's body". With the cancel signal left off the download, both fail.

### Tests added (review of b23e326)

The review found two rows saying a little more than their tests checked. Tests
were added to make both true. The code was already right, so each test passed
at once; each was shown to fail by breaking the code it guards, then restoring
it.

- **E-30, the simulation engine cancelled before its reply:** "stops at once
  when cancelled before the reply arrives, and sends nothing more" checks the
  call ends within 200 ms, then advances 180 seconds and checks fetch was
  called once. It fails:
  - when the cancel is retried like a network failure (the call never ends);
  - when the cancel is not passed on to the request;
  - when one more request is sent a second after the cancel ("Expected number
    of calls: 1, Received: 2").
- **J-38, a lab lookup that stalls partway through its reply:** "gives up on a
  reply that stalls partway through after the time limit, and not before"
  (each lookup) uses a body that ignores the request's signal. It checks the
  lookup finds nothing, takes at least `LAB_LOOKUP_TIMEOUT_MS`, and takes at
  most that per request plus a second. It fails with the limit cut to a tenth
  (lower bound), and with the body read outside the limit (never settles).
- **A request refused outright:** "connection refused on a closed port on
  127.0.0.1: fails as a network error, after its retries, with no key in it"
  (real fetch: OmniRoute, patent search, the simulation engine; 9 attempts) and
  "unknown host: fails as a network error naming the cause, after its retries,
  with no key in it" (each provider and patent search, with a mocked fetch that
  rejects with ENOTFOUND). Both fail when the network error quotes the request
  headers, and when a network failure is not retried.

### Corrections (review of 59a8ac5)

- **E-30 said a cancel "sends nothing more, checked on the fetch mock
  itself".** Only the simulation engine's test waited long enough to catch a
  request sent after the cancel. The provider, patent search and image cancel
  tests counted calls as soon as the call ended, and the image tests did not
  count them at all. A broken copy of http.ts whose call still ended on cancel,
  but which sent the request again a second later, passed all of them.
- **Fix to the tests:** each cancel test now ends with `staysAt(n)`. It moves
  the clock 400 seconds, well past every retry, backoff and timeout, and checks
  fetch was called only for the requests made before the cancel. These are each
  provider's three cancel tests, patent search's two, the simulation engine's
  three, OpenAI images' three, and requestWithRetry's. Against the broken copy,
  21 of them failed ("Expected length: 1, Received length: 2"); restored, they
  pass. (That count was for that broken copy at 7f6e954. Re-measured after the
  review of f37e8a4, a broken copy that sends one more request a second after
  the cancel fails 18 tests; it is a different broken copy, so the numbers are
  not comparable.)
- **"429 and 5xx are retried" was broader than the code.** The list is 408,
  409, 425, 429, 500, 502, 503 and 504. The line above and E-29 now say so, and
  529 is added (QA-043).

### QA-043: Anthropic's 529 "overloaded" was not retried

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients)
- **Severity:** low. Anthropic answers 529 when it is briefly overloaded. The
  stage failed at once instead of waiting and asking again, as it does for 503.
- **Status:** fixed.
- **Fix:** 529 joins the statuses `requestWithRetry` retries by default.
- **Repro:** have a provider answer 529 once, then 200.
- **Expected:** the 529 is retried after a back-off, like a 503.
- **Actual:** the stage failed at once.
- **Regression tests:** "retries a 529 (overloaded) after backing off, then
  answers" (each provider). It failed for all four providers before the fix.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "retries a 529 (overloaded) after backing off, then answers"

### Tests added (review of 59a8ac5)

These cover code that was already right. Each passed at once and was shown to
fail by breaking that code (then restoring it):

- **Stalls retried before giving up:** patent search's and the simulation
  engine's "times out a reply whose body stalls after the headers, and stops
  when cancelled during it" now check 3 tries. With a body stall not retried,
  both fail.
- **Patent search 429:** "names the status when 429 lasts through every retry,
  without the key". With 429 not retried, it fails.
- **OpenAI images:** "names the service when the image reply is %s" (an empty
  body, cut-off JSON). With `readJson` replaced by `response.json()`, both
  fail, along with the HTML test.
- **Simulation engine, unknown host:** "unknown host: fails as a network error
  after its retries, with no key in it". With network failures not retried, it
  fails.
- **Simulation health check:** "the health check gives up on an engine that
  never answers, after its time limit, with no key in the error" checks the
  time is between 2,000 and 2,500 ms and that there is one request. With the
  health check retrying, it fails.
- **A reply body that ignores the cancel signal, through requestWithRetry:**
  "times out after the limit, and not before, on each try" and "stops at once
  when cancelled, and sends nothing more". The race in `readWhole` that ends
  the wait was the one guard no test needed; with it removed, both fail.

### Corrections (review of 7f6e954)

- **The retried statuses 408, 409, 425 and 504 were claimed but not tested.**
  With them cut from the retry list, every test still passed. "retries %i,
  then returns the answer that follows" now covers each retried status, and
  "does not retry %i" covers 400, 401, 403, 404 and 422. Each of the four,
  removed on its own from the list, fails its test.
- **E-30 said the number of tries was checked for a request that gets no
  answer, but for patent search and the simulation engine only the stalled
  body was counted.** Their "times out, and stops when cancelled" tests now
  check 3 tries. With a timeout not retried, both fail.
- **E-30 said 400 seconds; the simulation engine's "before the reply
  arrives" test moved the clock 180.** It now also ends with `staysAt(1)`,
  so the 400 seconds is true for every cancel test. Patent search and the
  simulation engine also gain "stops at once when cancelled while waiting to
  retry, and sends nothing more". With the backoff wait not listening to the
  cancel, both fail.
- **The Anthropic connection test's 5xx and timeout paths had no tests.**
  "retries a 5xx once, then fails naming the status, without the key" and
  "times out a service that never answers, after its one retry" now cover
  them. With its retry removed, both fail.

### QA-044: a key pasted with a line break in it ended up in errors and the job log

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); masking secrets
- **Severity:** medium. A key copied from a wrapped line (an email, a PDF, a
  terminal) carries a line break. fetch refuses such a header and quotes its
  whole value in the error: `Headers.append: "sk-ant-…\n…" is an invalid header
  value.` `requestWithRetry` put that message in its network error unmasked,
  so the whole key reached the thrown error and, through the pipeline, the
  job log.
- **Status:** fixed.
- **Why no test saw it:** under Jest, Node's TypeError comes from another
  realm, so `error instanceof Error` was false and the message was replaced
  by "Unknown network error". The leak was there in the app; the tests
  could not see it.
- **Repro:** set an OpenAI-compatible server on 127.0.0.1 with the key
  `sk-ant-api03-PASTEDHALF⏎SECONDHALF-…` and run an analysis. The job log
  shows "Analysis failed: Network error: Headers.append: "sk-ant-api03-
  PASTEDHALF⏎SECONDHALF-…" is an invalid header value."
- **Fix:** `errorMessage` reads the message of any thrown value, whatever its
  realm. The network error masks the request's own key-bearing headers
  (Authorization, *api-key*, *token*, *secret*, cookie), whole and word by
  word, with `headerSecrets`.
- **Red, then green:** reading the message first made the leak visible. The
  four client tests then failed on the key itself (both halves shown), and
  the job-log test failed the same way. With the masking added, all five
  pass. With the masking removed again from a copy, all five fail.
- **Expected:** a key pasted with a line break in it is masked in errors, the
  job log and the console.
- **Actual:** it appeared there.
- **Regression tests:** "%s: the error says what went wrong, with the key
  masked" (Anthropic, OpenAI-compatible, patent search, the external
  simulation engine) and "a whole analysis: the job log and the console never
  show it".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "%s: the error says what went wrong, with the key masked"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "a whole analysis: the job log and the console never show it"

### QA-045: the simulation engine's progress connection stayed open after a failed run

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); the external simulation engine
- **Severity:** low. The connection's address carries the key in its query
  (`?apiKey=`, already noted above). A failed run left the connection open,
  still sending to the engine, until the app closed.
- **Status:** fixed.
- **Description:** the connection was closed only after a success. An error
  status, a reply that was not JSON, a timeout or a network failure threw
  before reaching the close.
- **Fix:** the run is wrapped in try/finally, and the connection is closed
  however the run ends.
- **Repro:** run a simulation against an engine that answers 401, 500, a reply
  that is not JSON, nothing, or an unknown host.
- **Expected:** the progress connection is closed however the run ends.
- **Actual:** it stayed open after a failed run, still sending, with the key in
  its address.
- **Regression tests:** "is closed when the run fails on %s, and the key is
  in no error, event or log" (a 401, a 500 through every retry, a reply that
  is not JSON, an engine that never answers, an unknown host). All five
  failed before the fix. "is closed when the run succeeds" passed before and
  after.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "is closed when the run fails on %s, and the key is in no error, event or log"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "is closed when the run succeeds"

### Corrections (review of f37e8a4)

- **"Truncated responses" covered only bodies cut off in transit.** A reply
  the provider stopped at its token limit was never sent through the mocked
  fetch. "refuses a reply the provider cut off at its token limit, rather than
  returning half of it" now covers it for each provider (Anthropic
  `stop_reason: "max_tokens"`, OpenAI `finish_reason: "length"`). With the
  check broken, the Anthropic pair or the OpenAI pair fails. Testing it also
  found QA-046.
- **The labs' error-status tests could not tell when the status check was
  gone.** Their body, "no", is not JSON, so it gave "nothing found" either
  way. "finds nothing on %i with a JSON error body, without retrying" sends a
  realistic JSON error. "finds nothing on %i even when the error reply carries
  an answer" serves the lookup's real answer with an error status. With every
  `response.ok` check removed from external-data.ts and biomed.ts, 55 tests
  fail. All 30 "carries an answer" cases fail, so every lookup is caught. The
  JSON-error cases fail for half the lookups (25), for the ones where that
  body parses as an empty answer.
- **E-30 and J-38 said more than their tests checked.**
  - Patent search on an unknown host now counts 3 tries. With one retry, the
    test fails.
  - The patent and simulation "cancelled before the reply" checks now require
    the call to end within 100 ms. With the cancel passed on 500 ms late, both
    fail.
  - "is closed when the run is cancelled" covers the progress connection. With
    nothing closing it, the test fails.
  - The labs' "finds nothing in %s" (HTML, empty, cut-off) now checks one
    request per endpoint. With every lookup asking twice, all 30 fail.
- **Research off and the external simulation engine.** The README said "with
  it off, no part of an analysis reaches the internet", and QA-037 said the
  same "beyond the chosen AI provider". Both were broader than the code: an
  external simulation engine on a remote host is still asked with research
  off. Decision: the code stays as it is. Research mode covers lookups (web
  search, patents, papers, the labs' databases). The simulation engine is a
  service the person set up, and has its own switch (`simulationEngine`). The
  README and QA-037 now say so, and E-34 and E-35 state it. "research off
  covers lookups, not the simulation engine: an external engine is still
  asked; its own switch turns it off" pins this down. With research off made
  to stop the engine as well, it fails.
- **The OpenAI connection test's 5xx and timeout paths had no tests.** "retries
  a 5xx once, then fails naming the status, without the key" and "times out a
  service that never answers, after its one retry" now cover them. With its
  retry removed, both fail.
- **Old counts:** see the notes added to "12 in all" and "21 of them failed"
  above.

### QA-046: OpenAI's fallback to /responses returned a reply cut off at its token limit as if it were whole

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); OpenAI's /responses fallback
- **Severity:** medium. When a chat reply has no text, the client asks
  `/responses`. If that reply stopped at its limit (`status: "incomplete"`,
  `incomplete_details.reason: "max_output_tokens"`), its partial text was
  returned as the answer. The stage then read half a JSON document. The direct
  chat path already refused such replies.
- **Status:** fixed.
- **Repro:** the chat reply is `{"choices":[{"message":{"content":""}}]}`. The
  `/responses` reply is `{"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"},"output_text":"{\"verdict\": \"feas"}`.
  Before the fix, chat() returned `{"verdict": "feas`.
- **Fix:** both `/responses` fallbacks check for truncation before using the
  text, and throw TruncatedResponseError. The catch around the first fallback
  passes that error on, rather than treating it as a refused parameter.
- **Expected:** a reply cut off at its token limit is refused.
- **Actual:** it was returned as if it were whole.
- **Regression tests:** "refuses a /responses reply cut off at its token
  limit, rather than returning half of it". It failed before the fix
  (Received: "{\"verdict\": \"feas") and passes after.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "refuses a /responses reply cut off at its token limit, rather than returning half of it"

### QA-047: a failed simulation run could log "External stream error." after it ended

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); the external simulation engine
- **Severity:** low. A progress connection closed while still connecting
  reports an error afterwards (seen with Node's WebSocket in the review). The
  handler was still attached, so a run that had already failed added a
  misleading "External stream error." to its events.
- **Status:** fixed.
- **Fix:** `closeStream` takes the handlers off before closing. This applies
  both when the run ends and when it is cancelled.
- **Repro:** make a run fail while its progress connection is still connecting;
  the socket reports a late error after it closes.
- **Expected:** the run's events end at its failure.
- **Actual:** "External stream error." was logged after the run had ended.
- **Regression tests:** "a closing socket's late error is not reported as a
  stream error once the run is over". It failed before the fix (Received
  array: ["External stream error."]) and passes after.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "a closing socket's late error is not reported as a stream error once the run is over"

### Corrections (review of c90489c)

- **QA-046 said both /responses fallbacks check for truncation. That was true
  of the code, but only the first was tested.** "refuses a cut-off reply from
  the second /responses try too (after the first refused a parameter)" now
  tests the second. With its check removed, it fails.
- **J-38 said a cancelled lab lookup "sends nothing more", but the test counted
  requests only until the call ended.** "stops when cancelled, finding nothing
  and sending nothing more" now also moves the clock 400 seconds and checks
  the count again (`staysAt`). With a copy that sends one more request a
  second after the cancel, all 10 lookups fail; before, that copy passed.
- **E-32 said the simulation engine's progress events never show its key. Only
  the messages the app writes itself were tested, and the engine's own
  messages could show it.** See QA-048.
- **Stale docs and comments:**
  - `docs/architecture.md` still said evidence is skipped only when research
    is off and no patent search is set up. Since QA-042, research off skips it
    whatever is set up.
  - The comments in `analysis-agents.ts` and `labs/offline.ts` said research
    off means "no internet beyond the AI provider". They now say "nothing is
    looked up online" and that services the person set up have their own
    switches, which matches the decision recorded in "Corrections (review of
    f37e8a4)".
  - README "What leaves your machine" said the full idea is "never transmitted
    to any API we call". That was already wrong before this round. Patent
    search is sent the idea's summary, an external simulation engine the whole
    parsed idea, and an image provider a prompt built from the idea. The
    section now separates the lookups (short terms only, and only with
    research on) from the services the person sets up, and says what each is
    sent.

### QA-048: the simulation engine's own progress messages could put its key in the job log

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); the external simulation engine
- **Severity:** medium. The engine's progress connection carries the key in
  its address (`?apiKey=…`). Every message the engine sent on it was passed to
  `onEvent` as it was, and the pipeline writes those to the job log. An engine
  that echoes its connection ("client connected: /stream?streamId=…&apiKey=…")
  or the key put it in the job log.
- **Status:** fixed.
- **Repro:** set up an external engine whose progress messages include the
  address it was reached at, then run an analysis. The job log shows the key.
- **Fix:** each message is masked with `redactSecrets` before it is passed on.
  `redactSecrets` now also masks a key as written in an address
  (percent-encoded and form-encoded), since a key with characters such as
  `+`, `/`, `=`, `&` or a space looks different there.
- **Red, then green:** both new tests failed before the fix. The plain key was
  shown; for the key with odd characters it showed whole, form-encoded and
  word by word. Both pass after the fix. With the masking taken off the
  messages again, both fail.
- **Expected:** the engine's own progress messages reach the log with its key
  masked.
- **Actual:** a message that echoed the key put it in the job log.
- **Regression tests:** "the engine's own messages reach the log with its key
  masked, when it echoes %s" (the key as it is, a key with characters the
  address encodes).
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "the engine's own messages reach the log with its key masked, when it echoes %s"

### QA-049: half of a key pasted with a space in it could show in errors

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); masking secrets
- **Correction (review of 7d4c834):** the fix below was incomplete, though it
  was marked fixed. It split a key into words only when it had two words of 8
  or more characters, so a key with one long word and a short tail (an
  `sk-ant-…` key wrapped with a 7-character tail) still showed the long word
  on all 8 paths. The test used two long halves and could not see this. QA-050
  replaces the rule, and the status below now holds.
- **Severity:** low. A key pasted with a space in the middle (for example,
  copied across a line break that turned into a space) is sent as typed. A
  server that rejects it often echoes the part it read, the first or the
  second word. Error bodies were masked only for the whole key, so that half
  showed in the thrown error, or in what the health check returned. QA-044
  already set the standard: no fragment of a key may show.
- **Status:** fixed.
- **Repro:** set the OpenAI key to `sk-proj-FIRSTHALF0123456789 SECONDHALF9876543210`.
  A 401 body of `{"error":{"message":"invalid token sk-proj-FIRSTHALF0123456789"}}`
  becomes "OpenAI error: 401 … invalid token sk-proj-FIRSTHALF0123456789".
- **Fix:** `redactSecrets` also masks each word of a key with more than one,
  counting words of 8 characters or more, as `headerSecrets` already did for
  network errors.
- **Red, then green:** all 8 call paths failed before the fix, each showing
  both halves. They pass after. With the word split taken out again, all 8
  fail. The paths are Anthropic chat, the Anthropic connection test, OpenAI
  chat, OpenAI images, the OpenAI connection test, patent search, the external
  simulation engine and its health check.
- **Expected:** neither half of a key pasted with a space in it is shown.
- **Actual:** half of it could show in errors.
- **Regression tests:** "%s: neither half is shown".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "%s: neither half is shown"

### Corrections (review of 7d4c834)

- **QA-049 was marked fixed, but a key with one long word and a short tail
  still leaked the long word.** See the note added to QA-049, and QA-050.
- **QA-048 said the percent-encoded form of a key is masked, but no test
  checked it.** Removing it passed every test, because each test key was
  masked by another form. "the engine's own messages reach the log with its
  key masked, when it echoes a key written differently by percent- and
  form-encoding" uses `k/e~y-0123456789abcdef`. "/" is encoded either way, but
  "~" only by form-encoding, so only the percent form can mask that address.
  With the percent form removed, the test fails, showing
  `k%2Fe~y-0123456789abcdef`.
- **E-30 said the tries were counted on requestWithRetry itself for a server
  that never answers. That was checked only through the clients.** "times out
  a server that never answers on each try, then fails after its retries"
  checks it directly: 3 tries, at least 3 s plus both backoffs, then nothing
  more 400 seconds later. With a timeout not retried, it fails.
- **Settings said research sends "only short search phrases … never your full
  idea".** Since QA-042, patent search follows research mode, so a configured
  patent service is sent the idea's summary while research is on. The README
  said so; Settings now does too.

### QA-050: a key echoed in part or in another form could still show

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); masking secrets
- **Severity:** medium. Three realistic echoes got past the masking:
  - a key with one long word and a short tail, of which the server echoed
    either part (QA-049's rule needed two words of 8+ characters);
  - a key containing "/", echoed JSON-escaped as `\/` (PHP's `json_encode`
    among others);
  - only the start of a key, as services write it back ("Incorrect API key
    provided: sk-proj-PREFIXTE...").
- **Status:** fixed.
- **Repro:** set the Anthropic key to `sk-ant-api03-Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4z Tv6wXyZ`.
  A 401 body of `{"error":{"message":"Invalid token: sk-ant-api03-Ab3d…"},"detail":"… Tv6wXyZ"}`
  showed both parts in the error. With the key `sk-live/AbCdEf0123456789/xyz`
  and the body `{"error":"key sk-live\/AbCdEf0123456789\/xyz is not valid"}`,
  the key showed. With `sk-proj-PREFIXTE5t9Q2w7Z0LmNbVcXz` and "Incorrect API
  key provided: sk-proj-PREFIXTE...", its first 16 characters showed.
- **Fix:** one rule in `redactSecrets` replaces the piecemeal forms. Every path
  uses it: error bodies on all 8 call paths, network errors, and the
  simulation engine's progress messages. A key is masked:
  - whole;
  - percent-encoded and form-encoded;
  - JSON-escaped, including a slash written as `\/`;
  - word by word for a key with a space in it, for every word of 4 or more
    characters;
  - by its start: any run of 12 or more of its first characters.
  `headerSecrets` now returns only the credential, without "Bearer", so
  masking word by word does not hide that word in network errors.
- **Red, then green:** before the fix, all 24 new path tests (3 kinds of key ×
  8 paths) failed, as did 2 of the engine-message cases. With each part of the
  rule removed in turn from a copy (counts at 2013833; at 6953a9a the "limits"
  tests add 1 or 2 to some of them, so word split gives 19, 8+ only 10 and start
  masking 10):
  - JSON-escaped form removed: 8 fail.
  - Word split removed: 18 fail.
  - Words of 8+ only (the old rule): 9 fail.
  - Start masking removed: 8 fail.
  - Percent form removed: 1 fails (see the corrections above).
- **Expected:** no form of the key is shown, whether echoed in part, encoded or
  otherwise transformed.
- **Actual:** three realistic echoes got past the masking.
- **Regression tests:** "a key with %s › %s: no form of the key is shown"
  (one long word and a short tail, each echoed; a slash in it, echoed
  JSON-escaped; only its start). The paths are Anthropic chat, the Anthropic
  connection test, OpenAI chat, OpenAI images, the OpenAI connection test,
  patent search, the external simulation engine and its health check. Also
  "the engine's own messages reach the log with its key masked, when it echoes
  %s", which gained the short-tail key, the percent-only key, and
  percent-encoded and decoded address echoes.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "a key with %s › %s: no form of the key is shown"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "the engine's own messages reach the log with its key masked, when it echoes %s"
- **What the masking now hides that is not secret:** the first 12 characters
  of a key, which for some services are a shared prefix such as
  `sk-ant-api03`, and any word of 4 or more characters in a key with a space
  in it. Both appear in text only when it quotes that key.

### Corrections (review of 2013833)

- **Parts of QA-050's masking rule had no test.** "the masking rule's limits"
  now covers them. Each was shown to fail on a broken copy, and each copy
  fails only its own test:
  - "masks the whole echoed start of a key, not only its first 12
    characters": fails when only the first 12 characters are masked.
  - "masks an echoed start of exactly 12 characters, and leaves 11 alone":
    fails with the limit at 13 and at 11.
  - "masks a word of exactly 4 characters from a key with a space in it, and
    leaves 3 alone": fails with the limit at 5 and at 3.
  - "keeps 'Bearer' readable in a network error that quotes the header":
    fails when `headerSecrets` keeps the scheme, so "Bearer" is masked as a
    word.
- **J-37 said results are read from the shapes each service sends, but three
  fields were never checked.** "reads the engine's attempts and its recommended
  path" (the simulation engine) fails if either is dropped. "reads each
  result's link, wherever the service puts it" (patent search) fails if the
  link is dropped.
- **docs/architecture.md's "complete list" of outbound destinations left out
  the online lookups.** That is the research sources, web search, the labs'
  databases, PubChem and the MSA server, plus the package indexes the lab
  runner installs from. Its patent row also lacked "and online research is
  on". All are listed now, with when each is contacted.
- **Stale comments:** openai.ts pointed to TruncatedResponseError "in
  anthropic.ts"; it is in http.ts. A doc block in http.ts had been left
  orphaned above `PLACEHOLDER_KEYS` and is now merged into `redactSecrets`'s
  comment.
- **Process note:** in this round's mutation runs, two broken copies failed to
  restore by text replacement, so later runs ran on top of them. Those runs
  were discarded. Each mutation was run again, restoring from the backup after
  each one, and the counts above come from those clean runs. Every file was
  then confirmed byte-for-byte equal to its backup.

### QA-051: openFDA reported zero adverse-event reports when the count could not be read

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); openFDA
- **Severity:** medium. The adverse-event lookup makes two requests: the top
  reactions, then the total number of reports. When the second failed
  (429, 5xx), the total was read as 0, and the lookup returned
  `totalReports: 0`. The explorer then recorded the drug as having no
  adverse-event reports (`faersReports = 0`). That is a finding the service
  never made, in place of "lookup failed".
- **Status:** fixed.
- **Repro:** openFDA's label and reaction-count requests answer, and the total
  request answers 503. `fetchOpenFda("Ibuprofen")` returned
  `adverse: { totalReports: 0, topReactions: [...] }`.
- **Fix:** a failed total request makes the adverse-event lookup fail
  (null). The label lookup still counts, as before.
- **Expected:** the adverse-event lookup reports failure when the count cannot
  be read.
- **Actual:** it reported zero reports.
- **Regression tests:** "reports the adverse-event lookup as failed on %i, not
  as zero reports" (429, 500, 503). All three failed before the fix
  (Received `totalReports: 0`) and pass after.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "reports the adverse-event lookup as failed on %i, not as zero reports"

### Corrections (review of 6953a9a)

- **E-34 and QA-037 said the labs ask none of the public databases with
  research off, but the explorer's own lookups were not tested.** The
  existing test answered every AI request with the routing reply, so the
  explorer never had candidates to look up. With its research-off guard
  removed, every test passed, yet the review's probe showed it sending a
  candidate's search term to SEC EDGAR. New tests answer the explorer's prompt
  with candidates that carry a search term of their own:
  - "the explorer looks nothing up for its own candidates when research is
    off";
  - "the explorer does look its candidates up when research is on (so the
    check above can see it)".
  With the guard removed, the first fails.
- **The MSA-server guard had no test.** "the explorer is never allowed the
  public MSA server when research is off, even when Settings allow it" watches
  the call into the explorer. With the guard removed, it fails.
- **docs/architecture.md's "complete" list was not complete, which contradicts
  "All are listed now" in "Corrections (review of 2013833)".** It now lists the
  update check, the GitHub downloads of the GPU runtime install (`uv`,
  RFdiffusion), and the Boltz-2 weight download. Its line "there is no …
  automatic update check" was false. It now says what the check does: it
  reads a version number and shows a link.
- **E-32 said the masking limits hold "on each of the 8 call paths".** They
  are tested directly on `redactSecrets`, which every path uses. The per-path
  tests check only the first 12 characters, and a copy that masks only those
  12 passes all 24 path tests. E-32 now says which is which.
- **QA-050's counts are dated.** They were measured at 2013833; at 6953a9a the
  limit tests add to them (19, 10 and 10). See QA-050.

### QA-052: with research off, downloading the Boltz-2 weights still sent a test protein to the public MSA server

- **Area:** HTTP integrations (http.ts and the AI, patent, lab and simulation
  clients); Boltz-2 weights download
- **Severity:** medium. Boltz-2 has no download-only command. The weights come
  with a short warm-up prediction, which ran with `allow_msa_server: True`
  whatever the research mode, so a test protein sequence (an insulin chain)
  went to the public MSA server with research off. The sequence was not the
  person's, but "research off sends nothing online" did not hold.
- **Status:** fixed.
- **Repro:** set research to off, open Settings, GPU acceleration, and choose
  "Download model weights". The warm-up asked the MSA server.
- **Fix:** with research off, the download does not run. The handler returns
  `{ ok: false, skipped: true }`, and the status line says why: "Research is
  off in Settings, so the Boltz-2 weights were not downloaded: the download
  runs a short warm-up prediction that sends a test protein sequence to the
  public MSA server. Turn research on in Settings to download them."
  (Wording corrected in the review of a8bf405: this first said "the status
  line says why". At a8bf405 Settings showed the message in its red error
  line. It is now a neutral notice; see "Corrections (review of a8bf405)".)
  `download_weights` in boltz2.py refuses too when given `offline`, for any
  other caller. A warm-up without the MSA server (an alignment of the test
  sequence alone) might also fetch the weights. Boltz is not installed here, so
  that could not be checked, and the step is skipped as the decision said.
- **Expected:** with research off, the weight warm-up does not run, and says
  why.
- **Actual:** it sent a test protein to the public MSA server.
- **Regression tests:**
  - "with research off, does not run the warm-up, and says why" (and its
    control, "with research on, runs it"): the IPC handler.
  - "the weight warm-up script itself refuses the MSA server when told
    research is off": boltz2.py.
  Both failed before the fix and pass after. With either half removed again
  from a copy, its test fails.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "with research off, does not run the warm-up, and says why"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "with research on, runs it"
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "the weight warm-up script itself refuses the MSA server when told research is off"

### Corrections (review of a8bf405)

- **The explorer's later stages were not tested with research off.** The
  winner's variation and survival chain (variation, redesign, margin,
  stress-mix) take `variationLabs`, which falls back to the explorer's labs.
  With that fallback removed, they would get the real labs, whose material
  lookup falls back to Wikidata, and every test passed. "the explorer's later
  stages (variation and the survival chain) get the offline labs when research
  is off" watches the call into the variation stage and checks it gets the
  same offline set as the explorer. With the fallback removed, it fails.
- **A skipped weight download had to reset the "download running" flag, and
  no test called the handler twice.** "after a skip, a later download still
  runs once research is on (the skip leaves nothing marked as running)" calls
  it twice with research off, then once with it on. With the reset removed,
  it fails.
- **The skipped download's reason appeared in Settings' red error line.**
  `weights-outcome.ts` (renderer) now turns a skipped result into a notice and
  a failure into an error. Settings shows the notice without the error colour,
  with `role="status"`. "a skipped download is a neutral notice with the
  reason, not an error" runs that file as it ships (transpiled from its
  source). "Settings uses it, and shows the notice without the error colour"
  checks Settings. Both failed before the change. With the skipped case
  treated as an error, or the notice shown in red, each fails.
- **Docs:**
  - docs/architecture.md now lists the private CPython the GPU install
    fetches from GitHub (`uv python install`).
  - Its model-host row now says the first Boltz-2 run also downloads the
    weights, with research on and the MSA server allowed.
  - Package indexes are now down to the GPU runtime install; the lab runner
    installs nothing.
  - Settings' weights text no longer says the first run will fetch them with
    research off.
  - README "What leaves your machine" now names the MSA server, the update
    check and the GPU install's downloads.
  - QA-052's "the status line says why" is corrected.

### Open (known, not fixed)

These were found in reviews. The bugs among them now have QA numbers (see each pointer); the rest are left as they are by decision:
- A word of 3 characters or fewer in a key with a space in it is not masked,
  and neither is part of a word shorter than 12 characters (by the decided
  rule).
- A dummy key a person types for a local server (`ollama`, `lm-studio`,
  `none`), or a key pasted with "Bearer " in front, masks that word wherever it
  appears in that server's messages. For example, "••••••••: model 'llama3'
  not found". The placeholders the app fills in itself (meridian, omniroute,
  local) are not masked (QA-039).
- A real network failure shows only "Network error: fetch failed": now QA-072,
  open, pinned with `it.failing`.
- The simulation engine's numbers sent as text ("40") were read as 0: now
  QA-066, fixed.
- A key pasted with quotes around it was not masked when echoed without them:
  now QA-065, fixed.
- `redactSecrets` does not mask some encoded forms of a key (lower-case
  percent-encoding, HTML escaping, a Basic-auth value): now QA-070, open,
  pinned with `it.failing`. A JSON-escaped or percent-encoded start of a key
  (not the whole key) is not pinned; masking by start covers the plain start
  only, by the decided rule.
- The simulation engine's successful reply (`summary`, `findings`) is not
  masked if the engine echoes the key there. That is report data, not an
  error or a log.
- openFDA's count request answering 200 without `meta.results.total` is read as
  0 reports: now QA-073, open, pinned with `it.failing`.
- Masking by start is tested for the whole key, not for each word of a key
  with a space in it, though the code applies it to both.
- **A key written into a configured base URL** (`https://user:KEY@host/v1`).
  Now QA-064, fixed.
- **A cancel that arrives as fetch refuses a header.** Now QA-071, open, pinned
  with `it.failing`.
- **Electron's spellchecker: unverified.** Kept as an unverified note, not a
  finding, until it is checked in the running app.
  - What is known: the main window's `webPreferences` (`main.ts`) leave
    `spellcheck` at Electron's default (on), and the context menu offers
    "add to dictionary" (`session.addWordToSpellCheckerDictionary`), so the
    spellchecker is used on purpose. Nothing calls
    `session.setSpellCheckerDictionaryDownloadURL` or blocks that request.
  - What is not known: Electron documents that on Windows and Linux it
    downloads Hunspell dictionaries from Google's CDN when one is needed. That
    has not been seen from this app: no test can show it, since every test
    mocks Electron, and the app was not run under a network monitor.
  - If the app does make that request, it is a bug against the README's list
    of what leaves the machine, and it needs a QA number, every field and,
    while open, an `it.failing` test.
  - How to check: start the packaged app on Linux with an empty user-data
    folder, type in a text field, and watch for a request to
    `redirector.gvt1.com` (or any Google host) with a network monitor.

## Simulation, research browser and report export

Three new suites: `simulation-manager.test.ts` (24 tests at d5276f4, 30 now),
`research-browser.test.ts` (21, now 25) and `zip-writer.test.ts` (10, now
11). The later tests are listed under "Corrections (review of d5276f4)". None starts a
process or reaches the network:
- The simulation manager talks to a fake AI provider and a fake external
  engine behind a mocked global fetch. The engine's progress connection is a
  stub WebSocket. simulation-manager.ts itself spawns nothing.
- The research browser is driven through its installed-Chrome path. `spawn`
  returns a fake Chrome that answers the debugging protocol over its two pipes
  from fixture pages. The browser never uses fetch: global fetch is mocked to
  throw. The tests for reading DuckDuckGo's results, for the fallback between
  engines and for research off or basic check it was not called.
- The zip is read back by a parser written in the test from the zip format,
  not by the writer's own code. CRC-32 is checked against `node:zlib`'s.

Each test that passed as soon as it was written was shown failing against a
broken copy of the code, and the file was restored byte for byte (`cmp`)
after each copy:
- **zip-writer:** 10 broken copies. Among them: the CRC not inverted; the
  central directory size off by one; the entry count capped at 1,000; sizes
  cut to 20 bits; a wrong CRC for empty files; no back-slash fix; a zero-based
  month; toBuffer moving the offset; a zeroed local-header time.
- **simulation-manager:** 20 broken copies, in simulation-manager.ts and, for
  the engine's key, simulationExternal.ts. Among them: no connection check;
  the worst path first; duplicates kept; success below the target;
  useMockAgents or the mock engine ignored; switched off running the mock; no
  AI still trying the AI; an empty idea sent to the engine; no address check;
  the engine's error unmasked; an unreachable AI still run; 401 not
  recognised; three network retries; prose scored; the engine name dropped
  from failures; an empty answer not restricted; every answer counted as
  usable; no materials fallback; a cancel turned into a result.
- **research-browser:** 20 broken copies, in research-browser.ts,
  research-parse.ts and research.ts. Among them: DuckDuckGo's redirect not
  unwrapped; local results kept; not headless; a new browser each search;
  never closed when idle; a failed load not counted as blocked; agreement
  not counted; Bing not strict; no second try; no wait for a check to clear;
  the cancel ignored; another no-browser message; the page not reduced to
  text; local pages or files read; a check page read as text; research off
  not off; basic using the browser; browser mode not using it; blocked read
  as no results.

Each test failed under at least one of these. Two copies survived the first
run, and both were the tests' own weakness, not the code's:
- The fake Chrome reported a page that fails to load on reading it, which the
  loader turns into an empty page. It now fails at navigation, as Chrome does.
- The check page used for "read as nothing" had no sentence long enough to
  be kept as text, so it read as nothing even without the check. It now has
  one.

Both copies then failed. Two other tests were tightened before they were
committed:
- One compared the engines list with a filter of itself, which could not
  fail.
- One returned early when the machine had Chrome on its PATH, which hid a
  skip. It now fakes `fs.existsSync`, so no browser is found anywhere the
  module looks.
- "a robot check that clears by itself is read once it has" now also checks
  that DuckDuckGo was read on the first visit. Without that, it passed with
  the wait for the check removed, because the second try at the end found
  the results instead.

Two simulation expectations were wrong about the code and were corrected
before commit; the code's behaviour is the right one in both:
- An attempt that repeats an earlier run's is replaced by one more attempt
  (four asked for, three kept), not just dropped.
- A refusal comes back from the OpenAI client as text, so it never reaches
  the "restricted" branch. It is reported as not run, and that branch is now
  tested with an empty answer on both of OpenAI's endpoints (see the Open
  list for the log lines).

### QA-053: a cancelled scenario check could end as a result, and be saved

- **Area:** Simulation (simulation-manager.ts, runSimulation)
- **Severity:** medium. `runSimulation` turned some cancels into results:
  - Cancelled during the AI connection check, or before it started, it
    logged "OpenAI could not be reached: This operation was aborted. Skipping
    the scenario check." and returned a "did not run" result.
  - Cancelled while the materials were being asked for, it fell back to the
    built-in materials and returned the whole finished result.

  The "Run simulation again" job (ipc.ts) marks itself cancelled only when
  `runSimulation` throws. So a cancel at those points saved the returned
  result over the report's simulation, then marked the stage and the job
  "completed" and recorded the run as completed.
- **Also:** a cancel during the pause before a network retry waited the pause
  out (1.5 s, 3 s, up to 9 s in guarantee mode) before it took effect.
- **Status:** fixed.
- **Repro:** OpenAI connected. Hold the connection check (`/models`) open,
  then cancel: `runSimulation` resolved with
  `{ message: "Simulation generated with Not run. This operation was aborted", … }`.
  Or let the attempts answer, hold the materials request open and cancel: it
  resolved with "Simulation generated with OpenAI." and the built-in
  materials.
- **Fix:**
  - A cancel always ends as AbortError: before anything is sent, in the
    connection check's catch, in the materials request's catch, and in
    `runSimulation`'s own catch (checked by the error's name and by the
    signal).
  - The retry pause ends at once on a cancel.
- **Expected:** a cancelled scenario check ends as AbortError and nothing is
  saved.
- **Actual:** some cancels ended as a skipped check or a result, and were
  saved.
- **Regression tests:** in simulation-manager.test.ts:
  - "cancelled during the connection check: AbortError, not a skipped check"
  - "cancelled while the materials are being asked for: AbortError, not a
    finished result"
  - "cancelled while waiting to retry after a network drop: stops at once,
    does not wait out the pause"
  - "already cancelled before it starts: AbortError and nothing sent"

  All four failed before the fix and pass after. Each checks AbortError. The
  three cancelled mid-run also check:
  - that the run settles within 100 ms of the cancel. This is fake time,
    advanced in 25 ms steps, so it means "by the next step or so", not a
    wall-clock measurement. "Before it starts" does not measure time; it
    rejects without waiting.
  - that no request with a live signal is sent after the cancel. The fake
    fetch, like a real one, sends nothing for a request whose signal is
    already cancelled, and does not record it. So "nothing sent" means
    nothing reaches the server, not that fetch was never called.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/simulation-manager.test.ts` › "cancelled during the connection check: AbortError, not a skipped check"
    - `apps/desktop-main/src/__tests__/simulation-manager.test.ts` › "cancelled while the materials are being asked for: AbortError, not a finished result"
    - `apps/desktop-main/src/__tests__/simulation-manager.test.ts` › "cancelled while waiting to retry after a network drop: stops at once, does not wait out the pause"
    - `apps/desktop-main/src/__tests__/simulation-manager.test.ts` › "already cancelled before it starts: AbortError and nothing sent"
- **Note on the first red run:** at first the fake fetch made its AbortError
  as a `DOMException`. In Jest that class comes from another realm, where
  `instanceof Error` is false. That made two more cancel tests fail with
  "Unknown error", and that failure was the harness, not the app (in the app,
  `DOMException` is an `Error`). The fake now makes the error in the app's own
  realm, and those two passed before the fix. The fix checks the error's name,
  so it holds in either realm.

### QA-054: the zip writer did not mark file names as UTF-8

- **Area:** Report export (zip-writer.ts)
- **Severity:** low. The writer left the general-purpose flag at 0 in both
  headers, so readers read a non-ASCII name in the old DOS code page (CP437).
  It also said the archive was made on MS-DOS (version made by 20, host 0).
  The app's own exports use ASCII names today, `media/NN-<label>` with the
  label reduced to a-z and 0-9, so no export shipped a garbled name. Any
  other name would have been garbled.
- **Status:** fixed, in two steps. At d5276f4 only the flag was set. That
  fixed Python's `zipfile`, but Info-ZIP's `unzip` on Debian and Ubuntu
  (UnZip 6.00, Debian build) ignores the flag for an archive from an MS-DOS
  host and still showed `r├йsum├й.json`. The review of d5276f4 found this; it
  is fixed in the commit after.
- **Repro:**
  - `createZipWriter()`, `addFile("résumé-日本.txt", …)`: Python's `zipfile`
    listed it as `r├⌐sum├⌐-µùÑµ£¼.txt`.
  - With the flag set, but host still MS-DOS, `LANG=C.UTF-8 unzip -l` listed
    `r├йsum├й.json` and `media/01-цЧецЬмшкЮуБохЫ│.png`, and extracted files under
    those names.
  - Now Python lists `résumé-日本.txt`, and `unzip -l` lists `résumé.json`
    and `media/01-日本語の図.png`. Extracting gives those names with mode
    644, and `unzip -t` reports no errors.
- **Fix:**
  - Bit 11 (0x0800, "name is UTF-8") is set in the local and central headers.
    ASCII names are valid UTF-8, so it is always set.
  - "Version made by" is 0x0314 (Unix, spec 2.0).
  - Because unzip takes the permissions of an archive from a Unix host from
    the external attributes, those are set to a regular file with mode 0644.
    Before, they were 0.
- **Expected:** file names are marked UTF-8 and the archive says it was made on
  Unix, so unzip keeps unicode names.
- **Actual:** the flag was not set, and unicode names came back garbled.
- **Regression tests:** in zip-writer.test.ts:
  - "unicode file names come back intact, with the UTF-8 flag (bit 11) set in
    both headers". It failed before the first fix (Expected 2048, Received 0).
  - "says it was made on Unix (version made by 0x0314) with ordinary file
    permissions, so Info-ZIP's unzip honours UTF-8 names". It failed before
    the second fix (Expected 788, Received 20). It also fails with the host
    put back to MS-DOS, and with the permissions put back to 0.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/zip-writer.test.ts` › "unicode file names come back intact, with the UTF-8 flag (bit 11) set in both headers"
    - `apps/desktop-main/src/__tests__/zip-writer.test.ts` › "says it was made on Unix (version made by 0x0314) with ordinary file permissions, so Info-ZIP's unzip honours UTF-8 names"

### Open (simulation, research browser, report export)

- The OpenAI client hands a refusal back as the reply's text, and the scenario
  check logs it as an attempt: now QA-076, open, pinned with `it.failing`.
- **The zip writer has no Zip64.** Severity: low.
  - More than 65,535 entries: the end record's count wraps.
    - Repro: `addFile` 65,536 times and read the end record: it says 0
      entries.
    - The archive still opens: `unzip -l` lists "65536 files", `unzip -t`
      reports no errors, and Python's zipfile reads all 65,536. Both walk
      the central directory rather than trusting the count. A reader that
      trusts the count would see none.
    - (Corrected in the review of 56fecba: this first said "the archive would
      not open".)
  - An entry, archive or offset past 4 GB: sizes and offsets wrap, and the
    archive is unreadable past that point. Not tried.
  - A report export holds a handful of files and media, far below either
    limit.
- The research browser's desktop-app window (the Electron loader:
  `askPerson`, Skip, the status bar) is not covered by research-browser.test.ts,
  which drives the installed-Chrome loader. research-challenge.test.ts covers
  the waiting and asking policy.
- J-27's export handlers (names, refusal without a report, the bundle record)
  are still a gap; only the zip format is tested.
- **Smaller untested details** (the review of d5276f4 found each passes with
  the code changed). Severity: low; each is a detail of a rule the tests do
  pin.
  - simulation-manager.ts:
    - the length of the pause before a network retry;
    - the "openai" engine asked for with no AI set up;
    - the "OpenAI key missing." message;
    - which of two equally viable attempts is kept as best;
    - whether `isAbortError` or `instanceof Error` decides an abort (the same
      in the app's single realm).
  - research-browser.ts: the number of results that is "enough" (4), and the
    default length of a page read (900 characters).
  - research-parse.ts:
    - word matching by prefix rather than whole word;
    - the minimum block length;
    - the snippet dropping the title;
    - the title-likeness length (12);
    - `normUrl` dropping `www.`.
  - zipWriter.ts: nothing else in the external attributes beyond the
    permission bits.

### QA-055: cancelling "Run simulation again" while the CAD summary was built still saved the report

- **Area:** Simulation: "Run simulation again" (simulation:run in ipc.ts)
- **Severity:** medium (the same harm as QA-053, one step later).
  - The re-run job (`simulation:run` in ipc.ts) builds a CAD summary after
    `runSimulation` returns. It caught every error from that step and went on
    without a summary, a cancel included.
  - A cancel at that point therefore saved the new simulation over the
    report's last one. The job then marked the stage and the job "completed"
    and recorded the run as completed.
  - After that it ran the artifact steps, which can start OpenSCAD.
- **Status:** fixed.
- **Repro:** mock agents, a project with a parsed idea and the disclaimer
  accepted. Start `simulation:run`, then cancel (`analysis:cancel`) while
  `buildCadSummary` is running: the job ended "completed", not "cancelled".
- **Fix:** right after the CAD step, `controller.signal.throwIfAborted()`.
  The job's own catch then marks the stage and the job cancelled, records
  the run as cancelled and saves no report.
- **Corrected (review of 56fecba):** this first said the job "saves
  nothing". It still saved the cancelled run's simulation attempts, before
  the CAD step, and the next run treats saved attempts as already tried and
  steers away from them. They are now saved only after the cancel check.
- **Expected:** a cancel while the CAD summary is built ends the run cancelled,
  with no report saved and no attempts kept.
- **Actual:** the run carried on and saved its report over the last one.
- **Regression tests:** in ipc-bridge.test.ts, "simulation:run (Run simulation
  again) cancelled while the CAD summary is built":
  - "ends cancelled: no report saved over the last one, the run recorded as
    cancelled".
    - It failed before the fix (Expected "cancelled", Received "completed").
    - It now also checks that the run is recorded as cancelled, that no
      attempts are kept and that nothing was spawned. Before, the recorded
      run was in its name but was not checked.
    - The attempts check failed before attempts moved after the cancel check
      (Expected 0, Received 2).
  - "with an earlier report: that report is left as it was". It passed when
    added, because the fix was already in. It fails with the fix removed, and
    with the run recorded as completed. The
  test makes `spawnSync` refuse for its duration, because OpenSCAD is
  installed on this machine and the job before the fix went on to run it.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "simulation:run (Run simulation again) cancelled while the CAD summary is built › ends cancelled: no report saved over the last one, the run recorded as cancelled"
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "simulation:run (Run simulation again) cancelled while the CAD summary is built › with an earlier report: that report is left as it was"

### Corrections (review of d5276f4)

- **QA-054 was only half fixed.** See its entry: the UTF-8 flag alone did not
  satisfy Info-ZIP's unzip on Ubuntu. The archive now says it was made on
  Unix, with permissions 0644, and a test pins both.
- **"Within 100 ms" and "nothing sent after it"** (QA-053, J-40) said more
  than the tests check. They are reworded: fake time in 25 ms steps, and no
  request with a live signal.
- **Tests added where the code was right**, each shown failing against a
  broken copy, with the file restored byte for byte after each:
  - "already cancelled before it starts, with %s" for useMockAgents, the
    mock engine, the engine switched off and the external engine. The
    earlier test used the AI engine, whose connection-check guard also
    stopped it, so removing the check at the start went unnoticed. With that
    check removed, all four fail.
  - Guarantee mode, which had no test:
    - "a failed connection check does not stop the run: …" fails if a failed
      check switches the engine off.
    - "an AI that stays off the network: retries until the time budget, then
      reports the check as not run" fails if that result is scored
      (confidence 50), or if "Network instability persists" is logged more
      than once.
  - "every engine checking for a robot, and the second try at the first one
    gets through: …" fails if that engine is still counted as blocked.
  - "an idle browser is still open at 59 seconds and closed at 60" fails with
    the idle close set to 1 second. The older test only checked that it was
    closed by 60.
  - DuckDuckGo's fixture page now carries a DuckDuckGo and a Bing link worded
    like results. Without the engine-host rule, "drops the search engine's
    own links …" fails, with three others. Before, the only engine link was
    unrelated to the query, so relevance alone dropped it.
  - "a robot check recognised by its markup only (a reCAPTCHA box) …" and
    "… by its words only …" each fail with their own detector removed. The
    older fixture triggered both detectors, so either one could be removed
    unnoticed.
- **Found in the review, fixed:** QA-055 above.

### Corrections (review of 56fecba)

- **QA-055 corrections:**
  - "saves nothing" was not true; see QA-055. Attempts are now saved only
    after the cancel check.
  - The QA-055 test now checks the recorded run, and a second case covers an
    earlier report.
- **Zip64:** "the archive would not open" was not true for the entry count;
  see the Open list.
- **Tests added where the code was right**, each shown failing against a
  broken copy, with the file restored byte for byte after each:
  - research-browser.test.ts, "the engine that gets through on the second
    try is the one taken off the blocked list, not whichever is first". It
    fails if the first blocked engine is removed instead
    (`blocked.splice(0, 1)`). In the earlier test the engine was always first
    in the list.
  - research-browser.test.ts, "a search started inside the last one's idle
    minute is not cut off when that minute ends". It fails if a new search
    does not stop the last one's close timer: the browser is closed mid-search
    and started again.
  - simulation-manager.test.ts, guarantee mode: "keeps proposing new
    approaches past the listed attempts until one reaches the target". It
    fails if guarantee mode does not force the extended search, which stops
    after the three listed attempts.
  - simulation-manager.test.ts, guarantee mode: "says the network instability
    persists only after its three quiet retries". It fails with the retry
    limit at 0.
  - The two search tests go in research-browser.test.ts, where the code they
    test lives.

### Open (review of 56fecba)

- **A cancel after "Run simulation again" has completed.** Now QA-067, fixed.
- **Zip entries whose name ends in `/`.** Now QA-078, open, pinned with
  `it.failing`.
- **Smaller untested details** (each passes with the code changed). Severity:
  low; each is a detail of a rule the tests do pin.
  - zipWriter.ts: the internal attributes, and the local header's "version
    needed" (the test's parser checks only the central one).
  - simulation-manager.ts:
    - the engine name is lower-cased before it is matched;
    - guarantee mode's default 3-minute network budget when no time budget
      is set;
    - the attempt loop's own abort re-throw, and each of the two abort checks
      in `runSimulation`'s catch removed alone (the others cover each case;
      removing both is caught);
    - `delay`'s check for an already-cancelled signal, which cannot be
      reached (every caller checks the signal first).
  - research-parse.ts: the word "captcha" alone (the other words of a check
    page still match).

## Whole journeys (journeys-e2e.test.ts)

Whole user journeys through the real IPC handlers, the 11-stage pipeline, the
demo agents and the SQLite database, in a fresh folder per test. Electron is a
stand-in whose PDF window records the page and returns fixed bytes. Every
fetch, socket connection and started program is recorded and refused, and any
attempt fails the test in `afterEach`, even one the app caught and carried on
from. Shown with a broken copy that sends a fetch from `analysis:start` and
ignores its failure: the journey fails, naming the address.

Demo mode skips the real-world stage, which is where the explorer runs. The
explorer journeys therefore replace only that stage, with one that runs the
real explorer (`exploreCandidates`) on a fake AI and fake labs. The
browser-version journeys load apps/web/src/server.ts itself, compiled in the
test, and never open a port. fastify and @fastify/static come through Node's
own loader, because @fastify/static needs an ES module the test runner cannot
load. No new dependency was added.

### QA-056: a run that was cancelled or failed left its later stages waiting

- **Area:** Analysis pipeline and job records (completeJob in db.ts)
- **Severity:** medium.
  - A cancel, or a stage failing, ends the run. The stages it never reached
    stayed "pending" in the saved job, and the run screen labels "pending" as
    "Waiting".
  - A finished run therefore showed most of its steps as still waiting to
    run, with no way to tell them from a run in progress.
- **Status:** fixed. When a job ends cancelled or failed, `completeJob` in
  db.ts records every stage still "pending" as "skipped". The job it returns,
  which the pipeline announces to the window, carries the same stages.
  - A completed job is unchanged: every stage of a completed run has already
    finished.
  - The pipeline itself still leaves those stages alone, as pipeline-e2e.test.ts
    checks.
- **Repro:** demo mode. Start an analysis and cancel it while the novelty
  check runs. The saved job had modelling to simulation "pending". The same
  happens when the technical stage throws.
- **Expected:** when a run is cancelled or a stage fails, the stages it never
  reached are recorded as skipped.
- **Actual:** they stayed "pending" for ever.
- **Regression tests:** in journeys-e2e.test.ts:
  - "journey: cancelled part-way › cancelled during a stage: that stage is
    cancelled, the ones it never reached are recorded as skipped, and no
    report is saved";
  - "… › cancelled while the explorer measures candidates: it stops
    measuring, the stages after it are recorded as skipped, and no report is
    saved";
  - "journey: a stage fails part-way › the failed stage is recorded, the ones
    after it as skipped, no verdict is published and the run counts as
    failed".
  - Each failed before the fix (Received "pending" where "skipped" was
    expected) and passes after.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/journeys-e2e.test.ts` › "journey: cancelled part-way › cancelled during a stage: that stage is cancelled, the ones it never reached are recorded as skipped, and no report is saved"
    - `apps/desktop-main/src/__tests__/journeys-e2e.test.ts` › "journey: cancelled part-way › cancelled while the explorer measures candidates: it stops measuring, the stages after it are recorded as skipped, and no report is saved"
    - `apps/desktop-main/src/__tests__/journeys-e2e.test.ts` › "journey: a stage fails part-way › the failed stage is recorded, the ones after it as skipped, no verdict is published and the run counts as failed"

### QA-057: the compliance and RFQ packs accepted another project's job

- **Area:** Report export: compliance and RFQ packs (ipc.ts)
- **Severity:** low. The app's own screens always pass a matching pair; the
  handlers are also reachable from the browser version's API.
- The bundle export checks that the job belongs to the project. The
  compliance pack and RFQ pack exports did not.
  - The compliance pack then joined one project's report with another
    project's decisions, experiments and evidence in one file.
  - The RFQ pack labelled one project's bill of materials with another
    project's id.
- **Status:** fixed. Both handlers now refuse with "Unknown project or job.",
  as the bundle export does.
- **Repro:** two projects, one with a finished analysis. Call
  `report:export-compliance-pack` with the other project's id and that job's
  id: it wrote a zip.
- **Expected:** a job of another project is refused with "Unknown project or
  job."
- **Actual:** the pack was built from the other project's job.
- **Regression tests:** in journeys-e2e.test.ts: "journey: the other report
  exports (compliance pack, RFQ pack) › each is a zip that opens, holds this
  job's report, and is refused without one or for another project's job". It
  failed before the fix ("Received promise resolved instead of rejected") and
  passes after.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/journeys-e2e.test.ts` › "journey: the other report exports (compliance pack, RFQ pack) › each is a zip that opens, holds this job's report, and is refused without one or for another project's job"

### QA-058: broken JSON from the AI showed a raw parser error in the free-text entry

- **Area:** Free-text idea entry (idea:parse-freetext in ipc.ts)
- **Severity:** low.
- `idea:parse-freetext` gives "Failed to parse idea from free text. Please
  try again." when the reply has no JSON. When the reply had JSON with a
  mistake in it, the person saw the parser's own message instead, for
  example "Expected double-quoted property name in JSON at position 51".
- **Status:** fixed. Broken JSON now gets the same message as no JSON.
- **Repro:** an AI connection that answers
  `{"title": "Fast kettle", "summary": "Boils faster",}`.
- **Expected:** broken JSON from the AI gets the plain "Failed to parse idea
  from free text. Please try again."
- **Actual:** the raw parser error was shown.
- **Regression tests:** in ipc-bridge.test.ts: "idea:parse-freetext (free text
  to a structured draft) › says the same, not a raw parser error, when the
  reply's JSON is broken". It failed before the fix (Received message
  "Expected double-quoted property name in JSON at position 51 (line 1
  column 52)") and passes after.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "idea:parse-freetext (free text to a structured draft) › says the same, not a raw parser error, when the reply's JSON is broken"

### QA-059: the free-text entry failed when the AI answered a field with a list

- **Area:** Free-text idea entry (idea:parse-freetext in ipc.ts)
- **Severity:** medium. The prompt asks for "comma-separated lists" for
  constraints, assumptions, users and environment, and models often answer
  those with a JSON list.
- Every field was read with `.trim()`. A list, a number or an object in any
  field threw "parsed.summary?.trim is not a function", and the whole parse
  failed.
- **Status:** fixed.
  - A list's text items are joined with ", ", as the prompt asks.
  - A value that is neither text nor a list is dropped, leaving the field
    empty, as a field the AI left out is.
- **Repro:** an AI connection that answers
  `{"title": "Fast kettle", "summary": 42, "constraints": ["Under 2 kW"]}`.
- **Expected:** a field the AI answers as a list is joined into text, and the
  draft is made.
- **Actual:** it failed with "TypeError: parsed.summary?.trim is not a
  function".
- **Regression tests:** in ipc-bridge.test.ts: "idea:parse-freetext (free text
  to a structured draft) › takes a list where the AI gave one instead of
  comma-separated text, and ignores values that are not text". It failed
  before the fix ("TypeError: parsed.summary?.trim is not a function") and
  passes after.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "idea:parse-freetext (free text to a structured draft) › takes a list where the AI gave one instead of comma-separated text, and ignores values that are not text"

### Tests added where the code was right

Each was shown failing against a broken copy, and the file was restored byte
for byte after each.

| Test | Broken copy that fails it |
|------|---------------------------|
| journeys-e2e: the three idea-to-export journeys | the pipeline not recording a completed run; the bundle zip leaving out the PDF |
| journeys-e2e: out of time before any candidate | the report not saying why exploration found nothing |
| journeys-e2e: out of time after the first round | the stop not recorded on the explorer result |
| journeys-e2e: reopen and run again | the saved idea ignored on a re-run; saving a report removing the project's earlier ones; the run not recorded |
| journeys-e2e: without the key | the session given to anyone; the API not checking the session |
| journeys-e2e: with the key | the API refusing even a valid session |
| explorer-budget: default run size (J-09) | defaults of 1 round of 5; an explicit setting ignored |
| ipc-bridge: free-text parse (J-05) | blank text sent to the AI; long text cut at 4,000 characters; a missing field returned as undefined; the no-JSON message replaced by the reply; an AI failure swallowed |

### Open (journeys)

- **A run cut off by closing the app kept a stage "running".** Now QA-063,
  fixed.
- **Out of time before any candidate: the stop shows only in the report.** Now
  QA-079, open, pinned with `it.failing`.
- **The free-text parse cannot be cancelled.** It passes no abort signal to the
  AI client, and nothing in the app offers a cancel for it. Kept as a note, a
  limit rather than a bug: the parse ends within the HTTP layer's own limits, a
  timeout per request (15 seconds by default) and the client's retries; the
  "fails mid-parse" test takes about 4 seconds for those retries.

### QA-060: the browser version served the whole app to a browser without the launch key

- **Area:** Browser version (apps/web/src/server.ts)
- **Severity:** low.
  - No data or action was reachable: the session and every API call were
    already refused without the key.
  - But the page shell, the app's code and its other files were served to
    anything that asked. "Never the app" without the key was not true.
- **Status:** fixed in apps/web/src/server.ts.
  - Without a session, every request that is not an API or media call is
    answered with one small self-contained notice page. It carries the "Open
    Forge from the address printed when it started" text, status 401, and is
    not cached.
  - The page holds no app shell, no app code and no link to any app file.
  - The printed address must load this page too, as a browser never sends
    the fragment that carries the key.
    - The page's one script takes the key out of the address, trades it at
      `/api/session` for the session cookie and reloads.
    - The reload is served the app.
    - The script does nothing on a wrong key or no key.
  - The page's content security policy allows only that script, by its
    hash, and lets it talk only to this server.
  - The API's own refusals are unchanged: 401 without a session, 400 for an
    encoded route path.
- **Repro (before the fix):** with no cookie and no key, `GET /` returned
  status 200 with the page shell. This was shown in the journey test with
  fastify.inject. The review's probe showed the same for `/index.html`, an
  app path and `/assets/<bundle>.js`, the last returning the app's code.
- **Expected:** without the launch key only a small, self-contained notice page
  is served, and every API call is refused.
- **Actual:** the whole app shell and its code were served to a browser without
  the key.
- **Regression tests:** in journeys-e2e.test.ts, "journey: the browser version
  without and with its launch key":
  - "without the key: the session is refused with the notice, and no API
    answers, so no data or action is reached". It now checks that every page
    and file is the notice page, and pins 400 for the encoded API path and
    401 for the others. It failed before the fix (`/` answered 200).
  - "the notice page hands the address's key to the server and reloads, and
    runs nothing else". It failed before the fix (there was no such page).
  - "with the key: the session is given, and the app's API works on the real
    handlers". It now also checks that the shell and code are served with the
    session. It passed before the fix, and fails if app files are refused
    even with a session.
  - Each of these was also shown failing against a broken copy, restored
    byte for byte:
    - the key left in the address bar;
    - a reload after a refused key;
    - a policy that lets any inline script run;
    - the encoded-path refusal removed.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/journeys-e2e.test.ts` › "journey: the browser version without and with its launch key › without the key: the session is refused with the notice, and no API answers, so no data or action is reached"
    - `apps/desktop-main/src/__tests__/journeys-e2e.test.ts` › "journey: the browser version without and with its launch key › the notice page hands the address's key to the server and reloads, and runs nothing else"
    - `apps/desktop-main/src/__tests__/journeys-e2e.test.ts` › "journey: the browser version without and with its launch key › with the key: the session is given, and the app's API works on the real handlers"

### Corrections (review of 5e67f18)

- **J-46 said the page shell loads without the key.** That was true, and on
  the strict reading of "never the app" it was a defect: see QA-060.
- **Exporting an earlier run was not tested once a newer run existed.**
  - Every bundle in the tests was exported while its job was the project's
    latest, so exporting the latest report instead passed them all.
  - "reopen the app and run again" now exports the first run after the
    second. It checks that the zip holds the first run's report, not the
    second's.
  - It passed when added (the code was right). It fails against a broken copy
    that exports the latest report.

### QA-061: the notice page ignored a key pasted into a tab that was already open, and dropped the key before the session was given

- **Area:** Browser version (apps/web/src/server.ts, the notice page)
- **Severity:** low to medium. This was a regression from QA-060's fix.
- **Pasted key ignored.**
  - The notice page tells the person to open the address Forge printed.
    Pasting that address into the tab already showing the notice changes
    only the fragment (`#k=…`). The browser does not reload, and the page's
    script had run once at load.
  - So nothing happened until the person reloaded by hand.
  - Before QA-060 the app's own web-shim.ts handled this with a `hashchange`
    listener. Since QA-060 that code is no longer served without a session.
- **Key dropped too early.** The script took the key out of the address
  before asking for the session. If that one request failed (the server
  restarting, a dropped connection), the key was gone, and the person had to
  find the printed address again.
- **Encoded session path.** `/%61pi/session` with the key also gave a
  session. Every protected route refuses an encoded path; the session route
  did not. This is harmless, since the key is still needed, but it was
  inconsistent.
- **Status:** fixed in apps/web/src/server.ts.
  - The notice script listens for `hashchange` and runs again when the
    fragment changes.
  - It removes the key from the address only after `/api/session` succeeds,
    then reloads. A refusal or a failed request leaves the key and the notice
    in place.
  - The encoded-path check now covers the session route too (400).
  - The content security policy still allows only that one script, by its
    hash. Without a session, no other script or app file is served, as the
    QA-060 tests still check.
- **Repro (before the fix):** run the notice page's script with no fragment,
  then set the fragment to the printed `#k=…` and fire `hashchange`. No
  request was sent and no reload happened. Then answer the session request
  with 401: the key had already been removed from the address.
  `GET /%61pi/session` with the key header answered 200 with a cookie.
- **Expected:** a key pasted into an open notice page is picked up, kept in the
  address until the session is given, and the encoded session path is refused.
- **Actual:** the pasted key was ignored, the key was dropped before the
  session was given, and `/%61pi/session` was served.
- **Regression tests:** in journeys-e2e.test.ts, "journey: the browser version
  without and with its launch key":
  - "a key pasted into a notice page that is already open is picked up,
    traded for the session, and the page reloads";
  - "the key stays in the address until the session is given: a refused key
    or a failed request leaves it there";
  - "the session route reached through an encoded path is refused as
    encoded, even with the key".
  - Each failed against the page and server of 694add3 and passes after.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/journeys-e2e.test.ts` › "journey: the browser version without and with its launch key › a key pasted into a notice page that is already open is picked up, traded for the session, and the page reloads"
    - `apps/desktop-main/src/__tests__/journeys-e2e.test.ts` › "journey: the browser version without and with its launch key › the key stays in the address until the session is given: a refused key or a failed request leaves it there"
    - `apps/desktop-main/src/__tests__/journeys-e2e.test.ts` › "journey: the browser version without and with its launch key › the session route reached through an encoded path is refused as encoded, even with the key"

## Review notes given QA numbers (QA-062 to QA-079)

The QA_FINDINGS audit (review of 182a4c8) went through every note under the
"Open" and "Observations" headings. Each note that describes a bug now has an
entry here: the small, clear ones are fixed with a regression test, and the
rest are open and pinned with `it.failing`. The notes left under those headings
are design notes, decided rules, limits and untested details, not bugs, and
each says why it is kept as a note.

### QA-062: saveDraft named a parsed idea's fields when given no draft

- **Area:** Persistence (db.ts, saveDraft)
- **Severity:** low; only the message was wrong.
- **Status:** fixed. The message names a draft's own fields.
- **Repro:** call `saveDraft(db, projectId, undefined)`.
- **Expected:** "A draft object is required (title, summary, description,
  constraints, assumptions, targetUsers, environment)."
- **Actual:** "A parsed idea object is required (title, summary, constraints,
  assumptions, targetUsers, environment, risks).", the parsed idea's fields.
- **Regression test:** It failed before the fix with the parsed idea's message,
  and passes after.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "database persistence on disk › drafts › names a draft's own fields when it is given no draft (QA-062)"

### QA-063: a run cut off by closing the app kept a stage running

- **Area:** Persistence (db.ts, failInterruptedJobs)
- **Severity:** low.
- **Status:** fixed. On the next start the stage that was running is marked
  failed and the stages after it skipped, as completeJob does for a run that
  stopped short (QA-056).
- **Repro:** start an analysis, quit the app mid-run, start it again, then open
  that run. In a test: a job with `parse` completed and `evidence` running,
  then `failInterruptedJobs`.
- **Expected:** the job is failed, the stage it was in is failed, and the
  stages it never reached are skipped.
- **Actual:** the job was failed but its stages were left as they were:
  `evidence` still "running" ("In progress") and the rest "pending"
  ("Waiting").
- **Regression test:** It failed before the fix (Received "running" and
  "pending"), and passes after.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "database persistence on disk › jobs › marks the stage a cut-off run was in as failed and the ones it never reached as skipped (QA-063)"

### QA-064: a key written into a configured server address showed in the network error

- **Area:** HTTP integrations (http.ts, requestWithRetry)
- **Severity:** low. It needs the credential typed into the address rather than
  the key field.
- **Status:** fixed. Credentials in the request's address are masked out of the
  network error, like the request's key headers.
- **Repro:** set the OpenAI-compatible address to
  `http://user:sk-BASEURLKEY0123456789@127.0.0.1:9/v1` and ask anything. fetch
  refuses an address with credentials and quotes it whole.
- **Expected:** the error says the address includes credentials, with the key
  masked.
- **Actual:** "Network error: Request cannot be constructed from a URL that
  includes credentials:
  http://user:sk-BASEURLKEY0123456789@127.0.0.1:9/v1/chat/completions".
- **Regression test:** It uses the real (guarded) fetch, called directly and
  through the OpenAI client. It failed before the fix, showing the key, and
  passes after. `config:get` still returns a typed address as it was entered:
  see the observation "Base URLs are returned as entered".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "review notes given QA numbers (HTTP) › a key written into the server address is masked in the network error (QA-064)"

### QA-065: a key pasted with quotes around it was not masked when the server echoed it without them

- **Area:** HTTP integrations (http.ts, redactSecrets)
- **Severity:** low.
- **Status:** fixed. A key stored with matching quotes around it is also masked
  without them.
- **Repro:** store the key as `"sk-proj-QUOTEDKEY0123456789"` (copied from a
  .env file), and have the server echo `sk-proj-QUOTEDKEY0123456789` in an
  error.
- **Expected:** "invalid key •••••••• for this project".
- **Actual:** "invalid key sk-proj-QUOTEDKEY0123456789 for this project".
- **Regression test:** For double and single quotes. Both failed before the fix
  and pass after.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "review notes given QA numbers (HTTP) › a key pasted with %s around it is masked when the server echoes it without them (QA-065)"

### QA-066: the simulation engine's numbers sent as text were read as 0

- **Area:** HTTP integrations (simulationExternal.ts, the external simulation
  engine)
- **Severity:** low; an engine that writes numbers as text had every attempt
  scored 0.
- **Status:** fixed. Numbers written as text ("40", " 72.5 ") are read; text
  that is not a number still falls back to 0.
- **Repro:** an engine answering `{"simulation": {"confidence": "65",
  "attempts": [{"viability": "40"}]}}`.
- **Expected:** confidence 65 and viability 40.
- **Actual:** confidence 0 and viability 0.
- **Regression test:** It failed before the fix and passes after.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "review notes given QA numbers (HTTP) › reads the simulation engine's numbers sent as text, and still refuses text that is not a number (QA-066)"

### QA-067: a cancel after "Run simulation again" had completed was logged on the completed job

- **Area:** Simulation: "Run simulation again" (simulation:run and
  analysis:cancel in ipc.ts)
- **Severity:** low.
- **Status:** fixed. Once the job is completed it leaves the list of running
  jobs, so a cancel answers "not-running" and logs nothing; the artifact steps
  finish as part of the completed run.
- **Repro:** mock agents. Start `simulation:run`, wait for the job to be
  "completed", then call `analysis:cancel` with its id while the artifact steps
  (blueprint, preview, infographic, STL) run.
- **Expected:** `{ status: "not-running" }`, nothing logged, and the job, its
  simulation stage and its run record stay completed.
- **Actual:** `{ status: "cancelling" }`, and "Cancellation requested by user."
  was logged on the completed job.
- **Regression test:** The blueprint's AI call is held, so the cancel arrives
  after completion every time. It failed before the fix (Received "cancelling")
  and passes after.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "simulation:run (Run simulation again) cancelled after it has completed › answers that the run is no longer running, logs nothing on it, and leaves it completed (QA-067)"

### QA-068: editing a simulation provider without a key drops its stored key

- **Area:** Persistence (db.ts, saveSimulationProvider)
- **Severity:** low; not reachable from today's UI, which only creates
  providers.
- **Status:** open.
- **Repro:** save a provider with a key, then `saveSimulationProvider` with its
  `id`, a new name and no `apiKey`.
- **Expected:** the provider is renamed and keeps its key.
- **Actual:** the row is replaced with `api_key = null`; the key is gone.
- **Regression test:** the open finding is pinned by the `it.failing` test
  below, with a comment naming QA-068 above it. It fails while the finding is
  open; once it is fixed the test passes, `it.failing` reports that as a
  failure, and this entry must be marked fixed and the test made an ordinary
  `it`. As a plain `it` it fails with `apiKey: undefined` where the key was
  expected.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "QA-068: keeps a provider's stored key when the provider is edited without one"

### QA-069: a configuration secret the keychain cannot decrypt is erased at the next save

- **Area:** Persistence (env.ts, loadConfig and saveConfig)
- **Severity:** low; a key is lost, not leaked.
- **Status:** open.
- **Repro:** save a key with the keychain available; start once with the
  keychain unavailable (an OS profile reset, a locked keyring) and save any
  setting; start again with the keychain back.
- **Expected:** the stored key is kept in config.json, and reads back once the
  keychain is back.
- **Actual:** `loadConfig` drops the field it cannot decrypt (right), and
  `saveConfig` then writes the file without it, so the key is erased.
- **Regression test:** the open finding is pinned by the `it.failing` test
  below, with a comment naming QA-069 above it. It fails while the finding is
  open; once it is fixed the test passes, `it.failing` reports that as a
  failure, and this entry must be marked fixed and the test made an ordinary
  `it`. As a plain `it` it fails with the stored value expected and `undefined`
  received.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/db-persistence.test.ts` › "QA-069: keeps a configuration secret it cannot decrypt when the settings are saved again"

### QA-070: redactSecrets misses a key written in some encoded forms

- **Area:** HTTP integrations (http.ts, redactSecrets)
- **Severity:** low; it needs a server that echoes the key in one of these
  forms.
- **Status:** open.
- **Repro:** `redactSecrets` over a message holding the key in lower-case
  percent-encoding (`%2f`), HTML-escaped (`&#x2F;`), or inside a Basic-auth
  value (base64 of `user:KEY`).
- **Expected:** each form is masked.
- **Actual:** none of the three is masked.
- **Regression test:** the open finding is pinned by the `it.failing` test
  below, with a comment naming QA-070 above it. It fails while the finding is
  open; once it is fixed the test passes, `it.failing` reports that as a
  failure, and this entry must be marked fixed and the test made an ordinary
  `it`. As a plain `it` it fails with the lower-case percent-encoded key still
  in the text.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "review notes given QA numbers (HTTP) › QA-070: masks a key written in lower-case percent-encoding, HTML-escaped or inside a Basic-auth value"

### QA-071: a cancel at the moment fetch refuses a key-bearing header rethrows fetch's error, key included

- **Area:** HTTP integrations (http.ts, requestWithRetry)
- **Severity:** low, and a narrow race.
- **Status:** open.
- **Repro:** a key with a line break in it, and a cancel fired on the same tick
  as the call. requestWithRetry's catch checks the cancel first and rethrows
  the error as it is. The test makes the race certain: its fetch cancels, then
  refuses the header as fetch does.
- **Expected:** an error without the key (a cancel, or the masked network
  error).
- **Actual:** fetch's TypeError, `Headers.append: "<the key>" is an invalid
  header value.`
- **Regression test:** the open finding is pinned by the `it.failing` test
  below, with a comment naming QA-071 above it. It fails while the finding is
  open; once it is fixed the test passes, `it.failing` reports that as a
  failure, and this entry must be marked fixed and the test made an ordinary
  `it`. As a plain `it` it fails with both halves of the key in the error.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "review notes given QA numbers (HTTP) › QA-071: a cancel at the moment fetch refuses a key-bearing header gives an error without the key"

### QA-072: a real network failure loses its cause

- **Area:** HTTP integrations (http.ts, requestWithRetry)
- **Severity:** low; the error is right but says nothing of why.
- **Status:** open.
- **Repro:** a request to a host that does not resolve. Node's fetch throws
  "fetch failed" and keeps the reason (ENOTFOUND, ECONNREFUSED) in the error's
  `cause`.
- **Expected:** the network error names the cause, e.g. ENOTFOUND.
- **Actual:** "Network error: fetch failed".
- **Regression test:** the open finding is pinned by the `it.failing` test
  below, with a comment naming QA-072 above it. It fails while the finding is
  open; once it is fixed the test passes, `it.failing` reports that as a
  failure, and this entry must be marked fixed and the test made an ordinary
  `it`. As a plain `it` it fails with "NetworkError: Network error: fetch
  failed".
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "review notes given QA numbers (HTTP) › QA-072: a network failure says why it failed, from the cause fetch keeps aside"

### QA-073: openFDA's count answering 200 without a total is read as 0 reports

- **Area:** HTTP integrations (labs/external-data.ts, fetchOpenFda)
- **Severity:** low; QA-051 fixed the failed-status case, not this one.
- **Status:** open.
- **Repro:** openFDA's count request (`event.json?...&limit=1`) answers 200
  with no `meta.results.total`.
- **Expected:** the adverse-event lookup is reported as failed, as for a failed
  status.
- **Actual:** `totalReports: 0`, as if the drug had no reports.
- **Regression test:** the open finding is pinned by the `it.failing` test
  below, with a comment naming QA-073 above it. It fails while the finding is
  open; once it is fixed the test passes, `it.failing` reports that as a
  failure, and this entry must be marked fixed and the test made an ordinary
  `it`. As a plain `it` it fails with `totalReports: 0` received.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "review notes given QA numbers (HTTP) › QA-073: reports the adverse-event lookup as failed when the count reply has no total, not as zero reports"

### QA-074: a throw after completion leaves a failure trail on a completed job

- **Area:** Analysis pipeline (pipeline.ts)
- **Severity:** low; it needs recording or announcing the completed run to
  throw.
- **Status:** open.
- **Repro:** make `recordRun("completed")` throw. completeJob keeps the job
  completed (QA-007), but the pipeline's catch records a second, failed run and
  logs "Analysis failed". In the simulation runner the same catch also rewrites
  the simulation stage.
- **Expected:** one completed run, and no failure in the log of a job that
  completed.
- **Actual:** runs `["completed", "failed"]`, and an "Analysis failed" log
  line.
- **Regression test:** the open finding is pinned by the `it.failing` test
  below, with a comment naming QA-074 above it. It fails while the finding is
  open; once it is fixed the test passes, `it.failing` reports that as a
  failure, and this entry must be marked fixed and the test made an ordinary
  `it`. As a plain `it` it fails with the extra "failed" run.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/pipeline-e2e.test.ts` › "a throw after the job has completed › QA-074: leaves no failed run and no failure in the log of a job that completed"

### QA-075: a bill of materials, infographic or Trellis mesh made twice in one millisecond collides

- **Area:** IPC bridge (ipc.ts: simulation:export-bom,
  simulation:generate-infographic, cad:generate-trellis)
- **Severity:** low; not seen in use.
- **Status:** open.
- **Repro:** call one of the three channels twice with `Date.now` fixed
  (QA-025's method).
- **Expected:** two different files, both kept.
- **Actual:** both calls return the same path; the second overwrites the first.
- **Regression test:** the open finding is pinned by the `it.failing` test
  below, with a comment naming QA-075 above it. It fails while the finding is
  open; once it is fixed the test passes, `it.failing` reports that as a
  failure, and this entry must be marked fixed and the test made an ordinary
  `it`. As a plain `it` each of the three fails with the second path equal to
  the first.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/ipc-bridge.test.ts` › "the three later channels, twice in one millisecond › QA-075: %s gives two results in the same millisecond different files"

### QA-076: a refusal from the AI is logged as a scenario attempt

- **Area:** Simulation (simulation-manager.ts, runSimulation)
- **Severity:** low; the result is right (not run), the job log is not.
- **Status:** open.
- **Repro:** the OpenAI client answers with a refusal (`content: null, refusal:
  "I can't help with that."`).
- **Expected:** no attempt is logged for a refusal.
- **Actual:** "Attempt 1 result: Energy balance viability 45/100" and
  "Approach: I can't help with that.", for each of three attempts.
- **Regression test:** the open finding is pinned by the `it.failing` test
  below, with a comment naming QA-076 above it. It fails while the finding is
  open; once it is fixed the test passes, `it.failing` reports that as a
  failure, and this entry must be marked fixed and the test made an ordinary
  `it`. As a plain `it` it fails with the six log lines.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/simulation-manager.test.ts` › "QA-076: a refusal is not logged as an attempt"

### QA-077: materials.py fails the material lookup on a connection reset

- **Area:** Labs (tools/lab-runner/materials.py, the Wikidata fallback)
- **Severity:** low.
- **Status:** open.
- **Repro:** a material not in the curated table, research on, and a connection
  reset while Wikidata's reply is read (a bare OSError).
- **Expected:** "No curated or Wikidata match for 'unobtainium'", as for any
  other network failure.
- **Actual:** the lookup fails with a traceback: `ConnectionResetError: [Errno
  104] Connection reset by peer`.
- **Regression test:** the open finding is pinned by the `it.failing` test
  below, with a comment naming QA-077 above it. It fails while the finding is
  open; once it is fixed the test passes, `it.failing` reports that as a
  failure, and this entry must be marked fixed and the test made an ordinary
  `it`. The test replaces `urlopen` in the Python it starts; nothing is sent.
  As a plain `it` it fails on the traceback.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/integrations-http.test.ts` › "review notes given QA numbers (HTTP) › QA-077: materials.py finds nothing, rather than failing, when the connection is reset mid-reply"

### QA-078: a zip entry whose name ends in / gets a file's permissions

- **Area:** Report export (integrations/zipWriter.ts)
- **Severity:** low; the app never writes such an entry today.
- **Status:** open.
- **Repro:** `addFile("assets/", empty)`, `addFile("assets/a.txt", "a")`, then
  unzip: `assets` is `drw-r--r--` and `cat assets/a.txt` gives "Permission
  denied".
- **Expected:** the folder entry's external attributes say a folder (040755).
- **Actual:** 0100644, a regular file's.
- **Regression test:** the open finding is pinned by the `it.failing` test
  below, with a comment naming QA-078 above it. It fails while the finding is
  open; once it is fixed the test passes, `it.failing` reports that as a
  failure, and this entry must be marked fixed and the test made an ordinary
  `it`. As a plain `it` it fails with "100644" received for `assets/`. An entry
  like that holding data is still extracted as an empty folder; that part is
  not pinned.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/zip-writer.test.ts` › "QA-078: an entry whose name ends in / is marked as a folder (040755), so its files can be opened after unzip"

### QA-079: out of time before any candidate, the stop shows only in the report

- **Area:** Analysis pipeline: the real-world stage and the explorer
- **Severity:** low.
- **Status:** open.
- **Repro:** J-44's first journey: each request for candidates takes six
  minutes against a five-minute budget.
- **Expected:** the real-world stage's entry in the run log says it stopped on
  its time budget.
- **Actual:** only the report's lab results say so; the run log's real-world
  entries do not.
- **Regression test:** the open finding is pinned by the `it.failing` test
  below, with a comment naming QA-079 above it. It fails while the finding is
  open; once it is fixed the test passes, `it.failing` reports that as a
  failure, and this entry must be marked fixed and the test made an ordinary
  `it`. As a plain `it` it fails (no real-world log entry mentions the time
  budget).
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/journeys-e2e.test.ts` › "journey: the explorer runs out of its time budget › QA-079: out of time before any candidate, the run log's real-world entry says it stopped on its time budget"

## Found by the final gate

### QA-080: one simulation test failed when the tests ran in random order

- **Area:** Tests (simulation-manager.test.ts, the fake AI server)
- **Severity:** low; a test bug, not an app bug. The app did the right thing.
- **Status:** fixed. The fake server makes a new Response for each materials
  request. No assertion changed.
- **Repro:** `cd apps/desktop-main && npx jest --runInBand --randomize
  --seed=-2051103325 src/__tests__/simulation-manager.test.ts`.
- **Expected:** the run sends the connection test, three attempts and one
  materials request, whatever order the tests run in.
- **Actual:** with that seed, three materials requests. The fake server
  returned one shared Response for every materials request, and a body can be
  read only once. The first test to run a full simulation got the materials;
  any later one got "body already used", and the app retried, as it should
  for an answer it cannot read. In the default order the test that checks
  the requests happens to run first, so `npm test` never showed it.
- **Regression test:** It failed with that seed before the fix (three
  "materials" where one was expected) and passes after; it also passed under
  8 more random seeds.
  - Exact names, as `file` › "describe › test":
    - `apps/desktop-main/src/__tests__/simulation-manager.test.ts` › "simulation lifecycle (simulation-manager.ts) › with an AI connected: checks the connection, runs each attempt, asks for materials, and reports the best path"
