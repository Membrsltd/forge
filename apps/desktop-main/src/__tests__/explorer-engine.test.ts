import { runAutonomousExplorer, type ExplorerLabs } from "../labs/explorer.js";
import type { ParsedIdeaInput } from "../db.js";

/**
 * Drive the autonomous explorer end to end with nothing real behind it.
 *
 * The explorer is the most expensive thing Forge does and, until the tools
 * became injectable, the least examined: exercising it meant an API key, a
 * working RDKit, AutoDock Vina, a GPU for Boltz-2 and a network, so in
 * practice nobody exercised it. What it actually does is a loop — propose,
 * measure, score, keep the best, propose refinements of those — and a loop is
 * exactly the kind of thing that reads correctly and behaves wrongly. Two real
 * defects already found in it were of that shape: every chemistry candidate
 * tying at 50 so the second round had no hill to climb, and an invented
 * molecule inheriting its parent compound's two million adverse-event reports.
 * Neither is visible in any single function.
 *
 * So these tests put fakes in place of the labs and a scripted reply in place
 * of the model, and assert on what comes out: the scores, their order, which
 * tools each candidate's data reached, what the second round was told about
 * the first, and what the person is finally shown. No API key, no network, no
 * Python, no GPU, and the whole suite runs in milliseconds.
 *
 * They pin today's behaviour, including two things that are wrong today and
 * are marked where they appear: the round count in the closing message is
 * always pluralised backwards, and `attempted` counts candidates that were
 * later discarded as duplicates.
 */

const idea: ParsedIdeaInput = {
  title: "A longer-lasting anti-inflammatory",
  summary: "Something for joint pain that does not have to be taken three times a day.",
  constraints: ["oral dose", "once daily"],
  assumptions: [],
  targetUsers: ["people with osteoarthritis"],
  environment: [],
  risks: [],
};

/** A lab that is not available in this test, reported the way a real one fails. */
const unavailable = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

const capabilities = (over: Partial<Record<string, boolean>> = {}) => ({
  python: "/fake/python3",
  pythonVersion: "3.11.0",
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
  ...over,
});

const cox2 = {
  key: "cox2",
  label: "COX-2",
  description: "Cyclo-oxygenase 2",
  uniprot: "P35354",
  pdb: "5KIR",
  diseaseHints: ["pain", "inflammation"],
  referenceLigand: "celecoxib",
};

/**
 * Every tool missing unless a test supplies it. A test that forgets to fake
 * something it needs therefore gets a recorded failure and a visible gap in
 * the numbers, which is how a real machine without that toolkit behaves — not
 * a silent pass.
 */
const makeLabs = (over: Partial<ExplorerLabs> = {}): ExplorerLabs => ({
  listTargets: () => [cox2],
  probeLabs: async () => capabilities(),
  runCheminfo: unavailable("RDKit"),
  runDock: unavailable("Vina"),
  runAlphaFoldDock: unavailable("AlphaFold docking"),
  runMaterialLookup: unavailable("the materials table"),
  runPhysicsCheck: unavailable("the units check"),
  runCircuit: unavailable("the circuit solver"),
  runCircuitDynamic: unavailable("the dynamic circuit solver"),
  runMarketSize: unavailable("the market model"),
  runUnitEconomics: unavailable("the unit economics model"),
  runMathSolve: unavailable("SymPy"),
  runMathConjecture: unavailable("the conjecture checker"),
  runMathDiscover: unavailable("the relation search"),
  runBeamBending: unavailable("the beam lab"),
  runColumnBuckling: unavailable("the column lab"),
  runHeatConduction: unavailable("the heat lab"),
  runBoltz2: unavailable("Boltz-2"),
  runUniprotSequence: unavailable("the UniProt lookup"),
  fetchChemblBioactivity: unavailable("ChEMBL"),
  fetchClinicalTrials: unavailable("ClinicalTrials.gov"),
  fetchOpenFda: unavailable("openFDA"),
  fetchSecEdgar: unavailable("SEC EDGAR"),
  ...over,
});

