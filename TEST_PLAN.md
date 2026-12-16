# Forge test plan

Critical user journeys (J-) and edge cases (E-) for Forge, each mapped to the
existing Jest suites that exercise it. Every path is relative to the repo root
and is checked by `node scripts/verify-test-plan.mjs`.

A row is listed only when a suite covers it today. Areas with no suite yet
(the simulation manager, report export to PDF, apps/web runtime tests) are
left out until the suites that cover them exist; those suites will add their
rows here.

Run the suites with `npm run test:main` (or `npm run test:coverage`).

## Critical user journeys

| ID | Scenario | Expected behaviour | Covered by |
|----|----------|--------------------|------------|
| J-1 | Run the analysis pipeline on a saved draft from start to finish | All 11 stages run in order, the job ends completed, and exactly one report with a verdict and a numeric scorecard is saved | Covered by: `apps/desktop-main/src/__tests__/pipeline-e2e.test.ts` |
| J-2 | Run the autonomous explorer over several rounds | Every candidate is scored on the numbers the labs returned, candidates are ranked, the two leaders are combined and the combination is measured | Covered by: `apps/desktop-main/src/__tests__/explorer-engine.test.ts`, `apps/desktop-main/src/__tests__/crossover.test.ts`, `apps/desktop-main/src/__tests__/explorer-budget.test.ts` |
| J-3 | Explore an idea that spans several disciplines | Primary and secondary labs run in one pass, each secondary domain is stressed and repaired, and the router's domain choice is respected | Covered by: `apps/desktop-main/src/__tests__/multi-domain.test.ts`, `apps/desktop-main/src/__tests__/analysis-subsystems.test.ts`, `apps/desktop-main/src/__tests__/secondary-domains.test.ts` |
| J-4 | User presses Stop while the pipeline is running | The running stage and the job are marked cancelled (not failed), the run is recorded as cancelled and no report is saved | Covered by: `apps/desktop-main/src/__tests__/pipeline-e2e.test.ts` |
| J-5 | User cancels while the explorer has lab calls in flight | Hanging lab calls and Boltz-2 verification are abandoned at once, and no further lab tools run for the candidate | Covered by: `apps/desktop-main/src/__tests__/explorer-budget.test.ts` |
| J-6 | An exploration hits its wall-clock budget | The run stops mid-round or between rounds, returns ranked partial results marked truncated, and still re-measures the winner | Covered by: `apps/desktop-main/src/__tests__/explorer-budget.test.ts`, `apps/desktop-main/src/__tests__/analysis-variation.test.ts` |
| J-7 | Open the web version with the launch key | A caller with neither the launch key nor a valid session cookie gets no session, the key is random and is never written to the log | Covered by: `apps/desktop-main/src/__tests__/untrusted-input.test.ts` |
| J-8 | First start on a new database | Migrations create the schema at the current schema version | Covered by: `apps/desktop-main/src/__tests__/migrations.test.ts` |
| J-9 | First start after the app rename | The database (with its journal files), configuration, media, exports and GPU runtime move to the new user-data directory, and the old directory is kept as a fallback | Covered by: `apps/desktop-main/src/__tests__/userdata-migration.test.ts` |
| J-10 | Save settings from the renderer | Secrets are redacted on the way to the renderer and kept across unrelated saves, and an explicit empty value clears a secret | Covered by: `apps/desktop-main/src/__tests__/env.test.ts` |
| J-11 | Renderer talks to main over the IPC bridge | Renderer types match what main emits, the preload exposes the local-model call, and expected IPC refusals are logged without a stack trace | Covered by: `apps/desktop-main/src/__tests__/renderer-contract.test.ts`, `apps/desktop-main/src/__tests__/stress-mix-contract.test.ts`, `apps/desktop-main/src/__tests__/local-models.test.ts` |
| J-12 | Choose an AI provider (cloud key, local server or Codex) | The chosen provider wins over other saved keys, a local setup stays on the local server, and Codex connects without an API key | Covered by: `apps/desktop-main/src/__tests__/llm.test.ts`, `apps/desktop-main/src/__tests__/local-models.test.ts`, `apps/desktop-main/src/__tests__/codex.test.ts` |
| J-13 | Run online research in basic, web and browser modes | Basic mode uses only free sources, web mode puts web results first, and browser mode uses the built-in browser or says it is unavailable | Covered by: `apps/desktop-main/src/__tests__/research.test.ts` |
| J-14 | The research browser meets a site check | The page is returned once the check clears, the person is asked once, and Skip or a stopped run moves on at once | Covered by: `apps/desktop-main/src/__tests__/research-challenge.test.ts` |
| J-15 | Read the verdict and score on a finished report | Buildability is computed from measured pass rates, novelty never decides buildability, and Go/Hold/No-go follow the stated policy | Covered by: `apps/desktop-main/src/__tests__/verdict.test.ts`, `apps/desktop-main/src/__tests__/scoring.test.ts` |
| J-16 | Guided setup on first launch | Setup lists what is installed without exposing keys and passes only when the AI really replies | Covered by: `apps/desktop-main/src/__tests__/setup.test.ts` |
| J-17 | Save an idea draft, quit and reopen the app | The draft loads back field for field, each project keeps one draft holding the last save, and deleting a project deletes its draft only | Covered by: `apps/desktop-main/src/__tests__/db-persistence.test.ts` |
| J-18 | Follow an analysis job through its stages and reopen the app | Stage statuses, logs, final status and end time survive a restart, and jobs list newest first | Covered by: `apps/desktop-main/src/__tests__/db-persistence.test.ts` |
| J-19 | Open a finished report after restarting the app | The report reads back unchanged by its job and as the project's latest, and the newest of several is the latest | Covered by: `apps/desktop-main/src/__tests__/db-persistence.test.ts` |
| J-20 | Open a database left by an older build (schema version 1 or 3) | It is upgraded to the current version with every table, and its projects, drafts and jobs are kept | Covered by: `apps/desktop-main/src/__tests__/db-persistence.test.ts` |
| J-21 | Start the renamed app over the old app's user data | Carried-over and old-named databases open with their projects, including writes still in the journal, and the old directory is kept | Covered by: `apps/desktop-main/src/__tests__/db-persistence.test.ts`, `apps/desktop-main/src/__tests__/userdata-migration.test.ts` |
| J-22 | First start with no user-data directory | The directory and an empty current-version database are created, and the database file is readable by its owner only | Covered by: `apps/desktop-main/src/__tests__/db-persistence.test.ts` |

