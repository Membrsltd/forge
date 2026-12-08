# Decision Framework

## Scorecard

Rate each dimension from 1 (weak) to 5 (strong), and include the reason:

| Dimension | Question |
| --- | --- |
| Desirability | Is the problem painful and specific for an identifiable user? |
| Technical | Can the core outcome be delivered with available technology and constraints? |
| Operational | Can it be delivered, supported, and kept reliable? |
| Economic | Can value, cost, and a plausible route to sustainability coexist? |
| Risk | Are safety, legal, privacy, security, and dependency risks manageable? |

Do not average scores mechanically. A critical safety or legal blocker overrides a high total.

## Experiment card

For each top unknown, define:

- **Hypothesis:** what must be true
- **Test:** the smallest experiment
- **Signal:** observable success/failure threshold
- **Timebox:** how long the test takes
- **Decision:** what to do for each outcome

## MVP acceptance criteria

Write criteria as observable behavior, for example:

- Given a valid input, the system returns a result with provenance in under a defined time.
- Given missing or unsafe input, the system explains the issue and offers a recovery path.
- A reviewer can reproduce the decision from saved evidence and assumptions.
