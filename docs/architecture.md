# Architecture and trust boundaries

FeasibilityAI is a local-first Electron application. There is no FeasibilityAI
backend: the app talks only to the local database, local tools, and the
external services the user configures.

## Runtime map

```mermaid
flowchart LR
  UI[React renderer] -->|allow-listed contextBridge methods| MAIN[Electron main process]
  MAIN --> DB[(Local SQLite)]
  MAIN --> LIC[Offline licence check]
  MAIN -->|JSONL over stdio| CODEX[Codex app-server]
  CODEX -->|managed ChatGPT sign-in| OPENAI[OpenAI]
  MAIN -->|explicit API key| API[OpenAI Platform API]
  MAIN -->|explicit API key| ANT[Anthropic API]
  MAIN -->|loopback HTTP| LOCAL[Local model gateway]
  MAIN -.->|only if configured| TOOLS[Patent search, image, 3D and simulation services]
```

The renderer has no Node.js integration and does not read local credential
files. Production assets load through the private `feasibility-app://`
protocol. Privileged work is performed in the Electron main process through a
narrow preload bridge, and packaged builds disable Node runtime switches,
enforce ASAR integrity, and remove extra `file://` privileges (see
`electronFuses` in `electron-builder.yml`).

## Source layout

| Path | Role |
| --- | --- |
| `apps/desktop-main/src/main.ts` | App lifecycle, window, custom protocols |
| `apps/desktop-main/src/preload.cts` | The allow-listed bridge exposed to the renderer |
| `apps/desktop-main/src/ipc.ts` | IPC handlers: projects, settings, exports, media, licence |
| `apps/desktop-main/src/pipeline.ts` | Staged analysis runner with progress, cancellation and logs |
| `apps/desktop-main/src/analysis-agents.ts` | Stage implementations and mock (demo) equivalents |
| `apps/desktop-main/src/simulation-manager.ts` | Scenario simulation orchestration |
| `apps/desktop-main/src/cad-engine.ts` | Primitive, text-to-CAD and Trellis model generation |
| `apps/desktop-main/src/db.ts` | SQLite schema, migrations and queries |
| `apps/desktop-main/src/env.ts` | Config file handling and secret protection |
| `apps/desktop-main/src/integrations/` | Provider clients (Codex, OpenAI, Anthropic, patent search, images, external simulation) |
| `apps/desktop-main/src/licensing/` | Offline licence verification and free-tier rules |
| `apps/desktop-renderer/src/` | React interface |
| `apps/web/` | Loopback-only browser adapter for development |
| `tools/` | Optional external simulation engine and Trellis adapter |
| `scripts/package.mjs` | Packaging wrapper around `electron-builder` |
| `scripts/license.mjs` | Vendor-side licence key tooling |

## Analysis pipeline

One analysis run executes eight stages in order. Each stage records a status
(`running`, `completed`, `skipped`, `failed` or `cancelled`) and log entries
that the interface shows as they happen.

| # | Stage id | Label | Notes |
| --- | --- | --- | --- |
| 1 | `parse` | Parsing | Structures the idea brief |
| 2 | `evidence` | Evidence retrieval | Calls the configured patent search API. **Skipped** when no patent API key and base URL are set |
| 3 | `technical` | Technical reasoning | Model call |
| 4 | `novelty` | Novelty check | Model reasoning over the retrieved evidence, if any |
| 5 | `scoring` | Scoring | Produces the scorecard behind the verdict |
| 6 | `prototype` | Prototype plan | Roadmap, BOM and build steps |
| 7 | `cad` | 3D generation | Primitive, text-to-CAD (OpenSCAD) or Trellis, per settings |
| 8 | `simulation` | Simulation | AI-assisted by default; external HTTP engine, mock or disabled per settings |

When demo mode is on (`useMockAgents`), every stage uses bundled mock output
and makes no network request.

## AI connections

The analysis provider is chosen in settings (`llmProvider`).

| Provider id | What it is | Endpoint |
| --- | --- | --- |
| `codex` | Codex CLI sign-in through `codex app-server` | Managed by the Codex CLI |
| `openai` | OpenAI Platform API key | `https://api.openai.com/v1` |
| `anthropic` | Anthropic API key | `https://api.anthropic.com/v1` |
| `omniroute` | Local OpenAI-compatible server (Ollama, LM Studio, OmniRoute or similar) | User-set server address; main-process default `http://127.0.0.1:20128/v1` |
| `meridian` | Local Anthropic-compatible proxy | Default `http://127.0.0.1:3456` |

