# Simulator Lab: capability report and closing note

Written at the close of the Simulator Lab contract-and-guards work on branch
`lily/team-142236b0c-3`. Everything below is from a run on this machine, not
from memory: the lab figures come from `probeLabs()` and
`simLabLabsFromProbe()` as they actually answered.

## Which labs work on this machine, and which do not

Probed on Linux, Python 3.12.9 at `/home/rahul/miniconda3/bin/python3`.

| Lab | This run | Tool and version, as the probe reported it |
| --- | --- | --- |
| cheminfo | available | rdkit 2026.09.3 |
| docking | available | rdkit 2026.09.3; openbabel present; vina 1.2.7 |
| circuit | available | numpy 1.26.4 |
| physics | available | sympy 1.13.1; scipy 1.15.2 |
| math | available | sympy 1.13.1 |
| engineering | available | python 3.12.9 |
| stats | available | scipy 1.15.2 |
| market | available | numpy 1.26.4 |
| unitEconomics | available | numpy 1.26.4 |
| dynamics | available | numpy 1.26.4; scipy 1.15.2 |
| materials | available | materials table (bundled), version not reported |
| ngspice | **missing** | ngspice not installed (probeLabs reports only that its check failed, with no error text) |
| boltz2 | **missing** | boltz2 not installed (probeLabs reports only that its check failed, with no error text) |

The two missing entries carry that wording because the probe genuinely gives
nothing more: `runner.py` answers `can_ngspice` and `can_boltz2` as a bare
true or false, with no import error to pass on. Saying so is the honest
report; inventing a cause would not be.

### Docking on Windows

Asked for a Windows machine, the capability report gives docking's reason as:

> **AutoDock Vina has no Windows build, so docking runs on Linux and macOS
> only.**

That is the string `simLabLabsFromProbe(probe, "win32")` actually returns, not
a paraphrase. Windows loses docking and keeps everything else, which is why
the README installs the two package sets on separate lines.

It was checked against the real Windows interpreter on this machine
(`py.exe`, Python 3.12.3): `pip install vina` fails while building from
source, with `ValueError: Boost library location was not found!`. The same
check confirmed RDKit, NumPy, SymPy and SciPy all install and import there
(rdkit 2026.09.3, numpy 2.5.5, sympy 1.14.0, scipy 1.18.1).

A docking-dependent *figure* always reads `not measured: AutoDock Vina not
installed`, one wording however docking is unavailable. The *lab's* reason in
this report names the pip package and the probe's error text instead, which is
what someone fixing an install needs. That split is deliberate and pinned by
tests.

### Labs this report says nothing about

The web-service labs — papers, trials, bioactivity, fda, protein, secEdgar,
github, worldBank, europePmc, explorer — are not probed, so nothing is
claimed about them either way.

## What is done

Each item has tests on this branch, and in every case but one the test failed
before the code existed. The exception is named where it applies.

- **The shared contract** at `apps/desktop-main/src/simlab/types.ts`: member
  A's file at `b88cb7b` verbatim, apart from two agreed changes — the seven
  `simlab:*` channel names are string literal types with no runtime value, and
  a measurement is a union discriminated on `measured`, so a value and a
  `not measured: <reason>` cannot sit on the same measurement. A's own version
  is still `value: number | null`, which allows that pairing. Adopting A's
  tighter types also brought `SimLabLab`/`SimLabCascadeStage`, a not-measured
  reason that may start with punctuation, and `tools`, `labsAvailable` and
  `SimLabMissingLab.lab` tightened from `string` to `SimLabTool`.
- **Capability reporting** (`labs/simlab-caps.ts`): one `probeLabs()` answer
  turned into available and missing labs with the real reasons and the tool
  and version behind each, plus `simLabStatusSlots()` (see the hand-off
  below). `probeLabs()` now also passes the materials lab through.
- **Honesty rules in code** (`labs/simlab-honesty.ts`): the scorer refuses an
  unmeasured entry rather than scoring it zero; a value must name the tool or
  database behind it; an attempt may hold no number without provenance;
  invented compounds keep "predicted, never made"; and a claims check runs
  over every `labs/` and `simlab/` source.
- **Ligand and lipophilic efficiency** (`labs/efficiency.ts`): LE = 1.37 ×
  pActivity / heavy atoms against the 0.3 benchmark, LLE = pActivity − Crippen
  logP, from the RDKit descriptors and ChEMBL rows Forge already fetches.
