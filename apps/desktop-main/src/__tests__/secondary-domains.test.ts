import { pickSecondaryDomains, ALLOWED_DOMAINS } from "../labs/agent.js";
import { runAutonomousExplorer, type ExplorerLabs } from "../labs/explorer.js";
import type { LabResults, ParsedIdeaInput } from "../db.js";

/**
 * A real invention is rarely settled by one discipline.
 *
 * A satellite thruster that works physically still has a mass budget an
 * engineer has to compute and a cost a business model has to carry; a battery
 * chemistry that holds charge still has to be manufacturable. The router has
 * always known this — it picks up to two secondary domains alongside the
 * primary one, and has done since the fan-out was written — and then threw the
 * answer away. The extra labs ran, the choice was never recorded, and a report
 * could carry engineering numbers with nothing in it to say where they came
 * from. The exploration stage, which is where Forge actually invents things,
 * only ever saw the primary domain, so it could not propose a candidate in any
 * of the others.
 *
 * These tests cover the two halves of closing that: picking the domains, and
 * exploring them. Both run offline — no API key, no network, no Python.
 */

const idea: ParsedIdeaInput = {
  title: "An ion thruster for a cubesat",
  summary: "A small electric thruster that gets more delta-v out of the same propellant mass.",
  constraints: ["under 2 kg", "runs off a 30 W solar bus"],
  assumptions: [],
  targetUsers: ["smallsat operators"],
  environment: ["low earth orbit"],
  risks: [],
};

describe("picking the secondary domains the router asked for", () => {
  it("keeps what the router chose, in the router's order", () => {
    expect(pickSecondaryDomains("physics", ["engineering", "business"])).toEqual(["engineering", "business"]);
  });

  it("drops a domain the model invented", () => {
    // Models do offer these: "materials", "aerospace", "manufacturing" are all
    // reasonable English and none of them is a laboratory here.
    expect(pickSecondaryDomains("physics", ["aerospace", "engineering", "materials science"])).toEqual(["engineering"]);
  });

  it("never lists the primary domain as a secondary one", () => {
    // It already has the whole pipeline; running it twice buys nothing and
    // would double the model calls.
    expect(pickSecondaryDomains("business", ["business", "software"])).toEqual(["software"]);
  });

  it("treats a domain the router could not name as general, and does not repeat it", () => {
    // An unrecognised primary falls back to general upstream, so general is
    // then the primary and must not also appear as a secondary.
    expect(pickSecondaryDomains("general", ["general", "business"])).toEqual(["business"]);
  });

  it("collapses a domain the router listed twice", () => {
    expect(pickSecondaryDomains("drug", ["biology", "biology", "business"])).toEqual(["biology", "business"]);
  });

  it("holds to the budget of two", () => {
    expect(pickSecondaryDomains("physics", ["engineering", "business", "math", "chemistry"])).toEqual([
      "engineering",
      "business",
    ]);
  });

  it("accepts a domain the model capitalised or padded", () => {
    expect(pickSecondaryDomains("physics", [" Engineering ", "BUSINESS"])).toEqual(["engineering", "business"]);
  });

  it("returns nothing rather than throwing when the reply is the wrong shape", () => {
    // Every one of these came back from a model at some point.
    expect(pickSecondaryDomains("physics", undefined)).toEqual([]);
    expect(pickSecondaryDomains("physics", null)).toEqual([]);
    expect(pickSecondaryDomains("physics", "engineering")).toEqual([]);
    expect(pickSecondaryDomains("physics", {})).toEqual([]);
    expect(pickSecondaryDomains("physics", [])).toEqual([]);
    expect(pickSecondaryDomains("physics", [null, 42, { domain: "business" }])).toEqual([]);
  });

  it("covers every domain the router is told it may choose from", () => {
    // The prompt lists the domains; this is the allowlist that enforces it.
    // If one is added to the prompt and not here, the router can pick a domain
    // the parser then silently discards.
    for (const domain of ALLOWED_DOMAINS) {
      if (domain === "physics") continue;
      expect(pickSecondaryDomains("physics", [domain])).toEqual([domain]);
    }
    expect(ALLOWED_DOMAINS).toHaveLength(10);
  });
});

// --------------------------------------------------------------- exploration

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

const unavailable = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

/**
 * Fakes for the three domains these tests explore. Physics gets a formula that
 * lands on target, engineering a beam that is comfortably safe, business an
 * economic model that works. Every other tool is absent, so a candidate that
 * reached for one would come back with a recorded failure rather than a pass.
 */
