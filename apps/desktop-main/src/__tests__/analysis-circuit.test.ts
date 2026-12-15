import { exploreCandidates } from "../analysis-agents.js";
import type { ExplorerLabs } from "../labs/explorer.js";
import type { VariationLabs } from "../labs/variation.js";
import type { CircuitComponent, CircuitResult } from "../labs/lab-runner.js";
import type { LabResults, ParsedIdeaInput } from "../db.js";

/**
 * A circuit candidate through the real analysis path.
 *
 * circuit-variation.test.ts proves the engine can break a circuit and fix it,
 * but it calls runVariations and runRedesign directly. Nothing there shows the
 * requirement reaching the engine from a proposal, or the verdict and the kept
 * lever reaching the stored project record. These tests drive
 * `exploreCandidates` -- the function the pipeline's real-world stage calls --
 * and assert on `outcome.labResults`, which is what is persisted.
 *
 * Offline throughout: no key, no network, no Python.
 */

const idea: ParsedIdeaInput = {
  title: "A sensor supply divider",
  summary: "A divider that feeds a 10.9 V reference to a sensor head from a 12 V rail.",
  constraints: ["must run from the existing 12 V rail"],
  assumptions: [],
  targetUsers: [],
  environment: [],
  risks: [],
};

/*
 * The same divider the direct tests use, solved by Ohm's law rather than
 * stubbed: Vout = V*R2/(R1+R2), I = V/(R1+R2), P = I^2*R.
 */
const solveDivider = (netlist: CircuitComponent[]): CircuitResult => {
  const source = netlist.find((part) => part.kind === "V");
  const resistors = netlist.filter((part) => part.kind === "R");
  if (!source || resistors.length !== 2) throw new Error("this fake only solves a two-resistor divider");

  const isGround = (node: string) => node === "0" || node.toLowerCase() === "gnd";
  const shunt = resistors.find((part) => part.nodes.some(isGround));
  const series = resistors.find((part) => !part.nodes.some(isGround));
  if (!shunt || !series) throw new Error("this fake expects one series and one shunt resistor");

  const current = source.value / (series.value + shunt.value);
  const elements = [series, shunt].map((part) => ({
    name: part.name,
    kind: "R",
    nodes: part.nodes,
    vDrop: current * part.value,
    current,
    power: current * current * part.value,
  }));

  return {
    nodeVoltages: { "0": 0, IN: source.value, OUT: current * shunt.value },
    elements,
    totalResistorPowerW: elements.reduce((sum, element) => sum + element.power, 0),
    size: netlist.length,
  };
};

const NETLIST: CircuitComponent[] = [
  { kind: "V", name: "V1", nodes: ["IN", "0"], value: 12 },
  { kind: "R", name: "R1", nodes: ["IN", "OUT"], value: 100 },
  { kind: "R", name: "R2", nodes: ["OUT", "0"], value: 1000 },
];

/*
 * The requirement is stated the way the explorer's own schema states it, so
 * these tests prove the path a real proposal takes. A 15% band around
 * 10.909091 V is 9.272727 .. 12.545455 V, which the supply swing never leaves;
 * the 0.13 W rating is what the hottest resistor exceeds at a 10% high supply.
 */
const PROPOSAL = {
  title: "100R / 1k divider",
  rationale: "Cheapest way to drop the rail to the sensor's reference.",
  netlist: NETLIST,
  vout_node: "OUT",
  target_voltage: 10.909091,
  output_tolerance_pct: 15,
  resistor_power_rating_W: 0.13,
};

const unavailable = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

const explorerLabs = (): ExplorerLabs =>
  ({
    listTargets: () => [],
    probeLabs: async () => ({
      python: "/fake/python3",
      canCheminfo: false,
      canDock: false,
      canCircuit: true,
      canPhysics: true,
      canMath: true,
      canStats: true,
      canBusiness: true,
      canEngineering: false,
      canAlphaFold: false,
      canNgspice: false,
      canBoltz2: false,
      canRfdiffusion: false,
    }),
    runCircuit: async (netlist: CircuitComponent[]) => solveDivider(netlist),
    runCircuitDynamic: unavailable("the dynamic circuit solver"),
    runBeamBending: unavailable("the beam lab"),
    runColumnBuckling: unavailable("the column lab"),
    runHeatConduction: unavailable("the heat lab"),
    runMaterialLookup: unavailable("the materials table"),
    runCheminfo: unavailable("RDKit"),
    runDock: unavailable("Vina"),
    runAlphaFoldDock: unavailable("AlphaFold docking"),
    runPhysicsCheck: unavailable("the units check"),
    runMarketSize: unavailable("the market model"),
    runUnitEconomics: unavailable("the unit economics model"),
    runMathSolve: unavailable("SymPy"),
    runMathConjecture: unavailable("the conjecture checker"),
    runMathDiscover: unavailable("the relation search"),
    runBoltz2: unavailable("Boltz-2"),
    runUniprotSequence: unavailable("the UniProt lookup"),
    fetchChemblBioactivity: async () => null,
    fetchClinicalTrials: async () => null,
    fetchOpenFda: async () => null,
    fetchSecEdgar: async () => null,
  }) as unknown as ExplorerLabs;

