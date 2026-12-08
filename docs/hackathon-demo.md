# FeasibilityAI hackathon demo

## One-line pitch

FeasibilityAI turns a rough invention idea into an evidence-backed go, hold, or no-go decision with a practical validation and prototype plan.

## The problem

Founders and product teams often spend weeks and thousands of pounds before discovering that an idea depends on an impossible constraint, weak evidence, unclear intellectual property, or unrealistic unit economics. Research, simulation, prototyping, and decision-making are fragmented across specialist tools.

## The experience

1. Describe the idea in plain language.
2. Review the structured assumptions, constraints, users, and operating environment.
3. Run an AI-assisted feasibility analysis.
4. Inspect the decision, evidence, risks, scenarios, prototype roadmap, and exports.

The app also includes an offline demo path so judges can see the complete workflow without waiting on credentials or external services.

## Three-minute demo script

### 0:00–0:30 — Start with the customer problem

- Open the project dashboard.
- Point out the three-step workflow and connection status.
- Create a demo project or enter a new idea.

### 0:30–1:10 — Turn ambiguity into a testable brief

- Enter a short idea such as a modular cold-chain container for small farms.
- Show the structured constraints, assumptions, users, environment, and risks.
- Confirm the research disclaimer and start analysis.

### 1:10–2:10 — Show the reasoning workflow

- Explain the staged pipeline: parsing, evidence, technical analysis, novelty, scoring, prototype planning, CAD, and scenario simulation.
- Highlight that progress and cancellation are visible rather than hidden behind a spinner.
- Explain that Codex authentication is managed by the local Codex app server; FeasibilityAI never reads or copies OAuth tokens.

### 2:10–2:45 — Land the decision

- Open the executive verdict and confidence score.
- Show the evidence trail, assumptions, top risks, and next experiment.
- Open the prototype roadmap or generated visual.

### 2:45–3:00 — Close with value

- Export the executive report or prototype pack.
- Close with: “FeasibilityAI compresses the first weeks of product discovery into one transparent, actionable workspace.”

## OpenAI story

- Codex provides a managed local ChatGPT sign-in path through `codex app-server`.
- The renderer receives only a sanitized connection summary; credentials stay inside Codex-managed storage.
- Direct OpenAI API and image requests remain a separate, explicit API-key billing path.
- The analysis pipeline keeps model output visible and reviewable through evidence, assumptions, confidence, and stage logs.

## Honest positioning

The scenario engine is an AI-assisted feasibility exploration, not certified physics, legal advice, a patent opinion, or a replacement for real-world testing. The product is designed to identify assumptions and recommend validation work—not to manufacture certainty.

## Judge-ready fallback

- If Codex is already signed in, choose **Use Codex**.
- If browser authentication is unavailable, use an OpenAI API key.
- If network access is unreliable, choose **Demo mode** and run the bundled sample project.

