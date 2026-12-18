# Simulator Lab — handover

Branch: `lily/team-142236b0c-1`, pushed to `origin`. Written at handover to Rahul for
integration. Scope: the Simulator Lab work only. Deliberately pessimistic — where
something is untested or unwired, it says so.

## The one thing to read first

**None of this has ever run.** Every module below is covered by jest and `tsc`, and
nothing more. The Electron app has not been launched, no Python lab has been invoked,
and no Simulator Lab run has ever been started. The lab cannot currently be started at
all: there are no IPC handlers (see *Not wired*), so nothing can reach any of it. Treat
the test suites as the only evidence, because they are.

## Verification status

| Check | Result |
|---|---|
| `npm test` (full, 133 suites) | 3264 passed, 0 failed, 0 skipped — covers every commit incl. `bcf20be` |
| `npm run typecheck` (renderer + main) | exit 0 |
| `npm run check:placeholders` | exit 0 |

An earlier revision of this file said the final commit `bcf20be` (stop conditions) had no
completed full-suite run. That was true when written: the run was still in flight. It
finished green afterwards and the table above is that run, so the caveat is withdrawn. The
run began immediately after `simlab/stop.ts` was restored byte-identically from a mutation
check and no source file changed between then and the commit, so it covers exactly the
committed content.

Still worth running `npm test` yourself before integrating — this is my word for it, not
your own CI's.

Jest needs Node 22 here (`source ~/.nvm/nvm.sh && nvm use 22.22.2`); better-sqlite3 is
built for ABI 127 and the shell starts on Node 20. I never ran `npm run native:*`, as
`node_modules` is shared with another checkout.

`npm run build` has **never** been run on this branch. Only `typecheck`.

## Genuinely finished

Each of these is tested and was green on a completed full-suite run.

- **`simlab/types.ts`** — the shared types-only contract. Frozen since the first commit;
  other team members build against it. Only change since: one wrong comment corrected
  (see *Decisions*), no type changed.
- **`db.ts` migration 14** — `simlab_runs`, `simlab_attempts`, `simlab_rejections`, plus
  `context_json` / `blockers_json` / `design_constraints_json` on runs. Folded into
  migration 14 rather than added as 15, so `user_version` stays **14**; every statement is
  `CREATE ... IF NOT EXISTS`, so a database that already has the lab tables is unaffected.
  Eleven accessors. Covered by `simlab-db.test.ts` (30 tests) and by the
  upgrade-from-every-version test in `db-persistence.test.ts`.
- **`simlab/seed.ts`** — turns a stored report into starting targets. Reviewed four times;
  all findings fixed. Driven by a real trimmed report fixture at
  `src/__tests__/fixtures/report-hold.ts`.
- **`simlab/cascade.ts`** — stage ordering and early stopping. Stages are awaited one at a
  time, pinned by test.
- **`simlab/stages.ts`** — adapters onto the real engines. The rule it enforces: a stage
  that cannot run reports `unavailable`, never a pass and never a rejection.
- **`simlab/keep-reject.ts`** — the MAP-Elites keep rule.
- **Checkpoint guard and startup tidy** — `saveSimLabCheckpoint` leaves a finished run
  alone; `registerIpcHandlers` calls `markInterruptedSimLabRunsResumable` beside
  `failInterruptedJobs`.
- **`simlab/stop.ts`** — stop conditions. Code complete and suite-green, but see the
  verification caveat above.

## Not wired — the biggest gap

**Nothing calls any of it.** `cascade.ts`, `stages.ts`, `keep-reject.ts` and `stop.ts` are
pure modules with tests and **no caller anywhere in the app**. Specifically:

- **No IPC handlers exist.** `types.ts` declares the seven channel constants
  (`simlab:start`, `pause`, `resume`, `stop`, `get`, `list`, `events`) and there is no
  `ipcMain.handle` for any of them. This was the next item and was never started.
- **Nothing writes attempts or rejections in production.** `appendSimLabAttempt` and
  `appendSimLabRejection` are called only from tests.
- **No renderer UI.** The renderer typechecks but no component reads any of these types.
- **No run loop.** Nothing assembles the cascade, the keep rule and the stop conditions
  into a run. That assembly does not exist.
- **The `monte-carlo` stage is injected, not wired to `quant-sim`'s `runSimulation`.** This
  was a decision, not an oversight: the stored report carries a model's content but nothing
  says how a proposed change alters it, so building a `SimModel` belongs to whoever
  proposes the change. With no model it records
  `not measured: no simulation model for this change`.
- **There is no surrogate model in this repo**, so that stage always reports `unavailable`.
  It will never reject anything until a predictor is supplied.

## Not verified

- **The Python labs have never been called.** `rdkit` and `docking` paths are tested only
  with injected fakes. `runCheminfo` and `runDock` have never actually run here.
- **The cached online DB lookup has never hit the network.** Same: fake only.
- **No real report has gone through `seed.ts` from a live database** — fixture only.
- **Migration 14 has not been run against a real user database with real data.** Only the
  synthetic upgrade-from-every-version test.
- **None of the six stop conditions has fired in a real run**, nor has any keep/reject
  decision been made on real measurements.
- **No performance or memory behaviour is known** for a long run.
- `apps/desktop-renderer/test/fixtures/result.ts` stores `shortBy: 11`, which is **stale**
  against `quant-sim`'s contract (`shortBy` is a multiple, not a difference). Left alone
  deliberately — it is a renderer fixture and outside this item — but it will mislead
  anyone who reads it as a reference.

## Known-imperfect, deliberately left

- **Duplicate requirement labels** can mis-attribute units in `seed.ts`: requirements are
  matched to blockers by label, and two requirements sharing a label will match the first.
  Not reachable from real pipeline output that I could find.
- **A superseded budget figure** can still ride in `seed.ts`'s `context` alongside the real
  cap. Flagged in review, deferred by the previous owner.
- **The same spend appears twice** on a money-blocked route — as the context measurement
  and as `costBaseline`. Nothing sums them today, but a consumer adding `kind === "cost"`
  figures to the baseline would double-count.

## Decisions taken (by the previous owner, on request)

1. Migration folded into **14**, not a new 15; `user_version` stays 14.
2. **`SCREENING_ORDER` in `cascade.ts` governs** the stage order, not the listing in
   `types.ts`. The contract's comment claimed "cheapest first" and was wrong in two places
   — it put `surrogate` last when being cheap is the only reason to consult one, and
   `monte-carlo` ahead of `cached-online-db`. Comment corrected; no type changed. A test
   holds both orders so a change to either stays a decision.
3. `monte-carlo` stays injected, reporting `not measured: ...` with no model.

## Process warning worth inheriting

For most of this work I filtered test runs to
`simlab|db-persistence|migrations|ipc|export`. That hid a break I introduced in `b88cb7b`
for **five commits**: `db.ts` gained a `constraints` property on `buildRoute` and the
renderer's `ForgeBuildRoute` did not, which `renderer-contract.test.ts` exists to catch and
did. It only surfaced when I finally ran the whole suite. The full suite takes about 35
seconds. Run it, not a filter.

Related trap, since it will bite again: **jest only transpiles here** (see
`jest/import-meta-transform.cjs`), so type errors in tests and fixtures surface **only** in
`typecheck:main`. Several of my own test fixtures were wrong in ways jest passed straight
over. Run both.
