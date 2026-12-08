# Security policy

## Supported versions

Security fixes are made on the latest released version only.

| Version | Supported |
| --- | --- |
| Latest release | Yes |
| Older releases | No — please update |

## Reporting a vulnerability

Please report privately. Do not open a public issue for a security problem.

- Preferred: use **Security → Report a vulnerability** on the GitHub
  repository (`YOUR_GITHUB_USERNAME/feasibilityai`), which opens a private
  advisory.
- Alternative: email `support@YOUR_DOMAIN` with the subject line
  "FeasibilityAI security".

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
- Codex sign-in is managed by the Codex CLI. FeasibilityAI does not read or
  copy its OAuth tokens.
- The app contains no telemetry or analytics.

More detail: [docs/architecture.md](docs/architecture.md).
