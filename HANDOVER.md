# Hand-over: Simulator Lab live view (branch `lily/team-142236b0c-2`)

This covers my Simulator Lab work only: commits `a012bb0` to `a3bb9d2`, plus this file. The other 336 commits on the branch since `main` were already on the team branch, and I have not reviewed them.

Nothing has been merged. The branch has been pushed, but no pull request has been opened.

## Genuinely finished
Each item below has tests that passed on Node 22. They live in `apps/desktop-renderer/test/` and run with `npm --workspace apps/desktop-renderer test -- --runInBand -t '<describe name>'`.

### The panel (`apps/desktop-renderer/src/features/simulator-lab/`)

| Feature | Describe |
|---|---|
| Typed contract (`simlabContract.ts`) and a scripted mock source (`mockSimLabSource.ts`) that never makes up a measurement | `mock Simulator Lab source`; `mock Simulator Lab source: review fixes` |
| Header: run state, the attempt in progress, elapsed time, attempts used, and budget, with caps never shown lower than they are | `Simulator Lab header` |
| Header lists: labs available, and labs not available with the reason | `Simulator Lab labs lists` |
| Every number names its lab and run. Anything else reads `not measured: <reason>`. NaN or Infinity reads `not measured: value not a finite number`. | `Simulator Lab measurements`; `Simulator Lab source rules`; `Simulator Lab honesty sweep`; `Simulator Lab review gaps` |
| A value credited to a lab that is unavailable, or not listed for the run, is never shown, scored, counted as filled, or used in the spinning warning (`vetStatus`) | as above, plus the `Simulator Lab spinning` test "does not let a value from a lab the run lacks…" |
| Attempts listed newest first, with each decision and reason | `Simulator Lab attempts` |
| Best attempt so far, in compact wording: `peak stress: 168 MPa, target ≤120; short by 48 MPa; from fea-static, run mock-run-1-fea`. A target with no measurement reads `unit cost: not measured: <reason>, target ≤4`, with no distance and no zero. | `Simulator Lab best-so-far` (13 tests) |
| Only a kept attempt is announced as "meets every target". A rejected attempt that met every target says so, with the reason it was rejected. | `Simulator Lab review gaps` |
| End-of-run messages: "No way was found…", or "no targets set, so nothing could be judged" | `Simulator Lab review gaps` |
| Archive grid: blockers as rows, mechanisms or cost bands as columns. Measured, not-measured and empty cells are distinct in text, aria-label, `data-state` and class. Shows "Archive cells filled: N of M". | `Simulator Lab archive grid` (13 tests) |
| Progress series, where each point names its lab and run, and the spinning warning | `Simulator Lab spinning` |
| Screened-out candidates keep the label "predicted, never made". A margin that wasn't logged reads `margin not logged: <reason>`. | `Simulator Lab screening rejections` |
| The panel says plainly it is running on a mock source | `Simulator Lab mock source note` |

### Opening the panel, and licence wording
- **"Open the Simulator Lab" button:**
  - On Hold it sits next to "Open the workshop"; on No-go, next to "Change the idea"; on Go there is no button.
  - Test: `test/openSimulatorLab.test.tsx`.
- **Journey test "a No-go opens a lab":**
  - Drives the real App and clicks the real buttons, including Back.
  - Test: `test/simulatorLabJourney.test.tsx`.
  - Only the renderer test command runs it; the desktop-main command finds 0 tests.
- **Licence wording:**
  - The files I touched state the licence exactly as "source-available (FSL-1.1, converts to MIT after two years)", and never say "open source".
  - Those files are `README.md`, `CHANGELOG.md`, `site/index.html`, `Settings.tsx` and `lab-runner.ts`.
  - Test: `test/licenceWording.test.ts`.

### Last full gate
I ran it at `bcac7e2`, on Node 22 only:
- `npm run typecheck`, `npm test`, `npm run build` and `npm run check:placeholders` all exited 0.
- `npm test`: 3125 of 3125 passed.
- The renderer suite passed 877 of 877 at that commit, and 879 of 879 at `c53a922`.

## Half-done / mocked
- **Controls don't reach real labs.** Pause, resume, stop and the budget form call only the mock source (`createMockSimLabSource()` in `App.tsx`).
  - No simlab IPC channel is registered in `ipc-validate.ts`, `ipc-bridge.test.ts` or `security-ipc.test.ts`; the count stays at 85.
  - So "the controls call the simlab channels" is **not met**. It is waiting on member A, whose names on branch `-1` are constants only and include no budget channel.
- **The contract is a local stand-in.** `simlabContract.ts` has to be swapped for member A's types, with an adapter. Their screening-rejection shape differs: a plain-number margin, with no not-logged form, no target and no `predictedBy`.
- **Every lab run is a sample.** Each time the lab is opened it starts a fresh mock run. No real lab data flows into the panel.

## Known broken or weak
These are low severity, and none is fixed:
- **No reset on a new source.** The panel reads caps once, and doesn't reset its draft or error if it is handed a new source. App remounts the panel today, so this doesn't happen yet.
- **Controls stay enabled while a call is pending.** This is harmless with the mock, but a real channel could get double submits.
- **Malformed best-so-far pointer.** If a source points best-so-far past the last attempt, the panel says "No attempt has been kept yet."
- **Odd values.** Very large values show in exponent form (`1e+21 MPa`). With duplicate target or measurement names, only the first is used.
- **The repo-wide licence test misses bare "MIT".** It doesn't catch "MIT" on its own, for example "Forge is MIT licensed".
- **Six untouched files still use the old licence wording.** The licence test exempts them by name:
  - `CONTRIBUTING.md`: "FSL-1.1-MIT … not open source"
  - `apps/desktop-main/README.md`
  - `apps/desktop-renderer/README.md`
  - a comment in `apps/desktop-main/src/userdata-migration.ts`
  - the winget manifest `License: FSL-1.1-MIT`

  These are out of scope for this branch.

## NOT verified
- **The last commit (`a3bb9d2`, the two archive-grid tests) didn't get a full re-run.**
  - What did run: the two tests pass on the current code, and each failed when I broke the code on purpose; I then restored the code with `git checkout`.
  - What didn't run: the full renderer suite, `npm run typecheck`, `npm test`, `npm run build` and `npm run check:placeholders`.
  - The last full gate was at `bcac7e2`. After that, `c53a922` passed only the renderer suite and typecheck.
- **Node 20.** The gate only passes on Node 22 (`source ~/.nvm/nvm.sh && nvm use`, which picks v22.22.2 from `.nvmrc`). On Node 20, `npm test` stops at the `better-sqlite3` native-module check before any test runs.
- **No real Electron run.** All UI checks are server-rendered React in Jest.
- **No real labs or channels.** Nothing was tested against a real lab, a real simlab channel, or member A's branch.
- **CI.** I haven't checked whether CI passes on the pushed branch.
- **`mission/announce.py`.** I was asked to leave it alone, and it doesn't exist in this worktree or in any commit, so there was nothing to touch.