If no provider is selected, the resolver uses an Anthropic key if one is
stored, then an OpenAI key, and otherwise falls back to the local `meridian`
endpoint. A fresh install with nothing configured therefore attempts a
loopback connection only.

### Codex connection

- FeasibilityAI starts `codex app-server` over its documented
  standard-input/output transport.
- App-server owns ChatGPT browser login, credential persistence, refresh, and
  logout.
- `account/read` provides a sanitised account state, including an existing
  local Codex login when available.
- Only account status and analysis text cross the renderer bridge. OAuth
  tokens and raw app-server messages do not.
- Analysis turns use an isolated working directory, read-only sandboxing, and
  non-interactive approvals.

Codex sign-in and OpenAI Platform API keys are intentionally separate. A
ChatGPT session is not copied into an `Authorization` header for direct API
calls.

## Outbound network calls

The complete list of destinations the main process can contact:

| Destination | When |
| --- | --- |
| The selected AI provider (table above) | During analysis and AI-assisted features |
| Patent search API (`patentBaseUrl`) | Evidence stage, only if key and URL are configured |
| OpenAI images API | Concept renders, only if OpenAI is the image provider |
| Stable Diffusion WebUI (default `http://127.0.0.1:7860`) | Only if selected as image provider |
| `nano-banana` CLI (spawned locally; it calls Google Gemini with the user's key) | Only if selected as image provider |
| External simulation engine (`simulationBaseUrl`) | Only if the simulation engine is set to external |
| Trellis adapter (`trellisBaseUrl`) | Only if Trellis is the CAD provider |

There is no telemetry, analytics, crash reporting, licence activation server
or automatic update check in the application. `electron-builder.yml` carries a
GitHub `publish` block for release uploads; the app does not include an
updater that reads it.

## Local data

- Project records, drafts, evidence, reports, and run logs are stored in
  SQLite (`feasibilityai.db`) under the application user-data directory.
- Generated media and exports stay under controlled user-data or
  user-selected export paths.
- Desktop provider secrets are encrypted with Electron `safeStorage` when the
  operating system makes it available; the config file is written atomically
  with owner-only permissions. Where `safeStorage` is unavailable (some Linux
  sessions without a keyring), secrets are stored in that owner-only file
  without encryption.
- Decrypted provider values are replaced with a non-secret placeholder before
  configuration crosses the renderer bridge; custom simulator keys are
  likewise redacted.
- The `feasibility-media` protocol accepts only files contained by the media
  root.

## Licensing

- Licence keys have the form
  `FAI1.<base64url payload>.<base64url Ed25519 signature>`.
- The app verifies the signature offline against the public key embedded in
  `apps/desktop-main/src/licensing/publicKey.ts`. No network call is made.
- The payload carries the tier (`personal` or `pro`), licensee name and email,
  issue date and the date updates are included until.
- Without a licence, a fixed number of completed real analyses is allowed
  (`FREE_ANALYSIS_LIMIT` in `licensing/constants.ts`). Demo-mode runs are not
  counted.
- The vendor private key is kept outside the repository at
  `~/.config/feasibilityai-vendor/license-private.pem` and is used only by
  `scripts/license.mjs`.

Because the source is available, the licence check can be removed by anyone
who rebuilds the app. That is accepted: the key is a purchase record, not
copy protection.

## Browser adapter

`apps/web` exists for local development and reuses the Electron IPC handlers
through a Fastify adapter. It is loopback-only, validates the host and origin,
requires JSON plus a per-process CSRF header for IPC calls, and protects
API/media routes with a same-site, HTTP-only local session cookie. Media is
constrained to the media root and served with a sandboxing CSP. Its data
directory is separate from the desktop app. It is not a hosted version of the
product and must not be exposed to an untrusted network.

## Packaging

`npm run dist` runs `scripts/package.mjs`, which builds the renderer and main
process, rebuilds `better-sqlite3` for the Electron ABI, runs
`electron-builder` with `electron-builder.yml`, and finally rebuilds
`better-sqlite3` for the local Node ABI. Targets: NSIS installer (Windows),
DMG (macOS) and AppImage (Linux). The native module is built for the host
architecture only, so each platform and architecture is packaged on a matching
machine; `.github/workflows/release.yml` does this with a build matrix.

## Product boundary

Model-generated feasibility output is advisory. Evidence, scores, and scenario
results are designed to make assumptions reviewable and to recommend real
validation work. External engineering, legal, safety, medical, certification,
and patent review remain necessary where applicable.
