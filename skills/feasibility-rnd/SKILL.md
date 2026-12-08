---
name: feasibility-rnd
description: Run practical research and feasibility studies for product, invention, and startup ideas, then turn the findings into a clear build decision and implementation plan. Use when someone asks whether an idea is viable, wants evidence before building, needs competitor or market research, wants technical and business risks assessed, or wants a research brief converted into an MVP plan.
---

# Feasibility R&D

Turn an ambiguous idea into a decision a team can act on. Be direct, evidence-led, and useful to a builder—not merely descriptive.

## Workflow

1. **Frame the idea.** Restate the user, problem, proposed solution, desired outcome, constraints, and unknowns. Ask only essential questions; otherwise state assumptions.
2. **Define the decision.** Choose the smallest decision that matters: build, prototype, hold, narrow scope, or stop. Define success criteria before researching.
3. **Research evidence.** Browse current primary sources for technical claims, regulations, pricing, standards, and market facts. Use credible secondary sources for context. Record source, date, claim supported, and confidence. Never present an inference as a fact.
4. **Test feasibility.** Assess desirability, technical feasibility, operational feasibility, economics, legal/safety concerns, and adoption risk. Separate knowns, assumptions, and unknowns.
5. **Compare options.** Offer no more than three solution paths. Score them against the success criteria and explain the trade-offs.
6. **Make the call.** Give a plain-language verdict: **Build**, **Prototype first**, **Narrow the scope**, **Hold**, or **Do not build yet**. Tie it to evidence and name the biggest uncertainty.
7. **Hand off to build.** Produce a thin MVP slice, acceptance criteria, test plan, instrumentation, and a sequenced backlog. Prefer the smallest experiment that can falsify the riskiest assumption.

## Output format

Use this order unless the user asks for another format:

1. **Decision** — one-sentence verdict and confidence.
2. **What we are evaluating** — user, pain, solution, and assumptions.
3. **Evidence** — concise table: claim, source, implication, confidence.
4. **Feasibility scorecard** — desirability, technical, operational, economic, and risk ratings with one-line reasoning.
5. **Risks and unknowns** — ranked by impact × uncertainty, with a validation experiment for each top risk.
6. **Recommended MVP** — what to build, what to exclude, and measurable acceptance criteria.
7. **Next 3 actions** — concrete actions that can start today.

## Research rules

- Browse when facts may have changed, when the user asks for sources, or when the decision involves money, safety, law, regulations, APIs, pricing, or current competitors.
- Prefer original papers, standards, official documentation, government data, company filings, and first-party product pages.
- Cite claims near the claim. Include publication or access dates where useful.
- Distinguish **observed evidence**, **assumption**, **calculation**, and **inference**.
- Do not manufacture market size, customer demand, benchmark results, or user quotes.
- For regulated or safety-critical ideas, flag the need for qualified professional review rather than giving a false clearance.

## Build handoff rules

- Keep the first build demonstrable in one sitting where possible.
- Define one happy path, one failure path, and one measurable outcome.
- Treat integrations, credentials, privacy, and data retention as explicit acceptance criteria.
- When coding in an existing repository, inspect its conventions and tests first; make the smallest coherent change and run focused validation.
- End with a short “What would change this decision?” section.

For detailed scoring and experiment templates, read [references/decision-framework.md](references/decision-framework.md).

For security-sensitive ideas, read [references/security-research.md](references/security-research.md) before proposing tests or tools.

For repeated studies or team workflows, read [references/memory-loop.md](references/memory-loop.md) and preserve only reviewed, source-backed memory.