const labs = (over: Partial<ExplorerLabs> = {}): ExplorerLabs =>
  ({
    listTargets: () => [],
    probeLabs: async () => capabilities,
    runPhysicsCheck: async () => ({
      formula: "m_dot*v_e",
      dimensionsMatch: true,
      ratioActualOverTarget: 1.03,
      siValue: "0.0412 N",
      withinTolerance: true,
    }),
    runBeamBending: async () => ({ safety_factor: 2.6, max_deflection_mm: 4.1, max_bending_stress_MPa: 96 }),
    runMarketSize: async () => ({ som: { median: 4_000_000 }, tam: { median: 310_000_000 }, currency: "GBP" }),
    runUnitEconomics: async () => ({ ltv_to_cac: 3.4, payback_months: 11, verdict: "healthy" }),
    runCheminfo: unavailable("RDKit"),
    runDock: unavailable("Vina"),
    runAlphaFoldDock: unavailable("AlphaFold docking"),
    runMaterialLookup: unavailable("the materials table"),
    runCircuit: unavailable("the circuit solver"),
    runCircuitDynamic: unavailable("the dynamic circuit solver"),
    runMathSolve: unavailable("SymPy"),
    runMathConjecture: unavailable("the conjecture checker"),
    runMathDiscover: unavailable("the relation search"),
    runColumnBuckling: unavailable("the column lab"),
    runHeatConduction: unavailable("the heat lab"),
    runBoltz2: unavailable("Boltz-2"),
    runUniprotSequence: unavailable("the UniProt lookup"),
    fetchChemblBioactivity: unavailable("ChEMBL"),
    fetchClinicalTrials: unavailable("ClinicalTrials.gov"),
    fetchOpenFda: unavailable("openFDA"),
    fetchSecEdgar: unavailable("SEC EDGAR"),
    ...over,
  }) as ExplorerLabs;

/** Answers whatever the domain in the prompt asks for, so order does not matter. */
const domainAwareClient = () => {
  const prompts: string[] = [];
  const byDomain: Record<string, unknown[]> = {
    physics: [
      {
        title: "Higher exhaust velocity",
        rationale: "Run the grid at a higher potential.",
        formula: "m_dot*v_e",
        substitutions: { m_dot: "0.000002*kg/s", v_e: "20600*m/s" },
        target: "0.04*N",
      },
    ],
    engineering: [
      {
        title: "Thinner mounting bracket",
        rationale: "Take mass out of the structure, not the propellant.",
        beam: { length_m: 0.2, width_m: 0.03, height_m: 0.004, load_N_per_m: 40 },
      },
    ],
    business: [
      {
        title: "Sell the thruster as a hosted service",
        rationale: "Operators buy delta-v, not hardware.",
        market: { population: { low: 500, likely: 1200, high: 3000 } },
        unit_economics: { arpu_per_month: 4000, gross_margin_pct: 60, churn_per_month: 0.02, cac: 18000 },
      },
    ],
  };
  // Matched on the schema rather than the first-round wording, because a
  // refinement round carries the schema and not the wording.
  const schemaMarker: Record<string, string> = {
    physics: '"formula":"expression with unit symbols"',
    engineering: '"beam":{"length_m"',
    business: '"competitors_search_term"',
  };
  return {
    prompts,
    schemaMarker,
    client: {
      chat: async (messages: any) => {
        const prompt = String(messages[messages.length - 1]?.content ?? "");
        prompts.push(prompt);
        const domain = Object.keys(byDomain).find((key) => prompt.includes(schemaMarker[key]));
        return JSON.stringify({ candidates: domain ? byDomain[domain] : [] });
      },
    },
  };
};

/** How many of these prompts carried a given domain's candidate schema. */
const promptsFor = (prompts: string[], marker: string) => prompts.filter((prompt) => prompt.includes(marker)).length;

const MARKERS = {
  physics: '"formula":"expression with unit symbols"',
  engineering: '"beam":{"length_m"',
  business: '"competitors_search_term"',
};

const explore = async (
  secondaryDomains: NonNullable<LabResults["domain"]>[] | undefined,
  over: Partial<Parameters<typeof runAutonomousExplorer>[0]> = {}
) => {
  const scripted = domainAwareClient();
  const logs: string[] = [];
  const report = await runAutonomousExplorer({
    parsedIdea: idea,
    client: scripted.client,
    domain: "physics",
    rounds: 1,
    candidatesPerRound: 2,
    secondaryDomains,
    labs: labs(),
    logger: (message) => logs.push(message),
    ...over,
  });
  return { report, logs, prompts: scripted.prompts };
};