const cheminfoFor = (qed: number, breaks: string[] = []) => ({
  smilesCanonical: "CC(=O)Oc1ccccc1C(=O)O",
  molecularWeight: 180.16,
  logP: 1.19,
  hBondDonors: 1,
  hBondAcceptors: 4,
  polarSurfaceArea: 63.6,
  rotatableBonds: 3,
  heavyAtoms: 13,
  qedDrugLikeness: qed,
  lipinskiBreaks: breaks,
  veberBreaks: [],
  structuralAlerts: [],
  predictedLogBb: -0.2,
  likelyCrossesBloodBrainBarrier: false,
});

const dockFor = (bestAffinity: number) => ({
  target: { key: cox2.key, label: cox2.label, uniprot: cox2.uniprot, pdb: cox2.pdb },
  smiles: "CC(=O)Oc1ccccc1C(=O)O",
  bestAffinity,
  poses: [{ affinityKcalPerMol: bestAffinity }],
  exhaustiveness: 8,
  seconds: 2.4,
});

/** A model that answers each round with whatever the script holds for it. */
const scriptedClient = (replies: string[]) => {
  const prompts: string[] = [];
  const options: unknown[] = [];
  return {
    prompts,
    options,
    client: {
      chat: async (messages: any, opts?: any) => {
        prompts.push(String(messages[messages.length - 1]?.content ?? ""));
        options.push(opts);
        const reply = replies[prompts.length - 1];
        if (reply === undefined) throw new Error("the model ran out of scripted replies");
        return reply;
      },
    },
  };
};

const candidatesJson = (candidates: unknown[]) => JSON.stringify({ candidates });