- **The efficiency-inflation guard** (`labs/efficiency-inflation.ts`): extra
  heavy atoms or Crippen logP must be paid for by a measured gain in both
  efficiencies, against the parent in the same matched series.
- **The honest stuck-stop** (`labs/simlab-stop.ts`): a stop reason in plain
  words listing what would have to change, and `spinningWording()` for A's
  stop path.
- **Graceful degradation** (`labs/simlab-degradation.ts`): with docking gone
  the run still reports measured descriptors and efficiencies, and reports the
  docking figures as not measured, never as zero and never dropped.
- **Persistence** (`labs/simlab-store.ts`): a job, its attempts, their
  provenance strings, not-measured reasons, rejection reasons and stop reason
  all survive an app restart, with no new table and no migration. The three
  stop-reason tests were green the first time they ran, because the store
  already handled it — the gap was coverage, not behaviour. Their teeth come
  from mutation checks: forcing the stored `stopReason` to null fails 1 test,
  resetting the status on read fails 2, dropping the attempts fails 9.
- **The README lab-pack lines**: one command installs RDKit, NumPy, SymPy and
  SciPy into the interpreter Forge uses; Vina, OpenBabel and meeko sit on a
  separate Linux/macOS-only line with the reason.

## What is not done

- **Nothing is wired up.** No IPC handler is registered for any `simlab:`
  channel on this branch, and no job runner calls these modules. They are a
  contract and a set of guards, not a running feature.
- **Two persistence layers now exist for the same data** (see below). That is
  the largest open item, and it needs a decision rather than more code.
- **Measurements from stats, dynamics, ngspice and Boltz-2** cannot use the
  shared measurement type: `SimLabTool` has no names for them, so they appear
  in this report only, and reach A's `SimLabStatus` through `notInStatus`.
- **Not checked:** a figure written into an attempt's prose (`change`, `why`,
  `reason`), a measurement's tool against the attempt's own `tools` list, and
  whether a measured number is real rather than merely well-provenanced. A
  fabricated figure attributed to a real lab still typechecks.
- **No cost tracking,** so A's `cost-climbing-without-improvement` stop reason
  is unused.
- **The suites cannot run on Node 20, anywhere in this repo.**
  `apps/desktop-main/jest.config.cjs` runs `src/__tests__/preflight.ts` as its
  `globalSetup`, which loads `better-sqlite3` once and stops the run with
  `NativeModuleAbiError` when the ABI does not match (the binary is built for
  `NODE_MODULE_VERSION 127`; Node 20.18.2 wants 115). So **every** suite fails
  on Node 20, including ones that touch no database: the README test only
  reads Markdown and still dies, and `env.test.ts`, which is on `main`, fails
  identically.

  **This is a repo-wide Node 20 problem and a board configuration issue, not
  something this branch introduced, and there is nothing here to fix.** The
  gate landed in `c74aea2` on 2026-12-16, before any of this work, and none of
  it touches `.nvmrc`, `engines`, `jest.config.cjs`, `preflight.ts`,
  `native-db.ts` or `native-for.mjs`. The repo already declares the right
  runtime: `.nvmrc` is `22` and `engines` is `>=22.12`. A runner must honour
  it with `nvm use` (or `fnm use`) from the repo root, exactly as the error
  message instructs. Every check in this work was run that way.

  Two things were deliberately not done. The binary was **not** rebuilt with
  `npm run native:node`: `node_modules` lives at
  `/home/rahul/FeasibilityAI/node_modules`, shared by every worktree on this
  machine, so rebuilding it for Node 20 would break every other session,
  members A and B included. And no `pretest` guard was added, because it would
  change the exit path without changing the outcome — the suites genuinely
  cannot run there.

## Where the three branches stand, rechecked at the close

**The contract: settled.** A's `simlab/types.ts` has not changed since
`b88cb7b`, which is what this branch adopted, so our contract is still
current. A's tip has since moved to `80b0e40`.

**B has converged on the measurement union.** B's renderer-local
`simlabContract.ts` now models a measurement as
`SimLabMeasured | SimLabUnmeasured`, the same shape as ours, reached
independently. It still differs in wording: B's decision is
`"kept" | "rejected"` where A's is `"keep" | "reject"`. B's tip is `308c76f`.

