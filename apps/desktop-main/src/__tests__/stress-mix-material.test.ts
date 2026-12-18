import { runStressMix } from "../labs/stress-mix.js";
import { runHarden, withMaterialFollowedThrough } from "../labs/harden.js";
import { resolveEngineeringInputs } from "../labs/engineering-inputs.js";
import { realVariationLabs, type VariationLabs } from "../labs/variation.js";
import type { MaterialRecord } from "../labs/lab-runner.js";

/*
 * A named material has to follow the design all the way through the survival
 * chain, not just as far as the explorer.
 *
 * engineering.py fills in mild steel (200 GPa, 250 MPa) for a beam or column
 * that arrives without a modulus or a yield strength. That default is right
 * for a proposal that named no material and wrong for one that said "Al 6061":
 * aluminium is a third as stiff and, at the 6061-T6 figures here, a little
 * over half as strong, so a corner judged against steel's numbers is a corner
 * judged on the wrong design. The explorer resolves the material onto the
 * inputs; these tests are about what the stress mix and the hardening re-runs
 * actually send to the labs afterwards.
 *
 * The labs here record every call and do the real arithmetic, so a figure that
 * arrives wrong shows up as a wrong verdict rather than as a silent pass.
 */

const AL_6061: MaterialRecord = {
  key: "aluminium 6061-t6",
  query: "Al 6061",
  source: "curated",
  youngsModulusPa: 68.9e9,
  yieldStrengthPa: 276e6,
  thermalConductivityWPerMK: 167,
};

const STEEL_E = 200e9;
const STEEL_YIELD = 250e6;

type Call = { lab: string; inputs: Record<string, unknown> };

const recordingLabs = (calls: Call[], overrides: Partial<VariationLabs> = {}): VariationLabs =>
  ({
    runBeamBending: async (inputs: Record<string, number>) => {
      calls.push({ lab: "beam", inputs: { ...inputs } });
      // engineering.py's own field names and defaults, so an omitted property
      // is answered the way the real lab answers it: with mild steel.
      const yieldPa = Number(inputs.yield_strength_Pa ?? STEEL_YIELD);
      const { length_m: L, width_m: b, height_m: h, load_N_per_m: w } = inputs;
      const I = (b * h ** 3) / 12;
      const sigma = ((w * L * L) / 8) * (h / 2) / I;
      const safetyFactor = yieldPa / sigma;
      return {
        safety_factor: safetyFactor,
        safety_verdict: safetyFactor >= 2 ? "safe" : safetyFactor >= 1.3 ? "marginal" : "fails",
      };
    },
    runColumnBuckling: async (inputs: Record<string, unknown>) => {
      calls.push({ lab: "column", inputs: { ...inputs } });
      // engineering.py's own column: I_min of a rectangle, an effective length
      // from the end conditions, and mild steel when no modulus is sent.
      const L = Number(inputs.length_m);
      const b = Number(inputs.width_m);
      const h = Number(inputs.height_m);
      const E = Number(inputs.youngs_modulus_Pa ?? STEEL_E);
      const K =
        ({ "pin-pin": 1, "fixed-pin": 0.7, "fixed-fixed": 0.5, "fixed-free": 2 } as Record<string, number>)[
          String(inputs.end_conditions ?? "pin-pin")
        ] ?? 1;
      const I = Math.min((b * h ** 3) / 12, (h * b ** 3) / 12);
      return { euler_critical_load_kN: (Math.PI ** 2 * E * I) / (K * L) ** 2 / 1000 };
    },
    runHeatConduction: async (inputs: Record<string, unknown>) => {
      calls.push({ lab: "heat", inputs: { ...inputs } });
      const k = Number(inputs.thermal_conductivity_W_per_mK ?? 50);
      const area = Number(inputs.area_m2);
      const thickness = Number(inputs.thickness_m);
      const deltaT = Number(inputs.delta_T_K);
      return { heat_flow_W: (k * area * deltaT) / thickness };
    },
    runMaterialLookup: async () => ({}),
    runCircuit: async () => ({ nodeVoltages: {}, elements: [] }),
    runDock: async () => ({}),
    runUnitEconomics: async () => ({ verdict: "healthy" }),
    ...overrides,
  }) as unknown as VariationLabs;

/** A bracket that passes nominally, so a corner that breaks broke for a reason. */
const PROPOSAL = {
  material: "Al 6061",
  beam: { length_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 17000 },
  column: { length_m: 3, width_m: 0.06, height_m: 0.06, end_conditions: "pin-pin", axial_load_kN: 20 },
  heat: { area_m2: 0.02, thickness_m: 0.004, delta_T_K: 30 },
};

