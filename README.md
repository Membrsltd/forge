# FeasibilityAI

**The private pre-patent, pre-prototype feasibility check for hardware and invention ideas.**
Your idea stays on your machine and goes only to the AI account you control.

Describe an idea in plain language. FeasibilityAI runs a staged analysis and
gives you a **Go / Hold / No-go** verdict with the evidence, risks, prototype
plan and bill of materials behind it, in a report you can export.

![FeasibilityAI home screen](docs/screenshots/home.png)

[Download](#download) · [Try it in 60 seconds](#try-it-in-60-seconds) · [Pricing](#free-and-paid) · [What leaves your machine](#what-leaves-your-machine) · [Build from source](#build-from-source)

> FeasibilityAI is decision support. It is not legal, patent, freedom-to-operate
> or engineering certification advice. See [Limits](#limits-and-disclaimer).

---

## Download

Get the latest installer from
**[GitHub Releases](https://github.com/YOUR_GITHUB_USERNAME/feasibilityai/releases/latest)**.

| Platform | File | Notes |
| --- | --- | --- |
| Windows 10/11 (x64) | `FeasibilityAI-<version>-setup.exe` | Early builds are not code-signed. SmartScreen will show "Windows protected your PC": choose **More info → Run anyway**. |
| macOS (Apple silicon) | `FeasibilityAI-<version>-arm64.dmg` | Open the DMG and drag the app to Applications. |
| Linux (x64) | `FeasibilityAI-<version>.AppImage` | `chmod +x FeasibilityAI-*.AppImage`, then run it. |

Check the release notes for the signing status of each build. If you would
rather not run an unsigned binary, [build from source](#build-from-source).

## Try it in 60 seconds

Demo mode needs no account, no API key and no network connection.

1. Install and open FeasibilityAI.
2. On the home screen choose **Watch a sample analysis** (also under
   **Settings → AI connection → Demo mode**).
3. The sample idea runs through every stage with built-in sample results, so
   you see the whole workflow and a full report. It is not a real assessment.

Demo mode is free and unlimited. When you want a real analysis of your own
idea, connect an AI account ([provider setup](#ai-provider-setup)).

## How it works

1. **Describe the idea.** A guided intake captures the goal, users,
   constraints and operating conditions. You review and correct the structured
   brief before anything runs.
2. **Run the staged analysis.** Eight visible stages: parsing, evidence
   retrieval, technical reasoning, novelty check, scoring, prototype plan, 3D
   generation and simulation. You can watch progress and cancel.
3. **Review the decision.** A Go / Hold / No-go verdict with scores,
   assumptions, ranked risks and next steps. Export the report when you are
   ready.

![Analysis result with verdict and scorecard](docs/screenshots/result.png)

Light and dark themes are built in; the app follows your system setting by default.

![The same result in the light theme](docs/screenshots/result-light.png)

## What you get

- **Verdict and scorecard** — Go, Hold or No-go, with the scores that led to it.
- **Technical feasibility reasoning** — what has to be true for the idea to work, and where it is weakest.
- **Novelty and prior-art check** — AI-reasoned novelty assessment. Connect a patent search API in settings to ground it in retrieved patent results; without one, the evidence stage is skipped and the report says so.
- **Risk list** — ranked risks with what to test next.
- **Prototype plan and roadmap** — staged build steps you can track.
- **Bill of materials** — exportable as CSV in the RFQ pack.
- **CAD assets** — a primitive or AI-generated OpenSCAD model exported as STL. OpenSCAD must be installed for text-to-CAD; an optional Trellis adapter is included in `tools/`.
- **Scenario simulation** — AI-assisted exploration of parameters and operating scenarios (see [Limits](#limits-and-disclaimer)).
- **Exports** — PDF report and executive brief, ZIP bundle with JSON, and build assets.

![Exported report](docs/screenshots/report.png)

![Staged analysis in progress](docs/screenshots/analysis.png)

## What leaves your machine

Projects, drafts, evidence, reports and run logs are stored in a local SQLite
database in the app's user-data folder. There is no FeasibilityAI account, no
cloud sync and no telemetry.

The app makes network requests only to services **you** choose:

```mermaid
flowchart LR
  subgraph PC["Your computer"]
    UI["FeasibilityAI app"]
    DB[("Local SQLite<br/>projects, reports, logs")]
    CFG["Config file<br/>keys encrypted by the OS keychain"]
    LOCAL["Local model gateway<br/>(optional)"]
    UI --- DB
    UI --- CFG
    UI -->|"idea text + prompts"| LOCAL
  end

  UI -->|"idea text + prompts"| AI["Your AI provider<br/>OpenAI (Codex or API key) or Anthropic"]
  UI -.->|"idea summary, only if configured"| PAT["Patent search API"]
  UI -.->|"prompts, only if configured"| EXT["Image, 3D or external<br/>simulation service"]

  NONE["FeasibilityAI servers:<br/>there are none"]
```

| Data | Where it goes |
| --- | --- |
| Projects, reports, evidence, logs | Local SQLite only |
| API keys | Local config file, encrypted with the operating system keychain where available; redacted before reaching the UI layer |
| Idea text and analysis prompts | The AI provider you selected, and nowhere else |
| Idea summary for prior-art search | The patent search API you configured, if any |
| Image, 3D and simulation prompts | The image, Trellis or simulation endpoint you configured, if any |
| Licence key | Verified offline on your machine. No activation server |
| Payment details | Handled by the payment provider at checkout; the app never sees them |
| Usage analytics, crash reports | Not collected |

In demo mode, or with a local model gateway on your own machine, nothing
leaves your computer.

**If your invention is not yet filed:** text you send to an AI provider may
count as disclosure to a third party, which can matter for patentability.
Check your provider's confidentiality and data-use terms. Prefer an API or
business account with training on your data disabled, or use a local model.
Talk to a patent attorney if you are unsure. More in
[docs/PRIVACY.md](docs/PRIVACY.md).

## AI provider setup

FeasibilityAI does not include AI usage. You bring your own account, so there
is no subscription to us and you pay your provider directly (or nothing, with
a local model).

Choose one under **Settings → AI connection**.

| Option | What you need | Cost to you |
| --- | --- | --- |
| **ChatGPT account** (Codex sign-in) | The [Codex CLI](https://developers.openai.com/codex/cli) installed (`npm install -g @openai/codex`) and a ChatGPT plan | Uses your existing plan |
| **OpenAI API key** | An OpenAI Platform API key | Pay-as-you-go API billing |
| **Anthropic API key** | An Anthropic API key | Pay-as-you-go API billing |
| **Local AI on this computer** | Any OpenAI-compatible server on your machine: Ollama, LM Studio, OmniRoute. Enter its server address (for Ollama, `http://127.0.0.1:11434/v1`) and model name | Free; uses your hardware |
| **Demo mode** | Nothing | Free; built-in sample results, offline |

Notes:

- Codex sign-in is handled by `codex app-server`. FeasibilityAI reads a
  sanitised account status only and never reads or copies
  `~/.codex/auth.json`. A ChatGPT sign-in is not used as an API key.
- With a local server, nothing leaves your computer. Report quality depends
  on the model: small local models produce noticeably weaker analysis than
  current hosted models.
- Patent search, image generation, 3D and simulation engines are optional and
  configured per project under **Show more detail → Advanced settings**.
  OpenAI image generation needs an OpenAI API key; a local Stable Diffusion
  WebUI endpoint can be used instead.

## Free and paid

One-time purchase. No subscription, because you bring your own AI account.

| | Free | Personal | Pro |
| --- | --- | --- | --- |
| Price | £0 | **£39** one-time | **£129** one-time |
| Demo mode | Unlimited | Unlimited | Unlimited |
| Full AI analyses | 3 | Unlimited | Unlimited |
| Who it is for | Trying it out | Individuals, own ideas | Commercial and client work |
| Updates | — | 1 year included | 1 year included |
| Existing reports | Always accessible | Always accessible | Always accessible |
| Refund | — | 14 days | 14 days |

- **Buy:** [Personal](https://YOUR_PERSONAL_CHECKOUT_URL) · [Pro](https://YOUR_PRO_CHECKOUT_URL)
- Licence keys start with `FAI1.` and are verified offline. Paste yours into
  **Settings → Licence**.
- After the update year, the version you have keeps working. Reports you have
  already made are never locked, whatever your licence status.
- The source is available and you may build it yourself for personal or
  internal use under the [licence](#licence). Buying a licence pays for
  ready-made builds and continued development.

## Build from source

Requirements:

- Node.js **20.18 or newer** to develop, **22.12 or newer** to build installers (`.nvmrc` pins 22) and npm 10+
- A C/C++ toolchain only if no prebuilt `better-sqlite3` binary exists for your platform
- Optional: Codex CLI, OpenSCAD, Stable Diffusion WebUI, Trellis adapter

```bash
git clone https://github.com/YOUR_GITHUB_USERNAME/feasibilityai.git
cd feasibilityai
npm ci
npm run dev
```

`better-sqlite3` is a native module and must match the runtime that loads it.
If you change Node version, or see a `NODE_MODULE_VERSION` mismatch error, run
`npm rebuild better-sqlite3`.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run the desktop app in development |
| `npm run typecheck` | TypeScript checks |
| `npm test` | Automated tests |
| `npm run build` | Production renderer and main-process build |
| `npm run dist` | Package an installer into `release/` for your current platform |
| `npm run dev:web` | Loopback-only browser adapter, for development only |

`npm run dist` rebuilds SQLite for Electron, packages with hardened Electron
fuses, then restores the Node build of SQLite. Do not expose the `dev:web`
server to a network you do not trust.

Repository layout:

```text
apps/desktop-main       Electron main process: IPC, SQLite, pipeline, integrations, licensing
apps/desktop-renderer   React + Vite interface
apps/web                Local browser adapter for development
skills/feasibility-rnd  Standalone MIT-licensed agent skill
tools                   Optional external simulation engine and Trellis adapter
docs                    Architecture, privacy, terms, launch notes
site                    Static landing page
```

Architecture and trust boundaries: [docs/architecture.md](docs/architecture.md).

## Limits and disclaimer

- **Decision support only.** Output is not legal advice, a patent or
  patentability opinion, a freedom-to-operate opinion, or engineering, safety,
  medical or regulatory certification. Use qualified professionals for those.
- **Models make mistakes.** Scores, costs, part choices and prior-art
  statements can be wrong or out of date. Treat them as hypotheses to check.
- **Prior-art coverage is partial.** Novelty results are a screening aid, not
  a patent search. Finding nothing does not mean nothing exists.
- **"Simulation" is AI-assisted scenario and parameter exploration** unless
  you configure an external simulation engine. It is not validated physics.
- **Generated CAD is a starting sketch**, not a manufacturable design.
- **You are responsible for what you send to your AI provider** and for that
  provider's terms.

## The feasibility-rnd skill

`skills/feasibility-rnd` is a standalone agent skill, **MIT licensed**, that
works without the desktop app. It turns an ambiguous idea into a decision,
an evidence table, ranked risks with validation experiments, and a thin MVP
plan, keeping evidence, assumptions and inferences separate.

```text
Use $feasibility-rnd to assess this idea and create a build-ready decision brief.
```

Copy the folder into your agent's skills directory. It includes reference
material for decision scoring, an authorisation-first track for
security-sensitive ideas, and a local memory loop for repeated studies.

## Support and contributing

- Bugs and feature requests: [GitHub Issues](https://github.com/YOUR_GITHUB_USERNAME/feasibilityai/issues). Do not paste confidential invention details.
- Licence and purchase questions: `support@YOUR_DOMAIN`
- Security reports: [SECURITY.md](SECURITY.md)
- Contributions: [CONTRIBUTING.md](CONTRIBUTING.md)
- [Privacy](docs/PRIVACY.md) · [Terms](docs/TERMS.md) · [Changelog](CHANGELOG.md)

## Licence

FeasibilityAI is **source-available** ("fair source"), not open source.

- The application is licensed under the
  [Functional Source License, Version 1.1, MIT Future License (FSL-1.1-MIT)](LICENSE).
  You may read, run, modify and build it for your own personal or internal
  use. You may not offer it, or something substantially similar built from
  it, as a competing commercial product or service. Each release converts to
  the MIT licence two years after it is published.
- `skills/feasibility-rnd` is licensed under the
  [MIT licence](skills/feasibility-rnd/LICENSE).

Copyright 2026 Rahul Bhavsar.
