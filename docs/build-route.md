# Build Route

`planBuildRoute` (`apps/desktop-main/src/labs/build-route.ts`) turns the winning candidate from exploration — together with any changes kept during survival testing — into an ordered set of build steps grounded in what this run actually measured.

## What the route uses

- **The winning candidate** (`id`, `title`, `rationale`, `smiles`, `novel`, `tested`, and `realNumbers`). Bookkeeping keys and uncalibrated Boltz-2 absolute figures are withheld; every remaining measurement is passed to the model by exact key.
- **Typed constraints** parsed from `parsedIdea.constraints` (or supplied explicitly): budget, timeline, equipment, skills, and regulatory jurisdiction. Any constraint not stated stays marked unstated rather than guessed.
- **The survival record** (`variation`, `redesign`, `redesignPath`, `margin`, `stressMix`, `hardening`), when present:
  - **Kept design changes** (`designChanges`): derived in code from `redesign.kept`, or else every step of `redesignPath.steps` in order (including paths that did not fully save the design), followed by each `hardening.subsystems[].kept`. Rejected and `not-run` attempts are never included.
  - **Known breaks** (`knownBreaks`): `redesignPath.stillBreaking`, `variation.broke` (only when no repair was kept), and worst-case corners that still break (using hardening's `afterCorner` where a change was kept, otherwise the `stressMix` corner).
  - **Survival gaps** folded into `unmeasured`: corners with an error or `verdict === "not-run"`, any `variation.untested` part, and any stage stopped early by `budget` or `cancelled`.

When no survival record is supplied — or nothing was kept, broken, untested, or stopped early — the prompt and output are unchanged from planning the original proposal alone.

## What it checks in code

The model proposes steps, citations, assumptions, numeric cost/time estimates, and resource needs. Code verifies rather than trusts those claims:

- **Measurement grounding**: every cited key in `grounding` must exist in `availableMeasurements(realNumbers)`. Unknown keys are stripped from `grounding` and recorded in `assumptions` and `unmeasured`.
- **Constraint compliance**: model self-assessments (`affordable`, `withinBudget`, `walkable`, compliance prose in `costNote`/`timeNote`, etc.) are stripped and recorded as assumptions. `evaluateRouteConstraints` computes `verdict`, `blockingConstraint`, `constraintViolations`, `constraintGaps`, `cheapestStepOrder`, and numeric totals from the parsed constraints and step estimates.
- **Survival facts and error resilience**: `designChanges`, `designNote`, `knownBreaks`, and survival `unmeasured` items are computed in code before calling the model, so they are still returned even when the model fails or returns no usable steps.
- **Re-measurement check**: when design changes were kept, code checks whether the route includes a step to re-measure the changed design and records its absence in `unmeasured` if not.

## What it cannot claim

- **No tested build**: every route is a computational prediction, not a fabricated or bench-tested prototype. `designNote` states this plainly whenever survival findings are present, and `prediction: true` marks novel candidates that have never been made.
- **Old numbers are not the changed design's numbers**: `realNumbers` were measured on the candidate as first proposed, before any repair or hardening change was applied. When `designChanges` is non-empty, `designNote`, the prompt, `unmeasured`, and `describeBuildRoute` all flag that those baseline figures predate the changes; the route never invents updated numbers.
- **Unknowns are not passes or failures**: a corner that errored or returned `not-run`, an untested subsystem, or a stage stopped early by budget or cancellation is recorded in `unmeasured`, never counted as holding or breaking.
