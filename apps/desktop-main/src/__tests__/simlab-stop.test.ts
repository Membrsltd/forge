import { findUnbackedClaims } from "../labs/simlab-honesty.js";
import { simLabLabsFromProbe } from "../labs/simlab-caps.js";
import { PREDICTED_NEVER_MADE, type SimLabBudgetsUsed, type SimLabCaps } from "../simlab/types.js";
import { spinningWording, stuckStop, type AttemptOutcome } from "../labs/simlab-stop.js";
import type { LabCapabilities } from "../labs/lab-runner.js";

/*
 * The honest stuck-stop: when the lab cannot get further it says so, in plain
 * words, and lists only what would actually have to change. It never spins:
 * attempts that repeat without a measured gain in both efficiencies end the
 * job rather than filling the night with motion.
 */

const caps: SimLabCaps = { wallClockMs: 3_600_000, modelCalls: 200, maxAttempts: 40, roundsWithoutImprovement: 5 };
const used = (overrides: Partial<SimLabBudgetsUsed> = {}): SimLabBudgetsUsed => ({
  wallClockMs: 60_000,
  modelCalls: 10,
  attempts: 6,
  expensiveEvaluations: 4,
  ...overrides,
});

/** Windows without Vina, so docking is missing with the real reason. */
const windowsNoVina: LabCapabilities = {
  python: "C:\\Python311\\python.exe",
  pythonVersion: "3.11.9",
  rdkit: "2024.03.5",
  openbabel: "3.1.1",
  sympy: "1.13.2",
  scipy: "1.14.1",
  numpy: "2.1.1",
  canCheminfo: true,
  canDock: false,
  canCircuit: true,
  canPhysics: true,
  canMath: true,
  canStats: true,
  canBusiness: true,
  canEngineering: true,
  canAlphaFold: false,
  canNgspice: true,
  canBoltz2: true,
  canRfdiffusion: false,
  canDynamics: true,
  canMaterials: true,
};

const rejected = (n: number, kind: AttemptOutcome["kind"] = "inflated"): AttemptOutcome[] =>
  Array.from({ length: n }, (_, i) => ({ attemptId: `a${i + 1}`, kind }));

const gaining = (): AttemptOutcome[] => [...rejected(3), { attemptId: "a4", kind: "gain-in-both" }];

// ---------------------------------------------------------------------------
// It stops, and says what would have to change
// ---------------------------------------------------------------------------

describe("stuckStop: what would have to change", () => {
  it("names the tool, with the capability report's own reason", () => {
    const stop = stuckStop({ attempts: rejected(6), budgetsUsed: used(), caps, labs: simLabLabsFromProbe(windowsNoVina, "win32") });
    expect(stop).not.toBeNull();
    expect(stop!.blockers).toContainEqual({
      kind: "tool",
      what: "docking",
      reason: "AutoDock Vina has no Windows build, so docking runs on Linux and macOS only",
    });
    expect(stop!.reason).toContain("would have to");
    expect(stop!.reason).toContain("the docking lab would have to be available");
    expect(stop!.reason).toContain("AutoDock Vina has no Windows build");
  });

  it("names the data, repeating the not-measured reason word for word", () => {
    const reason = "not measured: ChEMBL has no measured potency for this compound, so there is no pActivity to divide";
    const stop = stuckStop({ attempts: rejected(6, "not-measured"), budgetsUsed: used(), caps, notMeasured: [reason] });
    expect(stop!.blockers).toContainEqual({ kind: "data", what: "ligand efficiency and lipophilic efficiency", reason });
    expect(stop!.reason).toContain(reason);
    expect(stop!.reason).toMatch(/measured potency would have to exist/i);
  });

  it("names the budget that ran out, with the figure and the cap", () => {
    const attempts = stuckStop({ attempts: rejected(40), budgetsUsed: used({ attempts: 40 }), caps });
    expect(attempts!.blockers).toContainEqual({ kind: "budget", what: "attempts", reason: "all 40 of the 40 attempts allowed have been used" });
    expect(attempts!.stopReason).toEqual({ kind: "max-attempts", limit: 40 });
    expect(attempts!.reason).toMatch(/more attempts would have to be allowed/i);

    const clock = stuckStop({ attempts: rejected(6), budgetsUsed: used({ wallClockMs: 3_600_000 }), caps });
    expect(clock!.blockers).toContainEqual({ kind: "budget", what: "time", reason: "the 60 minute time budget is used up" });
    expect(clock!.stopReason).toEqual({ kind: "wall-clock-budget", limitMs: 3_600_000 });

    const calls = stuckStop({ attempts: rejected(6), budgetsUsed: used({ modelCalls: 200 }), caps });
    expect(calls!.stopReason).toEqual({ kind: "model-call-budget", limit: 200 });
  });

  it("names the target that has no data behind it", () => {
    const stop = stuckStop({
      attempts: rejected(6),
      budgetsUsed: used(),
      caps,
      targetsWithoutData: [{ targetId: "t-affinity", reason: "the target has no ChEMBL activity, so there is nothing to measure this against" }],
    });
    expect(stop!.blockers).toContainEqual({
      kind: "target",
      what: "t-affinity",
      reason: "the target has no ChEMBL activity, so there is nothing to measure this against",
    });
    expect(stop!.reason).toContain("no ChEMBL activity");
  });

  it("lists several together, in a fixed order, and lists nothing that does not apply", () => {
    const stop = stuckStop({
      attempts: rejected(40),
      budgetsUsed: used({ attempts: 40 }),
      caps,
      labs: simLabLabsFromProbe(windowsNoVina, "win32"),
      notMeasured: ["not measured: docking not installed"],
      targetsWithoutData: [{ targetId: "t-affinity", reason: "the target has no ChEMBL activity" }],
    });
    expect(stop!.blockers.map((b) => b.kind)).toEqual(["tool", "data", "budget", "target"]);
    // Only docking is missing on this machine: no other lab is listed.
    expect(stop!.blockers.filter((b) => b.kind === "tool").map((b) => b.what)).toEqual(["docking"]);
  });

  it("lists no blocker at all when none applies, and still says why it stopped", () => {
    const stop = stuckStop({ attempts: rejected(6), budgetsUsed: used(), caps });
    expect(stop!.blockers).toEqual([]);
    expect(stop!.reason).toContain("would have to");
    expect(stop!.reason).toContain(spinningWording(6));
  });
});

