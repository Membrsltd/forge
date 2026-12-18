# Handover: Simulator Lab contract and guards (`lily/team-142236b0c-3`)

Member C's branch, at `219cb4e`. Written to be accurate rather than
encouraging: anything below that sounds like a qualification is one.

Read `docs/simlab-capability-report.md` next; it has the detail, including the
real `probeLabs()` output for this machine and the README verification runs.

## What is genuinely finished

Each of these has tests that fail if the behaviour is removed, and every
mutation check named here was actually run and then reverted.

- **The shared contract**, `apps/desktop-main/src/simlab/types.ts` — member
  A's file at `b88cb7b` verbatim, apart from two changes agreed for this
  branch: the seven `simlab:*` channel names are string literal types with no
  runtime value, and a measurement is a union discriminated on `measured`, so
  a number and a `not measured: <reason>` cannot sit on the same measurement.
  A type fixture with 15 `@ts-expect-error` cases pins it; removing one fails
  typecheck.
- **Capability reporting**, `labs/simlab-caps.ts` — one `probeLabs()` answer
  becomes available and missing labs with the probe's real reasons and the
  tool and version behind each. Includes `simLabStatusSlots()`, the bridge to
  A's narrower `SimLabStatus` slots.
- **Honesty rules**, `labs/simlab-honesty.ts` — the scorer refuses an
  unmeasured entry instead of scoring it zero; a value must name the tool or
  database behind it; invented compounds keep `predicted, never made`; a
  claims scan runs over every `labs/` and `simlab/` source.
- **Efficiency**, `labs/efficiency.ts` and `labs/efficiency-inflation.ts` —
  LE and LLE from RDKit descriptors and ChEMBL rows, and the rule that extra
  heavy atoms or logP must be paid for by a measured gain in **both**, judged
  against the parent in the same matched series.
- **The honest stuck-stop**, `labs/simlab-stop.ts` — a stop reason in plain
  words listing what would have to change, plus `spinningWording()` for A's
  stop path.
- **Degradation**, `labs/simlab-degradation.ts` — with docking gone the run
  still reports measured descriptors and efficiencies, and every
  docking-dependent figure reads exactly
  `not measured: AutoDock Vina not installed`, never zero, never dropped.
- **The README lab-pack commands** — RDKit/NumPy/SymPy/SciPy on one
  `python -m pip` line, Vina/OpenBabel/meeko on a separate Linux-and-macOS
  line with the reason. Both were run for real on a Windows `py.exe` and a
  Linux `python3`; `pip install vina` failed on Windows with
  `ValueError: Boost library location was not found!`, which is the evidence
  behind the claim.
- **Persistence on A's tables** — A's `557613b` (`simlab_runs`,
  `simlab_attempts`, schema version 14, nine accessors) was cherry-picked here
  with `-x`, this branch's own `labs/simlab-store.ts` was deleted, and the
  `kind` filter it had needed was removed from `listExperiments`, which is now
  byte-identical to its earlier form. `simlab-journey.test.ts` covers the
  honesty half across a real close-and-reopen restart.

## What is half-done

- **Nothing is wired up.** No IPC handler is registered for any `simlab:`
  channel on this branch and no job runner calls any of these modules. They
  are a contract and a set of guards. A was expected to do the wiring; that
  was an assumption, not an agreement.
- **Four labs cannot reach A's `SimLabStatus` directly.** `stats`,
  `dynamics`, `ngspice` and `boltz2` have no name in `SimLabTool`, so they go
  through `simLabStatusSlots()`'s `notInStatus`. **If whoever wires up the
  status forgets to report `notInStatus`, a user whose ngspice or Boltz-2 is
  missing is never told why.** Assigning the report straight in will not
  compile, which is the only thing currently stopping that.
- **One later fix of A's is not here.** A has since made
  `saveSimLabCheckpoint` ignore a checkpoint arriving after a run is final.
  Nothing on this branch depends on it, so no test fails, but the two copies
  will drift.
- **B's contract is unreconciled.** B's renderer-local `simlabContract.ts` has
  independently reached the same discriminated measurement union, but B's
  decision is `"kept" | "rejected"` where A's is `"keep" | "reject"`. Nobody
  has settled it.
