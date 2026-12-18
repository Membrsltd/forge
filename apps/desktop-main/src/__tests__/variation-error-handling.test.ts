/**
 * Fragile error paths in labs/variation.ts. See ENGINEERING_NOTES.md,
 * "## Error handling".
 *
 * A candidate can describe several subsystems (a beam, a column, a heat path),
 * and each is measured on its own. A lab that threw while measuring one
 * subsystem's own figures used to throw out of the whole run, so every other
 * subsystem's measurements were discarded and the report said only "Varying
 * the conditions failed". A lab that answered with an error was already
 * contained to its subsystem; a lab that threw was not.
 */
import { runVariations, type VariationLabs } from "../labs/variation.js";
import { variationLabs } from "../__bench__/fixtures.js";

const BEAM = { length_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 17_000, youngs_modulus_Pa: 200e9, yield_strength_Pa: 250e6 };
const COLUMN = { length_m: 3, width_m: 0.06, height_m: 0.06, youngs_modulus_Pa: 200e9, axial_load_kN: 80 };
const CONDUCTION = { thermal_conductivity_W_per_mK: 45, area_m2: 0.2, thickness_m: 0.01, delta_T_K: 20 };
const candidate = { id: "r1c1", title: "Shelf bracket", domain: "engineering" as const };

const labsWith = (overrides: Partial<Record<keyof VariationLabs, unknown>>): VariationLabs =>
  ({ ...variationLabs(), ...overrides }) as unknown as VariationLabs;

const timeout = () => Promise.reject(new Error("The lab ran out of time after 60s."));

describe("variation: a lab that throws on one subsystem's own figures", () => {
  it("keeps every other subsystem's measurements and names the one that failed", async () => {
    const report = await runVariations({
      candidate,
      inputs: { beam: BEAM, column: COLUMN, conduction: CONDUCTION },
      labs: labsWith({ runBeamBending: timeout }),
    });
    expect(report.error).toBeUndefined();
    expect(report.subsystems?.map((entry) => entry.key)).toEqual(["beam", "column", "conduction"]);
    const beam = report.subsystems!.find((entry) => entry.key === "beam")!;
    expect(beam.measured).toBe(0);
    expect(beam.error).toContain("The lab ran out of time after 60s.");
    expect(report.subsystems!.find((entry) => entry.key === "column")!.measured).toBeGreaterThan(0);
    expect(report.subsystems!.find((entry) => entry.key === "conduction")!.measured).toBeGreaterThan(0);
    expect(report.outcomes.some((outcome) => outcome.subsystem === "column")).toBe(true);
    expect(report.outcomes.some((outcome) => outcome.subsystem === "conduction")).toBe(true);
  });

  it("gives the same report as a lab that answered with an error, apart from the reason", async () => {
    const threw = await runVariations({
      candidate,
      inputs: { beam: BEAM, column: COLUMN, conduction: CONDUCTION },
      labs: labsWith({ runColumnBuckling: () => Promise.reject(new Error("solver crashed")) }),
    });
    const answered = await runVariations({
      candidate,
      inputs: { beam: BEAM, column: COLUMN, conduction: CONDUCTION },
      labs: labsWith({ runColumnBuckling: async () => ({ error: "solver crashed" }) }),
    });
    const withoutReasons = (report: typeof threw) => ({
      ...report,
      subsystems: report.subsystems?.map(({ error, ...rest }) => ({ ...rest, failed: Boolean(error) })),
    });
    expect(withoutReasons(threw)).toEqual(withoutReasons(answered));
    expect(threw.subsystems!.find((entry) => entry.key === "column")!.error).toContain("solver crashed");
  });

  it("contains a lab that throws synchronously, not only one that rejects", async () => {
    const report = await runVariations({
      candidate,
      inputs: { beam: BEAM, conduction: CONDUCTION },
      labs: labsWith({
        runBeamBending: () => {
          throw new Error("spawn EMFILE");
        },
      }),
    });
    expect(report.error).toBeUndefined();
    expect(report.subsystems!.find((entry) => entry.key === "beam")!.error).toContain("spawn EMFILE");
    expect(report.subsystems!.find((entry) => entry.key === "conduction")!.measured).toBeGreaterThan(0);
  });

  it("is unchanged when nothing else was measured: the old whole-run message, exactly", async () => {
    const report = await runVariations({ candidate, inputs: { beam: BEAM }, labs: labsWith({ runBeamBending: timeout }) });
    expect(report).toEqual({
      candidateId: "r1c1",
      candidateTitle: "Shelf bracket",
      domain: "engineering",
      baseline: {},
      outcomes: [],
      notModelled: [
        {
          key: "temperature",
          label: "temperature",
          why: "the materials table carries one Young's modulus and one yield strength per material, both at room temperature, with no temperature coefficient. Deriving a hot-weather figure would mean inventing a derating curve nobody measured.",
        },
      ],
      survived: [],
      broke: [],
      error: "Varying the conditions failed: The lab ran out of time after 60s..",
    });
  });

  it("is unchanged on cancellation: a lab stopped by the abort still ends the whole run", async () => {
    const controller = new AbortController();
    const report = await runVariations({
      candidate,
      inputs: { beam: BEAM, column: COLUMN, conduction: CONDUCTION },
      labs: labsWith({
        runBeamBending: () => {
          controller.abort();
          return Promise.reject(new Error("The lab was stopped."));
        },
      }),
      signal: controller.signal,
    });
    expect(report.error).toBe("Varying the conditions failed: The lab was stopped..");
    expect(report.subsystems).toBeUndefined();
    expect(report.outcomes).toEqual([]);
  });
});
