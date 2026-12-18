import { runAutonomousExplorer, type ExplorerLabs, type ExplorerCandidate } from "../labs/explorer.js";
import { describeLabResults } from "../labs/agent.js";
import type { LabResults, ParsedIdeaInput } from "../db.js";

/**
 * Combining the two leading candidates into something neither of them is.
 *
 * A refinement round changes one thing about one candidate, so it explores a
 * neighbourhood. It cannot reach an approach whose merits are split across two
 * different candidates — the compound with the better binding and the one with
 * the better drug-likeness, the layout with the margin and the one with the
 * reach. However many rounds run, those stay apart, because every round starts
 * again from a single parent.
 *
 * So both parents are handed to the model together with what each was measured
 * at, and it is asked for an approach taking a named feature from each. The
 * result is measured by the same tools as everything else: a crossover earns
 * its score rather than inheriting its parents'.
 *
 * Everything here runs offline — no key, no network, no Python.
 */

const idea: ParsedIdeaInput = {
  title: "A longer-lasting anti-inflammatory",
  summary: "Something for joint pain that does not have to be taken three times a day.",
  constraints: [],
  assumptions: [],
  targetUsers: [],
  environment: [],
  risks: [],
};

const cox2 = {
  key: "cox2",
  label: "COX-2",
  description: "Cyclo-oxygenase 2",
  uniprot: "P35354",
  pdb: "5KIR",
  diseaseHints: ["pain"],
};

const absent = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

const cheminfo = (qed: number) => ({
  smilesCanonical: "CCO",
  molecularWeight: 180,
  logP: 1.2,
  hBondDonors: 1,
  hBondAcceptors: 4,
  polarSurfaceArea: 63,
  rotatableBonds: 3,
  heavyAtoms: 13,
  qedDrugLikeness: qed,
  lipinskiBreaks: [],
  veberBreaks: [],
  structuralAlerts: [],
  predictedLogBb: 0,
  likelyCrossesBloodBrainBarrier: false,
});

const dock = (bestAffinity: number) => ({
  target: { key: "cox2", label: "COX-2", uniprot: "P35354", pdb: "5KIR" },
  smiles: "x",
  bestAffinity,
  poses: [{ affinityKcalPerMol: bestAffinity }],
  exhaustiveness: 8,
  seconds: 1,
});

/**
 * Two parents and one combination of them. Parent A binds well and is
 * unremarkable otherwise; parent B is the drug-like one; the hybrid is given
 * both properties, which is the thing refinement from either parent alone
 * could not have produced.
 */
const affinity: Record<string, number> = { "parent-a": -9.4, "parent-b": -5.1, hybrid: -9.2 };
const drugLikeness: Record<string, number> = { "parent-a": 0.31, "parent-b": 0.78, hybrid: 0.74 };

const labsFor = (over: Partial<ExplorerLabs> = {}): ExplorerLabs =>
  ({
    listTargets: () => [cox2],
    probeLabs: async () => ({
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
    }),
    runCheminfo: async (smiles: string) => cheminfo(drugLikeness[smiles] ?? 0.4),
    runDock: async (smiles: string) => dock(affinity[smiles] ?? -6),
    runAlphaFoldDock: absent("AlphaFold docking"),
    runMaterialLookup: absent("the materials table"),
    runPhysicsCheck: absent("the units check"),
    runCircuit: absent("the circuit solver"),
    runCircuitDynamic: absent("the dynamic circuit solver"),
    runMarketSize: absent("the market model"),
    runUnitEconomics: absent("the unit economics model"),
    runMathSolve: absent("SymPy"),
    runMathConjecture: absent("the conjecture checker"),
    runMathDiscover: absent("the relation search"),
    runBeamBending: absent("the beam lab"),
    runColumnBuckling: absent("the column lab"),
    runHeatConduction: absent("the heat lab"),
    runBoltz2: absent("Boltz-2"),
    runUniprotSequence: absent("the UniProt lookup"),
    fetchChemblBioactivity: async () => null,
    fetchClinicalTrials: async () => null,
    fetchOpenFda: async () => null,
    fetchSecEdgar: async () => null,
    ...over,
  }) as ExplorerLabs;

const PARENTS = [
  {
    title: "Strong binder",
    rationale: "Occupies the hydrophobic pocket.",
    smiles: "parent-a",
    name: "compound A",
    novel: true,
    receptor_key: "cox2",
  },
  {
    title: "Drug-like candidate",
    rationale: "Clean physicochemistry, oral by any route.",
    smiles: "parent-b",
    name: "celecoxib",
    novel: false,
    receptor_key: "cox2",
  },
];

