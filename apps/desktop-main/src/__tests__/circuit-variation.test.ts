import { runVariations, type VariationLabs } from "../labs/variation.js";
import { leverKeysFor, runRedesign } from "../labs/redesign.js";
import type { CircuitComponent, CircuitResult } from "../labs/lab-runner.js";

/*
 * A resistive divider, solved for real rather than stubbed.
 *
 * The fake runs the same arithmetic the Python solver runs for a two-resistor
 * divider -- Vout = V*R2/(R1+R2), I = V/(R1+R2), P = I^2*R -- so the figures
 * these tests assert are the figures Ohm's law gives, not numbers chosen to
 * make the test pass. Every expected value below was computed independently
 * before it was written here.
 *
 * The real solver is a general nodal solver and this is not; it stands in only
 * for this one topology, which is the topology the fixture uses.
 */
const solveDivider = (netlist: CircuitComponent[]): CircuitResult => {
  const source = netlist.find((part) => part.kind === "V");
  const resistors = netlist.filter((part) => part.kind === "R");
  if (!source || resistors.length !== 2) throw new Error("this fake only solves a two-resistor divider");

  const isGround = (node: string) => node === "0" || node.toLowerCase() === "gnd";
  const shunt = resistors.find((part) => part.nodes.some(isGround));
  const series = resistors.find((part) => !part.nodes.some(isGround));
  if (!shunt || !series) throw new Error("this fake expects one series and one shunt resistor");

  const total = series.value + shunt.value;
  const current = source.value / total;
  const outputNode = shunt.nodes.find((node) => !isGround(node)) ?? "OUT";
  const supplyNode = source.nodes.find((node) => !isGround(node)) ?? "IN";

  const elements = [series, shunt].map((part) => ({
    name: part.name,
    kind: "R",
    nodes: part.nodes,
    vDrop: current * part.value,
    current,
    power: current * current * part.value,
  }));

  return {
    nodeVoltages: { "0": 0, [supplyNode]: source.value, [outputNode]: current * shunt.value },
    elements,
    totalResistorPowerW: elements.reduce((sum, element) => sum + element.power, 0),
    size: netlist.length,
  };
};

const labs = (): VariationLabs => ({
  runCircuit: async (netlist) => solveDivider(netlist as CircuitComponent[]),
  runBeamBending: async () => {
    throw new Error("a circuit candidate must not reach the beam lab");
  },
  runColumnBuckling: async () => {
    throw new Error("a circuit candidate must not reach the buckling lab");
  },
  runHeatConduction: async () => {
    throw new Error("a circuit candidate must not reach the heat lab");
  },
  runMaterialLookup: async () => {
    throw new Error("a circuit candidate must not reach the material table");
  },
  runDock: async () => {
    throw new Error("a circuit candidate must not reach the docking lab");
  },
  runUnitEconomics: async () => {
    throw new Error("a circuit candidate must not reach the economics lab");
  },
});

/*
 * 12 V across a 100 ohm series resistor and a 1 k shunt resistor.
 *
 * Nominal: Vout = 12*1000/1100 = 10.909091 V, I = 10.909091 mA,
 * hottest resistor (the shunt) = I^2*1000 = 0.119008 W.
 */
const NETLIST: CircuitComponent[] = [
  { kind: "V", name: "V1", nodes: ["IN", "0"], value: 12 },
  { kind: "R", name: "R1", nodes: ["IN", "OUT"], value: 100 },
  { kind: "R", name: "R2", nodes: ["OUT", "0"], value: 1000 },
];

/*
 * The pass/fail lines are the design's own, and they are what makes a break
 * possible: the window is wide enough that the supply swing never pushes the
 * output out of it, so the only figure that can fail here is the dissipation.
 *
 * At a 10% high supply the shunt resistor takes 0.144 W against a 0.130 W
 * rating. Nothing else does: tolerance conditions scale both resistors
 * together, which leaves a divider's ratio untouched.
 */
const REQUIREMENTS = { outputVoltsMin: 9.5, outputVoltsMax: 12.5, resistorPowerRatingW: 0.13 };

const CANDIDATE = { id: "divider", title: "12 V sensor divider", domain: "circuit" as const };

const inputsWith = (netlist: CircuitComponent[]) => ({ netlist, circuitRequirements: REQUIREMENTS });

