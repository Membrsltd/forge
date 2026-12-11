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
      requirements: [{ output: "total", op: "<", target: "20" }],
    });
    // Malformed inputs are dropped: a name with a space cannot be referenced,
    // and "min" collides with a built-in function. A formula that did reference
    // one throws, so nothing silently evaluates to nothing.
    expect(model.inputs).toEqual([{ name: "cost", label: "cost", unit: undefined, low: 7, likely: 9, high: 12, basis: undefined }]);
    expect(model.requirements).toHaveLength(1);
    expect(model.requirements[0].op).toBe("<=");
  });

  it("refuses to drop a target that points at nothing", () => {
    // This used to be tidied away with the malformed inputs, which is a
    // different thing: a target is something the person asked the idea to do,
    // and quietly removing one leaves fewer hurdles, so the joint pass rate
    // rises and the report flatters the idea. A visible failure sends the model
    // back to fix its own reference; a false pass reaches the user.
    expect(() =>
      normaliseModel({
        inputs: [{ name: "cost", low: 7, likely: 9, high: 12 }],
        outputs: [{ name: "total", formula: "cost * 1.2" }],
        requirements: [
          { output: "total", op: "<=", target: 20 },
          { output: "missing", op: ">=", target: 1 },
        ],
      })
    ).toThrow(/never produces/);
  });

  it("refuses a target with no number to compare against", () => {
    expect(() =>
      normaliseModel({
        inputs: [{ name: "cost", low: 7, likely: 9, high: 12 }],
        outputs: [{ name: "total", formula: "cost * 1.2" }],
        requirements: [{ label: "cheap enough", output: "total", op: "<=", target: "soon" }],
      })
    ).toThrow(/no usable number/);
  });

  it("will not quietly shrink an oversized model", () => {
    // Trimming to fit changes the answer without saying so. The ceilings are
    // far above any real model — the largest measured had 10 inputs — so this
    // fires on a runaway reply, not on honest work.
    const many = (count: number) =>
      Array.from({ length: count }, (_unused, at) => ({ name: `v${at}`, low: 1, likely: 2, high: 3 }));
    expect(() =>
      normaliseModel({
        inputs: many(41),
        outputs: [{ name: "total", formula: "v0 * 2" }],
        requirements: [{ output: "total", op: "<=", target: 10 }],
      })
    ).toThrow(/over the limit of 40|Nothing was trimmed/);
    // And a model of ordinary size is untouched.
    const ok = normaliseModel({
      inputs: many(14),
      outputs: [{ name: "total", formula: "v0 * 2" }],
      requirements: [{ output: "total", op: "<=", target: 10 }],
    });
    expect(ok.inputs).toHaveLength(14);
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

/**
 * A real run reported "most sensitive to X" for a target where a second input
 * was within 0.01 of X, which reads as one decisive cause when there were two.
 * Separately, the same idea run twice attributed its failure to two different
 * causes, because the AI writes a fresh model each time and the variable sets
 * differed. The sampling is tight; the model is what moves. These lock the part
 * Forge controls: that a near-tie is reported as a near-tie.
 */
describe("sensitivity attribution", () => {
  // Two inputs of equal spread feed the output with equal weight, so neither
  // can honestly be called the single driver.
  const tied = {
    title: "Two equal causes",
    inputs: [
      { name: "a", label: "First cause", low: 0, likely: 50, high: 100 },
      { name: "b", label: "Second cause", low: 0, likely: 50, high: 100 },
    ],
    outputs: [{ name: "total", label: "Sum", formula: "a + b" }],
    requirements: [{ label: "Under 150", output: "total", op: "<=", target: 150 }],
  };

  it("ranks every meaningful driver, not only the leader", () => {
    const result = runSimulation(normaliseModel(tied), { trials: 4000, seed: 7 });
    const drivers = result.requirements[0].drivers;
    expect(drivers).toBeDefined();
    expect(drivers!.length).toBe(2);
    expect(drivers!.map((d) => d.label).sort()).toEqual(["First cause", "Second cause"]);
  });

  it("orders drivers strongest first", () => {
    const result = runSimulation(normaliseModel(tied), { trials: 4000, seed: 11 });
    const drivers = result.requirements[0].drivers!;
    for (let at = 1; at < drivers.length; at += 1) {
      expect(drivers[at - 1].influence).toBeGreaterThanOrEqual(drivers[at].influence);
    }
  });

  it("exposes a genuine tie as a tie rather than a winner", () => {
    const result = runSimulation(normaliseModel(tied), { trials: 8000, seed: 3 });
    const drivers = result.requirements[0].drivers!;
    // Equal contributions must not separate by much. The UI treats a gap under
    // 0.1 as joint causes, so this is the case that must stay inside it.
    expect(Math.abs(drivers[0].influence - drivers[1].influence)).toBeLessThan(0.1);
  });

  it("still names a dominant driver when one genuinely dominates", () => {
    const lopsided = {
      title: "One real cause",
      inputs: [
        { name: "big", label: "Dominant cause", low: 0, likely: 500, high: 1000 },
        { name: "small", label: "Minor cause", low: 0, likely: 1, high: 2 },
      ],
      outputs: [{ name: "total", label: "Sum", formula: "big + small" }],
      requirements: [{ label: "Under 900", output: "total", op: "<=", target: 900 }],
    };
    const result = runSimulation(normaliseModel(lopsided), { trials: 4000, seed: 5 });
    const drivers = result.requirements[0].drivers!;
    expect(drivers[0].label).toBe("Dominant cause");
    // Wide enough that the UI will not call it a joint cause.
    expect(drivers[0].influence - (drivers[1]?.influence ?? 0)).toBeGreaterThan(0.1);
  });

  it("keeps mainDriver agreeing with the top of the ranking", () => {
    // mainDriver is still read by existing callers, so the two must not drift.
    const result = runSimulation(normaliseModel(battery), { trials: 4000, seed: 9 });
    for (const requirement of result.requirements) {
      if (!requirement.drivers?.length) continue;
      expect(requirement.mainDriver?.label).toBe(requirement.drivers[0].label);
      expect(requirement.mainDriver?.influence).toBe(requirement.drivers[0].influence);
    }
  });

  it("leaves out inputs with no real influence", () => {
    const withNoise = {
      title: "One cause and one irrelevance",
      inputs: [
        { name: "real", label: "Real cause", low: 0, likely: 50, high: 100 },
        { name: "unused", label: "Unconnected input", low: 0, likely: 50, high: 100 },
      ],
      outputs: [{ name: "total", label: "Output", formula: "real * 2" }],
      requirements: [{ label: "Under 150", output: "total", op: "<=", target: 150 }],
    };
    const result = runSimulation(normaliseModel(withNoise), { trials: 6000, seed: 13 });
    const labels = result.requirements[0].drivers!.map((d) => d.label);
    // An input the formula never reads should not be offered as a cause.
    expect(labels).toContain("Real cause");
    expect(labels).not.toContain("Unconnected input");
  });
});
