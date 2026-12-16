import { runStressMix, describeStressMix } from "../labs/stress-mix.js";
import { runMargin } from "../labs/margin.js";
import type { VariationLabs } from "../labs/variation.js";
import type { LabResults } from "../db.js";
import { exploreCandidates } from "../analysis-agents.js";
import type { ExplorerLabs } from "../labs/explorer.js";
import type { CircuitComponent } from "../labs/lab-runner.js";

/*
 * The labs here do the real arithmetic, as in margin.test.ts: the beam lab
 * solves I = b h^3 / 12 and sigma = (w L^2 / 8)(h/2)/I, and the column lab
 * solves Pcr = pi^2 E I / L^2. A corner or a sample that breaks has therefore
 * broken for a real reason, and the figures can be checked by hand.
 */

const beamLab = async (inputs: Record<string, number>): Promise<Record<string, unknown>> => {
  const { span_m: L, width_m: b, height_m: h, load_N_per_m: w, yield_strength_Pa: yieldPa } = inputs;
  const I = (b * h ** 3) / 12;
  const sigma = ((w * L * L) / 8) * (h / 2) / I;
  const safetyFactor = yieldPa / sigma;
  return {
    safety_factor: safetyFactor,
    safety_verdict: safetyFactor >= 2 ? "safe" : safetyFactor >= 1.3 ? "marginal" : "fails",
  };
};

const columnLab = async (inputs: Record<string, unknown>): Promise<Record<string, unknown>> => {
  const L = Number(inputs.length_m);
  const E = Number(inputs.youngs_modulus_Pa);
  const I = Number(inputs.second_moment_m4);
  return { euler_critical_load_kN: (Math.PI ** 2 * E * I) / (L * L) / 1000 };
};

const economicsLab = async (inputs: {
  arpuPerMonth: number;
  grossMarginPct: number;
  churnPerMonth: number;
  cac: number;
}): Promise<Record<string, unknown>> => {
  const monthly = inputs.arpuPerMonth * (inputs.grossMarginPct / 100);
  const ltv = monthly / inputs.churnPerMonth;
  const payback = inputs.cac / monthly;
  return {
    ltv,
    payback_months: payback,
    ltv_to_cac: ltv / inputs.cac,
    verdict: ltv >= 3 * inputs.cac && payback <= 18 ? "healthy" : ltv >= 1.5 * inputs.cac ? "risky" : "underwater",
  };
};

const unavailable = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

const labs = (overrides: Partial<VariationLabs> = {}): VariationLabs =>
  ({
    runBeamBending: beamLab,
    runColumnBuckling: columnLab,
    runHeatConduction: async () => ({ heat_flow_W: 1 }),
    runMaterialLookup: async () => ({}),
    runCircuit: async () => ({ nodeVoltages: {}, elements: [] }),
    runDock: async () => ({}),
    runUnitEconomics: economicsLab,
    ...overrides,
  }) as unknown as VariationLabs;

const BEAM = { span_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 17000, yield_strength_Pa: 250e6 };
const COLUMN = { length_m: 3, youngs_modulus_Pa: 200e9, second_moment_m4: 4.9e-7, axial_load_kN: 80 };

const candidate = { id: "cand-1", title: "Shelf bracket", domain: "engineering" as const };