// ---------------------------------------------------------------------------
// It never spins
// ---------------------------------------------------------------------------

describe("stuckStop: never spinning", () => {
  it("stops once attempts repeat with no measured gain in both efficiencies", () => {
    const stop = stuckStop({ attempts: rejected(6), budgetsUsed: used(), caps });
    expect(stop!.stopped).toBe(true);
    expect(stop!.stopReason).toEqual({ kind: "no-measurable-progress", rounds: 6 });
    expect(stop!.spinning).toBe(spinningWording(6));
  });

  it("stops when every attempt was held for something nobody measured", () => {
    const stop = stuckStop({ attempts: rejected(6, "not-measured"), budgetsUsed: used(), caps });
    expect(stop!.stopReason).toEqual({ kind: "no-measurable-progress", rounds: 6 });
  });

  it("does not stop while a measured gain is still happening", () => {
    expect(stuckStop({ attempts: gaining(), budgetsUsed: used(), caps, labs: simLabLabsFromProbe(windowsNoVina, "win32") })).toBeNull();
  });

  it("does not stop before there is enough repetition to call it spinning", () => {
    expect(stuckStop({ attempts: rejected(2), budgetsUsed: used({ attempts: 2 }), caps })).toBeNull();
  });

  it("stops on a used-up budget even while gains are still coming", () => {
    const stop = stuckStop({ attempts: gaining(), budgetsUsed: used({ attempts: 40 }), caps });
    expect(stop!.stopReason).toEqual({ kind: "max-attempts", limit: 40 });
    expect(stop!.spinning).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// The wording itself
// ---------------------------------------------------------------------------

describe("spinningWording", () => {
  it("says in plain words that the attempts stopped getting anywhere, with the count", () => {
    expect(spinningWording(6)).toBe(
      "6 attempts in a row changed the molecule without a measured gain in both ligand efficiency and lipophilic efficiency, so the lab stopped rather than keep going round."
    );
    expect(spinningWording(1)).toContain("1 attempt in a row");
    expect(spinningWording(12)).toContain("12 attempts in a row");
  });

  it("claims nothing the lab did not do", () => {
    for (const n of [1, 6, 40]) expect(findUnbackedClaims(spinningWording(n))).toEqual([]);
  });
});

describe("the stop reason claims nothing it should not", () => {
  it("never claims validation or discovery, in any of its shapes", () => {
    const stops = [
      stuckStop({ attempts: rejected(6), budgetsUsed: used(), caps, labs: simLabLabsFromProbe(windowsNoVina, "win32") }),
      stuckStop({ attempts: rejected(40, "not-measured"), budgetsUsed: used({ attempts: 40 }), caps, notMeasured: ["not measured: no potency"] }),
      stuckStop({ attempts: rejected(6), budgetsUsed: used(), caps, targetsWithoutData: [{ targetId: "t", reason: "no ChEMBL activity" }] }),
    ];
    for (const stop of stops) {
      expect(findUnbackedClaims(stop!.reason)).toEqual([]);
      expect(stop!.reason).not.toMatch(/\bdiscover/i);
      expect(stop!.reason).not.toMatch(/\bvalidat/i);
      expect(stop!.reason).not.toMatch(/\bproven\b/i);
    }
  });

  it("keeps an invented compound labelled, and says no laboratory measured it", () => {
    const stop = stuckStop({
      attempts: rejected(6, "not-measured"),
      budgetsUsed: used(),
      caps,
      notMeasured: ['not measured: the compound "fluoro-analogue" is predicted, never made, so no laboratory has measured its potency'],
      invented: [{ name: "fluoro-analogue", label: PREDICTED_NEVER_MADE }],
    });
    expect(stop!.reason).toContain("predicted, never made");
    expect(stop!.invented).toEqual([{ name: "fluoro-analogue", label: "predicted, never made" }]);
    expect(findUnbackedClaims(stop!.reason)).toEqual([]);
  });
});
