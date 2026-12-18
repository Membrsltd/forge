import { exploreCandidates } from "../analysis-agents.js";
import type { ExplorerLabs } from "../labs/explorer.js";
import type { VariationLabs } from "../labs/variation.js";
import type { LabResults, ParsedIdeaInput } from "../db.js";

/**
 * Variation through the real analysis path.
 *
 * runVariations was only ever called from its own tests: nothing invoked it
 * during an analysis, nothing persisted its findings, and nothing downstream
 * could read them. These tests drive `exploreCandidates` -- the function the
 * pipeline's real-world stage calls -- and assert that a normal analysis
 * explores within a time budget, re-measures the winning candidate, and puts
 * the survives/breaks result into its output.
 *
 * Offline throughout: no key, no network, no Python.
 */

const idea: ParsedIdeaInput = {
  title: "A stiffer mounting bracket",
  summary: "A bracket that holds a 40 kg sensor head without sagging.",
  constraints: ["must fit the existing bolt pattern"],
  assumptions: [],
  targetUsers: [],
  environment: [],
  risks: [],
};

/** The beam the model proposes, and the one the labs are asked about. */
const BEAM = { length_m: 2, width_m: 0.05, height_m: 0.1, load_N_per_m: 17_000, youngs_modulus_Pa: 200e9, yield_strength_Pa: 250e6 };

/** The real beam lab's formulae, so varied inputs really move the numbers. */
const beamLab = (args: Record<string, number>) => {
  const { length_m, width_m, height_m, load_N_per_m } = args;
  const E = args.youngs_modulus_Pa ?? 200e9;
  const yieldStrength = args.yield_strength_Pa ?? 250e6;
  if (!(length_m > 0 && width_m > 0 && height_m > 0 && load_N_per_m > 0)) return { error: "height_m must be positive" };
  const I = (width_m * height_m ** 3) / 12;
  const sigma = ((load_N_per_m * length_m ** 2) / 8) * (height_m / 2) / I;
  const safetyFactor = yieldStrength / sigma;
  return {
    beam: { length_m, width_m, height_m },
    max_bending_stress_MPa: sigma / 1e6,
    max_deflection_mm: ((5 * load_N_per_m * length_m ** 4) / (384 * E * I)) * 1000,
    safety_factor: safetyFactor,
    safety_verdict: safetyFactor >= 2 ? "safe" : safetyFactor >= 1.3 ? "marginal" : "fails",
  };
};

const unavailable = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

