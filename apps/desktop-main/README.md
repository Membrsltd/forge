# Desktop main process

Electron main process for FeasibilityAI. All privileged work happens here: the
renderer has no Node.js access and reaches this code only through the
allow-listed bridge in `src/preload.cts`.

| Path | Role |
| --- | --- |
| `src/main.ts` | App lifecycle, window creation, `feasibility-app://` and `feasibility-media://` protocols |
| `src/preload.cts` | The `contextBridge` API exposed to the renderer |
| `src/ipc.ts` | IPC handlers: projects, settings, analysis, exports, media, licence |
| `src/pipeline.ts` | Staged analysis runner with progress, logs and cancellation |
| `src/analysis-agents.ts` | Stage implementations and their mock (demo mode) equivalents |
| `src/simulation-manager.ts` | Scenario simulation |
| `src/cad-engine.ts` | Primitive, text-to-CAD and Trellis model generation |
| `src/db.ts` | SQLite schema, migrations and queries (`better-sqlite3`) |
| `src/env.ts` | Config file handling; secrets encrypted with Electron `safeStorage` |
| `src/integrations/` | Codex, OpenAI, Anthropic, patent search, image and external simulation clients |
| `src/licensing/` | Offline licence-key verification, free-tier limit, `PURCHASE_URL` |

## Commands

Run from the repository root:

```bash
npm run dev:main      # TypeScript watch + Electron (expects the renderer dev server on :5173)
npm run build:main    # compile to dist/
npm run typecheck:main
npm run test:main     # Jest
```

`better-sqlite3` is a native module. Tests run under Node, the app runs under
Electron, and the two need different builds. `npm run dist` handles the
switch; if tests fail with a `NODE_MODULE_VERSION` error, run
`npm rebuild better-sqlite3`.

## Rules for changes here

- Do not send secrets to the renderer. Use `redactConfigSecrets` for anything
  that crosses the bridge.
- Do not add network calls that are not tied to a feature the user has
  configured. The app has no telemetry.
- Validate every path and URL that arrives over IPC.

See [docs/architecture.md](../../docs/architecture.md). Licensed under
FSL-1.1-MIT; see [LICENSE](../../LICENSE).