## Edge cases

| ID | Scenario | Expected behaviour | Covered by |
|----|----------|--------------------|------------|
| E-1 | A pipeline stage helper returns nothing, throws or reports skipped | That stage fails explicitly and no score or verdict is published | Covered by: `apps/desktop-main/src/__tests__/pipeline-e2e.test.ts` |
| E-2 | The explorer's abort signal is already set before it starts | It stops before probing any lab | Covered by: `apps/desktop-main/src/__tests__/explorer-budget.test.ts` |
| E-3 | The budget runs out before any candidate finishes | The analysis explains that the budget ran out instead of reporting an empty result | Covered by: `apps/desktop-main/src/__tests__/analysis-variation.test.ts` |
| E-4 | A model reply is cut off at the token ceiling | Truncation is detected before the content is used, in every client, and the error names the ceiling | Covered by: `apps/desktop-main/src/__tests__/truncation.test.ts` |
| E-5 | The provider address changes while a key is stored | The stored key is dropped unless a key is typed in the same save | Covered by: `apps/desktop-main/src/__tests__/env.test.ts` |
| E-6 | A local provider is configured but its address is missing | No client is built, and requests never fall through to the public OpenAI endpoint | Covered by: `apps/desktop-main/src/__tests__/llm.test.ts`, `apps/desktop-main/src/__tests__/local-models.test.ts` |
| E-7 | A Codex request times out | The abort listener and temporary state are removed | Covered by: `apps/desktop-main/src/__tests__/codex.test.ts` |
| E-8 | The web-search key is rejected | The rejection is reported and the free results are still returned | Covered by: `apps/desktop-main/src/__tests__/research.test.ts` |
| E-9 | An external science API is unreachable | Lookups return null or report the failure instead of throwing | Covered by: `apps/desktop-main/src/__tests__/biomed.test.ts`, `apps/desktop-main/src/__tests__/compound-check.test.ts` |
| E-10 | The model returns a formula or netlist | Formulas are computed without eval, and netlist words admit no whitespace | Covered by: `apps/desktop-main/src/__tests__/untrusted-input.test.ts` |
| E-11 | A request to the web adapter uses an encoded path | It is classified by the matched route rather than the raw URL, and encoded route paths are refused | Covered by: `apps/desktop-main/src/__tests__/untrusted-input.test.ts` |
| E-12 | The new user-data directory already holds a database or configuration | The migration refuses to touch it and never replaces a current-name database | Covered by: `apps/desktop-main/src/__tests__/userdata-migration.test.ts` |
| E-13 | Update checks are disabled or the network fails | No network call is made when disabled, and failures stay quiet | Covered by: `apps/desktop-main/src/__tests__/updates.test.ts` |
| E-14 | The app is closed while an analysis is running | On the next start that job is marked failed with a reason, finished jobs are untouched, and a second start fails nothing | Covered by: `apps/desktop-main/src/__tests__/db-persistence.test.ts` |
| E-15 | A stored draft or report has damaged JSON | It is treated as absent instead of crashing the read | Covered by: `apps/desktop-main/src/__tests__/db-persistence.test.ts` |
| E-16 | The database file is empty after a crash at creation | It is opened as a new database with the full schema | Covered by: `apps/desktop-main/src/__tests__/db-persistence.test.ts` |
| E-17 | The database file is not an SQLite database | Opening it fails and the file's bytes are left untouched | Covered by: `apps/desktop-main/src/__tests__/db-persistence.test.ts` |
| E-18 | The database is reopened repeatedly or migrations run again | Version, tables and data are unchanged and nothing is duplicated | Covered by: `apps/desktop-main/src/__tests__/db-persistence.test.ts`, `apps/desktop-main/src/__tests__/migrations.test.ts` |
| E-19 | A draft save arrives with no input | It is refused with a message about the input, and nothing is stored | Covered by: `apps/desktop-main/src/__tests__/db-persistence.test.ts` |