const candidate = { id: "cand-al", title: "Al 6061 shelf bracket", domain: "engineering" as const };

const beamCalls = (calls: Call[]) => calls.filter((call) => call.lab === "beam");
const columnCalls = (calls: Call[]) => calls.filter((call) => call.lab === "column");

describe("an Al 6061 beam through the stress mix", () => {
  it("sends Al's yield strength to every beam call, never engineering.py's steel default", async () => {
    const { inputs } = resolveEngineeringInputs(PROPOSAL, { material: AL_6061 });
    const calls: Call[] = [];

    const report = await runStressMix({ candidate, inputs, labs: recordingLabs(calls), trials: 6 });

    const beam = report.subsystems.find((entry) => entry.subsystem === "beam");
    expect(beam?.corner).toBeTruthy();
    expect(beamCalls(calls).length).toBeGreaterThan(1);
    for (const call of beamCalls(calls)) {
      expect(call.inputs.yield_strength_Pa).toBe(276e6);
      expect(call.inputs.yield_strength_Pa).not.toBe(STEEL_YIELD);
    }
  });

  it("sends Al's modulus to every column call", async () => {
    const { inputs } = resolveEngineeringInputs(PROPOSAL, { material: AL_6061 });
    const calls: Call[] = [];

    await runStressMix({ candidate, inputs, labs: recordingLabs(calls), trials: 6 });

    expect(columnCalls(calls).length).toBeGreaterThan(1);
    for (const call of columnCalls(calls)) {
      expect(call.inputs.youngs_modulus_Pa).toBe(68.9e9);
      expect(call.inputs.youngs_modulus_Pa).not.toBe(STEEL_E);
    }
  });

  it("judges the corner on Al's numbers, which are not steel's", async () => {
    const { inputs } = resolveEngineeringInputs(PROPOSAL, { material: AL_6061 });
    const al = await runStressMix({ candidate, inputs, labs: recordingLabs([]), trials: 6 });

    /*
     * The same geometry with steel's yield strength. Nominal safety factor is
     * 276e6 / 102e6 = 2.7059 in Al and 250e6 / 102e6 = 2.4510 in steel, so the
     * load can rise further before the verdict flips in Al: the worst factor
     * the corner is built from has to differ.
     */
    const steel = await runStressMix({
      candidate,
      inputs: resolveEngineeringInputs({ ...PROPOSAL, material: "" }).inputs,
      labs: recordingLabs([]),
      trials: 6,
    });

    const alBeam = al.subsystems.find((entry) => entry.subsystem === "beam")!;
    const steelBeam = steel.subsystems.find((entry) => entry.subsystem === "beam")!;
    const alAxis = alBeam.axes[0]!;
    const steelAxis = steelBeam.axes[0]!;
    expect(alAxis.worstFactor).toBeGreaterThan(steelAxis.worstFactor);

    /*
     * And the corner is read at Al's flip point, not merely measured to it.
     * The line above is about the sweep that found the range; without this the
     * test's name would claim the corner while asserting only the range, and a
     * corner read at the wrong factor would pass.
     */
    expect(alBeam.corner).toBeTruthy();
    expect(alBeam.corner!.factors["beam-load"]).toBeCloseTo(alAxis.worstFactor, 6);
    expect(alBeam.corner!.factors["beam-load"]).toBeGreaterThan(steelBeam.corner!.factors["beam-load"]!);
  });

  it("carries Al's conductivity on the heat path, and refuses it only for want of a limit", async () => {
    const { inputs } = resolveEngineeringInputs(PROPOSAL, { material: AL_6061 });

    /*
     * The explorer states a heat block; the resolver mirrors it to `conduction`
     * with the material's conductivity, which is what stops the lab rejecting
     * it. The stress mix still cannot judge it, and that is not a material
     * problem: engineering.py's conduction lab returns a heat flow and no
     * limit, so there is no verdict for a corner to flip. The refusal has to
     * say that, and not blame an unresolved material.
     */
    expect((inputs.conduction as Record<string, unknown>).thermal_conductivity_W_per_mK).toBe(167);
    expect(inputs.conduction).not.toHaveProperty("materialUnresolved");

    const report = await runStressMix({ candidate, inputs, labs: recordingLabs([]), trials: 6 });
    const heat = report.subsystems.find((entry) => entry.subsystem === "conduction");
    const why = `${heat?.noLine ?? ""} ${heat?.error ?? ""}`;
    expect(why).toMatch(/no limit to judge it against/);
    expect(why).not.toMatch(/could not be resolved|Untested/);
  });
});