describe("the worst-case corner", () => {
  it("judges each corner by that subsystem's own lab", async () => {
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM, column: COLUMN },
      labs: labs(),
      trials: 8,
    });

    const beam = report.subsystems.find((entry) => entry.subsystem === "beam");
    const column = report.subsystems.find((entry) => entry.subsystem === "column");

    // The beam lab's words, and only the beam lab's.
    expect(beam?.nominalVerdict).toBe("safe");
    expect(["safe", "marginal", "fails"]).toContain(beam?.corner?.verdict);
    // The column lab's words, which the beam lab never produces.
    expect(column?.nominalVerdict).toBe("stands");
    expect(["stands", "buckles"]).toContain(column?.corner?.verdict);

    // Every axis of the subsystem is at its worst factor in the corner at once.
    expect(Object.keys(beam!.corner!.factors)).toEqual(["beam-load"]);
    expect(beam!.corner!.factors["beam-load"]).toBeCloseTo(beam!.axes[0]!.worstFactor, 6);
  });

  it("takes each axis's worst factor from its measured flip, inside the stated range", async () => {
    const report = await runStressMix({ candidate, inputs: { beam: BEAM }, labs: labs(), trials: 4 });

    const beam = report.subsystems.find((entry) => entry.subsystem === "beam");
    const axis = beam!.axes[0]!;
    expect(axis.axis).toBe("beam-load");
    expect(axis.direction).toBe("up");
    // The load axis is swept upward, so its stated range runs from nominal to 4x.
    expect(axis.minFactor).toBe(1);
    expect(axis.maxFactor).toBe(4);
    // Safety factor 2.4509803921568634 against the lab's 2.0 line, so the load
    // can rise by 1.2254901960784317 before the verdict changes.
    expect(axis.worstFactor).toBeCloseTo(1.2266, 3);
    expect(axis.worstFactor).toBeGreaterThanOrEqual(axis.minFactor);
    expect(axis.worstFactor).toBeLessThanOrEqual(axis.maxFactor);
  });

  it("falls back to how far the sweep searched when nothing flipped", async () => {
    // A tenth of the load: safety factor 24.5, which 4x cannot push under 2.0.
    const report = await runStressMix({
      candidate,
      inputs: { beam: { ...BEAM, load_N_per_m: 1700 } },
      labs: labs(),
      trials: 4,
    });

    const axis = report.subsystems[0]!.axes[0]!;
    expect(axis.worstFactor).toBe(4);
    // Safety factor at 4x load is 6.13, so even the corner holds.
    expect(report.subsystems[0]?.corner?.held).toBe(true);
  });
});

describe("the sampled combinations", () => {
  it("gives an identical sample for the same candidate id, and a different one for another", async () => {
    const run = (id: string) =>
      runStressMix({ candidate: { ...candidate, id }, inputs: { beam: BEAM }, labs: labs(), trials: 16 });

    const first = await run("cand-1");
    const again = await run("cand-1");
    const other = await run("cand-2");

    expect(first.subsystems[0]?.sample).toEqual(again.subsystems[0]?.sample);
    expect(first.subsystems[0]?.sample?.seed).toBe(again.subsystems[0]?.sample?.seed);
    expect(other.subsystems[0]?.sample?.seed).not.toBe(first.subsystems[0]?.sample?.seed);
  });

  it("counts held, broke and not-run, and labels the share exactly", async () => {
    const report = await runStressMix({ candidate, inputs: { beam: BEAM }, labs: labs(), trials: 10 });

    const sample = report.subsystems[0]!.sample!;
    expect(sample.trials).toBe(10);
    expect(sample.held + sample.broke + (sample.notRun ?? 0)).toBe(10);
    expect(sample.label).toBe("share of sampled combinations within these ranges");
  });

  it("matches the published Wilson interval for 10 of 10", async () => {
    /*
     * The beam at a tenth of its load holds everywhere inside its own range,
     * so the sample is ten held out of ten. Wilson's 95% interval for 10/10 at
     * n = 10 is 0.7225 to 1.0, which is the point of using it: ten for ten is
     * not proof of certainty.
     */
    const report = await runStressMix({
      candidate,
      inputs: { beam: { ...BEAM, load_N_per_m: 1700 } },
      labs: labs(),
      trials: 10,
    });

    const sample = report.subsystems[0]!.sample!;
    expect(sample.held).toBe(10);
    expect(sample.broke).toBe(0);
    expect(sample.share).toBe(1);
    expect(sample.wilsonLow).toBeCloseTo(0.722459831, 6);
    expect(sample.wilsonHigh).toBe(1);
  });

  it("matches the published Wilson interval for 0 of 10", async () => {
    /*
     * A beam sized to a safety factor of exactly 2.0 sits on the lab's line, so
     * every combination above nominal breaks: zero held out of ten. Wilson for
     * 0/10 is 0.0 to 0.2775 -- not zero, because ten failures do not prove the
     * design never holds.
     */
    const report = await runStressMix({
      candidate,
      inputs: { beam: { ...BEAM, load_N_per_m: 20833.333333333336 } },
      labs: labs(),
      trials: 10,
    });

    const sample = report.subsystems[0]!.sample!;
    expect(sample.held).toBe(0);
    expect(sample.broke).toBe(10);
    expect(sample.share).toBe(0);
    expect(sample.wilsonLow).toBe(0);
    expect(sample.wilsonHigh).toBeCloseTo(0.277540169, 6);
  });

  it("samples every axis of a subsystem together, not one at a time", async () => {
    const report = await runStressMix({
      candidate: { id: "cand-3", title: "Subscription", domain: "business" },
      inputs: { unitEconomics: { arpuPerMonth: 50, grossMarginPct: 80, churnPerMonth: 0.05, cac: 200 } },
      labs: labs(),
      trials: 12,
    });

    const business = report.subsystems.find((entry) => entry.subsystem === "unitEconomics");
    expect(business?.axes.map((axis) => axis.axis).sort()).toEqual(["cac", "churn"]);
    expect(Object.keys(business!.corner!.factors).sort()).toEqual(["cac", "churn"]);
    // Both axes at their worst at once leaves the ratio well under 3.
    expect(business?.corner?.held).toBe(false);
    expect(business?.corner?.verdict).toBe("risky");
  });
});

