# QA findings

Flaky and order-dependent test failures found by repeated and randomized runs
of the desktop-main suite. Each entry says how it was found, the cause, the
regression test added for it, and what is still open.

## Method (2026-12-16, commit fb9a794, Node 22.22.2, Jest 29.7.0)

| Run | Command | Result |
|-----|---------|--------|
| 1 | `npm run test:main` | 54 suites, 774 tests passed |
| 2 | `npm run test:main` | 54 suites, 774 tests passed |
| 3 | `npm run test:main` | 54 suites, 774 tests passed |
| 4 | `npm run test:main -- --randomize --showSeed` (seed -242006156) | 1 failed, 773 passed (QA-001) |
| extra | `npm run test:main -- --randomize --seed=11` | 1 failed, 773 passed (QA-001) |
| extra | `npm run test:main -- --randomize --seed=12` and `--seed=13` | 774 passed |

The three runs in default order found nothing flaky. Randomized test order found
one order-dependent failure, QA-001, and nothing else.

## QA-001: stress-mix contract test fails depending on test order

**Status:** open. The test is unchanged, as instructed; it still fails under
some random orders. Regression test added.

**Where:** `apps/desktop-main/src/__tests__/stress-mix-contract.test.ts`, test
"still names every field the renderer contract declares" (line 132).

**Raw failure (seed -242006156):**

```
FAIL src/__tests__/stress-mix-contract.test.ts
  ● the stored stress-mix types match what the module emits › still names every field the renderer contract declares

    expect(received).toBe(expected) // Object.is equality

    Expected: "StoredStressMixReport.stoppedBecause: \"complete\" | \"budget\" | \"cancelled\" | \"no-axes\""
    Received: "StoredStressMixReport.stoppedBecause: \"budget\" | \"cancelled\" | \"complete\" | \"no-axes\""

      at Object.<anonymous> (src/__tests__/stress-mix-contract.test.ts:132:54)
```

**Reproduce:**
`cd apps/desktop-main && npx jest --runInBand --randomize --seed=-242006156 src/__tests__/stress-mix-contract.test.ts`
fails every time. With that file alone, seeds 7 and 8 also fail and seeds 1 to 6 pass.
In the failing order, "carries stressMix next to margin…" runs before "still
names every field…".

**Cause:** the file builds one TypeScript program shared by all its tests, and
TypeScript prints a union's members in the order the checker first created
them. Resolving `SecondarySurvivalEntry` first (the "carries stressMix" test does)
creates the `"budget"` and `"cancelled"` literals early, through the redesign-path
report's `stoppedBecause: "saved" | "stalled" | "depth" | "budget" | "cancelled"`
(db.ts:690). After that, `StoredStressMixReport.stoppedBecause` prints in a
different order. The test compares the printed text with a fixed string, so it
passes or fails by test order. The product types are correct and unchanged.

A probe with a fresh program each time, outside Jest, shows it directly:

```
fresh program                     : "complete" | "budget" | "cancelled" | "no-axes"
after SecondarySurvivalEntry      : "budget" | "cancelled" | "complete" | "no-axes"
after runtime StressMixReport     : "complete" | "budget" | "cancelled" | "no-axes"
after StoredStressMixSubsystem    : "complete" | "budget" | "cancelled" | "no-axes"
```

**Regression test:** `apps/desktop-main/src/__tests__/contract-union-order.test.ts`.
It checks the same contract with union members compared as a sorted set, on
fresh programs with different lookup histories:
- `stoppedBecause` has exactly the renderer contract's four members, whether
  nothing, `SecondarySurvivalEntry` or `StoredStressMixSubsystem` was resolved first;
- every field of the five stored stress-mix types reads the same on a fresh
  program and after `SecondarySurvivalEntry`.

It passes in default order and under seeds 1, 7, 8 and -242006156. Dropping
`"no-axes"` from `StoredStressMixReport.stoppedBecause` in db.ts makes it fail,
so it still catches real drift.

**Fix still needed (not made):** change the union comparison in
stress-mix-contract.test.ts to compare members as a set, the way the
regression test does, or give each test its own program. Either changes an
existing test, so it is left for approval. Until then, any CI run with
`--randomize` will fail intermittently on this test.
