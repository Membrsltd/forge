# Simulator Lab: capability report and closing note

Written at the end of the Simulator Lab contract-and-guards work on branch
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

**AutoDock Vina has no Windows build, so docking is Linux/macOS-only.** On a
Windows machine the capability report gives exactly that as docking's reason,
rather than treating it as a package the user forgot to install. This was
checked against the real Windows interpreter on this machine
(`py.exe`, Python 3.12.3): `pip install vina` fails while building from
source, with `ValueError: Boost library location was not found!`.

The same check confirmed that RDKit, NumPy, SymPy and SciPy all install and
import on that Windows interpreter (rdkit 2026.09.3, numpy 2.5.5, sympy
1.14.0, scipy 1.18.1). So a Windows run loses docking and keeps everything
else, which is why the README now installs the two sets on separate lines.

### Labs this report says nothing about

The web-service labs — papers, trials, bioactivity, fda, protein, secEdgar,
github, worldBank, europePmc, explorer — are not probed, so nothing is
claimed about them either way.

## What is done

Each item below has a test that failed before its code existed, and all of it
is on this branch.

- **The shared contract** lives at `apps/desktop-main/src/simlab/types.ts`,
  member A's path and, apart from two agreed changes, A's file. A measurement
  is a union discriminated on `measured`, so a value and a
  `not measured: <reason>` cannot sit on the same measurement; the seven
  `simlab:*` channel names are string literal types only, with nothing
  registered.
- **Capability reporting** (`labs/simlab-caps.ts`) turns one `probeLabs()`
  answer into available and missing labs with the real reasons, plus the tool
  and version behind each. `probeLabs()` now also passes the materials lab
  through as `canMaterials`.
- **Honesty rules in code** (`labs/simlab-honesty.ts`): the scorer refuses an
  unmeasured entry rather than scoring it as zero; a value must name the tool
  or database that produced it; an attempt may hold no number without
  provenance; invented compounds keep the existing "predicted, never made"
  label; and a claims check runs over every `labs/` and `simlab/` source.
- **Ligand and lipophilic efficiency** (`labs/efficiency.ts`), from the RDKit
  descriptors and ChEMBL rows Forge already has. LE = 1.37 × pActivity /
  heavy atoms against the 0.3 benchmark; LLE = pActivity − Crippen logP.
- **The efficiency-inflation guard** (`labs/efficiency-inflation.ts`): extra
  heavy atoms or Crippen logP must be paid for by a measured gain in both
  efficiencies, judged against the parent in the same matched series.
- **The honest stuck-stop** (`labs/simlab-stop.ts`): a stop reason in plain
  words listing what would have to change, and `spinningWording()` for A's
  stop path.
- **Graceful degradation** (`labs/simlab-degradation.ts`): with docking gone
  the run still reports measured descriptors and efficiencies, and reports
  the docking figures as not measured.
- **Persistence** (`labs/simlab-store.ts`): a job, its attempts, their
  provenance strings, not-measured reasons and rejection reasons all survive
  an app restart, with no new table and no migration.
- **The README lab-pack lines** now install into the interpreter Forge uses
  and keep Vina off the all-platforms line.

## What is not done

- **Nothing is wired up.** No IPC handler is registered for any `simlab:`
  channel, and no job runner calls these modules. They are a contract and a
  set of guards, not a running feature.
- **Two contracts still exist.** This branch and member A's now agree (see
  below), but branch `-2` has its own renderer-local `simlabContract.ts`.
  Reconciling that one is still an open decision.
- **Measurements from stats, dynamics, ngspice and Boltz-2** cannot use the
  shared measurement type: `SimLabTool` has no names for them, so they appear
  in the capability report only, and reach A's `SimLabStatus` only as the
  `notInStatus` list described in the hand-off below.
- **Two wordings, now deliberate rather than accidental.** A docking-dependent
  *figure* reads `not measured: AutoDock Vina not installed`, one wording
  whichever way docking is unavailable, naming the tool a reader would go and
  get. The *lab's* own reason in the capability report still names the pip
  package and the probe's error text, which is what someone fixing an install
  needs. The split is between a figure and a diagnosis, and both are pinned by
  tests.
- **Not checked:** a figure written into an attempt's prose (`change`, `why`,
  `reason`), a measurement's tool against the attempt's own `tools` list, and
  whether a measured number is real rather than merely well-provenanced. A
  fabricated figure attributed to a real lab still typechecks.
- **No cost tracking,** so A's `cost-climbing-without-improvement` stop reason
  is unused.
- **Member A's own newer work** (seeding a lab run from a Hold or No-go
  verdict, and aiming at the cap the build route broke) is on A's branch and
  not here.

## Member A's contract, adopted

This branch now carries member A's `simlab/types.ts` at **`b88cb7b`**
verbatim, apart from the two changes agreed for this branch:

1. the seven `simlab:*` channel names are string literal types with no
   runtime value, so importing the file cannot register a channel;
2. a measurement is a union discriminated on `measured`, so a value and a
   `not measured: <reason>` cannot sit on the same measurement. A's version
   is still `value: number | null`, which allows that pairing.

Everything else is A's, including three improvements this branch previously
lacked and has now taken: `SimLabTool` split into `SimLabLab` and
`SimLabCascadeStage` (adding `hard-constraints`, `rdkit`, `monte-carlo`,
`cached-online-db` and `surrogate`); a not-measured reason allowed to start
with punctuation as well as a letter or digit; and `tools`, `labsAvailable`
and `SimLabMissingLab.lab` tightened from `string` to `SimLabTool`.

A's branch has moved on since — its tip is `c2a6a52` at the time of writing,
two commits past `b88cb7b` — but neither commit touches `simlab/types.ts`, so
`b88cb7b` is still the current content of that file. A's own newer work
(seeding a lab run from a Hold or No-go verdict, and filing a route's finding
by what broke) is on A's branch and not here.

Adopting A's tighter types meant three changes here, none of them a relaxed
test: the type fixture now checks `SimLabLab` against the keys of
`LabResults["ran"]` and additionally that `SimLabTool` is the lab-or-stage
union and that the cascade holds its six stages; `SIMLAB_TOOLS` in
`simlab-honesty.ts` gained the five cascade stages, since a measurement's
provenance may now name one; and the capability report gained the bridge
described next.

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

**When A builds a `SimLabStatus`, the report must go through that function.**
Assigning `report.labsAvailable` straight into the status will not compile,
which is deliberate; the failure mode to avoid is quietly filtering the four
out instead, because then a user whose ngspice or Boltz-2 is missing is never
told why. `notInStatus` exists so they can still be shown, and every reason
carries through unchanged.

Which four labs sit outside `SimLabTool` is pinned at compile time against
the type, so this stays honest in both directions: adding a probed lab that
`SimLabTool` does not name, or A giving one of these four a name, fails
`npm run typecheck` rather than slipping past. If A would rather add the four
to `SimLabLab`, the bridge becomes unnecessary and can go; that is A's call,
and this branch is not blocking on it.

## The gate at the close

Run on Node 22.22.2 (the repo's `.nvmrc`):

| Command | Result |
| --- | --- |
| `npm run typecheck` | exit 0 |
| `npm test` | exit 0 — 135 suites, 3269 tests |
| `npm run build` | exit 0 |
| `npm run check:placeholders` | exit 0 — "No unset placeholders outside the test fixtures." |

No test in the simlab, efficiency, probe-materials, readme or migrations
suites is skipped: a grep for `.skip(`, `xit`, `xdescribe` and `@skip` across
all of them, and across `labs/` and `simlab/`, matches nothing.

## Anything a safety hook blocked

Nothing. No hook, permission prompt or sandbox rule blocked or altered any
step of this work.

Two things did get in the way, and neither was a safety control:

- **Jest cannot run on Node 20, anywhere in this repo.** The shell's default
  Node is 20; `better-sqlite3` is built for Node 22, and
  `apps/desktop-main/jest.config.cjs` runs `src/__tests__/preflight.ts` as its
  `globalSetup`, which loads the native module once and stops the run with
  `NativeModuleAbiError` when the ABI does not match. So **every** suite fails
  on Node 20, including ones that touch no database at all: the README test
  only reads Markdown and still dies, and `env.test.ts`, which is on `main`,
  fails identically. The gate landed in `c74aea2` on 2026-12-16, before any of
  this Simulator Lab work, and none of it touches `.nvmrc`, `engines`,
  `jest.config.cjs`, `preflight.ts`, `native-db.ts` or `native-for.mjs`.

  **This is a repo-wide Node 20 problem and a board configuration issue, not
  something this branch introduced, and there is nothing here to fix.** The
  repo already declares the right runtime: `.nvmrc` is `22` and `engines` is
  `>=22.12`. Any runner must honour it, with `nvm use` (or `fnm use`) from the
  repo root, exactly as the error message instructs. Every check in this work
  was run that way.

  Two things were deliberately not done. The binary was **not** rebuilt with
  `npm run native:node`: `node_modules` lives at
  `/home/rahul/FeasibilityAI/node_modules` and is shared by every worktree on
  this machine, so rebuilding it for Node 20 would break every other session,
  members A and B included. And no `pretest` guard was added, because it would
  change the exit path without changing the outcome: the suites genuinely
  cannot run on Node 20.
- **`mission/announce.py` was excluded from every commit,** as instructed. It
  is not present in this worktree in any case.

One instruction could not be carried out as written: the review subagents were
asked for in the foreground, and this environment ran them in the background
regardless. Each report was waited for and nothing was reported before it
arrived.