describe("the autonomous explorer, driven end to end", () => {
  describe("a drug run over two rounds", () => {
    /**
     * The scripted run: round one proposes a known compound and one the model
     * invented; round two refines the winner. Every number the candidates are
     * scored on comes from a fake tool, so the assertions below are about the
     * engine and nothing else.
     */
    const run = async (over: Partial<ExplorerLabs> = {}) => {
      const chembl = jest.fn(async () => ({
        chemblId: "CHEMBL118",
        compoundName: "celecoxib",
        activityCount: 25,
        topTargets: [],
        url: "https://www.ebi.ac.uk/chembl/compound_report_card/CHEMBL118/",
      }));
      const fda = jest.fn(async () => ({
        adverse: { totalReports: 2_045_362, topReactions: [], queryUrl: "https://api.fda.gov/" },
      }));
      const trials = jest.fn(async () => ({ totalCount: 412, trials: [], queryUrl: "https://clinicaltrials.gov/" }));
      const affinities: Record<string, number> = {
        "known-celecoxib": -8.2,
        "invented-sulfone": -9.5,
        "invented-sulfone-fluorinated": -9.8,
      };
      const qeds: Record<string, number> = {
        "known-celecoxib": 0.55,
        "invented-sulfone": 0.72,
        "invented-sulfone-fluorinated": 0.69,
      };
      let lastSmiles = "";
      const labs = makeLabs({
        fetchChemblBioactivity: chembl as unknown as ExplorerLabs["fetchChemblBioactivity"],
        fetchOpenFda: fda as unknown as ExplorerLabs["fetchOpenFda"],
        fetchClinicalTrials: trials as unknown as ExplorerLabs["fetchClinicalTrials"],
        runCheminfo: async (smiles: string) => {
          lastSmiles = smiles;
          return cheminfoFor(qeds[smiles] ?? 0.3);
        },
        runDock: async (smiles: string) => dockFor(affinities[smiles] ?? -5.5),
        ...over,
      });
      const scripted = scriptedClient([
        candidatesJson([
          {
            title: "Celecoxib, once daily",
            rationale: "An established COX-2 inhibitor at a reformulated dose.",
            smiles: "known-celecoxib",
            name: "celecoxib",
            novel: false,
            receptor_key: "cox2",
            disease: "osteoarthritis",
          },
          {
            title: "Celecoxib sulfonamide to sulfone swap",
            rationale: "Replacing the sulfonamide with a sulfone should slow clearance.",
            smiles: "invented-sulfone",
            name: "celecoxib sulfone analogue",
            novel: true,
            receptor_key: "cox2",
            disease: "osteoarthritis",
          },
        ]),
        candidatesJson([
          {
            title: "Fluorinated sulfone analogue",
            rationale: "Fluorine at the para position to block the main metabolic site.",
            smiles: "invented-sulfone-fluorinated",
            name: "fluorinated celecoxib sulfone",
            novel: true,
            receptor_key: "cox2",
            parent_title: "Celecoxib sulfonamide to sulfone swap",
          },
        ]),
      ]);
      const logs: string[] = [];
      const report = await runAutonomousExplorer({
        parsedIdea: idea,
        client: scripted.client,
        domain: "drug",
        rounds: 2,
        candidatesPerRound: 2,
        keepTopPerRound: 1,
        labs,
        logger: (message) => logs.push(message),
      });
      return { report, logs, prompts: scripted.prompts, options: scripted.options, chembl, fda, trials, lastSmiles: () => lastSmiles };
    };

    it("scores every candidate on the numbers the tools returned", async () => {
      const { report } = await run();
      const byTitle = Object.fromEntries(report.candidates.map((candidate) => [candidate.title, candidate]));

      // 40 base, +20 for an affinity at or under -7, +8 for a QED of 0.55,
      // +10 for having measured bioactivities, +5 for post-market reports.
      expect(byTitle["Celecoxib, once daily"].score).toBe(83);
      // 40 base, +30 for an affinity at or under -9, +15 for a QED over 0.67,
      // and nothing from the databases, because it does not exist.
      expect(byTitle["Celecoxib sulfonamide to sulfone swap"].score).toBe(85);
      expect(byTitle["Fluorinated sulfone analogue"].score).toBe(85);
    });

    it("reports what was measured, not what the model claimed", async () => {
      const { report } = await run();
      const invented = report.candidates.find((candidate) => candidate.title === "Celecoxib sulfonamide to sulfone swap")!;
      expect(invented.realNumbers).toMatchObject({
        qed: 0.72,
        bestAffinityKcalPerMol: -9.5,
        receptorLabel: "COX-2",
        receptorSource: "bundled",
        lipinskiBreaks: 0,
      });
      expect(invented.outcomes).toEqual(["Vina best affinity -9.5 kcal/mol", "QED 0.72"]);
      expect(invented.failures).toBeUndefined();
    });

    it("gives an invented structure no records found under a name it does not own", async () => {
      // The defect this prevents was measured: an invented analogue credited
      // with 25 ChEMBL bioactivities and 2,045,362 adverse-event reports, every
      // figure real and every one belonging to celecoxib.
      const { report, chembl, fda, trials } = await run();
      expect(chembl).toHaveBeenCalledTimes(1);
      expect(chembl).toHaveBeenCalledWith("celecoxib", expect.anything());
      expect(fda).toHaveBeenCalledTimes(1);
      expect(trials).toHaveBeenCalledTimes(1);

      const invented = report.candidates.filter((candidate) => candidate.novel);
      expect(invented).toHaveLength(2);
      for (const candidate of invented) {
        expect(candidate.realNumbers.chemblActivities).toBeUndefined();
        expect(candidate.realNumbers.faersReports).toBeUndefined();
        expect(candidate.realNumbers.trials).toBeUndefined();
      }
      // And the flag survives into the report, so it can be presented as a
      // prediction rather than as a substance someone has made.
      expect(report.candidates.find((candidate) => candidate.title === "Celecoxib, once daily")!.novel).toBe(false);
    });

    it("orders candidates by score and names the best one", async () => {
      const { report } = await run();
      expect(report.candidates.map((candidate) => candidate.score)).toEqual([85, 85, 83]);
      expect(report.topCandidate!.score).toBe(85);
      expect(report.attempted).toBe(3);
      expect(report.rounds).toBe(2);
    });

    it("tells round two what round one measured, and asks for refinements of it", async () => {
      const { prompts } = await run();
      expect(prompts).toHaveLength(2);

      // Round one gets the idea, the receptor allowlist and the schema.
      expect(prompts[0]).toContain("A longer-lasting anti-inflammatory");
      expect(prompts[0]).toContain("Propose 2 genuinely different candidate approaches");
      expect(prompts[0]).toContain("- cox2: COX-2 — pain, inflammation");
      expect(prompts[0]).toContain('"receptor_key"');

      // Round two is seeded with the winner and its real numbers, and asks for
      // one change per variant rather than a fresh set.
      expect(prompts[1]).toContain("These top-scoring approaches already ran:");
      expect(prompts[1]).toContain(
        "- Celecoxib sulfonamide to sulfone swap: scored 85/100, outcomes: Vina best affinity -9.5 kcal/mol; QED 0.72"
      );
      expect(prompts[1]).toContain("Generate 2 REFINED variants");
      // The loser is not carried forward: keepTopPerRound was 1.
      expect(prompts[1]).not.toContain("Celecoxib, once daily");
    });

    it("links a refinement back to the candidate it came from", async () => {
      const { report } = await run();
      const parent = report.candidates.find((candidate) => candidate.title === "Celecoxib sulfonamide to sulfone swap")!;
      const child = report.candidates.find((candidate) => candidate.title === "Fluorinated sulfone analogue")!;
      expect(child.round).toBe(2);
      expect(child.parentId).toBe(parent.id);
      expect(parent.id).toBe("r0c2");
      expect(child.id).toBe("r1c1");
    });

    it("keeps a candidate whose lab failed, and records why", async () => {
      const { report } = await run({ runCheminfo: unavailable("RDKit") });
      const invented = report.candidates.find((candidate) => candidate.title === "Celecoxib sulfonamide to sulfone swap")!;
      // Docking still ran and still counted.
      expect(invented.realNumbers.bestAffinityKcalPerMol).toBe(-9.5);
      expect(invented.realNumbers.qed).toBeUndefined();
      expect(invented.failures).toEqual(["cheminfo: RDKit is not installed"]);
      // 40 base + 30 for the affinity, with nothing for a drug-likeness that
      // was never measured.
      expect(invented.score).toBe(70);
    });

    it("docks the largest fragment of a multi-component structure", async () => {
      // A salt or co-crystal arrives as "acid.counterion"; docking the whole
      // string would be meaningless, so the heaviest part is what binds.
      const docked: string[] = [];
      const { report } = await run({
        runDock: async (smiles: string) => {
          docked.push(smiles);
          return dockFor(-7.1);
        },
        runCheminfo: async () => cheminfoFor(0.5),
      });
      expect(report.candidates.length).toBe(3);
      expect(docked.every((smiles) => !smiles.includes("."))).toBe(true);
    });

    it("sends the model the whole budget in one request", async () => {
      const { options } = await run();
      expect(options[0]).toMatchObject({ maxTokens: 9000 });
    });

    it("summarises the run in a sentence, with the winner in it", async () => {
      const { report } = await run();
      // Pinned as it is, including the backwards plural: with seeds in hand it
      // says "2 round", and only the no-candidate case says "rounds".
      expect(report.message).toBe(
        'Autonomous exploration tried 3 approaches across 2 round. Best: "Celecoxib sulfonamide to sulfone swap" at 85/100 with real tools.'
      );
    });

    it("logs each candidate as it is measured", async () => {
      const { logs } = await run();
      expect(logs[0]).toBe("Round 1: asking AI for 2 diverse candidates.");
      expect(logs[1]).toContain('Round 1 candidate 1/2: "Celecoxib, once daily" → 83/100');
      expect(logs[1]).toContain("Vina best affinity -8.2 kcal/mol");
      expect(logs[3]).toBe("Round 2: asking AI for 2 diverse candidates.");
    });
  });

  describe("measurement decides, in every domain that has a rubric", () => {
    const oneRound = async (domain: Parameters<typeof runAutonomousExplorer>[0]["domain"], proposal: unknown, labs: Partial<ExplorerLabs>) => {
      const scripted = scriptedClient([candidatesJson([proposal])]);
      return runAutonomousExplorer({
        parsedIdea: idea,
        client: scripted.client,
        domain,
        rounds: 1,
        candidatesPerRound: 2,
        labs: makeLabs(labs),
      });
    };

    it("scores a chemistry candidate that will not parse as a failed measurement, not a missing one", async () => {
      // An unparseable structure is a real result: whoever proposed it,
      // it is not a molecule.
      const report = await oneRound(
        "chemistry",
        { title: "An impossible ring", rationale: "Five bonds to carbon.", smiles: "C(C)(C)(C)(C)C", novel: true },
        { runCheminfo: unavailable("RDKit: explicit valence for atom # 0 C, 5, is greater than permitted") }
      );
      expect(report.candidates[0].score).toBe(15);
      expect(report.candidates[0].outcomes).toEqual(["structure could not be parsed as a molecule"]);
      expect(report.candidates[0].realNumbers.smilesParsed).toBe(false);
      expect(report.candidates[0].failures![0]).toContain("explicit valence");
    });

    it("scores a chemistry candidate that does parse on what RDKit and the materials table found", async () => {
      const report = await oneRound(
        "chemistry",
        { title: "A fluoropolymer coating", rationale: "Low friction.", smiles: "FC(F)=C(F)F", material: "PTFE" },
        {
          runCheminfo: async () => cheminfoFor(0.71),
          runMaterialLookup: async () => ({
            key: "ptfe",
            query: "PTFE",
            source: "curated" as const,
            provenance: "curated table",
            densityKgPerM3: 2200,
          }),
        }
      );
      // 40 base, +10 for parsing, +20 for a QED over 0.67, +10 for a material
      // that resolved to real properties.
      expect(report.candidates[0].score).toBe(80);
      expect(report.candidates[0].outcomes).toEqual([
        "structure parses as a valid molecule",
        "QED 0.71",
        "material ptfe found with real properties",
      ]);
    });

    it("marks a physics candidate down when the formula does not reach the target", async () => {
      const matches = await oneRound(
        "physics",
        { title: "Radiative panel", rationale: "Sky-facing emitter.", formula: "a*b", substitutions: { a: "2*m", b: "3*m" }, target: "6*m**2" },
        { runPhysicsCheck: async () => ({ formula: "a*b", dimensionsMatch: true, ratioActualOverTarget: 1.02, siValue: "6.12 m**2", withinTolerance: true }) }
      );
      // 40 base, +20 for the dimensions agreeing, +30 for landing within 10%.
      expect(matches.candidates[0].score).toBe(90);
      expect(matches.candidates[0].outcomes).toEqual(["formula matches target within 10%"]);

      const misses = await oneRound(
        "physics",
        { title: "Undersized panel", rationale: "Same idea, smaller.", formula: "a*b", substitutions: { a: "1*m", b: "1*m" }, target: "6*m**2" },
        { runPhysicsCheck: async () => ({ formula: "a*b", dimensionsMatch: false, ratioActualOverTarget: 0.17, siValue: "1 m**2", withinTolerance: false }) }
      );
      // 40 base, -20 for the dimensions disagreeing, -15 for being well off.
      expect(misses.candidates[0].score).toBe(5);
      expect(misses.candidates[0].outcomes).toEqual(["formula off by 0.17× — real-world won't match target"]);
    });

    it("scores a business candidate on its own economics", async () => {
      const report = await oneRound(
        "business",
        {
          title: "Subscription brace fitting",
          rationale: "Recurring revenue on a one-off product.",
          competitors_search_term: "orthopaedic brace subscription",
          market: { population: { low: 1e6, likely: 2e6, high: 3e6 } },
          unit_economics: { arpu_per_month: 30, gross_margin_pct: 70, churn_per_month: 0.03, cac: 120 },
        },
        {
          fetchSecEdgar: async () => ({
            totalMatches: 14,
            hits: [{ companyName: "BRACE HEALTH INC  (0001234567)", form: "10-K", fileDate: "2025-02-01", url: "https://sec.gov/x" }],
            queryUrl: "https://efts.sec.gov/",
          }),
          runMarketSize: async () => ({ som: { median: 1_200_000 }, tam: { median: 90_000_000 }, currency: "GBP" }),
          runUnitEconomics: async () => ({ ltv_to_cac: 4.2, payback_months: 9, verdict: "healthy" }),
        }
      );
      // 40 base, +30 for an LTV/CAC at or over 3, +15 for payback inside a year.
      expect(report.candidates[0].score).toBe(85);
      expect(report.candidates[0].outcomes).toEqual([
        "LTV/CAC 4.2 (healthy)",
        "payback 9 months",
        "SOM median 1,200,000",
      ]);
      expect(report.candidates[0].realNumbers).toMatchObject({
        secFilings: 14,
        secTopCompanies: ["BRACE HEALTH INC"],
        somMedian: 1_200_000,
      });
    });
  });

  describe("the deep-learning verification pass", () => {
    /**
     * Two candidates docked against AlphaFold-predicted structures, then
     * re-scored by a second, slower model. The question the pass answers is
     * whether the two agree on the ordering — not whether either number is a
     * potency, which it is not.
     */
    const run = async (logIc50: Record<string, number>, over: { allowMsaServer?: boolean; canBoltz2?: boolean } = {}) => {
      const scripted = scriptedClient([
        candidatesJson([
          { title: "Ligand A", rationale: "A.", smiles: "ligand-a", name: "A", novel: true, receptor_key: null, alphafold_target: "P37231" },
          { title: "Ligand B", rationale: "B.", smiles: "ligand-b", name: "B", novel: true, receptor_key: null, alphafold_target: "P37231" },
        ]),
      ]);
      const vina: Record<string, number> = { "ligand-a": -9.5, "ligand-b": -8.0 };
      return runAutonomousExplorer({
        parsedIdea: idea,
        client: scripted.client,
        domain: "drug",
        rounds: 1,
        candidatesPerRound: 2,
        allowMsaServer: over.allowMsaServer ?? true,
        labs: makeLabs({
          probeLabs: async () => capabilities({ canBoltz2: over.canBoltz2 ?? true }),
          runCheminfo: async () => cheminfoFor(0.6),
          runAlphaFoldDock: async ({ smiles }) => ({
            target: { key: "P37231", label: "PPARG", uniprot: "P37231", pdb: "", description: "predicted" },
            smiles,
            bestAffinity: vina[smiles],
            poses: [{ affinityKcalPerMol: vina[smiles] }],
            exhaustiveness: 8,
            seconds: 3,
          }),
          runUniprotSequence: async () => ({ uniprot: "P37231", label: "PPARG", sequence: "MGETLGDS", length: 8 }),
          runBoltz2: async ({ smiles }) => ({
            backend: "boltz2" as const,
            log_ic50_um: logIc50[smiles],
            ic50_um: 10 ** logIc50[smiles],
            affinity_kcal_per_mol: -8.1,
            binder_probability: 0.31,
            ligand_iptm: 0.78,
          }),
        }),
      });
    };

    it("says so plainly when the two methods agree on which molecule is best", async () => {
      const report = await run({ "ligand-a": -1, "ligand-b": 0.5 });
      expect(report.message).toContain(
        "Boltz-2 ranked the same molecule first as the docking score did, across the top 2 — independent agreement on the ordering."
      );
      expect(report.message).toContain("not calibrated potencies");
    });

    it("says so just as plainly when they disagree", async () => {
      const report = await run({ "ligand-a": 0.5, "ligand-b": -1 });
      expect(report.message).toContain('Boltz-2 ranked "Ligand B" first while docking preferred "Ligand A"');
      expect(report.message).toContain("is not settled");
    });

    it("records the neural numbers under names that say what they are", async () => {
      const report = await run({ "ligand-a": -1, "ligand-b": 0.5 });
      const best = report.candidates.find((candidate) => candidate.title === "Ligand A")!;
      expect(best.realNumbers).toMatchObject({
        boltz2RelativeScore: -1,
        boltz2NotCalibrated: true,
        boltz2BinderProbability: 0.31,
        boltz2Rank: 1,
        boltz2OfShortlist: 2,
        boltz2RankedBest: true,
      });
      // Nothing is called an IC50 on its own, and no verdict is taken from the
      // binder probability: measured here, two marketed drugs came in at 29.7%
      // and 43.0%, so any threshold would reject them.
      expect(best.realNumbers.ic50).toBeUndefined();
      // And the score is untouched by the pass: 40 base, +30 for the docking
      // affinity, +8 for a QED of 0.6, and nothing at all for the neural
      // result, which is reported for the reader to weigh rather than counted.
      expect(best.score).toBe(78);
      const other = report.candidates.find((candidate) => candidate.title === "Ligand B")!;
      expect(other.score).toBe(68);
    });

    it("does not send a protein sequence anywhere without consent", async () => {
      const report = await run({ "ligand-a": -1, "ligand-b": 0.5 }, { allowMsaServer: false });
      expect(report.message).not.toContain("Boltz-2");
      for (const candidate of report.candidates) {
        expect(candidate.realNumbers.boltz2RelativeScore).toBeUndefined();
      }
    });

    it("skips the pass entirely when the machine cannot run it", async () => {
      const report = await run({ "ligand-a": -1, "ligand-b": 0.5 }, { canBoltz2: false });
      expect(report.message).not.toContain("Boltz-2");
    });
  });

  describe("what it does when it cannot explore", () => {
    it("asks for an AI connection rather than pretending to run", async () => {
      const report = await runAutonomousExplorer({ parsedIdea: idea, client: null, domain: "drug", labs: makeLabs() });
      expect(report).toEqual({
        message: "Autonomous exploration needs an AI connection.",
        rounds: 0,
        attempted: 0,
        candidates: [],
      });
    });

    it("names the domain it has no schema for", async () => {
      const scripted = scriptedClient([]);
      const report = await runAutonomousExplorer({
        parsedIdea: idea,
        client: scripted.client,
        domain: "software",
        labs: makeLabs(),
      });
      expect(report.message).toBe("Autonomous exploration does not yet have a domain schema for 'software'.");
      expect(report.candidates).toEqual([]);
      // And it does not spend a model call finding that out.
      expect(scripted.prompts).toHaveLength(0);
    });

    it("stops rather than guessing when the model does not answer with JSON", async () => {
      const scripted = scriptedClient(["I am sorry, I cannot help with designing pharmaceuticals."]);
      const logs: string[] = [];
      const report = await runAutonomousExplorer({
        parsedIdea: idea,
        client: scripted.client,
        domain: "drug",
        rounds: 2,
        labs: makeLabs(),
        logger: (message) => logs.push(message),
      });
      expect(report.candidates).toEqual([]);
      expect(report.attempted).toBe(0);
      expect(report.message).toBe("Autonomous exploration did not produce any candidates.");
      expect(logs.some((line) => line.startsWith("Round 1 proposal failed: No JSON in reply"))).toBe(true);
      // The second round is not attempted once the first produced nothing.
      expect(scripted.prompts).toHaveLength(1);
    });

    it("stops when the model returns an empty list", async () => {
      const scripted = scriptedClient([candidatesJson([])]);
      const logs: string[] = [];
      const report = await runAutonomousExplorer({
        parsedIdea: idea,
        client: scripted.client,
        domain: "drug",
        rounds: 3,
        labs: makeLabs(),
        logger: (message) => logs.push(message),
      });
      expect(report.candidates).toEqual([]);
      expect(logs).toContain("Round 1 produced no proposals.");
      expect(scripted.prompts).toHaveLength(1);
    });

    it("stops after one round when the machine has no labs at all", async () => {
      const scripted = scriptedClient([
        candidatesJson([{ title: "Anything", rationale: "r", smiles: "s", name: "n", receptor_key: "cox2" }]),
        candidatesJson([{ title: "Anything else", rationale: "r", smiles: "s", name: "n", receptor_key: "cox2" }]),
      ]);
      const report = await runAutonomousExplorer({
        parsedIdea: idea,
        client: scripted.client,
        domain: "drug",
        rounds: 2,
        labs: makeLabs({
          probeLabs: async () =>
            capabilities({ canCheminfo: false, canDock: false, canCircuit: false, canPhysics: false }),
        }),
      });
      // Scoring with no tools is guesswork, so it does not spend a second
      // round's worth of model calls doing it.
      expect(scripted.prompts).toHaveLength(1);
      expect(report.attempted).toBe(1);
    });

    it("gives up as soon as the run is cancelled", async () => {
      const controller = new AbortController();
      const scripted = scriptedClient([
        candidatesJson([
          { title: "First", rationale: "r", smiles: "a", name: "n", receptor_key: "cox2" },
          { title: "Second", rationale: "r", smiles: "b", name: "n", receptor_key: "cox2" },
          { title: "Third", rationale: "r", smiles: "c", name: "n", receptor_key: "cox2" },
        ]),
      ]);
      const report = await runAutonomousExplorer({
        parsedIdea: idea,
        client: scripted.client,
        domain: "drug",
        rounds: 2,
        candidatesPerRound: 3,
        signal: controller.signal,
        labs: makeLabs({
          runCheminfo: async () => {
            controller.abort();
            return cheminfoFor(0.5);
          },
          runDock: async () => dockFor(-7.5),
          fetchChemblBioactivity: async () => null,
          fetchOpenFda: async () => null,
        }),
      });
      expect(report.attempted).toBe(1);
      expect(scripted.prompts).toHaveLength(1);
    });
  });

  describe("housekeeping on the candidate list", () => {
    const withProposals = async (proposals: unknown[], over: Partial<Parameters<typeof runAutonomousExplorer>[0]> = {}) => {
      const scripted = scriptedClient([candidatesJson(proposals)]);
      const report = await runAutonomousExplorer({
        parsedIdea: idea,
        client: scripted.client,
        domain: "drug",
        rounds: 1,
        candidatesPerRound: 6,
        labs: makeLabs({
          runCheminfo: async () => cheminfoFor(0.5),
          runDock: async () => dockFor(-7.5),
          fetchChemblBioactivity: async () => null,
          fetchOpenFda: async () => null,
        }),
        ...over,
      });
      return { report, prompts: scripted.prompts };
    };

    it("shows one candidate when the model proposes the same thing twice", async () => {
      const { report } = await withProposals([
        { title: "Same idea", rationale: "first", smiles: "a", name: "n", receptor_key: "cox2" },
        { title: "SAME IDEA", rationale: "second, in different case", smiles: "b", name: "n", receptor_key: "cox2" },
        { title: "A different idea", rationale: "third", smiles: "c", name: "n", receptor_key: "cox2" },
      ]);
      expect(report.candidates.map((candidate) => candidate.title)).toEqual(["Same idea", "A different idea"]);
      // Pinned as it is, and wrong: `attempted` counts the duplicate, so the
      // closing sentence says three approaches were tried and two are shown.
      expect(report.attempted).toBe(3);
    });

    it("shortens a long title and rationale without cutting a word in half", async () => {
      const rationale = `${"Because the mechanism depends on a slow release profile. ".repeat(6)}And then some more.`;
      const { report } = await withProposals([
        { title: `A ${"very ".repeat(40)}long title`, rationale, smiles: "a", name: "n", receptor_key: "cox2" },
      ]);
      expect(report.candidates[0].title.length).toBeLessThanOrEqual(120);
      expect(report.candidates[0].title.endsWith("…")).toBe(true);
      expect(report.candidates[0].rationale.length).toBeLessThanOrEqual(240);
      expect(report.candidates[0].rationale.endsWith(".")).toBe(true);
      expect(report.candidates[0].rationale).not.toContain("And then some");
    });

    it("names a candidate the model left unnamed", async () => {
      const { report } = await withProposals([{ rationale: "no title given", smiles: "a", name: "n", receptor_key: "cox2" }]);
      expect(report.candidates[0].title).toBe("Candidate 1");
    });

    it("ignores proposals past the number it asked for", async () => {
      const { report } = await withProposals(
        [1, 2, 3, 4].map((n) => ({ title: `Idea ${n}`, rationale: "r", smiles: "a", name: "n", receptor_key: "cox2" })),
        { candidatesPerRound: 2 }
      );
      expect(report.candidates.map((candidate) => candidate.title)).toEqual(["Idea 1", "Idea 2"]);
    });

    it("clamps the depth the caller asked for to what the engine supports", async () => {
      const { prompts } = await withProposals(
        [{ title: "Only one", rationale: "r", smiles: "a", name: "n", receptor_key: "cox2" }],
        { rounds: 0, candidatesPerRound: 500 }
      );
      // Rounds floor at 1 and candidates ceiling at 25.
      expect(prompts).toHaveLength(1);
      expect(prompts[0]).toContain("Propose 25 genuinely different candidate approaches");
    });
  });
});