const HYBRID = {
  title: "Hybrid: pocket binder on a drug-like scaffold",
  rationale: "Graft the hydrophobic arm of A onto the scaffold of B.",
  smiles: "hybrid",
  name: "compound A/celecoxib hybrid",
  receptor_key: "cox2",
  from_a: "the hydrophobic arm that fills the pocket",
  from_b: "the drug-like scaffold",
};

/** Replies to the round prompts, then to the crossover prompt. */
const scriptedClient = (crossoverCandidates: unknown[] = [HYBRID]) => {
  const prompts: string[] = [];
  return {
    prompts,
    crossoverPrompt: () => prompts.find((prompt) => prompt.includes("Two approaches scored highest")),
    client: {
      chat: async (messages: any) => {
        const prompt = String(messages[messages.length - 1]?.content ?? "");
        prompts.push(prompt);
        if (prompt.includes("Two approaches scored highest")) {
          return JSON.stringify({ candidates: crossoverCandidates });
        }
        if (prompt.includes("REFINED variants")) return JSON.stringify({ candidates: [] });
        return JSON.stringify({ candidates: PARENTS });
      },
    },
  };
};

const run = async (
  over: Partial<Parameters<typeof runAutonomousExplorer>[0]> = {},
  crossoverCandidates?: unknown[]
) => {
  const scripted = scriptedClient(crossoverCandidates);
  const logs: string[] = [];
  const report = await runAutonomousExplorer({
    parsedIdea: idea,
    client: scripted.client,
    domain: "drug",
    rounds: 1,
    candidatesPerRound: 2,
    crossoverCount: 1,
    labs: labsFor(),
    logger: (message) => logs.push(message),
    ...over,
  });
  return { report, logs, prompts: scripted.prompts, crossoverPrompt: scripted.crossoverPrompt };
};

const byTitle = (report: { candidates: ExplorerCandidate[] }, title: string) =>
  report.candidates.find((candidate) => candidate.title === title)!;

