import { exploreCandidates } from "../analysis-agents.js";
import type { LabResults } from "../db.js";
import type { ExplorerLabs } from "../labs/explorer.js";
import type { VariationLabs } from "../labs/variation.js";

/*
 * The build route the APP plans, not the one a unit test plans.
 *
 * build-route.ts can take a `survival` argument and derive the kept design
 * changes and the known breaks from it. build-route-survival.test.ts passes
 * that argument directly. Nothing checked that the production call site passes
 * it -- and it did not, so every route the app ever planned was planned from
 * the candidate as first proposed: the version that failed, before the repair
 * and before the hardening pass.
 *
 * That is the shape of defect this codebase keeps producing: the capability
 * lands, a test exercises it directly, and the one call the app makes never
 * grows the new argument. So this drives exploreCandidates -- the function the
 * real-world stage calls -- and reads the persisted record.
 */

/*
 * A real beam, solved properly: I = b h^3 / 12, sigma = (w L^2 / 8)(h/2)/I,
 * SF = yield / sigma. Nominal is safe (SF = 2.45) and overload breaks it
 * (SF = 1.96 at +25% load), so the repair this test follows repairs something
 * that genuinely failed, and every figure can be checked by hand.
 */
const beamLab = async (inputs: Record<string, number>): Promise<Record<string, unknown>> => {
  const L = Number(inputs.span_m ?? inputs.length_m);
  const b = Number(inputs.width_m);
  const h = Number(inputs.height_m);
  const w = Number(inputs.load_N_per_m);
  const yieldPa = Number(inputs.yield_strength_Pa ?? inputs.yieldStrengthPa ?? 250e6);
  const I = (b * h ** 3) / 12;
  const sigma = ((w * L * L) / 8) * (h / 2) / I;
  const safetyFactor = yieldPa / sigma;
  return {
    safety_factor: safetyFactor,
    safety_verdict: safetyFactor >= 2 ? "safe" : safetyFactor >= 1.3 ? "marginal" : "fails",
  };
};

/*
 * The explorer stores the proposal object itself as the candidate's inputs, so
 * `beam` sits at the top level, and it reads its own measurement path from
 * `length_m`. Both names are given, and the lab accepts either, so the
 * explorer's measurement and the variation sweep describe one beam.
 */
const proposalFor = (loadNPerM: number) => ({
  title: "Shelf bracket",
  rationale: "A welded steel bracket carrying a shelf.",
  material: "S275 steel",
  beam: {
    length_m: 2,
    span_m: 2,
    width_m: 0.05,
    height_m: 0.1,
    load_N_per_m: loadNPerM,
    youngsModulusPa: 200e9,
    yieldStrengthPa: 250e6,
    yield_strength_Pa: 250e6,
  },
});

/** The load the proposal states: safe at nominal (SF 2.45), breaking under overload. */
const NOMINAL_LOAD = 17000;

/*
 * Past what a single lever can reach: SF 0.69 at nominal, and the deeper and
 * wider sections the lever table offers do not bring it back, so the run ends
 * with the figure still breaking.
 */
const UNSALVAGEABLE_LOAD = 60000;

const unavailableThrow = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

const unavailable = (what: string) => async () => ({ error: `${what} is not available in this test.` });