describe("one entry per subsystem", () => {
  it("reports every subsystem the candidate has, each with its own axes", async () => {
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM, column: COLUMN },
      labs: labs(),
      trials: 6,
    });

    expect(report.attempted).toBe(true);
    expect(report.subsystems.map((entry) => entry.subsystem).sort()).toEqual(["beam", "column"]);
    for (const entry of report.subsystems) {
      expect(entry.axes.length).toBeGreaterThan(0);
      expect(entry.sample?.trials).toBe(6);
      expect(entry.labCalls).toBeGreaterThan(0);
    }
    // Each subsystem's axes belong to it alone.
    expect(report.subsystems.find((e) => e.subsystem === "beam")?.axes.map((a) => a.axis)).toEqual(["beam-load"]);
    expect(report.subsystems.find((e) => e.subsystem === "column")?.axes.map((a) => a.axis)).toEqual(["column-load"]);
  });

  it("says so honestly when there is nothing to sweep", async () => {
    const report = await runStressMix({
      candidate: { id: "cand-4", title: "Candidate compound", domain: "drug" },
      inputs: { smiles: "CC(=O)Oc1ccccc1C(=O)O" },
      labs: labs(),
    });

    expect(report.attempted).toBe(false);
    expect(report.stoppedBecause).toBe("no-axes");
    expect(report.subsystems).toEqual([]);
    expect(report.noAxes?.why).toContain("no operating parameter to sweep");
    expect(describeStressMix(report)).toContain("not run");
  });

  it("reports no line rather than inventing a threshold", async () => {
    const report = await runStressMix({
      candidate,
      inputs: { conduction: { area_m2: 1, delta_T_K: 20, thickness_m: 0.1, conductivity_W_per_mK: 0.04 } },
      labs: labs(),
    });

    expect(report.attempted).toBe(false);
    expect(report.stoppedBecause).toBe("no-axes");
    expect(report.noAxes?.why).toContain("no limit to judge it against");
  });
});

describe("the run is bounded", () => {
  it("stops on the budget with a fake clock and names what it never reached", async () => {
    let clock = 0;
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM, column: COLUMN },
      labs: labs(),
      trials: 200,
      budgetMs: 1000,
      // Each reading advances the clock, so no real time passes.
      now: () => (clock += 250),
    });

    expect(report.stoppedBecause).toBe("budget");
    expect(report.notReached).toBeDefined();
    expect(report.notReached!.length).toBeGreaterThan(0);
    expect(clock).toBeLessThan(200_000);
  });

  it("stops when the run is cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM, column: COLUMN },
      labs: labs(),
      signal: controller.signal,
    });

    expect(report.stoppedBecause).toBe("cancelled");
    expect(report.notReached).toEqual(["beam", "column"]);
  });
});

