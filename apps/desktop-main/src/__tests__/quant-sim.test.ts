import { normaliseModel, parseFormula, runSimulation } from "../quant-sim.js";

const battery = {
  title: "Coin cell life",
  inputs: [
    { name: "capacity_mAh", label: "Usable cell capacity", unit: "mAh", low: 120, likely: 180, high: 225, basis: "CR2032 datasheet, derated for cold" },
    { name: "sleep_uA", label: "Sleep current", unit: "µA", low: 2, likely: 4, high: 12 },
    { name: "flash_uA", label: "Average LED current", unit: "µA", low: 1, likely: 5, high: 20 },
  ],
  outputs: [
    { name: "avg_uA", label: "Average current", unit: "µA", formula: "sleep_uA + flash_uA" },
    { name: "life_days", label: "Battery life", unit: "days", formula: "capacity_mAh * 1000 / avg_uA / 24" },
  ],
  requirements: [{ label: "Runs a year on one cell", output: "life_days", op: ">=", target: 365 }],
};

describe("numerical tests", () => {
  it("evaluates arithmetic with the usual precedence and functions", () => {
    const model = normaliseModel({
      inputs: [{ name: "x", low: 2, likely: 2, high: 2 }],
      outputs: [
        { name: "a", formula: "1 + 2 * x ^ 2 ^ 1 - -3" },
        { name: "b", formula: "min(a, 100) / sqrt(16) + clamp(x, 5, 9) + pi * 0" },
        { name: "c", formula: "2 ** 3 + 1.5e2" },
      ],
      requirements: [
        { output: "a", op: ">=", target: 12 },
        { output: "b", op: "<=", target: 8 },
        { output: "c", op: ">=", target: 158 },
      ],
    });
    const result = runSimulation(model, { trials: 100 });
    expect(result.requirements.map((item) => item.median)).toEqual([12, 8, 158]);
    expect(result.allPassRate).toBe(100);
  });

  it("refuses anything that is not arithmetic", () => {
    for (const bad of ["process.exit(1)", "x; y", "require('fs')", "a = 1", "x[0]", "constructor()", "1 +", "`x`"]) {
      expect(() => parseFormula(bad)).toThrow();
    }
    expect(() =>
      normaliseModel({
        inputs: [{ name: "x", low: 1, likely: 2, high: 3 }],
        outputs: [{ name: "y", formula: "x * secret" }],
        requirements: [{ output: "y", op: ">=", target: 1 }],
      })
    ).toThrow(/never defines/);
    expect(() => normaliseModel({ inputs: [], outputs: [], requirements: [] })).toThrow(/at least one/);
  });

  it("gives a repeatable, sensible answer for a real question", () => {
    const first = runSimulation(normaliseModel(battery));
    const second = runSimulation(normaliseModel(battery));
    expect(first).toEqual(second);
    const life = first.requirements[0];
    expect(first.trials).toBe(20000);
    // A year needs about 20 µA or less on a 180 mAh cell: possible, but far from certain.
    expect(life.passRate).toBeGreaterThan(40);
    expect(life.passRate).toBeLessThan(95);
    expect(life.p5).toBeLessThan(life.median);
    expect(life.median).toBeLessThan(life.p95);
    expect(life.mainDriver?.label).toBe("Average LED current");
    expect(first.allPassRate).toBe(life.passRate);
  });

  it("tidies a sloppy model: swapped ranges, bad names, text numbers", () => {
    const model = normaliseModel({
      inputs: [
        { name: "cost", low: "12", likely: 9, high: 7 },
        { name: "bad name", low: 1, likely: 1, high: 1 },
        { name: "min", low: 1, likely: 1, high: 1 },
      ],
      outputs: [{ name: "total", formula: "cost * 1.2" }],
      requirements: [
        { output: "total", op: "<", target: "20" },
        { output: "missing", op: ">=", target: 1 },
      ],
    });
    expect(model.inputs).toEqual([{ name: "cost", label: "cost", unit: undefined, low: 7, likely: 9, high: 12, basis: undefined }]);
    expect(model.requirements).toHaveLength(1);
    expect(model.requirements[0].op).toBe("<=");
  });

  it("counts impossible results as failures instead of crashing", () => {
    const result = runSimulation(
      normaliseModel({
        inputs: [{ name: "x", low: -1, likely: 0, high: 1 }],
        outputs: [{ name: "y", formula: "sqrt(x)" }],
        requirements: [{ output: "y", op: ">=", target: 0 }],
      }),
      { trials: 2000 }
    );
    expect(result.requirements[0].passRate).toBeGreaterThan(30);
    expect(result.requirements[0].passRate).toBeLessThan(70);
  });
});
