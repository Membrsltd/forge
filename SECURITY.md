# Security policy

## Supported versions

Security fixes are made on the latest released version only.

| Version | Supported |
| --- | --- |
| Latest release | Yes |
| Older releases | No — please update |

## Known advisories not yet fixed

Disclosed rather than left for you to find with `npm audit`. As of
2026-12-09, `npm audit` reports 30 advisories (1 high, 29 moderate). Every one
that can be fixed without a regression has been.

| Package | Severity | Status |
| --- | --- | --- |
| `electron` | high | HID and USB permission checks can be attributed to the wrong origin. The fix is Electron 45, a major upgrade of the app's runtime that needs its own testing pass. Forge requests no HID or USB devices and sets no handler for them — `grep` for `requestDevice`, `navigator.hid`, `navigator.usb` and `select-hid-device` across the app returns nothing — so there is no code path here that the flaw applies to. Tracked for the next runtime upgrade rather than bumping a major blind. |
| `tar` | fixed | Fixed 2026-12-09 by an `overrides` entry pinning `tar` to `^8.1.6`. `node-gyp` and `electron-builder` both pin `^7`, where `UnpackSync` never completes after a failing entry. The override is a major bump for them, so it was verified rather than assumed: native rebuild of `better-sqlite3` succeeds, 127 tests pass, and `electron-builder --dir --linux` packages a working 326 MB app, which exercises the tar extraction path directly. |
| `jest`, `ts-jest`, `electron-builder` | moderate | npm proposes "fixes" that are downgrades to older majors, against advisory ranges matching every version including pre-releases. Applying them would be a regression. Build-time only; they never ship in the app. |

Scope note: every remaining advisory is in build or development tooling, except
the Electron one. The web adapter binds to `127.0.0.1` by default and requires a
session token, so reaching it needs local access to the machine already.

## Reporting a vulnerability

Please report privately. Do not open a public issue for a security problem.

- Preferred: use **Security → Report a vulnerability** on the GitHub
  repository (`rbhavsar101/forge`), which opens a private
  advisory.
- Alternative: email `security@forge.membrs.ai` with the subject line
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
  `feasibility-app://` and `feasibility-media://` protocols, IPC handlers).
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