describe("what it says when a lab fails or a design already fails", () => {
  it("blames the lab, not the design, when the sweep crashed", async () => {
    /*
     * The beam lab refusing mid-sweep is what a missing Python install looks
     * like. The domain does have an operating parameter, so reporting "this
     * domain has nothing to sweep" would blame the design for a missing tool.
     */
    const report = await runStressMix({
      candidate,
      inputs: { beam: BEAM },
      labs: labs({
        runBeamBending: (async (inputs: Record<string, number>) => {
          if (inputs.load_N_per_m > 19_500) throw new Error("the beam lab is not installed");
          return beamLab(inputs);
        }) as VariationLabs["runBeamBending"],
      }),
      trials: 4,
    });

    const beam = report.subsystems.find((entry) => entry.subsystem === "beam");
    expect(beam?.error).toContain("the beam lab is not installed");
    expect(beam?.noLine).toBeUndefined();
    expect(report.error).toContain("the beam lab is not installed");
    // The honest reason, not the catch-all about the domain.
    expect(JSON.stringify(report)).not.toContain("nothing to sweep");
  });

  it("does not call a design that already fails 'holding' at its worst corner", async () => {
    // Safety factor 0.69: the lab calls this "fails" as proposed.
    const report = await runStressMix({
      candidate,
      inputs: { beam: { ...BEAM, load_N_per_m: 60_000 } },
      labs: labs(),
      trials: 6,
    });

    const beam = report.subsystems.find((entry) => entry.subsystem === "beam")!;
    expect(beam.nominalVerdict).toBe("fails");
    // Nothing got worse, because nothing could: it was already failing.
    expect(beam.corner?.held).toBe(true);
    expect(beam.corner?.verdict).toBe("fails");

    const text = describeStressMix(report);
    expect(text).toContain('no worse than as proposed ("fails")');
    expect(text).not.toContain("worst case: holds");
    expect(text).not.toMatch(/combinations held/);
  });

  it("reuses a margin the caller already measured instead of sweeping twice", async () => {
    let beamCalls = 0;
    const counting = labs({
      runBeamBending: (async (inputs: Record<string, number>) => {
        beamCalls += 1;
        return beamLab(inputs);
      }) as VariationLabs["runBeamBending"],
    });

    const fresh = await runStressMix({ candidate, inputs: { beam: BEAM }, labs: counting, trials: 5 });
    const sweptTwice = beamCalls;

    beamCalls = 0;
    const measured = await runMargin({ candidate, inputs: { beam: BEAM }, labs: counting });
    const afterMargin = beamCalls;
    const reused = await runStressMix({
      candidate,
      inputs: { beam: BEAM },
      labs: counting,
      margin: measured,
      trials: 5,
    });

    // Handed the margin, it spends nothing on measuring the ranges again.
    expect(beamCalls - afterMargin).toBeLessThan(sweptTwice);
    expect(reused.subsystems[0]?.axes).toEqual(fresh.subsystems[0]?.axes);
    expect(reused.subsystems[0]?.sample).toEqual(fresh.subsystems[0]?.sample);
  });
});

