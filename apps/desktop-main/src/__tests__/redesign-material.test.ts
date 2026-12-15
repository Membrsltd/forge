import { runRedesign, describeRedesign } from "../labs/redesign.js";
import { runVariations, realVariationLabs } from "../labs/variation.js";
import type { LabResults } from "../db.js";

/**
 * Material lever tests against the real Python labs and curated materials table.
 *
 * Every test here runs `runVariations` and `runRedesign` against
 * `realVariationLabs` (`tools/lab-runner/runner.py` -> `engineering.py` and
 * `materials.py`) with no fake formulas or mock tables.
 */

const engineeringCandidate = {
  id: "mat-c1",
  title: "Cantilevered bracket beam",
  domain: "engineering" as LabResults["domain"],
};

describe("stronger-material lever against the real labs", () => {
  it("keeps moving steel_a36 to the next-stronger listed material when it fixes a break", async () => {
    /*
     * steel_a36: E = 200 GPa, sigma_y = 250 MPa.
     * I = 0.05 * 0.1^3 / 12 = 4.16667e-6 m^4.
     * At 23,200 N/m over 2 m: sigma = 139.2 MPa -> SF = 250 / 139.2 = 1.7960 ("marginal").
     * +50% load (34,800 N/m): sigma = 208.8 MPa -> SF = 1.1973 ("fails"), 1 break.
     * Geometric levers lift baseline to "safe" (>= 2.0) and then fail/marginalise on sweeps.
     * Next stronger listed material in materials.py is steel_s275 (E = 200 GPa, sigma_y = 275 MPa):
     *   SF = 275 / 139.2 = 1.9756 ("marginal"), +50% load SF = 1.3170 ("marginal", holds),
     *   deflection unchanged at 5.8000 mm -> 0 breaks, KEPT.
     */
    const inputs = {
      material: "steel_a36",
      beam: {
        length_m: 2,
        width_m: 0.05,
        height_m: 0.1,
        load_N_per_m: 23_200,
        youngs_modulus_Pa: 200e9,
        yield_strength_Pa: 250e6,
      },
    };

    const baseline = await runVariations({
      candidate: engineeringCandidate,
      inputs,
      labs: realVariationLabs,
    });
    expect(baseline.error).toBeUndefined();
    expect(baseline.baseline.safetyFactor as number).toBeCloseTo(1.796, 3);
    expect(baseline.baseline.safetyVerdict).toBe("marginal");
    expect(baseline.broke.map((b) => b.label)).toEqual(["safety factor"]);

    const report = await runRedesign({
      candidate: engineeringCandidate,
      inputs,
      baseline,
      labs: realVariationLabs,
    });

    expect(report.attempted).toBe(true);
    expect(report.kept).toBeDefined();
    expect(report.kept!.lever).toBe("stronger-material");
    expect(report.kept!.variable).toBe("material");
    expect(report.kept!.from).toBe("steel_a36");
    expect(report.kept!.to).toBe("steel_s275");
    expect(report.kept!.breaksBefore).toBe(1);
    expect(report.kept!.breaksAfter).toBe(0);
    expect(report.kept!.fixed).toEqual(["safety factor"]);
    expect(report.kept!.regressed).toEqual([]);
    expect(report.kept!.verdict).toBe("kept");

    const after = report.kept!.report!;
    expect(after.baseline.safetyFactor as number).toBeCloseTo(1.9756, 3);
    expect(after.baseline.deflectionMm as number).toBeCloseTo(5.8, 4);
    expect(after.broke).toEqual([]);

    const revised = report.revisedInputs!;
    expect(revised.material).toBe("steel_s275");
    const revisedBeam = revised.beam as Record<string, number>;
    expect(revisedBeam.yield_strength_Pa).toBe(275e6);
    expect(revisedBeam.youngs_modulus_Pa).toBe(200e9);
    expect(revisedBeam.length_m).toBe(2);
    expect(revisedBeam.width_m).toBe(0.05);
    expect(revisedBeam.height_m).toBe(0.1);
    expect(revisedBeam.load_N_per_m).toBe(23_200);

    const text = describeRedesign(report);
    expect(text).toContain("material steel_a36 → steel_s275");
    expect(text).toContain("KEPT");
  }, 30_000);

  it("resolves a material alias and numeric-only steel beam properties to steel_a36 -> steel_s275", async () => {
    const aliasInputs = {
      material: "mild steel",
      beam: {
        length_m: 2,
        width_m: 0.05,
        height_m: 0.1,
        load_N_per_m: 23_200,
        youngs_modulus_Pa: 200e9,
        yield_strength_Pa: 250e6,
      },
    };
    const aliasBaseline = await runVariations({
      candidate: engineeringCandidate,
      inputs: aliasInputs,
      labs: realVariationLabs,
    });
    const aliasReport = await runRedesign({
      candidate: engineeringCandidate,
      inputs: aliasInputs,
      baseline: aliasBaseline,
      labs: realVariationLabs,
    });
    expect(aliasReport.kept?.lever).toBe("stronger-material");
    expect(aliasReport.kept?.from).toBe("steel_a36");
    expect(aliasReport.kept?.to).toBe("steel_s275");

    const numericInputs = {
      beam: {
        length_m: 2,
        width_m: 0.05,
        height_m: 0.1,
        load_N_per_m: 23_200,
        youngs_modulus_Pa: 200e9,
        yield_strength_Pa: 250e6,
      },
    };
    const numericBaseline = await runVariations({
      candidate: engineeringCandidate,
      inputs: numericInputs,
      labs: realVariationLabs,
    });
    const numericReport = await runRedesign({
      candidate: engineeringCandidate,
      inputs: numericInputs,
      baseline: numericBaseline,
      labs: realVariationLabs,
    });
    expect(numericReport.kept?.lever).toBe("stronger-material");
    expect(numericReport.kept?.from).toBe("steel_a36");
    expect(numericReport.kept?.to).toBe("steel_s275");
  }, 30_000);

  it("refuses a material swap that fixes safety factor while worsening held deflection", async () => {
    /*
     * steel_s355: E = 210 GPa, sigma_y = 355 MPa.
     * At 33,800 N/m over 2 m: sigma = 202.8 MPa -> SF = 355 / 202.8 = 1.7505 ("marginal"),
     * deflection = 8.0476 mm, 1 break (load-150 SF = 1.1670 -> "fails").
     * Next stronger listed material in materials.py is gfrp (E = 40 GPa, sigma_y = 400 MPa):
     *   SF = 400 / 202.8 = 1.9724 ("marginal"), load-150 SF = 1.3149 -> 0 breaks,
     *   BUT deflection jumps to 42.2500 mm (+425.0%), so it must be refused.
     */
    const inputs = {
      material: "steel_s355",
      beam: {
        length_m: 2,
        width_m: 0.05,
        height_m: 0.1,
        load_N_per_m: 33_800,
        youngs_modulus_Pa: 210e9,
        yield_strength_Pa: 355e6,
      },
    };

    const baseline = await runVariations({
      candidate: engineeringCandidate,
      inputs,
      labs: realVariationLabs,
    });
    expect(baseline.error).toBeUndefined();
    expect(baseline.baseline.safetyFactor as number).toBeCloseTo(1.7505, 3);
    expect(baseline.baseline.deflectionMm as number).toBeCloseTo(8.0476, 3);
    expect(baseline.survived).toContain("maximum deflection");

    const report = await runRedesign({
      candidate: engineeringCandidate,
      inputs,
      baseline,
      labs: realVariationLabs,
    });

    expect(report.attempted).toBe(true);
    expect(report.kept).toBeUndefined();

    const materialAttempt = report.attempts.find((a) => a.lever === "stronger-material")!;
    expect(materialAttempt).toBeDefined();
    expect(materialAttempt.variable).toBe("material");
    expect(materialAttempt.from).toBe("steel_s355");
    expect(materialAttempt.to).toBe("gfrp");
    expect(materialAttempt.breaksBefore).toBe(1);
    expect(materialAttempt.breaksAfter).toBe(0);
    expect(materialAttempt.fixed).toEqual(["safety factor"]);
    expect(materialAttempt.regressed).toEqual(["maximum deflection"]);
    expect(materialAttempt.verdict).toBe("rejected");
    expect(materialAttempt.note).toContain("maximum deflection");
    expect(materialAttempt.note).toContain("worsened");
    expect(materialAttempt.report!.baseline.deflectionMm as number).toBeCloseTo(42.25, 2);
  }, 30_000);

  it("reports by name when no stronger material is listed in the materials table", async () => {
    /*
     * inconel_718 (E = 205 GPa, sigma_y = 1034 MPa) is the strongest material
     * in tools/lab-runner/materials.py. At 95,000 N/m: SF = 1.8140 ("marginal"),
     * 1 break at load-150 (SF = 1.2094 -> "fails"). All geometric levers fail,
     * and stronger-material must report not-run naming inconel_718.
     */
    const inputs = {
      material: "inconel_718",
      beam: {
        length_m: 2,
        width_m: 0.05,
        height_m: 0.1,
        load_N_per_m: 95_000,
        youngs_modulus_Pa: 205e9,
        yield_strength_Pa: 1034e6,
      },
    };

    const baseline = await runVariations({
      candidate: engineeringCandidate,
      inputs,
      labs: realVariationLabs,
    });
    expect(baseline.error).toBeUndefined();
    expect(baseline.baseline.safetyFactor as number).toBeCloseTo(1.814, 3);
    expect(baseline.broke.map((b) => b.label)).toEqual(["safety factor"]);

    const report = await runRedesign({
      candidate: engineeringCandidate,
      inputs,
      baseline,
      labs: realVariationLabs,
    });

    expect(report.attempted).toBe(true);
    expect(report.kept).toBeUndefined();

    const materialAttempt = report.attempts.find((a) => a.lever === "stronger-material")!;
    expect(materialAttempt).toBeDefined();
    expect(materialAttempt.verdict).toBe("not-run");
    expect(materialAttempt.variable).toBe("material");
    expect(materialAttempt.from).toBe("inconel_718");
    expect(materialAttempt.to).toBe("—");
    expect(materialAttempt.note).toContain("inconel_718");
    expect(materialAttempt.note).toContain("No stronger material");

    const text = describeRedesign(report);
    expect(text).toContain("inconel_718");
    expect(text).toContain("not run");
  }, 30_000);
});