describe("resolving twice", () => {
  it("clears a reason from a previous answer on every block, heat included", async () => {
    /*
     * The resolver answers afresh each time. A design that was once unresolved
     * and is now resolved -- the lever renamed it, or the service came back --
     * must not keep the sentence saying it could not be judged, on any of the
     * four blocks. beam, column and conduction were already cleared; heat was
     * copied through untouched.
     */
    const unresolved = resolveEngineeringInputs(
      { ...PROPOSAL, material: "unobtainium" },
      { material: null }
    ).inputs;
    for (const key of ["beam", "column", "conduction"]) {
      expect(unresolved[key]).toHaveProperty("materialUnresolved");
    }
    // Stale on heat too, as a caller that stored the whole design would have it.
    const stale = {
      ...unresolved,
      material: "Al 6061",
      heat: { ...(unresolved.heat as Record<string, unknown>), materialUnresolved: "from the last answer" },
    };

    const again = resolveEngineeringInputs(stale, { material: AL_6061 }).inputs;
    for (const key of ["beam", "column", "conduction", "heat"]) {
      expect(again[key]).not.toHaveProperty("materialUnresolved");
    }
    expect((again.beam as Record<string, unknown>).yield_strength_Pa).toBe(276e6);
    expect((again.conduction as Record<string, unknown>).thermal_conductivity_W_per_mK).toBe(167);
  });
});

describe("an Al 6061 beam through the hardening re-runs", () => {
  it("carries Al's yield strength into every re-run the hardening does", async () => {
    const { inputs } = resolveEngineeringInputs(PROPOSAL, { material: AL_6061 });
    const stressMix = await runStressMix({ candidate, inputs, labs: recordingLabs([]), trials: 6 });

    const calls: Call[] = [];
    const hardening = await runHarden({
      candidate,
      inputs,
      stressMix,
      labs: recordingLabs(calls),
      trials: 6,
    });

    expect(hardening.attempted).toBe(true);
    // The hardening re-runs the mix on each changed design, so the beam lab is
    // called again; every one of those calls is still an Al beam.
    expect(beamCalls(calls).length).toBeGreaterThan(0);
    for (const call of beamCalls(calls)) {
      expect(call.inputs.yield_strength_Pa).toBe(276e6);
      expect(call.inputs.yield_strength_Pa).not.toBe(STEEL_YIELD);
    }
  });

  it("keeps Al's modulus on the column through the re-runs", async () => {
    const { inputs } = resolveEngineeringInputs(PROPOSAL, { material: AL_6061 });
    const stressMix = await runStressMix({ candidate, inputs, labs: recordingLabs([]), trials: 6 });

    const calls: Call[] = [];
    await runHarden({ candidate, inputs, stressMix, labs: recordingLabs(calls), trials: 6 });

    // Guarded: a loop over no calls asserts nothing.
    expect(columnCalls(calls).length).toBeGreaterThan(0);
    for (const call of columnCalls(calls)) {
      expect(call.inputs.youngs_modulus_Pa).toBe(68.9e9);
    }
  });
});