- **A has not adopted the measurement union.** A's `types.ts` is still
  `value: number | null`, which permits a value beside a not-measured
  provenance. If A never adopts it, the merge has to settle it; this branch
  cannot.

## What is broken, as far as I know

- **The test suite cannot run on Node 20, anywhere in this repo.**
  `jest.config.cjs` runs `src/__tests__/preflight.ts` as `globalSetup`, which
  loads `better-sqlite3` and throws `NativeModuleAbiError` when the ABI does
  not match (built for `NODE_MODULE_VERSION 127`; Node 20.18.2 wants 115).
  Every suite dies, including ones that touch no database — the README test
  only reads Markdown and still fails, and `env.test.ts`, which is on `main`,
  fails identically. This predates all of this work (`c74aea2`, 2026-12-16)
  and none of it touches `.nvmrc`, `engines`, `jest.config.cjs`,
  `preflight.ts`, `native-db.ts` or `native-for.mjs`. **Fix it in the runner,
  not the repo:** `nvm use` (or `fnm use`) from the repo root, per `.nvmrc`
  (`22`) and `engines` (`>=22.12`). Do **not** run `npm run native:node` to
  work around it — `node_modules` is shared at
  `/home/rahul/FeasibilityAI/node_modules` across every worktree on this
  machine, so rebuilding for Node 20 breaks members A and B too.
- **One unexplained full-suite failure.** The first `npm test` of the final
  gate exited 1. Its output had been piped through `tail`, so the failing
  suite was lost and the cause is unknown. Twelve consecutive full runs since
  then have passed (136 suites, 3291 tests). **This is not resolved, only
  unreproduced.** If it recurs, keep the whole log.
- **`simlab_runs` has no column for the capability report,** and
  `SimLabCheckpoint` has no free-text field, so a run cannot record which labs
  it actually had. Arguably correct — which labs work is a fact about the
  machine now — and the journey test asserts the report is rebuilt identically
  after a restart instead. But a run cannot say what it ran on, and adding
  that is a column A would have to add.
- **A fabricated number attributed to a real lab still typechecks.** The
  guards check provenance, not truth.

## What I have NOT verified

- **That any of it works in the running app.** Nothing was launched. All
  evidence is from unit tests, typecheck, build, and direct calls to
  `probeLabs()` and the capability report from a node script.
- **Docking end to end.** Vina is installed on this Linux machine (1.2.7) but
  no docking run was performed. The Windows claim rests on `pip install vina`
  failing there, not on observing docking work elsewhere.
- **The web-service labs** — papers, trials, bioactivity, fda, protein,
  secEdgar, github, worldBank, europePmc, explorer. They are not probed and
  nothing is claimed about them.
- **ngspice and Boltz-2's real reason for being missing.** `runner.py` returns
  a bare false, so the report says exactly that and no more.
- **Any merge.** A's and B's branches were read only, never merged, and
  nothing was pushed to them. Conflicts are likely: at minimum both A and this
  branch add `simlab/types.ts`, `__tests__/simlab-types.test.ts` and
  `__tests__/fixtures/simlab-measurement-types.ts` at the same paths with
  different contents.
- **That A will keep migration 14 as it stands.** If A renumbers or reshapes
  it, the journey test's version pin and `simlab-db.test.ts` follow A, not
  this branch.
- **Performance, memory, and behaviour at realistic data volumes.** Never
  measured.

## Housekeeping

- Everything is committed on `lily/team-142236b0c-3`; nothing was merged.
- `mission/announce.py` was kept out of every commit, as instructed. It does
  not exist in this worktree.
- No safety hook, permission prompt or sandbox rule blocked or altered any
  step of this work, and nothing was refused.
- Run every check on Node 22 (`nvm use 22.22.2`). The gate is
  `npm run typecheck`, `npm test`, `npm run build`,
  `npm run check:placeholders`; all four exit 0 at `219cb4e`. When logging a
  run, group the chain — `{ a && b; } > log 2>&1` — or only the last command's
  output lands in the file.