describe("the analysis path", () => {
  /*
   * Drives `exploreCandidates`, the function the real-world stage calls, and
   * asserts on what lands in the project record -- not on a direct call to
   * runStressMix.
   */
  const NETLIST: CircuitComponent[] = [
    { kind: "V", name: "V1", nodes: ["IN", "0"], value: 12 },
    { kind: "R", name: "R1", nodes: ["IN", "OUT"], value: 100 },
    { kind: "R", name: "R2", nodes: ["OUT", "0"], value: 1000 },
  ];

  const solveDivider = (netlist: CircuitComponent[]) => {
    const supply = netlist.find((part) => part.kind === "V")!.value;
    const series = netlist.find((part) => part.name === "R1")!.value;
    const shunt = netlist.find((part) => part.name === "R2")!.value;
    const current = supply / (series + shunt);
    return {
      nodeVoltages: { "0": 0, IN: supply, OUT: current * shunt },
      elements: [
        { kind: "R", name: "R1", power: current * current * series },
        { kind: "R", name: "R2", power: current * current * shunt },
      ],
    };
  };

  const PROPOSAL = {
    title: "100R / 1k divider",
    rationale: "Cheapest way to drop the rail to the sensor's reference.",
    netlist: NETLIST,
    vout_node: "OUT",
    target_voltage: 10.909091,
    output_tolerance_pct: 15,
    resistor_power_rating_W: 0.13,
  };

  const explorerLabs = (): ExplorerLabs =>
    ({
      listTargets: () => [],
      probeLabs: async () => ({
        python: "/fake/python3",
        canCheminfo: false, canDock: false, canCircuit: true, canPhysics: true,
        canMath: true, canStats: true, canBusiness: true, canEngineering: false,
        canAlphaFold: false, canNgspice: false, canBoltz2: false, canRfdiffusion: false,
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

  const scriptedClient = () => ({
    chat: async (messages: { content?: unknown }[]) => {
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

  it("stresses the primary winner inside the shared exploration budget", async () => {
    /*
     * The clock is injected at exploreCandidates, which is the only budget the
     * run has. Before this was wired, the primary winner's margin and stress
     * mix were handed no budget and no clock at all: they fell back to their
     * own three-minute defaults on the real Date.now, so an injected clock was
     * ignored on this path and the shared budget was neither seen nor spent.
     */
    const outcome = {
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
    };

    // A clock that races past the "fast" depth's five-minute budget.
    let clock = 0;
    await exploreCandidates(outcome, {
      parsedIdea: { summary: "A divider for a sensor reference.", domain: "circuit", constraints: [] },
      client: scriptedClient(),
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: labs({
        runCircuit: (async (netlist: CircuitComponent[]) => solveDivider(netlist)) as unknown as VariationLabs["runCircuit"],
      }),
      now: () => (clock += 20_000),
    } as unknown as Parameters<typeof exploreCandidates>[1]);

    const stressMix = outcome.labResults.explorer?.stressMix;
    /*
     * The shared budget was both consulted and spent: the margin stage stops
     * on it, and the stress mix is not started at all because there is no time
     * left for it. Handed no budget and no clock, as before this was wired,
     * both stages ignored the racing clock and ran to "complete" on real time.
     */
    expect(outcome.labResults.explorer?.margin?.stoppedBecause).toBe("budget");
    expect(stressMix).toBeUndefined();
    // The injected clock is the one being consulted.
    expect(clock).toBeGreaterThan(0);
  });

  it("persists the stress mix on the project record", async () => {
    const outcome = {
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
    };

    await exploreCandidates(outcome, {
      parsedIdea: { summary: "A divider for a sensor reference.", domain: "circuit", constraints: [] },
      client: scriptedClient(),
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: labs({
        runCircuit: (async (netlist: CircuitComponent[]) => solveDivider(netlist)) as unknown as VariationLabs["runCircuit"],
      }),
    } as unknown as Parameters<typeof exploreCandidates>[1]);

    const stressMix = outcome.labResults.explorer?.stressMix;
    expect(stressMix).toBeDefined();
    expect(stressMix?.candidateTitle).toBe("100R / 1k divider");
    // The circuit has a stated window and rating, so it has real axes.
    expect(stressMix?.subsystems.map((entry) => entry.subsystem)).toEqual(["circuit"]);
    expect(stressMix?.subsystems[0]?.axes.map((axis) => axis.axis).sort()).toEqual(["resistor-tolerance", "supply"]);
    expect(stressMix?.subsystems[0]?.sample?.label).toBe("share of sampled combinations within these ranges");
  });
});
