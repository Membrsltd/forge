import { runLabAgent, type LabTools } from "../labs/agent.js";
import { exploreCandidates } from "../analysis-agents.js";
import type { ExplorerLabs } from "../labs/explorer.js";
import type { LabResults, ParsedIdeaInput } from "../db.js";

/**
 * One idea, measured in every discipline it was judged to span, in one run.
 *
 * A satellite thruster is settled by physics, but it also has a bracket an
 * engineer has to size and a cost a business model has to carry. The router
 * has always said so — primary physics, secondary engineering and business —
 * and the code then took two different roads: the primary domain ran the full
 * block, while a separate runSecondary re-implemented three of the ten domains
 * for the secondary path and dropped the other seven in silence. So an idea
 * the router called part-chemistry got no chemistry, and the three domains
 * that were implemented twice had already drifted: the primary path records a
 * failed lab in `skipped`, the secondary path swallowed it with a bare catch.
 *
 * There is now one body of code, called once per active domain. These tests
 * drive it offline — fake router, fake labs, no key, no network, no Python —
 * and then follow the router's choice all the way through to the explorer,
 * which is the seam nothing executed before.
 */

const thruster: ParsedIdeaInput = {
  title: "An ion thruster for a cubesat",
  summary: "A small electric thruster that gets more delta-v out of the same propellant mass.",
  constraints: ["under 2 kg"],
  assumptions: [],
  targetUsers: ["smallsat operators"],
  environment: ["low earth orbit"],
  risks: [],
};

const capabilities = {
  python: "/fake/python3",
  canCheminfo: true,
  canDock: true,
  canCircuit: true,
  canPhysics: true,
  canMath: true,
  canStats: true,
  canBusiness: true,
  canEngineering: true,
  canAlphaFold: true,
  canNgspice: false,
  canBoltz2: false,
  canRfdiffusion: false,
};

const absent = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

/** Nothing available unless a test supplies it, as on a bare machine. */
const tools = (over: Partial<LabTools> = {}): LabTools =>
  ({
    listTargets: () => [],
    probeLabs: async () => capabilities,
    runCheminfo: absent("RDKit"),
    runDock: absent("Vina"),
    runCircuit: absent("the circuit solver"),
    runPhysicsCheck: absent("the units check"),
    runMaterialLookup: absent("the materials table"),
    runMathSolve: absent("SymPy"),
    runMathCalc: absent("SymPy"),
    runStatsPower: absent("the power calculator"),
    runMarketSize: absent("the market model"),
    runUnitEconomics: absent("the unit economics model"),
    runBeamBending: absent("the beam lab"),
    runColumnBuckling: absent("the column lab"),
    runHeatConduction: absent("the heat lab"),
    fetchChemblBioactivity: async () => null,
    fetchClinicalTrials: async () => null,
    fetchDiseaseTargets: async () => null,
    fetchOpenFda: async () => null,
    fetchSecEdgar: async () => null,
    fetchGithubRepos: async () => null,
    fetchUniProtTarget: async () => null,
    fetchWorldBankIndicator: async () => null,
    fetchEuropePmc: async () => null,
    fetchScholarlyPapers: async () => [],
    ...over,
  }) as LabTools;

/** The three labs this idea actually reaches, each returning a real shape. */
const workingTools = (over: Partial<LabTools> = {}) =>
  tools({
    runPhysicsCheck: async () => ({
      formula: "m_dot*v_e",
      siValue: "0.0412 N",
      dimensions: "newton",
      targetDimensions: "newton",
      dimensionsMatch: true,
      ratioActualOverTarget: 1.03,
      withinTolerance: true,
    }),
    runBeamBending: async () => ({
      max_bending_stress_MPa: 96.123,
      max_deflection_mm: 4.1234,
      safety_factor: 2.6012,
      safety_verdict: "safe",
    }),
    runMarketSize: async () => ({
      currency: "GBP",
      trials: 20000,
      tam: { median: 310_000_000 },
      sam: { median: 62_000_000 },
      som: { median: 4_000_000 },
    }),
    runUnitEconomics: async () => ({
      arpu_per_month: 4000,
      gross_margin_pct: 60,
      churn_per_month: 0.02,
      cac: 18000,
      monthly_contribution_margin: 2400,
      expected_lifetime_months: 50,
      ltv: 120000,
      ltv_to_cac: 6.67,
      payback_months: 7.5,
      verdict: "healthy",
    }),
    ...over,
  });

