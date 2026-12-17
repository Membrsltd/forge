# Security policy

## Supported versions

Security fixes are made on the latest released version only.

| Version | Supported |
| --- | --- |
| Latest release | Yes |
| Older releases | No — please update |

## Known advisories not yet fixed

Disclosed rather than left for you to find with `npm audit`. On 2026-12-17
(npm 10.9.7, Node v22.22.2), after the `semver` fix below, `npm audit` reports
**30 vulnerabilities (29 moderate, 1 high)**. That is 30 packages and 11 distinct
advisories. Each package npm lists has one row below, with npm's own severity,
range and proposed fix. `npm audit --omit=dev` reports 0. The Ships column says
whether a package ships in the app (runtime-shipped: listed by
`npm audit --omit=dev`, or Electron itself) or is used only to build, package
or test it (build-only): 1 runtime-shipped (Electron), 29 build-only.

| Package | Severity | Direct | Vulnerable range | Via | npm's fix | Ships | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `@electron/asar` | moderate | no | `3.2.1 - 4.3.1` | `glob` | `electron-builder@24.13.3` (breaking) | build-only | Accepted (SR-80). Packaging tooling only; never shipped. Reported through `glob` or `minimatch`. npm's fix is a downgrade of `electron-builder` from 26.15.3 to 24.13.3. |
| `@electron/universal` | moderate | no | `1.3.2 - 3.0.3` | `@electron/asar`, `minimatch` | `electron-builder@24.13.3` (breaking) | build-only | Accepted (SR-80). Packaging tooling only; never shipped. Reported through `glob` or `minimatch`. npm's fix is a downgrade of `electron-builder` from 26.15.3 to 24.13.3. |
| `@jest/core` | moderate | no | `*` | `@jest/reporters`, `@jest/transform`, `jest-config`, `jest-resolve-dependencies`, `jest-runner`, `jest-runtime`, `jest-snapshot` | `jest@19.0.2` (breaking) or `jest@25.0.0` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's fix is a downgrade to an older major. |
| `@jest/expect` | moderate | no | `*` | `jest-snapshot` | `jest@19.0.2` (breaking) or `jest@25.0.0` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's fix is a downgrade to an older major. |
| `@jest/globals` | moderate | no | `>=28.0.0-alpha.0` | `@jest/expect` | `jest@19.0.2` (breaking) or `jest@25.0.0` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's fix is a downgrade to an older major. |
| `@jest/reporters` | moderate | no | `*` | `@jest/transform`, `glob` | `npm audit fix` (no change in practice, see below) or `jest@25.0.0` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's proposed fix varies: `npm audit fix`, which changes nothing here, or a downgrade to an older major. |
| `@jest/transform` | moderate | no | `>=25.1.0` | `babel-plugin-istanbul` | `jest@19.0.2` (breaking) or `jest@25.0.0` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's fix is a downgrade to an older major. |
| `app-builder-lib` | moderate | no | `24.13.4-alpha.0 - 27.0.0-alpha.15` | `@electron/asar`, `@electron/universal`, `dmg-builder`, `electron-builder-squirrel-windows`, `minimatch` | `electron-builder@24.13.3` (breaking) | build-only | Accepted (SR-80). Packaging tooling only; never shipped. Reported through `glob` or `minimatch`. npm's fix is a downgrade of `electron-builder` from 26.15.3 to 24.13.3. |
| `babel-jest` | moderate | no | `>=25.1.0` | `@jest/transform`, `babel-plugin-istanbul` | `jest@19.0.2` (breaking) or `jest@25.0.0` (breaking) or `ts-jest@25.5.1` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's fix is a downgrade to an older major. |
| `babel-plugin-istanbul` | moderate | no | `>=5.1.2` | `test-exclude` | `jest@19.0.2` (breaking) or `jest@25.0.0` (breaking) or `ts-jest@25.5.1` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's fix is a downgrade to an older major. |
| `create-jest` | moderate | no | `>=29.7.0` | `jest-config` | `jest@19.0.2` (breaking) or `jest@25.0.0` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's fix is a downgrade to an older major. |
| `dmg-builder` | moderate | no | `24.13.4-alpha.0 - 27.0.0-alpha.15` | `app-builder-lib` | `electron-builder@24.13.3` (breaking) | build-only | Accepted (SR-80). Packaging tooling only; never shipped. Reported through `glob` or `minimatch`. npm's fix is a downgrade of `electron-builder` from 26.15.3 to 24.13.3. |
| `electron` | high | yes | `<=42.11.15` | [GHSA-fw47-9c62-h3vw](https://github.com/advisories/GHSA-fw47-9c62-h3vw) (moderate), [GHSA-2p8c-gr87-2676](https://github.com/advisories/GHSA-2p8c-gr87-2676) (moderate), [GHSA-x562-297c-g43g](https://github.com/advisories/GHSA-x562-297c-g43g) (moderate), [GHSA-98mx-cjp9-gchm](https://github.com/advisories/GHSA-98mx-cjp9-gchm) (low), [GHSA-3qxv-5xgr-q7w9](https://github.com/advisories/GHSA-3qxv-5xgr-q7w9) (low), [GHSA-h3v5-h239-pg29](https://github.com/advisories/GHSA-h3v5-h239-pg29) (low), [GHSA-997q-gvvc-jwmx](https://github.com/advisories/GHSA-997q-gvvc-jwmx) (moderate), [GHSA-jr5w-w6x2-84p9](https://github.com/advisories/GHSA-jr5w-w6x2-84p9) (high) | `electron@45.8.1` (breaking) | runtime-shipped (a devDependency to npm, but electron-builder packages it as the app's runtime) | **Open, SR-76.** The high one, GHSA-jr5w-w6x2-84p9 (eMudhra intermediate certificates), applies to pages the research browser loads. The other 7 need a permission prompt, a window opened from a link, an extension or frame capture; Forge denies every permission request and every new window, and loads no extension and captures no frames. The fix is Electron 42.11.16 or later, a major upgrade of the app's runtime. |
| `electron-builder` | moderate | yes | `19.25.0 || 24.13.4-alpha.0 - 27.0.0-alpha.15` | `app-builder-lib`, `dmg-builder` | `electron-builder@24.13.3` (breaking) | build-only | Accepted (SR-80). Packaging tooling only; never shipped. Reported through `glob` or `minimatch`. npm's fix is a downgrade of `electron-builder` from 26.15.3 to 24.13.3. |
| `electron-builder-squirrel-windows` | moderate | no | `24.13.4-alpha.0 - 27.0.0-alpha.15` | `app-builder-lib`, `electron-winstaller` | `npm audit fix` (no change in practice, see below) | build-only | Accepted (SR-80). Packaging tooling only; never shipped. Reported through `glob` or `minimatch`. npm's proposed fix is `npm audit fix`, which changes nothing here (see below). |
| `electron-winstaller` | moderate | no | `>=3.0.0` | `@electron/asar`, `temp` | `npm audit fix` (no change in practice, see below) | build-only | Accepted (SR-80). Packaging tooling only; never shipped. Reported through `glob` or `minimatch`. npm's proposed fix is `npm audit fix`, which changes nothing here (see below). |
| `glob` | moderate | no | `<=14.0.5` | [GHSA-c6wh-w8c3-cv3g](https://github.com/advisories/GHSA-c6wh-w8c3-cv3g) (moderate) | `electron-builder@24.13.3` (breaking) | build-only | Accepted (SR-80). Build and test tooling only; never shipped. Forge passes no person- or network-supplied pattern to it. |
| `jest` | moderate | yes | `>=19.1.0-alpha.eed82034` | `@jest/core`, `jest-cli` | `jest@19.0.2` (breaking) or `jest@25.0.0` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's fix is a downgrade to an older major. |
| `jest-circus` | moderate | no | `>=25.2.4` | `@jest/expect`, `jest-runtime`, `jest-snapshot` | `jest@19.0.2` (breaking) or `jest@25.0.0` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's fix is a downgrade to an older major. |
| `jest-cli` | moderate | no | `>=19.1.0-alpha.eed82034` | `@jest/core`, `create-jest`, `jest-config` | `jest@19.0.2` (breaking) or `jest@25.0.0` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's fix is a downgrade to an older major. |
| `jest-config` | moderate | no | `>=19.1.0-alpha.eed82034` | `babel-jest`, `glob`, `jest-circus`, `jest-runner` | `jest@19.0.2` (breaking) or `jest@25.0.0` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's fix is a downgrade to an older major. |
| `jest-resolve-dependencies` | moderate | no | `>=27.0.0-next.0` | `jest-snapshot` | `npm audit fix` (no change in practice, see below) | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's proposed fix is `npm audit fix`, which changes nothing here (see below). |
| `jest-runner` | moderate | no | `>=24.0.0-alpha.0` | `@jest/transform`, `jest-runtime` | `jest@19.0.2` (breaking) or `jest@25.0.0` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's fix is a downgrade to an older major. |
| `jest-runtime` | moderate | no | `>=24.0.0-alpha.0` | `@jest/globals`, `@jest/transform`, `glob`, `jest-snapshot` | `jest@19.0.2` (breaking) or `jest@25.0.0` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's fix is a downgrade to an older major. |
| `jest-snapshot` | moderate | no | `>=27.0.0-next.0` | `@jest/transform` | `jest@19.0.2` (breaking) or `jest@25.0.0` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's fix is a downgrade to an older major. |
| `minimatch` | moderate | no | `7.0.0 - 11.0.7` | [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) (moderate), [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) (moderate) | `electron-builder@24.13.3` (breaking) | build-only | Accepted (SR-80). Build and test tooling only; never shipped. Forge passes no person- or network-supplied pattern to it. |
| `rimraf` | moderate | no | `2.3.0 - 3.0.2 || 4.2.0 - 6.1.3` | `glob` | `npm audit fix` (no change in practice, see below) | build-only | Accepted (SR-80). Packaging tooling only; never shipped. Reported through `glob` or `minimatch`. npm's proposed fix is `npm audit fix`, which changes nothing here (see below). |
| `temp` | moderate | no | `>=0.8.4` | `rimraf` | `npm audit fix` (no change in practice, see below) | build-only | Accepted (SR-80). Packaging tooling only; never shipped. Reported through `glob` or `minimatch`. npm's proposed fix is `npm audit fix`, which changes nothing here (see below). |
| `test-exclude` | moderate | no | `>=5.2.0` | `glob` | `jest@19.0.2` (breaking) or `jest@25.0.0` (breaking) or `ts-jest@25.5.1` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's fix is a downgrade to an older major. |
| `ts-jest` | moderate | yes | `>=25.10.0-alpha.1` | `@jest/transform`, `babel-jest`, `jest` | `ts-jest@19.0.14` (breaking) or `ts-jest@25.5.1` (breaking) or `ts-jest@27.0.3` (breaking) or `ts-jest@29.1.2` (breaking): varies between npm runs | build-only | Accepted (SR-80). Test tooling only; never shipped. Reported through `glob` (via `test-exclude`). npm's fix is a downgrade to an older major. npm's range for it varies between runs too: `>=25.10.0-alpha.1` or `>=20.0.0`; the installed 29.4.15 is inside both. |

**npm's proposed fixes.** npm's answer for the jest chain is not stable. Across
68 saved runs of `npm audit --json` on 2026-12-17 on this lockfile (24 before the
`semver` fix, 44 after), npm proposed for the jest packages either `jest@25.0.0`
or `jest@19.0.2` (15 rows), sometimes `ts-jest@25.5.1` (`babel-jest`,
`babel-plugin-istanbul`, `test-exclude`), `npm audit fix` or `jest@25.0.0` for
`@jest/reporters`, and four answers for `ts-jest` (`ts-jest@19.0.14`,
`ts-jest@25.5.1`, `ts-jest@27.0.3` and `ts-jest@29.1.2`); those cells list every
answer seen. In the runs that proposed `jest@19.0.2`, npm also gave `ts-jest` a
different range, so its range is `>=25.10.0-alpha.1` or `>=20.0.0` depending on
the run (the table shows the first; the installed 29.4.15 is inside both). The
package list, totals, severities, advisories and every other range were the same
in every run after the fix. Every answer npm gives here is a breaking downgrade.
The packages marked `npm audit fix` are not fixed by it:
after the `semver` fix, `npm audit fix --dry-run` adds only optional platform
packages (74 `add` lines, no `change`) and still reports 30 vulnerabilities.
Every other fix npm proposes is breaking: older majors of `jest` (25.0.0 or 19.0.2),
`ts-jest` and `electron-builder` (24.13.3). Of those, `npm audit fix --force` (its `--dry-run` output is saved with the
tests) replaces `electron-builder` 26.15.3 with 24.13.3, with its packaging chain,
`electron` 41.10.7 with 45.8.1 (SR-76), `jest` 29.7.0 with 25.0.0 and `ts-jest`
29.4.15 with an older release (25.5.1 in the saved run; npm's ts-jest answer
varies), rewriting `package.json` and `apps/desktop-main/package.json`. Applied
in a copy, it leaves 47 vulnerabilities (34 moderate, 11 high, 2 critical), more
than the 30 now; the dry run's own "30 vulnerabilities" is the current audit,
reprinted. Older majors would be regressions and Electron's upgrade is SR-76, so
none is applied.

**No longer reported.** `semver` (GHSA-rfgr-cjwv-66j6, ReDoS in range parsing,
moderate) was fixed on 2026-12-17. 14 of the 16 copies in the lockfile were
vulnerable (2 shipped, 12 build-only). `npm audit fix` moved every other vulnerable copy (13) in
the lockfile to the patched release of its own major (7.x to 7.8.6, 6.3.1 to 6.3.2,
5.7.2 to 5.7.3), each inside its parent's declared range, and an `overrides`
entry `"semver@~7.7.3": "7.8.6"` moves the copy `app-builder-lib` pins to
`~7.7.3`. Only `semver` entries in `package-lock.json` changed. It was the one
shipped package: node-abi's copy is packaged in the app, fastify's runs in the
web adapter. Typecheck, tests and build pass (SR-77). `npm ls --all --package-lock-only`
exits 0. Depending on install state (for example after `npm rebuild`),
`npm ls --all` on an installed tree lists the overridden copy as
`invalid: "~7.7.3"`, because npm matches the version-scoped override key against
the installed 7.8.6. That is cosmetic: `npm ls --all --omit=dev` exits 0, and
`npm ci`, `npm install` and packaging succeed.
`tar` was fixed on 2026-12-09 by an `overrides` entry
pinning it to `^8.1.6`. `node-gyp` and `electron-builder` both pin `^7`, where
`UnpackSync` never completes after a failing entry, so the override was
verified: the native rebuild of `better-sqlite3` succeeds, the tests pass, and
`electron-builder --dir --linux` packages a working app.

Scope note: every advisory apart from Electron's is in build, packaging or
test tooling. The web adapter binds
only to a loopback address and needs the launch key, a session cookie and a
request token, so reaching it already needs local access to the machine.

## Reporting a vulnerability

Please report privately. Do not open a public issue for a security problem.

- Preferred: use **Security → Report a vulnerability** on the GitHub
  repository (`Membrsltd/forge`), which opens a private
  advisory.
- Alternative: email `isla@membrs.ai` with the subject line
  "Forge security".

Please include:

- the app version and operating system;
- what an attacker could do, and what they need to do it;
- steps or a proof of concept that reproduces the problem.

Do not include real invention details, API keys or licence keys.

What to expect: this is a solo-maintained project. You should get an
acknowledgement within 5 working days and an assessment within 14 days.
Please allow a reasonable period for a fix before public disclosure; you will
be credited in the release notes unless you prefer otherwise. There is no paid
bug bounty.

## In scope

- Anything that lets web content or model output reach Node.js, the file
  system or credentials from the renderer (preload bridge, the
  `forge-app://` and `forge-media://` protocols, IPC handlers).
- Provider secrets leaking to the renderer, logs, exports or reports.
- Path traversal or arbitrary file read or write through media and export
  paths.
- The local development browser adapter (`apps/web`) accepting requests from
  another origin or a non-loopback host.
- Flaws in the offline signature check for licence keys that let a forged key
  verify (see "Out of scope" for what does not count).

## Out of scope

- Bypassing the licence check by modifying or rebuilding the application. The
  source is available and building from source is permitted by the licence;
  the licence key is an honesty mechanism, not DRM.
- Attacks that need an already-compromised user account or machine.
- The behaviour, data handling or availability of third-party AI providers,
  patent search services or other endpoints you configure.
- Incorrect or misleading model output. That is a product-quality matter;
  please open a normal issue.
- Missing code-signing on early Windows builds. This is documented in the
  README.

## How the app is built to limit damage

- The renderer runs without Node.js integration and talks to the main process
  through an allow-listed `contextBridge` API.
- Packaged builds use Electron fuses: `runAsNode` off, `NODE_OPTIONS` and
  inspector arguments disabled, ASAR integrity validation on, app loaded only
  from the ASAR, and no extra `file://` privileges.
- Provider secrets are encrypted with Electron `safeStorage` when the
  operating system supports it, stored in an owner-only config file, and
  replaced with a placeholder before configuration is sent to the renderer.
- Codex sign-in is managed by the Codex CLI. Forge does not read or
  copy its OAuth tokens.
- The app contains no telemetry or analytics.

More detail: [docs/architecture.md](docs/architecture.md).
