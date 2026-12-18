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
- **Three contracts still exist.** This branch and member A's have diverged
  (see below), and branch `-2` has its own renderer-local `simlabContract.ts`.
  Merging them is still an open decision.
- **Measurements from stats, dynamics, ngspice and Boltz-2** cannot use the
  shared measurement type: `SimLabTool` has no names for them, so they appear
  in the capability report only.
- **Two wordings for one situation.** `measurementOrNotInstalled` in
  `simlab-caps.ts` says `not measured: docking not installed` (the lab), while
  `simlab-degradation.ts` says `not measured: vina not installed` (the
  package, which tells a reader what to install). One of the two should win.
- **Not checked:** a figure written into an attempt's prose (`change`, `why`,
  `reason`), a measurement's tool against the attempt's own `tools` list, and
  whether a measured number is real rather than merely well-provenanced. A
  fabricated figure attributed to a real lab still typechecks.
- **No cost tracking,** so A's `cost-climbing-without-improvement` stop reason
  is unused.
- **Member A's own newer work** (seeding a lab run from a Hold or No-go
  verdict, and aiming at the cap the build route broke) is on A's branch and
  not here.

## Member A's branch, rechecked at the close

A has three commits past the file this branch built on (`4938d3d`), the latest
being `b88cb7b`. Our `simlab/types.ts` still meets the contract — the
measurement union and the types-only channels both hold, and the type tests
pass — but it is **no longer A's file plus two changes**. A has since:

- split `SimLabTool` into `SimLabLab | SimLabCascadeStage`, adding
  `hard-constraints`, `rdkit`, `monte-carlo`, `cached-online-db` and
  `surrogate`;
- widened which characters a not-measured reason may start with, to include
  punctuation (this branch still requires a letter or digit, which is why one
  reason here reads `the compound "fluoro-analogue" is ...` rather than
  opening with the quote);
- tightened `tools`, `labsAvailable` and `SimLabMissingLab.lab` from `string`
  to `SimLabTool`;
- **not** adopted the discriminated-union measurement: A's is still
  `value: number | null`, which allows a value beside a not-measured
  provenance.

Those first three are improvements this branch does not have. They were left
alone deliberately, because the instruction for this branch was to keep A's
types unchanged apart from the two agreed fixes, and because tightening
`labsAvailable` to `SimLabTool` would break the capability report, which
reports labs (`stats`, `dynamics`, `ngspice`, `boltz2`) that `SimLabTool` has
no names for. Whoever merges should take A's three improvements and this
branch's measurement union, not one file wholesale.

## The gate at the close

Run on Node 22.22.2 (the repo's `.nvmrc`; the default shell Node 20 cannot run
the suite, because `better-sqlite3` is built for 22):

| Command | Result |
| --- | --- |
| `npm run typecheck` | exit 0 |
| `npm test` | exit 0 — 135 suites, 3266 tests |
| `npm run build` | exit 0 |
| `npm run check:placeholders` | exit 0 — "No unset placeholders outside the test fixtures." |

No test in the new simlab, efficiency, probe-materials or readme suites is
skipped: a grep for `.skip(`, `xit`, `xdescribe` and `@skip` across all of
them, and across the new `labs/` modules, matches nothing.

## Anything a safety hook blocked

Nothing. No hook, permission prompt or sandbox rule blocked or altered any
step of this work.

Two things did get in the way, and neither was a safety control:

- **Jest could not run at first.** The shell's default Node is 20, and
  `better-sqlite3` in this checkout is built for Node 22, so Jest's preflight
  stopped every suite. Fixed by selecting Node 22 in the shell with `nvm use
  22.22.2`; no repo config was changed and no native module was rebuilt,
  because `node_modules` is shared with the other worktrees.
- **`mission/announce.py` was excluded from every commit,** as instructed. It
  is not present in this worktree in any case.

One instruction could not be carried out as written: the review subagents were
asked for in the foreground, and this environment ran them in the background
regardless. Each report was waited for and nothing was reported before it
arrived.