/** The explorer's tools: enough for the engineering domain, nothing else. */
const explorerLabs = (): ExplorerLabs =>
  ({
    listTargets: () => [],
    probeLabs: async () => ({
      python: "/fake/python3",
      canCheminfo: false,
      canDock: false,
      canCircuit: false,
      canPhysics: true,
      canMath: true,
      canStats: true,
      canBusiness: true,
      canEngineering: true,
      canAlphaFold: false,
      canNgspice: false,
      canBoltz2: false,
      canRfdiffusion: false,
    }),
    runBeamBending: async (args: Record<string, number>) => beamLab(args),
    runColumnBuckling: unavailable("the column lab"),
    runHeatConduction: unavailable("the heat lab"),
    runMaterialLookup: unavailable("the materials table"),
    runCheminfo: unavailable("RDKit"),
    runDock: unavailable("Vina"),
    runAlphaFoldDock: unavailable("AlphaFold docking"),
    runPhysicsCheck: unavailable("the units check"),
    runCircuit: unavailable("the circuit solver"),
    runCircuitDynamic: unavailable("the dynamic circuit solver"),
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

/** The variation tools: the same beam lab, plus a real materials substitute. */
const variationLabs = (over: Partial<VariationLabs> = {}): VariationLabs =>
  ({
    runBeamBending: async (args: Record<string, number>) => beamLab(args),
    runColumnBuckling: unavailable("the column lab"),
    runHeatConduction: unavailable("the heat lab"),
    // Figures as the real curated table carries them.
    runMaterialLookup: async ({ name }: { name: string }) => ({
      key: name,
      query: name,
      source: "curated" as const,
      densityKgPerM3: 1050,
      youngsModulusPa: 2.3e9,
      yieldStrengthPa: 44e6,
      thermalConductivityWPerMK: 0.17,
    }),
    runCircuit: unavailable("the circuit solver"),
    runDock: unavailable("Vina"),
    runUnitEconomics: unavailable("the unit economics model"),
    ...over,
  }) as unknown as VariationLabs;

const PROPOSALS = [
  { title: "Deeper section", rationale: "More height buys stiffness cheaply.", beam: BEAM },
  { title: "Thinner web", rationale: "Saves mass.", beam: { ...BEAM, height_m: 0.08 } },
];

/** A client that proposes once and declines to refine. */
const scriptedClient = () => {
  const prompts: string[] = [];
  return {
    prompts,
    client: {
      chat: async (messages: any) => {
        const prompt = String(messages[messages.length - 1]?.content ?? "");
        prompts.push(prompt);
        if (prompt.includes("Two approaches scored highest")) return JSON.stringify({ candidates: [] });
        if (prompt.includes("ordered route")) {
          return JSON.stringify({
            steps: [{ action: "Cut the section to size.", success: "Within 0.5 mm.", grounding: ["safetyFactor"], assumptions: [] }],
          });
        }
        if (prompt.includes("REFINED variants")) return JSON.stringify({ candidates: [] });
        return JSON.stringify({ candidates: PROPOSALS });
      },
    },
  };
};

const freshOutcome = (): { message: string; labResults: LabResults } => ({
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
    compounds: [],
  } as unknown as LabResults,
});

const explore = async (over: Partial<Parameters<typeof exploreCandidates>[1]> = {}) => {
  const outcome = freshOutcome();
  const scripted = scriptedClient();
  await exploreCandidates(outcome, {
    parsedIdea: idea,
    client: scripted.client,
    depth: "fast",
    labs: explorerLabs(),
    variationLabs: variationLabs(),
    ...over,
  } as Parameters<typeof exploreCandidates>[1]);
  return { outcome, prompts: scripted.prompts };
};

describe("an analysis explores within a time budget", () => {
  /** A clock that advances by a fixed amount every time it is read. */
  const ticking = (stepMs: number) => {
    let elapsed = 0;
    return () => (elapsed += stepMs);
  };

  const exploreAt = async (depth: "fast" | "standard" | "deep", stepMs: number) => {
    const outcome = freshOutcome();
    const scripted = scriptedClient();
    await exploreCandidates(outcome, {
      parsedIdea: idea,
      client: scripted.client,
      depth,
      labs: explorerLabs(),
      variationLabs: variationLabs(),
      now: ticking(stepMs),
    } as Parameters<typeof exploreCandidates>[1]);
    return outcome.labResults.explorer;
  };

  /**
   * The budgets differ by depth, and the only honest way to show it is to run
   * the same clock against two of them and see one stop where the other does
   * not. A fast run is allowed five minutes, a deep one forty, so a clock
   * advancing four minutes per reading exhausts the first and not the second.
   */
  it("stops a fast run on its budget but lets a deep run continue on the same clock", async () => {
    // 80 seconds a reading: the five-minute fast budget runs out partway
    // through, the forty-minute deep one does not.
    const fast = await exploreAt("fast", 80_000);
    expect(fast!.stoppedEarly).toBeDefined();
    expect(fast!.stoppedEarly!.reason).toBe("budget");
    expect(fast!.stoppedEarly!.budgetMs).toBe(5 * 60_000);
    expect(fast!.stoppedEarly!.completedRounds).toBeLessThan(fast!.stoppedEarly!.plannedRounds);

    const deep = await exploreAt("deep", 80_000);
    expect(deep!.stoppedEarly).toBeUndefined();
  });

  /**
   * A run cut short before anything finished must say why. Dropping the whole
   * result left the reader with no candidates and no explanation, which reads
   * as "exploration found nothing" rather than "exploration ran out of time".
   */
  it("explains itself when the budget ran out before any candidate finished", async () => {
    const outcome = freshOutcome();
    const scripted = scriptedClient();
    await exploreCandidates(outcome, {
      parsedIdea: idea,
      client: scripted.client,
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: variationLabs(),
      now: ticking(4 * 60_000),
    } as Parameters<typeof exploreCandidates>[1]);
    expect(outcome.labResults.explorer).toBeUndefined();
    expect(outcome.labResults.skipped!.join(" ")).toContain("stopped on its time budget");
    expect(outcome.labResults.skipped!.join(" ")).toContain("before any candidate finished");
  });

  it("does not stop a run that finishes inside its budget, and leaves the field absent", async () => {
    // A clock that barely moves: nothing should be truncated, and the field
    // must be absent rather than present-and-false.
    const explorer = await exploreAt("fast", 1);
    expect(explorer!.stoppedEarly).toBeUndefined();
    expect(explorer!.candidates.length).toBeGreaterThan(0);
  });

  it("still re-measures the winner when exploration was cut short", async () => {
    const explorer = await exploreAt("fast", 80_000);
    // A truncated search is still a search, and its best candidate is still
    // the one a reader will act on, so it must not skip the variation.
    expect(explorer!.stoppedEarly!.reason).toBe("budget");
    expect(explorer!.variation).toBeDefined();
    expect(explorer!.variation!.broke.length + explorer!.variation!.survived.length).toBeGreaterThan(0);
  });
});

describe("an analysis re-measures its winning candidate", () => {
  it("puts a survives/breaks result into the output, through the analysis path", async () => {
    const { outcome } = await explore();
    const variation = outcome.labResults.explorer?.variation;
    expect(variation).toBeDefined();
    expect(variation!.error).toBeUndefined();
    expect(variation!.candidateTitle).toBe("Deeper section");

    // Hand-computed from the beam the model proposed: I = 0.05*0.1^3/12 =
    // 4.1667e-6, stress = 17000*2^2/8 * 0.05 / I = 102 MPa, so the safety
    // factor is 250/102 = 2.451 and the lab calls it safe.
    expect(variation!.baseline.safetyVerdict).toBe("safe");
    expect(variation!.baseline.safetyFactor as number).toBeCloseTo(2.4509803921, 9);

    // The thing this whole chain exists to produce.
    expect(variation!.broke).toEqual([
      { label: "safety factor", underConditions: ["25% over the stated load", "50% over the stated load"] },
    ]);
    expect(variation!.survived).toEqual(["maximum bending stress", "maximum deflection"]);
  });

  it("re-measures the candidate that actually won, not the first one proposed", async () => {
    const { outcome } = await explore();
    const explorer = outcome.labResults.explorer!;
    const winner = explorer.candidates.find((candidate) => candidate.id === explorer.topCandidateId) ?? explorer.candidates[0];
    expect(explorer.variation!.candidateId).toBe(winner.id);
    // The 0.08 m section is weaker, so the deeper one must be the winner.
    expect(winner.title).toBe("Deeper section");
  });

  /**
   * The prerequisite that made this possible. The candidate record kept only
   * what the tools returned, and a beam's dimensions cannot be reconstructed
   * from its safety factor, so without the proposal there is nothing to vary.
   */
  it("keeps each candidate's own proposal so it can be measured again", async () => {
    const { outcome } = await explore();
    for (const candidate of outcome.labResults.explorer!.candidates) {
      expect(candidate.inputs).toBeDefined();
    }
    const winner = outcome.labResults.explorer!.candidates[0];
    expect((winner.inputs as any).beam).toMatchObject({ length_m: 2, height_m: 0.1, load_N_per_m: 17_000 });
  });

  it("says in the analysis message which numbers broke", async () => {
    const { outcome } = await explore();
    expect(outcome.message).toContain("Varied conditions for \"Deeper section\"");
    expect(outcome.message).toContain("25% over the stated load — BREAKS");
    expect(outcome.message).toContain("Did not survive: safety factor");
    expect(outcome.message).toContain("Survived every condition tried:");
  });

  it("does not add variation noise to a domain nothing can vary", async () => {
    const outcome = freshOutcome();
    outcome.labResults.domain = "math";
    const scripted = scriptedClient();
    await exploreCandidates(outcome, {
      parsedIdea: idea,
      client: scripted.client,
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: variationLabs(),
    } as Parameters<typeof exploreCandidates>[1]);
    const variation = outcome.labResults.explorer?.variation;
    if (variation) {
      expect(variation.outcomes).toEqual([]);
      expect(variation.error).toContain("Nothing in this software varies operating conditions");
    }
    expect(outcome.message).not.toContain("Varied conditions for");
  });

  it("survives a variation lab that is not installed without losing the analysis", async () => {
    const outcome = freshOutcome();
    const scripted = scriptedClient();
    await exploreCandidates(outcome, {
      parsedIdea: idea,
      client: scripted.client,
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: variationLabs({ runBeamBending: unavailable("the beam lab") as unknown as VariationLabs["runBeamBending"] }),
    } as Parameters<typeof exploreCandidates>[1]);
    // The exploration itself still landed, and the failure is reported rather
    // than thrown away.
    expect(outcome.labResults.explorer!.candidates.length).toBeGreaterThan(0);
    expect(outcome.labResults.explorer!.variation!.error).toContain("the beam lab is not installed");
  });
});