/**
 * A router that answers with physics primary, engineering and business
 * secondary, and concrete inputs for all three.
 */
const routerReply = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    domain: "physics",
    secondary_domains: ["engineering", "business"],
    data: {
      checks: [
        {
          claim: "Thrust is 41 mN at 20.6 km/s exhaust velocity",
          formula: "m_dot*v_e",
          substitutions: { m_dot: "0.000002*kg/s", v_e: "20600*m/s" },
          target: "0.04*N",
          tolerance_pct: 5,
        },
      ],
    },
    secondary_data: {
      engineering: {
        beams: [{ title: "Mounting bracket", length_m: 0.2, width_m: 0.03, height_m: 0.004, load_N_per_m: 40 }],
      },
      business: {
        country_iso3: "GBR",
        market: {
          population: { low: 500, likely: 1200, high: 3000 },
          addressable_share: { low: 0.1, likely: 0.3, high: 0.6 },
          spend_per_user_per_year: { low: 20000, likely: 50000, high: 120000 },
          sam_share: { low: 0.1, likely: 0.2, high: 0.4 },
          som_share: { low: 0.005, likely: 0.02, high: 0.05 },
          currency: "GBP",
        },
        unit_economics: { arpu_per_month: 4000, gross_margin_pct: 60, churn_per_month: 0.02, cac: 18000 },
      },
    },
    ...over,
  });

const routerClient = (reply: string) => {
  const prompts: string[] = [];
  return {
    prompts,
    client: {
      chat: async (messages: any) => {
        prompts.push(String(messages[messages.length - 1]?.content ?? ""));
        return reply;
      },
    },
  };
};

const runAgent = async (reply: string, over: Partial<LabTools> = {}) => {
  const router = routerClient(reply);
  const outcome = await runLabAgent({
    parsedIdea: thruster,
    compoundChecks: null,
    client: router.client,
    tools: workingTools(over),
  });
  return { outcome, labs: outcome.labResults!, prompts: router.prompts };
};