describe("exploring the secondary domains", () => {
  it("explores each one with its own tools and its own rubric", async () => {
    const { report } = await explore(["engineering", "business"]);

    // The primary is unchanged: 40 base, +20 for the dimensions agreeing,
    // +30 for landing within 10% of the target thrust.
    expect(report.candidates).toHaveLength(1);
    expect(report.candidates[0].domain).toBe("physics");
    expect(report.candidates[0].score).toBe(90);

    expect(report.secondary!.map((entry) => entry.domain)).toEqual(["engineering", "business"]);
    const [engineering, business] = report.secondary!;
    // Engineering: 40 base, +30 for a safety factor at or over 2, +10 for a
    // deflection under 20 mm.
    expect(engineering.candidates[0].score).toBe(80);
    /*
     * The second line is the steel default, said out loud. This candidate
     * names no material, so engineering.py's 200 GPa / 250 MPa is what the
     * beam was measured with; the figure is the same as it always was, and now
     * the report says which material produced it instead of leaving a reader
     * to assume the proposal's own.
     */
    expect(engineering.candidates[0].outcomes).toEqual([
      "safety factor 2.6 (safe)",
      "no material named — assumed mild steel defaults (200 GPa modulus, 250 MPa yield strength) for beam",
    ]);
    expect(engineering.candidates[0].realNumbers).toMatchObject({ safetyFactor: 2.6, deflectionMm: 4.1 });
    // Business: 40 base, +30 for an LTV/CAC at or over 3, +15 for payback
    // inside a year.
    expect(business.candidates[0].score).toBe(85);
    expect(business.candidates[0].outcomes).toEqual([
      "LTV/CAC 3.4 (healthy)",
      "payback 11 months",
      "SOM median 4,000,000",
    ]);
  });

  it("keeps them out of the primary ranking", async () => {
    // An 80 from engineering is not an 80 from physics: different rubrics,
    // different bases. One sorted list would assert a comparison the numbers
    // cannot support.
    const { report } = await explore(["engineering", "business"]);
    expect(report.candidates.every((candidate) => candidate.domain === "physics")).toBe(true);
    expect(report.topCandidate!.domain).toBe("physics");
    // And the headline counts describe the primary pass alone.
    expect(report.attempted).toBe(1);
    expect(report.rounds).toBe(1);
    for (const entry of report.secondary!) expect(entry.attempted).toBe(1);
  });

  it("gives secondary candidates ids that cannot collide with the primary's", async () => {
    // Both passes number from r0c1, and the report stores a topCandidateId, so
    // without a prefix the wrong candidate would be highlighted.
    const { report } = await explore(["engineering", "business"]);
    expect(report.candidates[0].id).toBe("r0c1");
    expect(report.secondary![0].candidates[0].id).toBe("engineering-r0c1");
    expect(report.secondary![0].topCandidateId).toBe("engineering-r0c1");
    expect(report.secondary![1].candidates[0].id).toBe("business-r0c1");

    const all = [...report.candidates, ...report.secondary!.flatMap((entry) => entry.candidates)];
    expect(new Set(all.map((candidate) => candidate.id)).size).toBe(all.length);
  });

  it("says in the summary that the extra scores are not comparable", async () => {
    const { report } = await explore(["engineering", "business"]);
    expect(report.message).toContain('Best: "Higher exhaust velocity" at 90/100 with real tools.');
    expect(report.message).toContain(
      "It also explored engineering, where the best of 1 scored 80/100; business, where the best of 1 scored 85/100."
    );
    expect(report.message).toContain("not comparable with the figure above");
  });

  it("labels the secondary work in the log", async () => {
    const { logs } = await explore(["business"]);
    expect(logs).toContain("Round 1: asking AI for 2 diverse candidates.");
    expect(logs).toContain("Round 1 (business): asking AI for 2 diverse candidates.");
    expect(logs.some((line) => line.startsWith('Round 1 (business) candidate 1/1: "Sell the thruster'))).toBe(true);
  });

  it("does nothing extra when the router picked nothing", async () => {
    for (const none of [undefined, [] as NonNullable<LabResults["domain"]>[]]) {
      const { report, prompts } = await explore(none);
      expect(report.secondary).toBeUndefined();
      expect(report.message).not.toContain("also explored");
      expect(prompts).toHaveLength(1);
    }
  });

  it("skips a domain that has no exploration schema, and says so", async () => {
    // software and general have no candidate schema, so there is nothing to
    // propose against. Silence here would look like a domain that was
    // explored and found nothing.
    const { report, logs, prompts } = await explore(["software", "business"]);
    expect(logs).toContain("Secondary domain 'software' has no exploration schema; skipping it.");
    expect(report.secondary!.map((entry) => entry.domain)).toEqual(["business"]);
    // One call for the primary, one for business, none wasted on software.
    expect(prompts).toHaveLength(2);
    expect(promptsFor(prompts, MARKERS.business)).toBe(1);
  });

  it("leaves out a domain that produced no candidates", async () => {
    const { report } = await explore(["math"]);
    // The maths schema exists, but this scripted model only answers for the
    // three domains above, so maths comes back empty.
    expect(report.secondary).toBeUndefined();
    expect(report.message).not.toContain("also explored");
  });

  it("never explores the primary domain a second time", async () => {
    const { report, prompts } = await explore(["physics", "business"]);
    expect(report.secondary!.map((entry) => entry.domain)).toEqual(["business"]);
    expect(promptsFor(prompts, MARKERS.physics)).toBe(1);
  });

  it("collapses a repeated domain and holds to two", async () => {
    const { report } = await explore(["business", "business", "engineering", "math"]);
    expect(report.secondary!.map((entry) => entry.domain)).toEqual(["business", "engineering"]);
  });

  it("spends one round on a secondary domain unless told otherwise", async () => {
    const { prompts } = await explore(["business"]);
    expect(promptsFor(prompts, MARKERS.business)).toBe(1);
    expect(prompts).toHaveLength(2);

    const deeper = await explore(["business"], { secondaryRounds: 3 });
    expect(promptsFor(deeper.prompts, MARKERS.business)).toBe(3);
    // And the later rounds refine the winner rather than starting again.
    expect(deeper.prompts.filter((prompt) => prompt.includes("REFINED variants"))).toHaveLength(2);
    expect(deeper.prompts.at(-1)).toContain("- Sell the thruster as a hosted service: scored 85/100");
  });

  it("clamps the secondary round budget", async () => {
    const { prompts } = await explore(["business"], { secondaryRounds: 99 });
    // Three at most, so four model calls in total: one primary, three business.
    expect(prompts).toHaveLength(4);
    expect(promptsFor(prompts, MARKERS.business)).toBe(3);

    const floored = await explore(["business"], { secondaryRounds: 0 });
    expect(floored.prompts).toHaveLength(2);
    expect(promptsFor(floored.prompts, MARKERS.business)).toBe(1);
  });

  it("does not start a secondary pass once the run is cancelled", async () => {
    const controller = new AbortController();
    const { report, prompts } = await explore(["business", "engineering"], {
      signal: controller.signal,
      labs: labs({
        runPhysicsCheck: async () => {
          controller.abort();
          return { formula: "m_dot*v_e", dimensionsMatch: true, ratioActualOverTarget: 1.03, withinTolerance: true };
        },
      }),
    });
    expect(report.secondary).toBeUndefined();
    expect(prompts).toHaveLength(1);
  });

  it("explores the secondary domains even when the primary found nothing", async () => {
    // A primary domain whose labs are all missing still leaves the other
    // disciplines worth asking about, and the summary has to hold both facts
    // at once.
    const scripted = domainAwareClient();
    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      client: scripted.client,
      domain: "drug",
      rounds: 1,
      candidatesPerRound: 2,
      secondaryDomains: ["business"],
      labs: labs(),
    });
    expect(report.candidates).toEqual([]);
    expect(report.secondary!.map((entry) => entry.domain)).toEqual(["business"]);
    expect(report.message).toBe(
      "Autonomous exploration did not produce any candidates. It also explored business, where the best of 1 scored 85/100." +
        " Those scores come from each domain's own rubric and are not comparable with the figure above."
    );
  });

  it("records a secondary lab's failure against the candidate rather than losing it", async () => {
    const { report } = await explore(["engineering"], {
      labs: labs({ runBeamBending: unavailable("the beam lab") }),
    });
    const candidate = report.secondary![0].candidates[0];
    expect(candidate.failures).toEqual(["beam: the beam lab is not installed"]);
    // Nothing was measured, so it scores the bare base rather than inheriting
    // anything from the primary domain's numbers.
    expect(candidate.score).toBe(40);
  });
});
