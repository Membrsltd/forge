/**
 * The lab layer with the labs stubbed: variation sweeps, margin search, the
 * stress mix (Monte Carlo over combined axes), and the parts of lab-runner
 * that run in Node rather than in Python (finding the runner and reading the
 * receptor table from disk). Python itself is never started.
 */
import { findLabRunner, listTargets } from "../labs/lab-runner.js";
import { runVariations } from "../labs/variation.js";
import { runMargin } from "../labs/margin.js";
import { runStressMix } from "../labs/stress-mix.js";
import { createSuite } from "./harness.js";
import { guardOffline, variationLabs } from "./fixtures.js";

guardOffline();
const suite = createSuite("labs");
afterAll(() => suite.flush());

const BEAM = { length_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 17_000, youngs_modulus_Pa: 200e9, yield_strength_Pa: 250e6 };
const COLUMN = { length_m: 3, width_m: 0.06, height_m: 0.06, youngs_modulus_Pa: 200e9, axial_load_kN: 80 };
const CONDUCTION = { thermal_conductivity_W_per_mK: 45, area_m2: 0.2, thickness_m: 0.01, delta_T_K: 20 };
const ENGINEERING = { beam: BEAM, column: COLUMN, conduction: CONDUCTION, material: "S275 steel" };
const ECONOMICS = { unitEconomics: { arpuPerMonth: 18, grossMarginPct: 72, churnPerMonth: 0.06, cac: 45 } };
const ALTERNATIVES = ["6061-T6 aluminium", "Ti-6Al-4V", "CFRP", "ABS plastic", "oak"];

const engineering = { id: "r1c1", title: "Shelf bracket", domain: "engineering" as const };
const business = { id: "business-r1c1", title: "Fitting service", domain: "business" as const };

describe("lab-runner (Node side)", () => {
  it("findLabRunner + listTargets", async () => {
    await suite.bench("lab-runner/findLabRunner+listTargets", () => ({ runner: findLabRunner(), targets: listTargets() }), {
      runs: 51,
      meta: { reads: "tools/lab-runner/receptors/*/site.json" },
      check: ({ runner, targets }) => {
        expect(runner).not.toBeNull();
        expect(targets.length).toBeGreaterThan(0);
      },
    });
  });
});

describe("variation", () => {
  it("engineering: beam + column + conduction + 5 material alternatives", async () => {
    await suite.bench(
      "variation/runVariations-engineering",
      () => runVariations({ candidate: engineering, inputs: ENGINEERING, labs: variationLabs(), materialAlternatives: ALTERNATIVES }),
      { runs: 51, meta: { subsystems: ["beam", "column", "conduction"], materialAlternatives: ALTERNATIVES.length }, check: (report) => expect(report.outcomes.length).toBeGreaterThan(5) }
    );
  });

  it("business: unit economics", async () => {
    await suite.bench("variation/runVariations-business", () => runVariations({ candidate: business, inputs: ECONOMICS, labs: variationLabs() }), {
      runs: 51,
      check: (report) => expect(report.outcomes.length).toBeGreaterThan(0),
    });
  });
});

describe("margin", () => {
  it("engineering: every axis to its flip", async () => {
    await suite.bench("margin/runMargin-engineering", () => runMargin({ candidate: engineering, inputs: ENGINEERING, labs: variationLabs(), budgetMs: Infinity }), {
      meta: { subsystems: ["beam", "column", "conduction"] },
      check: (report) => {
        expect(report.stoppedBecause).toBe("complete");
        expect(report.margins.length).toBeGreaterThan(0);
      },
    });
  });
});

describe("stress mix", () => {
  for (const trials of [24, 200]) {
    it(`engineering, ${trials} trials per subsystem`, async () => {
      await suite.bench(
        `stress-mix/runStressMix-engineering-${trials}-trials`,
        () => runStressMix({ candidate: engineering, inputs: ENGINEERING, labs: variationLabs(), trials, budgetMs: Infinity }),
        {
          meta: { trials, subsystems: ["beam", "column", "conduction"], includesMarginSweep: true },
          check: (report) => {
            expect(report.subsystems.length).toBeGreaterThan(0);
            expect(report.subsystems.some((entry) => entry.sample)).toBe(true);
          },
        }
      );
    });
  }

  it("business, 24 trials", async () => {
    await suite.bench("stress-mix/runStressMix-business-24-trials", () => runStressMix({ candidate: business, inputs: ECONOMICS, labs: variationLabs(), budgetMs: Infinity }), {
      check: (report) => expect(report.subsystems.length).toBeGreaterThan(0),
    });
  });
});