describe("one run, every discipline the idea spans", () => {
  it("runs the primary labs and the secondary labs together", async () => {
    const { labs } = await runAgent(routerReply());

    expect(labs.domain).toBe("physics");
    expect(labs.secondaryDomains).toEqual(["engineering", "business"]);

    // Physics, the primary: the dimensional check ran and is recorded.
    expect(labs.physicsChecks).toHaveLength(1);
    expect(labs.physicsChecks![0]).toMatchObject({
      claim: "Thrust is 41 mN at 20.6 km/s exhaust velocity",
      dimensionsMatch: true,
      ratioActualOverTarget: 1.03,
      withinTolerance: true,
    });

    // Engineering, a secondary: the beam was sized by the same block that
    // would have run had engineering been the primary domain.
    expect(labs.engineeringChecks).toHaveLength(1);
    expect(labs.engineeringChecks![0]).toMatchObject({
      kind: "beam",
      title: "Mounting bracket",
      outputs: { safety_factor: 2.6, max_deflection_mm: 4.123, max_bending_stress_MPa: 96.12 },
      verdict: "safe",
    });

    // Business, the other secondary: both the market model and the unit
    // economics ran, which the old fan-out could do, with the full record,
    // which it could not.
    expect(labs.marketSize).toMatchObject({ currency: "GBP", trials: 20000 });
    expect(labs.unitEconomics).toMatchObject({ ltvToCac: 6.67, paybackMonths: 7.5, verdict: "healthy", ltv: 120000 });
  });

  it("flags every lab that ran, across all three domains", async () => {
    const { labs } = await runAgent(routerReply());
    expect(labs.ran.physics).toBe(true);
    expect(labs.ran.engineering).toBe(true);
    expect(labs.ran.market).toBe(true);
    expect(labs.ran.unitEconomics).toBe(true);
    // And nothing claims to have run that could not: no molecule here.
    expect(labs.ran.docking).toBe(false);
    expect(labs.ran.cheminfo).toBe(false);
    expect(labs.ran.bioactivity).toBe(false);
  });

  it("asks the model once, however many domains come back", async () => {
    // The router reply carries the primary and both secondary schemas at once,
    // so running three disciplines costs one call, not three.
    const { prompts } = await runAgent(routerReply());
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("list up to 2 SECONDARY domains");
  });

  it("reaches a domain the old secondary path dropped in silence", async () => {
    // chemistry, math, circuit, drug and biology had no secondary
    // implementation at all: the router could name one and nothing happened.
    const { labs } = await runAgent(
      routerReply({
        secondary_domains: ["chemistry"],
        secondary_data: { chemistry: { compounds: [{ name: "xenon", smiles: "[Xe]" }], materials: ["PTFE"] } },
      }),
      {
        runCheminfo: async () => ({
          smilesCanonical: "[Xe]",
          molecularWeight: 131.29,
          logP: 0.8,
          hBondDonors: 0,
          hBondAcceptors: 0,
          polarSurfaceArea: 0,
          rotatableBonds: 0,
          heavyAtoms: 1,
          qedDrugLikeness: 0.34,
          lipinskiBreaks: [],
          veberBreaks: [],
          structuralAlerts: [],
          predictedLogBb: 0,
          likelyCrossesBloodBrainBarrier: false,
        }),
        runMaterialLookup: async () => ({
          key: "ptfe",
          query: "PTFE",
          source: "curated" as const,
          provenance: "curated table",
          densityKgPerM3: 2200,
          youngsModulusPa: 5e8,
          yieldStrengthPa: 2.3e7,
          thermalConductivityWPerMK: 0.25,
          meltingPointK: 600,
        }),
      }
    );
    expect(labs.secondaryDomains).toEqual(["chemistry"]);
    expect(labs.ran.cheminfo).toBe(true);
    expect(labs.ran.materials).toBe(true);
    expect(labs.compounds.map((compound) => compound.name)).toEqual(["xenon"]);
    expect(labs.materials![0]).toMatchObject({ key: "ptfe", densityKgPerM3: 2200 });
  });

  it("records a secondary lab's failure instead of swallowing it", async () => {
    // The old secondary path had `catch {}` here, so a crashed lab and a lab
    // with nothing to say produced identical reports.
    const { labs } = await runAgent(routerReply(), { runBeamBending: absent("the beam lab") });
    expect(labs.engineeringChecks ?? []).toHaveLength(0);
    expect(labs.skipped!.some((note) => note.includes("the beam lab is not installed"))).toBe(true);
    // The other two disciplines are unaffected.
    expect(labs.ran.physics).toBe(true);
    expect(labs.ran.market).toBe(true);
  });

  it("keeps the other disciplines when one throws outright", async () => {
    const { labs } = await runAgent(routerReply(), {
      runMarketSize: async () => {
        throw new Error("the market model died");
      },
    });
    expect(labs.ran.physics).toBe(true);
    expect(labs.ran.engineering).toBe(true);
    expect(labs.ran.market).toBe(false);
    expect(labs.skipped!.some((note) => note.includes("the market model died"))).toBe(true);
  });

  it("lets the primary domain's answer stand where two disciplines write the same field", async () => {
    // drug and biology both set `disease`. Primary runs first, so its term is
    // the one the rest of the pipeline sees.
    const { labs } = await runAgent(
      routerReply({
        domain: "drug",
        secondary_domains: ["biology"],
        data: { disease: "migraine", receptor_key: null },
        secondary_data: { biology: { disease: "cluster headache", protein_query: "CALCA" } },
      })
    );
    expect(labs.domain).toBe("drug");
    expect(labs.secondaryDomains).toEqual(["biology"]);
    expect(labs.disease).toBe("migraine");
  });

  it("runs only the primary domain when the router names no secondary", async () => {
    const { labs } = await runAgent(routerReply({ secondary_domains: [], secondary_data: {} }));
    expect(labs.secondaryDomains).toBeUndefined();
    expect(labs.ran.physics).toBe(true);
    expect(labs.engineeringChecks).toBeUndefined();
    expect(labs.marketSize).toBeUndefined();
  });

  it("carries on in general mode when the router does not answer with JSON", async () => {
    const { outcome, labs } = await runAgent("I cannot classify this idea.");
    expect(labs.domain).toBe("general");
    expect(labs.secondaryDomains).toBeUndefined();
    expect(outcome.skipped).toBeFalsy();
  });

  it("stops before the secondary domains once the run is cancelled", async () => {
    const controller = new AbortController();
    const router = routerClient(routerReply());
    const outcome = await runLabAgent({
      parsedIdea: thruster,
      compoundChecks: null,
      client: router.client,
      signal: controller.signal,
      tools: workingTools({
        runPhysicsCheck: async () => {
          controller.abort();
          return { formula: "m_dot*v_e", dimensionsMatch: true, ratioActualOverTarget: 1.03, withinTolerance: true };
        },
      }),
    });
    const labs = outcome.labResults!;
    expect(labs.ran.physics).toBe(true);
    expect(labs.ran.engineering).toBe(false);
    expect(labs.ran.market).toBe(false);
  });
});

