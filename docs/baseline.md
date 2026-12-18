# Build & test baseline

Recorded 2026-12-16 on branch `lily/team-1804353db-1` (base commit `e26bd9b`).

## Setup

- This worktree has its own `node_modules` from `npm ci`. It is no longer
  symlinked to the main checkout, so native rebuilds (better-sqlite3) stay local.
- Node is pinned by `.nvmrc` (`22`) and `engines.node` (`>=22.12`). The run used
  Node v22.22.2 / npm 10.9.7.

## Node 22 (supported): all green

| Command                      | Result                                     |
| ---------------------------- | ------------------------------------------ |
| `npm run typecheck`          | exit 0                                     |
| `npm run test:main`          | exit 0: 53/53 suites, 748/748 tests passed |
| `npm run build`              | exit 0                                     |
| `npm run check:placeholders` | exit 0                                     |

## Node 20 (unsupported): 2 suites fail on the better-sqlite3 ABI

`npm run test:main` on Node v20.18.2 exits 1:
`Test Suites: 2 failed, 51 passed, 53 total` / `Tests: 2 failed, 746 passed, 748 total`.

The failing suites are `src/__tests__/analysis-subsystems.test.ts` and
`src/__tests__/migrations.test.ts`. Both fail when better-sqlite3 loads: the binary
was compiled for `NODE_MODULE_VERSION 127` (Node 22), but Node 20 needs `115`.
This is an environment mismatch, not a code regression. Use Node 22.