const variationLabs = (): VariationLabs =>
  ({
    runCircuit: async (netlist: CircuitComponent[]) => solveDivider(netlist),
    runBeamBending: unavailable("the beam lab"),
    runColumnBuckling: unavailable("the column lab"),
    runHeatConduction: unavailable("the heat lab"),
    runMaterialLookup: unavailable("the materials table"),
    runDock: unavailable("Vina"),
    runUnitEconomics: unavailable("the unit economics model"),
  }) as unknown as VariationLabs;

const scriptedClient = () => ({
  chat: async (messages: any) => {
    const prompt = String(messages[messages.length - 1]?.content ?? "");
    if (prompt.includes("Two approaches scored highest")) return JSON.stringify({ candidates: [] });
    if (prompt.includes("ordered route")) {
      return JSON.stringify({
        steps: [{ action: "Fit the divider.", success: "Output within band.", grounding: ["vout"], assumptions: [] }],
      });
    }
    if (prompt.includes("REFINED variants")) return JSON.stringify({ candidates: [] });
    return JSON.stringify({ candidates: [PROPOSAL] });
  },
});

const freshOutcome = (): { message: string; labResults: LabResults } => ({
  message: "Real-world checks ran.",
  labResults: {
    domain: "circuit",
    ran: {
      bioactivity: false, trials: false, targets: false, cheminfo: false, docking: false,
      circuit: true, physics: false, fda: false, protein: false, papers: false,
      market: false, unitEconomics: false, secEdgar: false, github: false,
      worldBank: false, math: false, engineering: false, europePmc: false,
      explorer: false, materials: false,
    },
    compounds: [],
  } as unknown as LabResults,
});

const explore = async () => {
  const outcome = freshOutcome();
  await exploreCandidates(outcome, {
    parsedIdea: idea,
    client: scriptedClient(),
    depth: "fast",
    labs: explorerLabs(),
    variationLabs: variationLabs(),
  } as Parameters<typeof exploreCandidates>[1]);
  return outcome;
};