// ------------------------------------------------------------- the whole chain

/**
 * The seam that had no test: the router's secondary domains landing in
 * LabResults, and from there reaching the explorer. Each half was covered
 * before; the join between them was held up by the typechecker alone.
 */
describe("from the router's choice to the explorer's candidates", () => {
  const explorerLabs = (): ExplorerLabs =>
    ({
      listTargets: () => [],
      probeLabs: async () => capabilities,
      runPhysicsCheck: async () => ({
        formula: "m_dot*v_e",
        dimensionsMatch: true,
        ratioActualOverTarget: 1.01,
        withinTolerance: true,
      }),
      runBeamBending: async () => ({ safety_factor: 3.1, max_deflection_mm: 2.2, max_bending_stress_MPa: 80 }),
      runMarketSize: async () => ({ som: { median: 5_000_000 }, tam: { median: 400_000_000 }, currency: "GBP" }),
      runUnitEconomics: async () => ({ ltv_to_cac: 5.1, payback_months: 8, verdict: "healthy" }),
      runCheminfo: absent("RDKit"),
      runDock: absent("Vina"),
      runAlphaFoldDock: absent("AlphaFold docking"),
      runMaterialLookup: absent("the materials table"),
      runCircuit: absent("the circuit solver"),
      runCircuitDynamic: absent("the dynamic circuit solver"),
      runMathSolve: absent("SymPy"),
      runMathConjecture: absent("the conjecture checker"),
      runMathDiscover: absent("the relation search"),
      runColumnBuckling: absent("the column lab"),
      runHeatConduction: absent("the heat lab"),
      runBoltz2: absent("Boltz-2"),
      runUniprotSequence: absent("the UniProt lookup"),
      fetchChemblBioactivity: async () => null,
      fetchClinicalTrials: async () => null,
      fetchOpenFda: async () => null,
      fetchSecEdgar: async () => null,
      ...{},
    }) as ExplorerLabs;

  /** Answers the explorer with a candidate shaped for whichever schema it sees. */
  const candidateClient = () => {
    const seen: string[] = [];
    const byMarker: { marker: string; candidate: Record<string, unknown> }[] = [
      {
        marker: '"formula":"expression with unit symbols"',
        candidate: {
          title: "Higher exhaust velocity",
          rationale: "Run the grid hotter.",
          formula: "m_dot*v_e",
          substitutions: { m_dot: "0.000002*kg/s", v_e: "21000*m/s" },
          target: "0.042*N",
        },
      },
      {
        marker: '"beam":{"length_m"',
        candidate: {
          title: "Lighter bracket",
          rationale: "Take mass out of the structure.",
          beam: { length_m: 0.2, width_m: 0.03, height_m: 0.005, load_N_per_m: 40 },
        },
      },
      {
        marker: '"competitors_search_term"',
        candidate: {
          title: "Delta-v as a service",
          rationale: "Operators buy manoeuvres, not hardware.",
          unit_economics: { arpu_per_month: 4000, gross_margin_pct: 60, churn_per_month: 0.02, cac: 18000 },
        },
      },
    ];
    return {
      seen,
      client: {
        chat: async (messages: any) => {
          const prompt = String(messages[messages.length - 1]?.content ?? "");
          const match = byMarker.find((entry) => prompt.includes(entry.marker));
          if (match) seen.push(match.marker);
          return JSON.stringify({ candidates: match ? [match.candidate] : [] });
        },
      },
    };
  };

  it("carries the router's secondary domains into the explorer and back out again", async () => {
    // Step one: the router picks, and the pick is recorded.
    const { outcome, labs } = await runAgent(routerReply());
    expect(labs.secondaryDomains).toEqual(["engineering", "business"]);

    // Step two: the stage hands that record to the explorer. Nothing here
    // tells it which domains to explore; it reads them off the lab results.
    const scripted = candidateClient();
    await exploreCandidates(outcome, {
      parsedIdea: thruster,
      client: scripted.client,
      depth: "fast",
      labs: explorerLabs(),
    });

    // Step three: candidates came back in the primary domain and in both
    // secondary ones, each measured by its own tools.
    const explorer = outcome.labResults!.explorer!;
    expect(explorer.candidates.map((candidate) => candidate.domain)).toEqual(["physics"]);
    expect(explorer.secondary!.map((entry) => entry.domain)).toEqual(["engineering", "business"]);
    expect(explorer.secondary![0].candidates[0]).toMatchObject({
      id: "engineering-r0c1",
      title: "Lighter bracket",
      domain: "engineering",
      score: 80,
    });
    expect(explorer.secondary![1].candidates[0]).toMatchObject({
      id: "business-r0c1",
      title: "Delta-v as a service",
      domain: "business",
      score: 85,
    });
    expect(outcome.labResults!.ran.explorer).toBe(true);

    // And the explorer was asked about all three disciplines, once each per
    // round, off the back of a single router call.
    expect(scripted.seen).toEqual([
      '"formula":"expression with unit symbols"',
      '"formula":"expression with unit symbols"',
      '"beam":{"length_m"',
      '"competitors_search_term"',
    ]);
  });

  it("explores nothing extra when the router named no secondary domain", async () => {
    const { outcome } = await runAgent(routerReply({ secondary_domains: [], secondary_data: {} }));
    const scripted = candidateClient();
    await exploreCandidates(outcome, {
      parsedIdea: thruster,
      client: scripted.client,
      depth: "fast",
      labs: explorerLabs(),
    });
    expect(outcome.labResults!.explorer!.secondary).toBeUndefined();
    expect(new Set(scripted.seen)).toEqual(new Set(['"formula":"expression with unit symbols"']));
  });

  it("falls back to the business schema for a domain that has none", async () => {
    // software and general have no candidate schema, so exploration would
    // return nothing at all; it explores the economics instead.
    const { outcome } = await runAgent(routerReply({ domain: "software", secondary_domains: [], secondary_data: {} }));
    expect(outcome.labResults!.domain).toBe("software");
    const scripted = candidateClient();
    await exploreCandidates(outcome, {
      parsedIdea: thruster,
      client: scripted.client,
      depth: "fast",
      labs: explorerLabs(),
    });
    expect(outcome.labResults!.explorer!.candidates[0]).toMatchObject({ domain: "business", title: "Delta-v as a service" });
  });

  it("turns the chosen depth into a round budget", async () => {
    for (const [depth, rounds] of [["fast", 2], ["standard", 3], ["deep", 4]] as const) {
      const { outcome } = await runAgent(routerReply({ secondary_domains: [], secondary_data: {} }));
      const scripted = candidateClient();
      await exploreCandidates(outcome, {
        parsedIdea: thruster,
        client: scripted.client,
        depth,
        labs: explorerLabs(),
      });
      expect(scripted.seen).toHaveLength(rounds);
    }
  });

  it("records a failed exploration against the run rather than losing the labs", async () => {
    const { outcome } = await runAgent(routerReply());
    await exploreCandidates(outcome, {
      parsedIdea: thruster,
      client: {
        chat: async () => {
          throw new Error("the provider refused the request");
        },
      },
      depth: "fast",
      labs: explorerLabs(),
    });
    // The explorer found nothing, so there is no explorer block; the physics,
    // engineering and business measurements are all still there.
    expect(outcome.labResults!.explorer).toBeUndefined();
    expect(outcome.labResults!.ran.explorer).toBe(false);
    expect(outcome.labResults!.physicsChecks).toHaveLength(1);
    expect(outcome.labResults!.engineeringChecks).toHaveLength(1);
  });
});