describe("a material that cannot be resolved", () => {
  const UNKNOWN = { ...PROPOSAL, material: "unobtainium" };

  it("reports the beam as untested rather than judging it as steel", async () => {
    const { inputs } = resolveEngineeringInputs(UNKNOWN, { material: null, error: "" });
    const calls: Call[] = [];

    const report = await runStressMix({ candidate, inputs, labs: recordingLabs(calls), trials: 6 });

    const beam = report.subsystems.find((entry) => entry.subsystem === "beam");
    expect(beam).toBeTruthy();
    /*
     * No verdict was reached, and none was invented. "unknown" is this
     * record's word for that; what must never appear is one of the beam lab's
     * own verdicts, because reaching one would mean a steel beam was judged.
     */
    expect(beam?.corner?.verdict ?? null).toBeNull();
    expect(beam?.nominalVerdict).toBe("unknown");
    expect(["safe", "marginal", "fails"]).not.toContain(beam?.nominalVerdict);
    // The reason is carried, in the words the resolver wrote.
    expect(beam?.noLine ?? "").toMatch(/^Untested: /);
    expect(beam?.noLine ?? "").toMatch(/unobtainium/);
    /*
     * And the reason is that the name could not be resolved. "The materials
     * table has no Young's modulus for unobtainium" is the other wording this
     * field can carry, and it is a claim about a table that was asked and
     * answered -- which is not what happened to a name it does not list.
     */
    expect(beam?.noLine ?? "").toMatch(/could not be resolved/);
    expect(beam?.noLine ?? "").not.toMatch(/table has no/);
    // And the lab was never asked to judge an unresolved design as steel.
    expect(beamCalls(calls)).toEqual([]);
  });

  it("reports the column as untested too, and asks no lab to guess", async () => {
    const { inputs } = resolveEngineeringInputs(UNKNOWN, { material: null, error: "" });
    const calls: Call[] = [];

    const report = await runStressMix({ candidate, inputs, labs: recordingLabs(calls), trials: 6 });

    const column = report.subsystems.find((entry) => entry.subsystem === "column");
    expect(column?.corner?.verdict ?? null).toBeNull();
    expect(column?.noLine ?? "").toMatch(/^Untested: /);
    expect(column?.noLine ?? "").toMatch(/unobtainium/);
    expect(column?.noLine ?? "").toMatch(/could not be resolved/);
    expect(column?.noLine ?? "").not.toMatch(/table has no/);
    expect(columnCalls(calls)).toEqual([]);
  });

  it("names the heat path among the untested, not only the parts that bear load", async () => {
    /*
     * Every subsystem the material reaches has to appear, or a reader cannot
     * tell which parts went unmeasured. The beam and column are asserted
     * above; the heat path is the third, and dropping it from the list the
     * report is built from took nothing else in the suite with it.
     */
    const { inputs } = resolveEngineeringInputs(UNKNOWN, { material: null, error: "" });
    const calls: Call[] = [];

    const report = await runStressMix({ candidate, inputs, labs: recordingLabs(calls), trials: 6 });

    expect(report.subsystems.map((entry) => entry.subsystem)).toEqual([
      "beam",
      "column",
      "conduction",
    ]);
    const conduction = report.subsystems.find((entry) => entry.subsystem === "conduction");
    expect(conduction?.nominalVerdict).toBe("unknown");
    expect(conduction?.corner?.verdict ?? null).toBeNull();
    expect(conduction?.noLine ?? "").toMatch(/^Untested: /);
    expect(conduction?.noLine ?? "").toMatch(/heat path was not evaluated/);
    expect(calls.filter((call) => call.lab === "heat")).toEqual([]);
  });

  it("says untested the same way when only one subsystem is unresolved", async () => {
    /*
     * A material the table knows only half of: pine has a modulus here and no
     * yield strength, so the beam cannot be judged while the column still can.
     * The mix therefore runs, and the beam's entry comes through the
     * per-subsystem path rather than the all-refused one -- which used to
     * report the same state in different words.
     */
    const { inputs } = resolveEngineeringInputs(
      { ...PROPOSAL, material: "pine" },
      { material: { key: "pine", query: "pine", source: "curated", youngsModulusPa: 9e9 } }
    );
    const calls: Call[] = [];

    const report = await runStressMix({ candidate, inputs, labs: recordingLabs(calls), trials: 6 });

    const beam = report.subsystems.find((entry) => entry.subsystem === "beam");
    const column = report.subsystems.find((entry) => entry.subsystem === "column");
    // The column was measured, so this is not the everything-refused path.
    expect(column?.corner).toBeTruthy();
    expect(columnCalls(calls).length).toBeGreaterThan(0);
    // And the beam says untested, in the same words the other path uses.
    expect(beam?.noLine ?? "").toMatch(/^Untested: /);
    expect(beam?.noLine ?? "").toMatch(/pine/);
    expect(beamCalls(calls)).toEqual([]);
  });

  it("does not claim a hardening pass over an untested design", async () => {
    const { inputs } = resolveEngineeringInputs(UNKNOWN, { material: null, error: "" });
    const stressMix = await runStressMix({ candidate, inputs, labs: recordingLabs([]), trials: 6 });

    const calls: Call[] = [];
    const hardening = await runHarden({
      candidate,
      inputs,
      stressMix,
      labs: recordingLabs(calls),
      trials: 6,
    });

    /*
     * Nothing measured broke, because nothing was measured; that is not a pass.
     * There is nothing to harden, so there are no subsystem entries at all --
     * asserted outright, because `.some()` over an empty list is true of
     * anything and would hold even if an entry appeared claiming a kept fix.
     */
    expect(hardening.attempted).toBe(false);
    expect(hardening.subsystems).toEqual([]);
    expect(hardening.subsystems.some((entry) => entry.kept)).toBe(false);
    expect(beamCalls(calls)).toEqual([]);
    expect(columnCalls(calls)).toEqual([]);
  });
});

/*
 * The stronger-material lever, against the real materials table.
 *
 * runMaterialLookup and the material list are the real ones here, so the
 * stronger material is whatever materials.py actually lists; only the beam and
 * column labs are wrapped, to record what they were sent. The claim is not
 * which material gets chosen -- that is the table's business -- but that one
 * material reaches every part made of it.
 */