describe("a circuit candidate through the analysis path", () => {
  it("records the varied-conditions run on the stored project record", async () => {
    const outcome = await explore();

    const variation = outcome.labResults.explorer?.variation;
    expect(variation).toBeDefined();
    expect(variation?.outcomes.length).toBeGreaterThan(0);
    expect(variation?.baseline?.outputNode).toBe("OUT");
  });

  it("carries the proposal's own pass/fail line into the record", async () => {
    const outcome = await explore();
    const variation = outcome.labResults.explorer?.variation;

    const high = variation?.outcomes.find((entry) => entry.condition.key === "supply-high");
    const power = high?.deltas.find((delta) => delta.key === "worstResistorPowerW");

    // Derived from target_voltage/output_tolerance_pct/resistor_power_rating_W
    // in the proposal, not from any default in the engine.
    expect(power?.standard).toBe("the design rates its resistors at 0.13 W");
    const volts = high?.deltas.find((delta) => delta.key === "outputVolts");
    expect(volts?.standard).toBe("the design requires OUT between 9.27272735 V and 12.54545465 V");
  });

  it("records that the supply swing broke the design, naming the figure", async () => {
    const outcome = await explore();
    const variation = outcome.labResults.explorer?.variation;

    const high = variation?.outcomes.find((entry) => entry.condition.key === "supply-high");
    expect(high?.verdict).toBe("breaks");
    expect(high?.deltas.find((delta) => delta.key === "worstResistorPowerW")?.broke).toBe(true);

    expect(variation?.broke.map((entry) => entry.label)).toContain("power in the hottest resistor");
  });

  it("records the redesign lever that fixed it, with its before and after", async () => {
    const outcome = await explore();

    const redesign = outcome.labResults.explorer?.redesign;
    expect(redesign).toBeDefined();
    expect(redesign?.kept?.lever).toBe("raise-shunt-resistor");
    expect(redesign?.kept?.variable).toBe("netlist.shunt");
    expect(redesign?.kept?.from).toBe(1000);
    expect(redesign?.kept?.to).toBe(1200);
    expect(redesign?.kept?.breaksBefore).toBe(1);
    expect(redesign?.kept?.breaksAfter).toBe(0);
    expect(redesign?.kept?.regressed).toEqual([]);
  });

  it("does not fall through to the multi-step path, because one change was enough", async () => {
    const outcome = await explore();

    expect(outcome.labResults.explorer?.redesign?.kept).toBeDefined();
    expect(outcome.labResults.explorer?.redesignPath).toBeUndefined();
  });

  it("takes an explicit circuitRequirements block through to a line and a lever", async () => {
    /*
     * The other tests here state the requirement in the explorer's loose
     * proposal fields. A proposal may instead carry the block the engine reads
     * directly, and that route has to reach the stored record too -- both the
     * pass/fail line and the redesign result, in one pass through
     * exploreCandidates.
     */
    const outcome = freshOutcome();
    const withBlock = {
      title: PROPOSAL.title,
      rationale: PROPOSAL.rationale,
      netlist: NETLIST,
      vout_node: "OUT",
      circuitRequirements: { outputVoltsMin: 9.5, outputVoltsMax: 12.5, resistorPowerRatingW: 0.13 },
    };

    await exploreCandidates(outcome, {
      parsedIdea: idea,
      client: {
        chat: async (messages: any) => {
          const prompt = String(messages[messages.length - 1]?.content ?? "");
          if (prompt.includes("Two approaches scored highest")) return JSON.stringify({ candidates: [] });
          if (prompt.includes("ordered route")) return JSON.stringify({ steps: [] });
          if (prompt.includes("REFINED variants")) return JSON.stringify({ candidates: [] });
          return JSON.stringify({ candidates: [withBlock] });
        },
      },
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: variationLabs(),
    } as Parameters<typeof exploreCandidates>[1]);

    // A pass/fail line, quoting the block's own numbers.
    const high = outcome.labResults.explorer?.variation?.outcomes.find(
      (entry) => entry.condition.key === "supply-high"
    );
    expect(high?.deltas.find((delta) => delta.key === "outputVolts")?.standard).toBe(
      "the design requires OUT between 9.5 V and 12.5 V"
    );
    expect(high?.deltas.find((delta) => delta.key === "worstResistorPowerW")?.standard).toBe(
      "the design rates its resistors at 0.13 W"
    );
    expect(high?.verdict).toBe("breaks");

    // And a redesign lever result, on the same stored record.
    expect(outcome.labResults.explorer?.redesign?.kept).toMatchObject({
      lever: "raise-shunt-resistor",
      variable: "netlist.shunt",
      from: 1000,
      to: 1200,
      breaksBefore: 1,
      breaksAfter: 0,
      regressed: [],
    });
  });

  it("strips the raw re-measurements from what is stored", async () => {
    const outcome = await explore();

    const attempts = outcome.labResults.explorer?.redesign?.attempts ?? [];
    expect(attempts.length).toBeGreaterThan(0);
    // Each attempt holds a full variation report in memory; persisting it would
    // store the same measurements twice.
    for (const attempt of attempts) {
      expect((attempt as Record<string, unknown>).report).toBeUndefined();
    }
  });
});

describe("a circuit candidate whose proposal states no requirement", () => {
  it("is still measured, but nothing is called broken and no redesign is run", async () => {
    const outcome = freshOutcome();
    const bare = { ...PROPOSAL };
    delete (bare as Record<string, unknown>).output_tolerance_pct;
    delete (bare as Record<string, unknown>).resistor_power_rating_W;

    await exploreCandidates(outcome, {
      parsedIdea: idea,
      client: {
        chat: async (messages: any) => {
          const prompt = String(messages[messages.length - 1]?.content ?? "");
          if (prompt.includes("Two approaches scored highest")) return JSON.stringify({ candidates: [] });
          if (prompt.includes("ordered route")) return JSON.stringify({ steps: [] });
          if (prompt.includes("REFINED variants")) return JSON.stringify({ candidates: [] });
          return JSON.stringify({ candidates: [bare] });
        },
      },
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: variationLabs(),
    } as Parameters<typeof exploreCandidates>[1]);

    const variation = outcome.labResults.explorer?.variation;
    expect(variation?.outcomes.length).toBeGreaterThan(0);
    expect(variation?.broke).toEqual([]);
    expect(variation?.outcomes.every((entry) => entry.verdict !== "breaks")).toBe(true);

    // Nothing broke, so there was nothing for a redesign to chase.
    expect(outcome.labResults.explorer?.redesign).toBeUndefined();
  });
});