const explorerLabs = (): ExplorerLabs =>
  ({
    listTargets: () => [],
    probeLabs: async () => ({
      python: "/fake/python3",
      canCheminfo: false, canDock: false, canCircuit: false, canPhysics: true,
      canMath: true, canStats: true, canBusiness: true, canEngineering: true,
      canAlphaFold: false, canNgspice: false, canBoltz2: false, canRfdiffusion: false,
      canDynamics: false,
    }),
    runCircuit: unavailable("the circuit solver"),
    runCircuitDynamic: unavailable("the dynamic circuit solver"),
    runBeamBending: (async (inputs: Record<string, number>) => beamLab(inputs)) as ExplorerLabs["runBeamBending"],
    runColumnBuckling: unavailable("the column lab"),
    runHeatConduction: unavailable("the heat lab"),
    runMaterialLookup: async () => ({
      name: "S275 steel",
      youngsModulusPa: 200e9,
      yieldStrengthPa: 250e6,
      densityKgM3: 7850,
    }),
    runDynamics: unavailable("the dynamics lab"),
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

const scriptedClient = (loadNPerM: number) => ({
  chat: async (messages: { content?: unknown }[]) => {
    const prompt = String(messages[messages.length - 1]?.content ?? "");
    if (prompt.includes("Two approaches scored highest")) return JSON.stringify({ candidates: [] });
    if (prompt.includes("ordered route")) {
      return JSON.stringify({
        steps: [
          { action: "Weld the bracket.", success: "Safety factor at or above 2.", grounding: ["safety_factor"], assumptions: [] },
        ],
      });
    }
    if (prompt.includes("REFINED variants")) return JSON.stringify({ candidates: [] });
    return JSON.stringify({ candidates: [proposalFor(loadNPerM)] });
  },
});

const outcomeFor = () => ({
  message: "Real-world checks ran.",
  labResults: {
    domain: "engineering",
    ran: {
      bioactivity: false, trials: false, targets: false, cheminfo: false, docking: false,
      circuit: false, physics: false, fda: false, protein: false, papers: false,
      market: false, unitEconomics: false, secEdgar: false, github: false,
      worldBank: false, math: false, engineering: true, europePmc: false,
      explorer: false, materials: false,
    },
    realNumbers: {},
    notes: [],
  } as unknown as LabResults,
});

const runChain = async (loadNPerM: number = NOMINAL_LOAD) => {
  const outcome = outcomeFor();
  await exploreCandidates(outcome, {
    parsedIdea: { summary: "A welded shelf bracket.", domain: "engineering", constraints: [] },
    client: scriptedClient(loadNPerM),
    depth: "fast",
    labs: explorerLabs(),
    variationLabs: {
      runBeamBending: (async (inputs: Record<string, number>) => beamLab(inputs)) as unknown as VariationLabs["runBeamBending"],
      runColumnBuckling: unavailableThrow("the column lab"),
      runHeatConduction: async () => ({ heat_flow_W: 1 }),
      runMaterialLookup: async () => ({
        name: "S275 steel",
        youngsModulusPa: 200e9,
        yieldStrengthPa: 250e6,
        densityKgM3: 7850,
      }),
      runDock: async () => ({}),
      runUnitEconomics: unavailableThrow("the unit-economics lab"),
    } as unknown as VariationLabs,
  } as unknown as Parameters<typeof exploreCandidates>[1]);
  return outcome;
};

describe("the build route the app plans", () => {
  it("is planned from the repaired design, naming the change the repair kept", async () => {
    const outcome = await runChain();
    const explorer = outcome.labResults.explorer;
    const route = explorer?.buildRoute;
    expect(route).toBeDefined();

    /*
     * The premise, asserted rather than assumed: this fixture's repair really
     * is kept. Without this the test below could pass on a run where there was
     * simply nothing to carry.
     */
    const kept = explorer?.redesign?.kept;
    expect(kept).toBeDefined();

    const changes = route?.designChanges ?? [];
    const repair = changes.find((change) => change.stage === "repair");
    expect(repair).toBeDefined();
    expect(repair?.variable).toBe(kept?.variable);
    expect(String(repair?.to)).toBe(String(kept?.to));
    // And not the value the proposal started with, which is what broke.
    expect(String(repair?.to)).not.toBe(String(kept?.from));
  });

  it("names the hardening change too, when one was kept", async () => {
    const outcome = await runChain();
    const explorer = outcome.labResults.explorer;

    const hardened = (explorer?.hardening?.subsystems ?? []).filter((part) => part.kept);
    if (hardened.length === 0) {
      /*
       * Not a skip: if nothing was hardened there must be no hardening change
       * in the route either. Reporting one would be inventing a change nobody
       * made.
       */
      const changes = explorer?.buildRoute?.designChanges ?? [];
      expect(changes.filter((change) => change.stage === "hardening")).toEqual([]);
      return;
    }

    const changes = explorer?.buildRoute?.designChanges ?? [];
    const hardeningChanges = changes.filter((change) => change.stage === "hardening");
    expect(hardeningChanges.length).toBe(hardened.length);
    for (const part of hardened) {
      const match = hardeningChanges.find((change) => change.variable === part.kept?.variable);
      expect(match).toBeDefined();
      expect(String(match?.to)).toBe(String(part.kept?.to));
    }
  });

  it("names what still breaks, rather than presenting the design as sound", async () => {
    /*
     * A beam loaded well past what any single lever can save: the repair keeps
     * nothing, the chained path stalls, and the figure is still breaking when
     * the run ends. The route has to say so. A build route for a design that
     * never came good is the most dangerous thing this engine can emit, so
     * every label the labs are still reporting as broken must appear.
     */
    const outcome = await runChain(UNSALVAGEABLE_LOAD);
    const explorer = outcome.labResults.explorer;
    const route = explorer?.buildRoute;
    expect(route).toBeDefined();

    // The premise: this really is a run where nothing was saved.
    expect(explorer?.redesign?.kept).toBeUndefined();
    const stillBreaking = (explorer?.redesignPath?.stillBreaking ?? []).map((item) => item.label);
    expect(stillBreaking.length).toBeGreaterThan(0);

    const named = JSON.stringify(route?.knownBreaks ?? []);
    for (const label of stillBreaking) {
      expect(named).toContain(label);
    }

    /*
     * And the conditions it broke under, not just the figure's name: "safety
     * factor" alone does not tell a reader the overload cases are the problem.
     */
    const brokeUnder = (explorer?.variation?.broke ?? []).flatMap((item) => item.underConditions ?? []);
    expect(brokeUnder.length).toBeGreaterThan(0);
    for (const condition of brokeUnder) {
      expect(named).toContain(condition.replace(" (beam bending)", ""));
    }
  });

  it("claims no outstanding break when the repair fixed everything", async () => {
    /*
     * The other direction, which matters just as much: on a run the repair
     * saved, the route must not list a break that no longer exists. The field
     * is omitted rather than empty, so absent is the correct answer here --
     * what would be wrong is naming something.
     */
    const outcome = await runChain();
    const explorer = outcome.labResults.explorer;
    expect(explorer?.redesign?.kept).toBeDefined();
    expect(explorer?.redesignPath?.stillBreaking ?? []).toEqual([]);
    expect(explorer?.buildRoute?.knownBreaks ?? []).toEqual([]);
  });

  it("says the baseline figures predate the kept changes, when changes were kept", async () => {
    /*
     * The figures the route cites were measured on the design as proposed. Once
     * a repair or a hardening change is kept, those numbers describe a design
     * that is no longer the one being built, and the route has to say so --
     * otherwise it reads as if the cited safety factor belonged to the repaired
     * design.
     */
    const outcome = await runChain();
    const route = outcome.labResults.explorer?.buildRoute;
    const changes = route?.designChanges ?? [];
    /*
     * The premise, asserted rather than guarded: this fixture always keeps a
     * change. An early `return` here would let the test pass on a run that
     * carried no changes at all, which is the very wiring failure it exists to
     * catch.
     */
    expect(changes.length).toBeGreaterThan(0);

    const text = JSON.stringify(route?.unmeasured ?? []);
    expect(text).toContain("as first proposed");
  });
});