describe("the stronger-material lever through the hardening", () => {
  const recordingReal = (calls: Call[]): VariationLabs =>
    ({
      ...realVariationLabs,
      runBeamBending: async (inputs: Record<string, number>) => {
        calls.push({ lab: "beam", inputs: { ...inputs } });
        return realVariationLabs.runBeamBending(inputs);
      },
      runColumnBuckling: async (inputs: Parameters<VariationLabs["runColumnBuckling"]>[0]) => {
        calls.push({ lab: "column", inputs: { ...(inputs as Record<string, unknown>) } });
        return realVariationLabs.runColumnBuckling(inputs);
      },
    }) as unknown as VariationLabs;

  /** A36 steel, so the table has something stronger to move to. */
  /*
   * S275, not A36. The lever moves to the next-stronger listed material, and
   * from A36 (250 MPa) that is S275 -- which has the same 200 GPa modulus, so
   * a test asserting the column moved with the beam could not tell a column
   * that followed from one that never budged. From S275 (275 MPa) the next is
   * aluminium 6061 (276 MPa) at 69 GPa, where the modulus really does move.
   */
  const STEEL_PROPOSAL = {
    material: "steel_s275",
    beam: { length_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 23_200 },
    column: { length_m: 3, width_m: 0.06, height_m: 0.06, end_conditions: "pin-pin", axial_load_kN: 20 },
  };
  const steelCandidate = { id: "cand-steel", title: "S275 shelf bracket", domain: "engineering" as const };

  it("is tried, instead of being dismissed as absent from the proposal", async () => {
    const { inputs } = resolveEngineeringInputs(STEEL_PROPOSAL, {
      material: {
        key: "steel_s275",
        query: "steel_s275",
        source: "curated",
        youngsModulusPa: 200e9,
        yieldStrengthPa: 275e6,
      },
    });
    const stressMix = await runStressMix({ candidate: steelCandidate, inputs, labs: recordingReal([]), trials: 4 });

    const hardening = await runHarden({
      candidate: steelCandidate,
      inputs,
      stressMix,
      labs: recordingReal([]),
      trials: 4,
    });

    const attempts = hardening.subsystems.flatMap((entry) => entry.attempts);
    const material = attempts.filter((attempt) => attempt.lever === "stronger-material");
    expect(material.length).toBeGreaterThan(0);
    /*
     * The old reason. apply() declines this lever by design, so calling only
     * apply() told every proposal that names a material that it does not have
     * one.
     */
    for (const attempt of material) {
      expect(attempt.reason ?? "").not.toMatch(/material is not in this proposal/);
    }
  }, 120_000);

  it("moves the column to the same material as the beam, never leaving it on the old one", async () => {
    const { inputs } = resolveEngineeringInputs(STEEL_PROPOSAL, {
      material: {
        key: "steel_s275",
        query: "steel_s275",
        source: "curated",
        youngsModulusPa: 200e9,
        yieldStrengthPa: 275e6,
      },
    });
    const stressMix = await runStressMix({ candidate: steelCandidate, inputs, labs: recordingReal([]), trials: 4 });

    const calls: Call[] = [];
    await runHarden({ candidate: steelCandidate, inputs, stressMix, labs: recordingReal(calls), trials: 4 });

    /*
     * Every re-run of the pair happens on one material: a column still on
     * 200 GPa beside a beam the lever moved would be two designs, and
     * engineering.py would answer for both without complaint.
     */
    const moduli = new Set(columnCalls(calls).map((call) => Number(call.inputs.youngs_modulus_Pa)));
    for (const modulus of moduli) {
      expect(Number.isFinite(modulus)).toBe(true);
      expect(modulus).toBeGreaterThan(0);
    }
    const beamModuli = new Set(beamCalls(calls).map((call) => Number(call.inputs.youngs_modulus_Pa)));
    expect(columnCalls(calls).length).toBeGreaterThan(0);
    expect(beamCalls(calls).length).toBeGreaterThan(0);
    /*
     * The two sets have to match exactly, in both directions.
     *
     * "Every column modulus appeared among the beam's" is not enough: a column
     * that never moved still carries the starting modulus, which the beam also
     * ran with before the swap, so that assertion holds of the bug. More than
     * one distinct modulus is what says a swap happened at all -- from S275 at
     * 200 GPa the table's next-stronger material is aluminium at 69 GPa.
     */
    expect(beamModuli.size).toBeGreaterThan(1);
    expect([...moduli].sort()).toEqual([...beamModuli].sort());
  }, 120_000);

  it.each([
    ["the table knows its conductivity", 6.7, { thermal_conductivity_W_per_mK: 6.7 }],
    ["the table does not", null, { materialUnresolved: /titanium/ }],
  ])(
    "never carries the old material's conductivity onto the new one, when %s",
    async (_label, tableK, expected) => {
      /*
       * A conductivity belongs to one material. The lever picks by yield
       * strength and the catalog it picks from carries no conductivity at all,
       * so after a swap the heat path is either resolved from the table or it
       * is untested. What it must never be is the figure already on the block:
       * that is the material being replaced, and resolveEngineeringInputs
       * prefers a figure on the block to the table's, so leaving it there
       * relabels S275's 50 W/m.K as titanium's with nothing saying so.
       */
      const before = resolveEngineeringInputs(
        { ...STEEL_PROPOSAL, heat: { area_m2: 0.02, thickness_m: 0.004, delta_T_K: 30 } },
        {
          material: {
            key: "steel_s275",
            query: "steel_s275",
            source: "curated",
            youngsModulusPa: 200e9,
            yieldStrengthPa: 275e6,
            thermalConductivityWPerMK: 50,
          },
        }
      ).inputs;
      expect((before.conduction as Record<string, unknown>).thermal_conductivity_W_per_mK).toBe(50);

      // What the stronger-material lever hands back: the beam, and the name.
      const swapped = {
        ...before,
        material: "titanium ti-6al-4v",
        beam: { ...(before.beam as Record<string, unknown>), youngs_modulus_Pa: 113.8e9, yield_strength_Pa: 880e6 },
      };

      const asked: string[] = [];
      const followed = await withMaterialFollowedThrough(before, swapped, "engineering", {
        runMaterialLookup: async ({ name }: { name: string }) => {
          asked.push(name);
          return {
            key: "titanium ti-6al-4v",
            query: name,
            source: "curated",
            youngsModulusPa: 113.8e9,
            yieldStrengthPa: 880e6,
            thermalConductivityWPerMK: tableK,
          };
        },
      } as unknown as VariationLabs, {});

      expect(asked).toEqual(["titanium ti-6al-4v"]);
      const conduction = followed.conduction as Record<string, unknown>;
      // Never the material it moved away from.
      expect(conduction.thermal_conductivity_W_per_mK).not.toBe(50);
      if ("thermal_conductivity_W_per_mK" in expected) {
        expect(conduction.thermal_conductivity_W_per_mK).toBe(expected.thermal_conductivity_W_per_mK);
        expect(conduction).not.toHaveProperty("materialUnresolved");
      } else {
        // Untested, with a reason, rather than a figure borrowed from a36.
        expect(conduction).not.toHaveProperty("thermal_conductivity_W_per_mK");
        expect(String(conduction.materialUnresolved)).toMatch(expected.materialUnresolved as RegExp);
      }
      // The beam and column still carry the material the lever chose.
      expect((followed.beam as Record<string, unknown>).yield_strength_Pa).toBe(880e6);
      expect((followed.column as Record<string, unknown>).youngs_modulus_Pa).toBe(113.8e9);
    }
  );

  it("moves the name on every block that carries one, and adds it to none that does not", async () => {
    /*
     * Figures and labels have to agree. The lever renames the proposal and the
     * beam, so a column still labelled with the material it was made of while
     * carrying the modulus of the one it is now made of is the same
     * disagreement as a stale figure, with the halves swapped.
     */
    const before = resolveEngineeringInputs(
      {
        ...STEEL_PROPOSAL,
        beam: { ...STEEL_PROPOSAL.beam, material: "steel_s275" },
        column: { ...STEEL_PROPOSAL.column, material: "steel_s275" },
        heat: { area_m2: 0.02, thickness_m: 0.004, delta_T_K: 30, material: "steel_s275" },
      },
      {
        material: {
          key: "steel_s275",
          query: "steel_s275",
          source: "curated",
          youngsModulusPa: 200e9,
          yieldStrengthPa: 275e6,
          thermalConductivityWPerMK: 50,
        },
      }
    ).inputs;
    const swapped = {
      ...before,
      material: "aluminium 6061-t6",
      beam: { ...(before.beam as Record<string, unknown>), material: "aluminium 6061-t6", youngs_modulus_Pa: 68.9e9, yield_strength_Pa: 276e6 },
    };

    const followed = await withMaterialFollowedThrough(before, swapped, "engineering", {
      runMaterialLookup: async () => ({
        key: "aluminium 6061-t6",
        query: "Al",
        source: "curated",
        youngsModulusPa: 68.9e9,
        yieldStrengthPa: 276e6,
        thermalConductivityWPerMK: 167,
      }),
    } as unknown as VariationLabs, {});

    for (const key of ["beam", "column", "conduction", "heat"]) {
      expect((followed[key] as Record<string, unknown>).material).toBe("aluminium 6061-t6");
    }

    // A block that never named a material does not acquire one here.
    const unlabelled = await withMaterialFollowedThrough(
      before,
      { ...swapped, column: { ...STEEL_PROPOSAL.column, youngs_modulus_Pa: 200e9 } },
      "engineering",
      {
        runMaterialLookup: async () => ({
          key: "aluminium 6061-t6",
          query: "Al",
          source: "curated",
          youngsModulusPa: 68.9e9,
          yieldStrengthPa: 276e6,
          thermalConductivityWPerMK: 167,
        }),
      } as unknown as VariationLabs,
      {}
    );
    expect(unlabelled.column).not.toHaveProperty("material");
    // It still follows the material by its figures, which is the point.
    expect((unlabelled.column as Record<string, unknown>).youngs_modulus_Pa).toBe(68.9e9);
  });

  it.each([
    ["the table knows the conductivity", 167, 167],
    ["it does not", null, undefined],
  ])("keeps the heat block the proposal wrote level with the conduction block the labs read, when %s", async (_label, tableK, expected) => {
    /*
     * Two spellings of one thing. `conduction` is what the labs are sent and
     * `heat` is what the proposal wrote, so a conductivity dropped from one
     * and resolved on the other leaves the record saying the proposal stated
     * none -- and, when it could not be resolved, leaves `heat` with no reason
     * at all while `conduction` carries one.
     */
    const before = resolveEngineeringInputs(
      { ...STEEL_PROPOSAL, heat: { area_m2: 0.02, thickness_m: 0.004, delta_T_K: 30 } },
      {
        material: {
          key: "steel_s275",
          query: "steel_s275",
          source: "curated",
          youngsModulusPa: 200e9,
          yieldStrengthPa: 275e6,
          thermalConductivityWPerMK: 50,
        },
      }
    ).inputs;
    expect((before.heat as Record<string, unknown>).thermal_conductivity_W_per_mK).toBeUndefined();

    const followed = await withMaterialFollowedThrough(
      before,
      {
        ...before,
        material: "aluminium 6061-t6",
        beam: { ...(before.beam as Record<string, unknown>), youngs_modulus_Pa: 68.9e9, yield_strength_Pa: 276e6 },
      },
      "engineering",
      {
        runMaterialLookup: async () => ({
          key: "aluminium 6061-t6",
          query: "Al",
          source: "curated",
          youngsModulusPa: 68.9e9,
          yieldStrengthPa: 276e6,
          thermalConductivityWPerMK: tableK,
        }),
      } as unknown as VariationLabs,
      {}
    );

    const heat = followed.heat as Record<string, unknown>;
    const conduction = followed.conduction as Record<string, unknown>;
    expect(heat.thermal_conductivity_W_per_mK).toBe(expected);
    expect(heat.thermal_conductivity_W_per_mK).toBe(conduction.thermal_conductivity_W_per_mK);
    // Never the material it moved away from.
    expect(heat.thermal_conductivity_W_per_mK).not.toBe(50);
    expect(heat.materialUnresolved).toBe(conduction.materialUnresolved);
  });

  it("clears the replaced material's modulus from the column in either spelling", async () => {
    /*
     * The resolver accepts `youngsModulusPa` as well as `youngs_modulus_Pa`,
     * so a design can arrive carrying either. Both have to go when the
     * material moves: an explicit figure beats the table, so one left behind
     * sends the column the modulus of the material it is no longer made of --
     * the steel default this whole path exists to stop.
     */
    const before = {
      ...STEEL_PROPOSAL,
      column: { ...STEEL_PROPOSAL.column, youngsModulusPa: 200e9, youngs_modulus_Pa: 200e9 },
    };
    const followed = await withMaterialFollowedThrough(
      before,
      { ...before, material: "aluminium_6061", beam: { ...STEEL_PROPOSAL.beam, youngs_modulus_Pa: 68.9e9, yield_strength_Pa: 276e6 } },
      "engineering",
      { runMaterialLookup: async () => AL_6061 } as unknown as VariationLabs,
      {}
    );

    const column = followed.column as Record<string, unknown>;
    expect(column).not.toHaveProperty("youngsModulusPa");
    expect(column.youngs_modulus_Pa).toBe(68.9e9);
    expect(column.youngs_modulus_Pa).not.toBe(200e9);
  });

  it("clears a conductivity the proposal stated when the table cannot answer for the new material", async () => {
    /*
     * The pair above starts from a proposal that stated no conductivity, so
     * nothing had to be removed. This one states its own, which must not sit
     * beside a reason saying the figure could not be resolved: that record
     * reads as the new material's conductivity and is the old one's.
     */
    const before = resolveEngineeringInputs(
      { ...STEEL_PROPOSAL, heat: { area_m2: 0.02, thickness_m: 0.004, delta_T_K: 30, thermal_conductivity_W_per_mK: 50 } },
      { material: { key: "steel_s275", query: "steel_s275", source: "curated", youngsModulusPa: 200e9, yieldStrengthPa: 275e6, thermalConductivityWPerMK: 50 } }
    ).inputs;
    expect((before.heat as Record<string, unknown>).thermal_conductivity_W_per_mK).toBe(50);

    const followed = await withMaterialFollowedThrough(
      before,
      { ...before, material: "titanium ti-6al-4v", beam: { ...(before.beam as Record<string, unknown>), youngs_modulus_Pa: 113.8e9, yield_strength_Pa: 880e6 } },
      "engineering",
      {
        runMaterialLookup: async () => ({
          key: "titanium ti-6al-4v",
          query: "titanium",
          source: "curated",
          youngsModulusPa: 113.8e9,
          yieldStrengthPa: 880e6,
          thermalConductivityWPerMK: null,
        }),
      } as unknown as VariationLabs,
      {}
    );

    for (const key of ["heat", "conduction"]) {
      const block = followed[key] as Record<string, unknown>;
      expect(block).not.toHaveProperty("thermal_conductivity_W_per_mK");
      expect(String(block.materialUnresolved ?? "")).toMatch(/thermal conductivity/);
    }
  });

  it("asks the table nothing when the lever did not move the material", async () => {
    /*
     * Most levers change geometry, not material. Re-resolving those would
     * overwrite figures the proposal stated with the table's, so a design
     * whose own modulus differs from the table's would silently take the
     * table's on a lever that never touched the material.
     */
    const before = {
      ...STEEL_PROPOSAL,
      column: { ...STEEL_PROPOSAL.column, youngs_modulus_Pa: 193e9 },
    };
    const deeperSection = {
      ...before,
      beam: { ...STEEL_PROPOSAL.beam, height_m: 0.12 },
    };
    let asked = 0;

    const followed = await withMaterialFollowedThrough(before, deeperSection, "engineering", {
      runMaterialLookup: async () => {
        asked += 1;
        return AL_6061;
      },
    } as unknown as VariationLabs, {});

    expect(asked).toBe(0);
    expect(followed).toBe(deeperSection);
    expect((followed.column as Record<string, unknown>).youngs_modulus_Pa).toBe(193e9);
  });

  it("says a lookup failed when it failed, instead of blaming the table", async () => {
    const before = resolveEngineeringInputs(
      { ...STEEL_PROPOSAL, heat: { area_m2: 0.02, thickness_m: 0.004, delta_T_K: 30 } },
      {
        material: {
          key: "steel_s275",
          query: "steel_s275",
          source: "curated",
          youngsModulusPa: 200e9,
          yieldStrengthPa: 275e6,
          thermalConductivityWPerMK: 50,
        },
      }
    ).inputs;
    const swapped = {
      ...before,
      material: "aluminium_6061",
      beam: { ...(before.beam as Record<string, unknown>), youngs_modulus_Pa: 68.9e9, yield_strength_Pa: 276e6 },
    };

    const followed = await withMaterialFollowedThrough(before, swapped, "engineering", {
      runMaterialLookup: async () => {
        throw new Error("the materials service is not installed");
      },
    } as unknown as VariationLabs, {});

    const conduction = followed.conduction as Record<string, unknown>;
    const why = String(conduction.materialUnresolved);
    /*
     * The real table lists aluminium 6061 at 167 W/m.K. Saying it has no
     * figure blames the data for a tool that was down, which is the mistake
     * the stress mix is careful about in the other direction.
     */
    expect(why).toMatch(/not installed/);
    expect(why).not.toMatch(/table has no thermal conductivity/);
    // And still honest about the design: untested, never the old figure.
    expect(conduction).not.toHaveProperty("thermal_conductivity_W_per_mK");
    expect(conduction.thermal_conductivity_W_per_mK).not.toBe(50);
    // The column follows the lever's material even when the lookup is down.
    expect((followed.column as Record<string, unknown>).youngs_modulus_Pa).toBe(68.9e9);
  });
});