describe("a circuit that breaks under a varied condition", () => {
  it("measures the nominal design and finds nothing wrong with it", async () => {
    const report = await runVariations({ candidate: CANDIDATE, inputs: inputsWith(NETLIST), labs: labs() });

    expect(report.baseline).toMatchObject({ outputNode: "OUT", worstResistorName: "R2" });
    expect(report.baseline?.outputVolts as number).toBeCloseTo(10.909091, 6);
    expect(report.baseline?.worstResistorPowerW as number).toBeCloseTo(0.119008, 6);

    /*
     * The nominal design passes both of its own lines, which is what stops the
     * break below from being tautological: a design already over its rating
     * would "fail" every condition for no reason the condition caused.
     */
    expect(report.baseline?.worstResistorPowerW as number).toBeLessThan(REQUIREMENTS.resistorPowerRatingW);
    expect(report.baseline?.outputVolts as number).toBeGreaterThan(REQUIREMENTS.outputVoltsMin);
    expect(report.baseline?.outputVolts as number).toBeLessThan(REQUIREMENTS.outputVoltsMax);
  });

  it("fails the design's own power rating when the supply runs 10% high", async () => {
    const report = await runVariations({ candidate: CANDIDATE, inputs: inputsWith(NETLIST), labs: labs() });

    const high = report.outcomes.find((outcome) => outcome.condition.key === "supply-high");
    expect(high?.verdict).toBe("breaks");

    const power = high?.deltas.find((delta) => delta.key === "worstResistorPowerW");
    expect(power?.broke).toBe(true);
    expect(power?.varied as number).toBeCloseTo(0.144, 6);

    // The same condition leaves the output inside the stated window.
    const volts = high?.deltas.find((delta) => delta.key === "outputVolts");
    expect(volts?.broke).toBe(false);
    expect(volts?.varied as number).toBeCloseTo(12, 6);
  });

  it("holds under every other condition, because a divider's ratio is tolerance-proof", async () => {
    const report = await runVariations({ candidate: CANDIDATE, inputs: inputsWith(NETLIST), labs: labs() });

    const others = report.outcomes.filter((outcome) => outcome.condition.key !== "supply-high");
    expect(others.length).toBeGreaterThan(0);
    // Nothing else crosses a line. The supply-low case still counts as
    // "degrades" rather than "holds", because a 10% supply swing moves the
    // output by 10% by definition; that is movement, not failure.
    expect(others.every((outcome) => outcome.verdict !== "breaks")).toBe(true);
    expect(others.flatMap((outcome) => outcome.deltas).every((delta) => delta.broke !== true)).toBe(true);

    for (const outcome of others.filter((entry) => entry.condition.kind === "tolerance")) {
      const volts = outcome.deltas.find((delta) => delta.key === "outputVolts");
      expect(volts?.varied as number).toBeCloseTo(10.909091, 6);
    }
  });

  it("quotes the design's own numbers as the standard, not an invented one", async () => {
    const report = await runVariations({ candidate: CANDIDATE, inputs: inputsWith(NETLIST), labs: labs() });

    const high = report.outcomes.find((outcome) => outcome.condition.key === "supply-high");
    const power = high?.deltas.find((delta) => delta.key === "worstResistorPowerW");
    expect(power?.standard).toBe("the design rates its resistors at 0.13 W");
  });
});

describe("a circuit with no stated requirements", () => {
  it("still refuses to call anything broken, because there is no line to cross", async () => {
    const report = await runVariations({
      candidate: CANDIDATE,
      inputs: { netlist: NETLIST },
      labs: labs(),
    });

    expect(report.outcomes.length).toBeGreaterThan(0);
    expect(report.outcomes.every((outcome) => outcome.verdict !== "breaks")).toBe(true);
    for (const outcome of report.outcomes) {
      expect(outcome.deltas.every((delta) => delta.broke === null)).toBe(true);
    }

    const high = report.outcomes.find((outcome) => outcome.condition.key === "supply-high");
    const power = high?.deltas.find((delta) => delta.key === "worstResistorPowerW");
    expect(power?.standard).toBe(
      "no pass/fail line: the design does not state what its resistors are rated for"
    );
  });
});

describe("a circuit redesign that fixes the break", () => {
  it("offers levers for the circuit domain", () => {
    expect(leverKeysFor("circuit")).toEqual([
      "raise-shunt-resistor",
      "lower-shunt-resistor",
      "raise-series-resistor",
    ]);
  });

  it("keeps a 20% larger shunt resistor, which clears the only break", async () => {
    const baseline = await runVariations({ candidate: CANDIDATE, inputs: inputsWith(NETLIST), labs: labs() });
    expect(baseline.outcomes.filter((outcome) => outcome.verdict === "breaks")).toHaveLength(1);

    const report = await runRedesign({
      candidate: CANDIDATE,
      inputs: inputsWith(NETLIST),
      baseline,
      labs: labs(),
    });

    expect(report.kept).toBeDefined();
    expect(report.kept?.lever).toBe("raise-shunt-resistor");
    // 1000 ohm -> 1200 ohm, one component, nothing else touched.
    expect(report.kept?.variable).toBe("netlist.shunt");
    expect(report.kept?.from).toBe(1000);
    expect(report.kept?.to).toBe(1200);
    expect(report.kept?.breaksBefore).toBe(1);
    expect(report.kept?.breaksAfter).toBe(0);
    expect(report.kept?.fixed).toContain("power in the hottest resistor");
    expect(report.kept?.regressed).toEqual([]);
  });

  it("the kept design really does survive the condition that broke it", async () => {
    const fixed = NETLIST.map((part) => (part.name === "R2" ? { ...part, value: 1200 } : part));
    const report = await runVariations({ candidate: CANDIDATE, inputs: inputsWith(fixed), labs: labs() });

    const high = report.outcomes.find((outcome) => outcome.condition.key === "supply-high");
    expect(high?.verdict).toBe("degrades"); // moved 10%, but no longer over the rating
    // 13.2 V across 100 + 1200: I = 10.153846 mA, shunt power = 0.123721 W, under the 0.13 W rating.
    const power = high?.deltas.find((delta) => delta.key === "worstResistorPowerW");
    expect(power?.varied as number).toBeCloseTo(0.123721, 6);
    expect(power?.broke).toBe(false);

    expect(report.outcomes.every((outcome) => outcome.verdict !== "breaks")).toBe(true);
    expect(report.outcomes.flatMap((outcome) => outcome.deltas).every((delta) => delta.broke !== true)).toBe(
      true
    );
  });

  it("does not change any component the lever did not name", async () => {
    const baseline = await runVariations({ candidate: CANDIDATE, inputs: inputsWith(NETLIST), labs: labs() });
    const report = await runRedesign({
      candidate: CANDIDATE,
      inputs: inputsWith(NETLIST),
      baseline,
      labs: labs(),
    });

    const revised = report.revisedInputs?.netlist as CircuitComponent[];
    expect(revised.find((part) => part.name === "V1")?.value).toBe(12);
    expect(revised.find((part) => part.name === "R1")?.value).toBe(100);
    expect(revised.find((part) => part.name === "R2")?.value).toBe(1200);
  });
});