describe("combining the two leading candidates", () => {
  it("asks for a combination once the rounds are done", async () => {
    const { prompts, crossoverPrompt } = await run();
    // Two round prompts for one round? No: one round, then the crossover.
    expect(prompts).toHaveLength(2);
    const combine = crossoverPrompt()!;
    expect(combine).toContain('A: "Strong binder" scored 70/100.');
    expect(combine).toContain('B: "Drug-like candidate" scored 65/100.');
    // The model is given what each parent was measured at, not just its name.
    expect(combine).toContain("Vina best affinity -9.4 kcal/mol");
    expect(combine).toContain("QED 0.78");
    expect(combine).toContain("Structure: parent-a");
    // And what each parent was never tested on, so it knows where the holes are.
    expect(combine).toContain("Not tested on:");
    expect(combine).toContain("take a specific, named feature from A and a specific, named feature from B");
    expect(combine).toContain("Do not average them and do not restate one of them with a new title.");
  });

  it("records both parents on the combined candidate", async () => {
    const { report } = await run();
    const hybrid = byTitle(report, "Hybrid: pocket binder on a drug-like scaffold");
    const a = byTitle(report, "Strong binder");
    const b = byTitle(report, "Drug-like candidate");

    expect(hybrid.origin).toBe("crossover");
    expect(hybrid.parentIds).toEqual([a.id, b.id]);
    // The parents are given in ranked order: the strong binder scored 70, the
    // drug-like candidate 65, so A is the first of the two.
    expect([a.id, b.id]).toEqual(["r0c1", "r0c2"]);
    expect(hybrid.id).toBe("x1");
    // A crossover has no single parent, so that field stays empty.
    expect(hybrid.parentId).toBeUndefined();
  });

  it("records what it took from each parent", async () => {
    const { report } = await run();
    const hybrid = byTitle(report, "Hybrid: pocket binder on a drug-like scaffold");
    expect(hybrid.inherited).toEqual([
      "the hydrophobic arm that fills the pocket",
      "the drug-like scaffold",
    ]);
  });

  it("says so plainly when the model did not name what it took", async () => {
    const { report } = await run({}, [{ ...HYBRID, from_a: undefined, from_b: undefined }]);
    const hybrid = byTitle(report, "Hybrid: pocket binder on a drug-like scaffold");
    expect(hybrid.inherited).toEqual(["unstated", "unstated"]);
  });

  it("measures the combination rather than crediting it with its parents' numbers", async () => {
    const { report } = await run();
    const hybrid = byTitle(report, "Hybrid: pocket binder on a drug-like scaffold");
    // Its own docking and its own drug-likeness, from the fake tools keyed on
    // the hybrid's structure, not either parent's.
    expect(hybrid.realNumbers).toMatchObject({ bestAffinityKcalPerMol: -9.2, qed: 0.74 });
    // 40 base, +30 for an affinity at or under -9, +15 for a QED over 0.67.
    expect(hybrid.score).toBe(85);
    expect(hybrid.tested).toMatchObject({ completeness: 100, depth: "thorough" });
  });

  it("beats both parents when it really does combine their strengths", async () => {
    // The whole point: neither parent could reach 85, and no refinement of
    // either one would have, because each was missing what the other had.
    const { report } = await run();
    expect(report.candidates[0].title).toBe("Hybrid: pocket binder on a drug-like scaffold");
    expect(report.topCandidate!.origin).toBe("crossover");
    expect(byTitle(report, "Strong binder").score).toBe(70);
    expect(byTitle(report, "Drug-like candidate").score).toBe(65);
  });

  /**
   * The rule that cannot be left to the model. Two established compounds do
   * not combine into a third established compound, so a crossover is always a
   * prediction, and no record may be looked up under any name it was given —
   * the hybrid here is named after celecoxib, which has 25 measured
   * bioactivities and two million adverse-event reports belonging to it.
   */
  it("treats a combination as a computational prediction whatever the model claims", async () => {
    const chembl = jest.fn(async () => ({
      chemblId: "CHEMBL118",
      compoundName: "celecoxib",
      activityCount: 25,
      topTargets: [],
      url: "https://example.invalid/",
    }));
    const fda = jest.fn(async () => ({
      adverse: { totalReports: 2_045_362, topReactions: [], queryUrl: "https://example.invalid/" },
    }));
    const scripted = scriptedClient([{ ...HYBRID, novel: false }]);
    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      client: scripted.client,
      domain: "drug",
      rounds: 1,
      candidatesPerRound: 2,
      crossoverCount: 1,
      labs: labsFor({
        fetchChemblBioactivity: chembl as unknown as ExplorerLabs["fetchChemblBioactivity"],
        fetchOpenFda: fda as unknown as ExplorerLabs["fetchOpenFda"],
      }),
    });
    const hybrid = byTitle(report, "Hybrid: pocket binder on a drug-like scaffold");

    // The proposal said novel: false. It is overridden, because the claim is
    // not the model's to make.
    expect(hybrid.novel).toBe(true);
    expect(hybrid.realNumbers.chemblActivities).toBeUndefined();
    expect(hybrid.realNumbers.faersReports).toBeUndefined();
    // Only the genuinely established parent was looked up.
    expect(chembl).toHaveBeenCalledTimes(1);
    expect(chembl).toHaveBeenCalledWith("celecoxib", expect.anything());
    expect(fda).toHaveBeenCalledTimes(1);
    // And the records it does not have are excluded from its coverage rather
    // than counted against it.
    expect(hybrid.tested.notApplicable).toHaveLength(1);
    expect(hybrid.tested.completeness).toBe(100);
  });

  it("counts the combination among the approaches tried", async () => {
    const { report } = await run();
    expect(report.attempted).toBe(3);
    expect(report.candidates).toHaveLength(3);
  });

  it("logs which two it combined", async () => {
    const { logs } = await run();
    expect(logs).toContain('Crossover: combining "Strong binder" and "Drug-like candidate".');
    expect(logs.some((line) => line.startsWith('Crossover candidate 1/1: "Hybrid'))).toBe(true);
  });

  it("asks for several combinations when told to, and numbers them apart", async () => {
    const { report } = await run({ crossoverCount: 2 }, [
      HYBRID,
      { ...HYBRID, title: "Hybrid, other way round", from_a: "the scaffold", from_b: "the arm" },
    ]);
    const crossovers = report.candidates.filter((candidate) => candidate.origin === "crossover");
    expect(crossovers.map((candidate) => candidate.id)).toEqual(["x1", "x2"]);
    expect(report.attempted).toBe(4);
  });

  it("clamps how many combinations it will ask for", async () => {
    const { report } = await run({ crossoverCount: 99 }, Array.from({ length: 9 }, (_, i) => ({ ...HYBRID, title: `Hybrid ${i}` })));
    expect(report.candidates.filter((candidate) => candidate.origin === "crossover")).toHaveLength(4);
  });
});

