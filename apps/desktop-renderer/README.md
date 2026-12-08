# Desktop renderer

React + Vite interface for FeasibilityAI. It runs in a sandboxed Electron
renderer with no Node.js integration and talks to the main process only
through the API exposed by the preload bridge (typed in `src/global.d.ts`).

| Path | Role |
| --- | --- |
| `src/App.tsx` | Application shell and view routing |
| `src/features/shell/` | Sidebar and disclaimer dialog |
| `src/features/home/` | Home screen |
| `src/features/settings/` | Settings: AI connection, Licence, Privacy & data |
| `src/features/setup/` | Setup & connections dialog |
| `src/lib/` | Renderer-side helpers, including licence status |
| `src/features/idea-wizard/` | Guided idea intake and confirmation |
| `src/features/analysis/` | Staged analysis progress and simulation view |
| `src/features/projects/` | Project dashboard, project details, settings, exports |
| `src/features/report/` | Report viewer with verdict and scorecard |
| `src/features/common/` | Shared components, including the mesh viewer |
| `src/design/` | Design tokens and global styles |
| `src/web-shim.ts` | Bridge shim used when served by the development browser adapter (`apps/web`) |

## Commands

Run from the repository root:

```bash
npm run dev:renderer       # Vite dev server on http://localhost:5173
npm run build:renderer     # production build to dist/
npm run typecheck:renderer
```

Use `npm run dev` to start the renderer and the Electron main process
together.

## Rules for changes here

- No direct file, network or credential access. Add a main-process IPC handler
  and expose it through the preload bridge instead.
- Treat model output as untrusted text. Do not render it as HTML.
- User-facing text is British English and plain. Do not present model output
  as verified fact.

Licensed under FSL-1.1-MIT; see [LICENSE](../../LICENSE).
