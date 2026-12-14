# Contributing to Forge

Thanks for taking the time. Bug reports, reproduction cases, documentation
fixes and focused pull requests are all welcome.

Forge is **source-available** under the
[Functional Source License (FSL-1.1-MIT)](LICENSE), not open source. Please
read the licensing note below before you send code.

## Before you start

- **Bugs:** open an issue using the bug report template. Include the app
  version, operating system, which AI connection you used (Codex, OpenAI key,
  Anthropic key, local gateway or demo mode) and the steps to reproduce.
- **Features:** open a feature request first. It saves you writing something
  that does not fit the roadmap.
- **Security problems:** do not open a public issue. Follow
  [SECURITY.md](SECURITY.md).
- **Never paste a real invention, API key or licence key into an issue.**
  Issues are public. Use the bundled demo project to reproduce where you can.

## Development setup

Requirements: Node.js 22.12 or newer (`.nvmrc` pins 22) and npm 10 or newer. Node 20 can no longer install the project: Electron's installer `require()`s `@electron/get`, which is now an ES module, and `require()` of ESM only works from Node 22.12.

```bash
npm ci
npm run dev
```

`better-sqlite3` is a native module compiled for one specific runtime. If you
switch Node versions, or if `npm run dist` is interrupted part-way, run
`npm rebuild better-sqlite3` before starting the app or the tests.

Useful commands:

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite renderer plus Electron main process |
| `npm run dev:web` | Loopback-only browser adapter for development. Open it from the address it prints, which carries a launch key; the bare address shows a notice instead of the app |
| `npm run typecheck` | TypeScript checks for renderer and main process |
| `npm run lint` | Currently an alias for the type checks |
| `npm test` | Jest tests for the main process |
| `npm run build` | Production renderer and main builds |
| `npm run dist` | Package installers into `release/` |

## Pull requests

1. Fork, then branch from `main`.
2. Keep the change small and focused. One concern per pull request.
3. Add or update tests when you change behaviour in `apps/desktop-main`.
4. Run `npm run typecheck`, `npm test` and `npm run build` before pushing.
5. Fill in the pull request template, including how you tested the change.

Ground rules for changes:

- The renderer has no Node.js access. Privileged work goes through the
  allow-listed preload bridge in the main process. Do not widen that bridge
  without explaining why in the pull request.
- Do not add telemetry, analytics or any network call that is not directly
  required by a feature the user has switched on.
- Secrets must never cross the renderer bridge unredacted or be written to
  logs.
- User-facing text uses British English and plain language.
- Do not describe model output as verified fact. Evidence, assumption and
  inference stay separate in the product and in the documentation.

## Licensing of contributions

By submitting a contribution (code, documentation or anything else) you agree
that:

1. You wrote it, or you otherwise have the right to submit it, and it does not
   knowingly infringe anyone else's rights.
2. Your contribution is licensed to the project and its users under the same
   terms as the file you are changing: FSL-1.1-MIT for the application
   (including its future conversion to MIT), and MIT for
   `skills/feasibility-rnd`.
3. You grant the copyright holder (Rahul Bhavsar) a perpetual, worldwide,
   non-exclusive, royalty-free, irrevocable licence to use, modify, distribute
   and relicense your contribution as part of Forge, including in the
   paid builds.

You keep the copyright in your contribution. If your employer has rights in
what you write, make sure you have their permission first.

This is a short inbound-licence statement, not a separate signed agreement. If
you cannot agree to it, please open an issue describing the change instead of
a pull request.

## Conduct

This project follows the [Code of Conduct](CODE_OF_CONDUCT.md).