describe("when there is nothing to combine", () => {
  it("does not run at all unless asked", async () => {
    // Off by default: it costs a further model call and a further set of lab
    // runs, so the caller decides.
    const { report, prompts } = await run({ crossoverCount: undefined });
    expect(report.candidates.every((candidate) => candidate.origin !== "crossover")).toBe(true);
    expect(prompts).toHaveLength(1);
  });

  it("does nothing with only one candidate to work from", async () => {
    const scripted = scriptedClient();
    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      client: {
        chat: async (messages: any) => {
          const prompt = String(messages[messages.length - 1]?.content ?? "");
          scripted.prompts.push(prompt);
          if (prompt.includes("Two approaches scored highest")) throw new Error("should not be asked");
          return JSON.stringify({ candidates: [PARENTS[0]] });
        },
      },
      domain: "drug",
      rounds: 1,
      candidatesPerRound: 2,
      crossoverCount: 2,
      labs: labsFor(),
    });
    expect(report.candidates).toHaveLength(1);
    expect(report.attempted).toBe(1);
  });

  it("keeps the parents when the combination cannot be proposed", async () => {
    const logs: string[] = [];
    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      client: {
        chat: async (messages: any) => {
          const prompt = String(messages[messages.length - 1]?.content ?? "");
          if (prompt.includes("Two approaches scored highest")) return "I cannot combine these.";
          return JSON.stringify({ candidates: PARENTS });
        },
      },
      domain: "drug",
      rounds: 1,
      candidatesPerRound: 2,
      crossoverCount: 1,
      labs: labsFor(),
      logger: (message) => logs.push(message),
    });
    expect(report.candidates).toHaveLength(2);
    expect(report.attempted).toBe(2);
    expect(logs.some((line) => line.startsWith("Crossover proposal failed: No JSON in reply"))).toBe(true);
  });

  it("keeps a combination whose lab failed, and records why", async () => {
    const { report } = await run({}, [HYBRID]);
    expect(report.candidates).toHaveLength(3);

    const broken = await run({ labs: labsFor({ runDock: absent("Vina") }) });
    const hybrid = byTitle(broken.report, "Hybrid: pocket binder on a drug-like scaffold");
    expect(hybrid.failures).toEqual(["dock: Vina is not installed"]);
    expect(hybrid.tested.completeness).toBe(50);
  });

  it("does not combine once the run is cancelled", async () => {
    const controller = new AbortController();
    const prompts: string[] = [];
    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      client: {
        chat: async (messages: any) => {
          prompts.push(String(messages[messages.length - 1]?.content ?? ""));
          return JSON.stringify({ candidates: PARENTS });
        },
      },
      domain: "drug",
      rounds: 1,
      candidatesPerRound: 2,
      crossoverCount: 2,
      signal: controller.signal,
      labs: labsFor({
        runCheminfo: async (smiles: string) => {
          controller.abort();
          return cheminfo(drugLikeness[smiles] ?? 0.4);
        },
      }),
    });
    expect(report.candidates.every((candidate) => candidate.origin !== "crossover")).toBe(true);
    expect(prompts).toHaveLength(1);
  });
});

describe("what the report says about a combination", () => {
  const labResults = (candidates: unknown[]): LabResults =>
    ({
      domain: "drug",
      ran: {
        bioactivity: false, trials: false, targets: false, cheminfo: true, docking: true,
        circuit: false, physics: false, fda: false, protein: false, papers: false,
        market: false, unitEconomics: false, secEdgar: false, github: false,
        worldBank: false, math: false, engineering: false, europePmc: false,
        explorer: true, materials: false,
      },
      compounds: [],
      explorer: { rounds: 1, attempted: candidates.length, message: "", candidates },
    }) as unknown as LabResults;

  it("names both parents and calls the result a prediction", async () => {
    const { report } = await run();
    const text = describeLabResults(
      labResults(
        report.candidates.map((candidate) => ({
          id: candidate.id,
          round: candidate.round,
          parentId: candidate.parentId,
          origin: candidate.origin,
          parentIds: candidate.parentIds,
          inherited: candidate.inherited,
          title: candidate.title,
          rationale: candidate.rationale,
          domain: String(candidate.domain),
          score: candidate.score,
          outcomes: candidate.outcomes,
          realNumbers: candidate.realNumbers,
          novel: candidate.novel,
          smiles: candidate.smiles,
          tested: candidate.tested,
        }))
      )
    );
    expect(text).toContain('combined from "Strong binder" and "Drug-like candidate"');
    expect(text).toContain("1 of these is a combination of the two best-scoring approaches");
    expect(text).toContain("the hydrophobic arm that fills the pocket + the drug-like scaffold");
    expect(text).toContain("A combination has never been built or tested by anyone");
    expect(text).toContain("every figure for it is a computational prediction, and it must be reported as one");
    // It is also still marked as a newly designed structure, as before.
    expect(text).toContain("newly designed, never synthesised");
  });

  it("says nothing about combinations when there were none", async () => {
    const { report } = await run({ crossoverCount: undefined });
    const text = describeLabResults(
      labResults(
        report.candidates.map((candidate) => ({
          id: candidate.id, round: candidate.round, title: candidate.title, rationale: candidate.rationale,
          domain: String(candidate.domain), score: candidate.score, outcomes: candidate.outcomes,
          realNumbers: candidate.realNumbers, novel: candidate.novel, origin: candidate.origin,
          tested: candidate.tested,
        }))
      )
    );
    expect(text).not.toContain("combination");
    expect(text).not.toContain("combined from");
  });
});