**The persistence overlap, which does need a decision.** A has added dedicated
tables in a new migration at **schema version 14**:

```
simlab_runs      (id, project_id, job_id, report_id, status, preset, caps_json,
                  targets_json, budgets_used_json, checkpoint_json, metrics_json,
                  stop_reason, error, started_at, updated_at, ended_at)
simlab_attempts  (id, run_id, round, attempt_json, decision, created_at)
```

with `getSimLabRun`, `listSimLabRuns`, `listSimLabAttempts` and
`saveSimLabCheckpoint`. This branch stores a job in the existing `experiments`
table under a `kind` of `"simlab-job"` at **schema version 13**, which was the
explicit instruction here: prefer an existing table or a JSON column over a
new migration.

Both work and both are tested. They cannot both survive a merge. A's is the
better long-term shape — real columns, its own cascade, indexed by project —
while this branch's needed no migration and keeps `listExperiments` honest
with a `kind` filter. **The recommendation is to take A's tables and drop
`labs/simlab-store.ts`,** moving the journey test onto A's functions: the test
is the part worth keeping, since it covers the restart, the provenance
strings, the not-measured reasons and the stop reason, which A's own
`simlab-db.test.ts` may not. Doing that here was out of scope and would have
meant guessing A's direction, so it is recorded instead of attempted.

Expect a conflict in `db.ts` either way: A bumps `CURRENT_SCHEMA_VERSION` to
14 and adds migration 14, while this branch adds the `kind` filter to
`listExperiments` at 13.

## Hand-off to member A: four labs must go through simLabStatusSlots()

**A's `SimLabStatus` cannot hold four of the labs `probeLabs()` answers
for.** `labsAvailable` and `labsMissing` are typed `SimLabTool`, and
`SimLabTool` has no name for `stats`, `dynamics`, `ngspice` or `boltz2`.

So the capability report keeps all thirteen probed labs under its own wider
`SimLabProbedLab`, and `simLabStatusSlots()` in `labs/simlab-caps.ts` narrows
a report to A's two slots:

```ts
const report = await probeSimLabLabs();
const { labsAvailable, labsMissing, notInStatus } = simLabStatusSlots(report);
// labsAvailable / labsMissing go straight into SimLabStatus.
// notInStatus holds the four SimLabTool cannot name: stats, dynamics,
// ngspice, boltz2. Report them somewhere, or they vanish from the UI.
```

On this machine `notInStatus` is exactly `stats, dynamics, ngspice, boltz2`.

**When A builds a `SimLabStatus`, the report must go through that function.**
Assigning `report.labsAvailable` straight in will not compile, which is
deliberate; the failure mode to avoid is quietly filtering the four out
instead, because then a user whose ngspice or Boltz-2 is missing is never told
why. Which four sit outside `SimLabTool` is pinned at compile time, so adding
a probed lab `SimLabTool` does not name, or A giving one of these a name,
fails `npm run typecheck` rather than slipping past. If A would rather add the
four to `SimLabLab`, the bridge becomes unnecessary and can go; that is A's
call, and this branch is not blocking on it.

## The gate at the close

Run on Node 22.22.2 (the repo's `.nvmrc`), at `bacc430`:

| Command | Result |
| --- | --- |
| `npm run typecheck` | exit 0 |
| `npm test` | exit 0 — 135 suites, 3274 tests |
| `npm run build` | exit 0 |
| `npm run check:placeholders` | exit 0 — "No unset placeholders outside the test fixtures." |

No test is skipped: a grep for `.skip(`, `xit`, `xdescribe` and `@skip` across
every simlab, efficiency, readme, probe-materials, migrations and
db-persistence test, the type fixture, and all of `labs/` and `simlab/`,
matches nothing.

## Anything a safety hook blocked

Nothing. No hook, permission prompt or sandbox rule blocked or altered any
step of this work, and nothing was refused.

Three things did get in the way, and none was a safety control:

- **Jest on Node 20**, described under "What is not done". Worked around by
  selecting Node 22 in the shell; no repo config changed, no native module
  rebuilt.
- **`mission/announce.py` was kept out of every commit,** as instructed. It is
  not present in this worktree in any case.
- **The review subagents were asked for in the foreground** and this
  environment ran them in the background regardless. Each report was waited
  for, and nothing was reported before it arrived.
