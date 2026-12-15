import { measureCoverage, describeCoverage } from "../labs/candidate-coverage.js";
import { runAutonomousExplorer, type ExplorerLabs } from "../labs/explorer.js";
import { describeLabResults } from "../labs/agent.js";
import type { LabResults, ParsedIdeaInput } from "../db.js";

/**
 * How completely a candidate was tested, as distinct from how well it did.
 *
 * The explorer's score says how good the numbers were and nothing about how
 * many numbers there were. A drug candidate whose structure parsed and nothing
 * else reaches 55; one parsed, docked, and matched against measured
 * bioactivities, adverse-event reports and registered trials can land near 55
 * on a weaker set of figures. Those are not the same claim, and the report
 * presented them identically — two numbers out of a hundred, side by side, one
 * resting on a single measurement and the other on five.
 *
 * These tests cover the count itself, the two judgements inside it, and the
 * effect it has on the ranking. Offline throughout: no key, no network, no
 * Python.
 */

describe("counting how completely a candidate was tested", () => {
  it("counts a fully measured known compound as thorough", () => {
    const coverage = measureCoverage({
      domain: "drug",
      novel: false,
      realNumbers: {
        qed: 0.55,
        bestAffinityKcalPerMol: -8.2,
        chemblActivities: 25,
        faersReports: 2_045_362,
        trials: 412,
      },
    });
    expect(coverage.completeness).toBe(100);
    expect(coverage.depth).toBe("thorough");
    expect(coverage.missing).toEqual([]);
    expect(coverage.measured).toHaveLength(5);
  });

  it("counts a candidate that was only parsed as thin", () => {
    const coverage = measureCoverage({ domain: "drug", novel: false, realNumbers: { qed: 0.71 } });
    // One of five, and the four that are missing are named.
    expect(coverage.completeness).toBe(20);
    expect(coverage.depth).toBe("thin");
    expect(coverage.measured).toEqual(["drug-likeness computed from the structure (RDKit)"]);
    expect(coverage.missing).toEqual([
      "binding affinity against a protein (docking)",
      "measured bioactivities (ChEMBL)",
      "post-market adverse-event reports (openFDA)",
      "registered clinical trials",
    ]);
  });

  /**
   * The judgement that matters most. An invented molecule has no records
   * because nobody has made it; counting their absence against it would mark
   * down exactly the candidates this tool exists to produce.
   */
  it("does not count missing records against a structure nobody has made", () => {
    const invented = measureCoverage({
      domain: "drug",
      novel: true,
      realNumbers: { qed: 0.72, bestAffinityKcalPerMol: -9.5 },
    });
    expect(invented.completeness).toBe(100);
    expect(invented.depth).toBe("thorough");
    expect(invented.measured).toHaveLength(2);
    expect(invented.missing).toEqual([]);
    expect(invented.notApplicable).toEqual([
      "measured records (ChEMBL, openFDA, registered trials) — nothing has been measured on a structure nobody has made",
    ]);

    // The same two measurements on a known compound are two checks out of
    // five, because for a known compound the records could have been found.
    const known = measureCoverage({
      domain: "drug",
      novel: false,
      realNumbers: { qed: 0.72, bestAffinityKcalPerMol: -9.5 },
    });
    expect(known.completeness).toBe(40);
    expect(known.notApplicable).toEqual([]);
  });

  /**
   * The other judgement. A proposal that named no receptor was not docked, and
   * that is a hole in the evidence rather than a neutral omission — otherwise
   * proposing less would score as being tested more.
   */
  it("counts a check the candidate never set up as a gap, not an exemption", () => {
    const noReceptor = measureCoverage({ domain: "drug", novel: true, realNumbers: { qed: 0.6 } });
    expect(noReceptor.completeness).toBe(50);
    expect(noReceptor.missing).toEqual(["binding affinity against a protein (docking)"]);
    // It is not excused as inapplicable.
    expect(noReceptor.notApplicable).not.toContain("binding affinity against a protein (docking)");
  });

  it("treats a lab that crashed exactly like one that never ran", () => {
    // The evidence is equally thin either way; why it is thin is recorded
    // against the candidate separately, in `failures`.
    const crashed = measureCoverage({ domain: "physics", realNumbers: {} });
    expect(crashed.completeness).toBe(0);
    expect(crashed.depth).toBe("thin");
    expect(crashed.missing).toEqual([
      "units and dimensions checked (SymPy)",
      "computed value compared with the target",
    ]);
  });

  it("counts an unparseable structure as a real result, measured", () => {
    // Chemistry scores this 15 out of 100 because it is not a molecule. That
    // is a finding, and the check that produced it did run.
    const coverage = measureCoverage({ domain: "chemistry", novel: true, realNumbers: { smilesParsed: false } });
    expect(coverage.measured).toEqual([]);
    expect(coverage.missing).toContain("structure parsed as a valid molecule (RDKit)");
    expect(coverage.completeness).toBe(0);
  });

  it("holds a circuit to the analysis it asked for, not to all three", () => {
    const sweep = measureCoverage({
      domain: "circuit",
      realNumbers: { circuitAnalysis: "ac", circuitSummary: {}, cornerFrequencyHz: 1020 },
    });
    expect(sweep.completeness).toBe(100);
    expect(sweep.measured).toEqual(["frequency response solved", "corner frequency measured"]);

    const operatingPoint = measureCoverage({
      domain: "circuit",
      realNumbers: { vout: 4.98, targetVoltage: 5, totalPowerW: 0.3 },
    });
    expect(operatingPoint.completeness).toBe(100);
    expect(operatingPoint.measured).toContain("power budget computed");
  });

  it("does not invent a thermal problem for a candidate that has none", () => {
    const bracket = measureCoverage({
      domain: "engineering",
      realNumbers: { material: { key: "s275" }, safetyFactor: 2.6 },
    });
    expect(bracket.completeness).toBe(100);
    expect(bracket.notApplicable).toEqual(["conductive heat flow — this candidate describes no thermal path"]);

    const heatsink = measureCoverage({
      domain: "engineering",
      realNumbers: { material: { key: "al6061" }, safetyFactor: 3.0, heatFlowW: 42 },
    });
    expect(heatsink.measured).toContain("conductive heat flow computed");
    expect(heatsink.notApplicable).toEqual([]);
  });

  it("calls a half-measured candidate partial", () => {
    const coverage = measureCoverage({
      domain: "business",
      realNumbers: { somMedian: 4_000_000, ltvToCac: 4.2 },
    });
    expect(coverage.completeness).toBe(67);
    expect(coverage.depth).toBe("partial");
    expect(coverage.missing).toEqual(["competitors looked for in public filings (SEC EDGAR)"]);
  });

  it("says plainly when nothing testable was proposed", () => {
    const coverage = measureCoverage({ domain: "software", realNumbers: {} });
    expect(coverage.completeness).toBe(0);
    expect(coverage.depth).toBe("thin");
    expect(coverage.measured).toEqual([]);
    expect(coverage.missing).toEqual([]);
    expect(describeCoverage(coverage)).toBe(
      "Nothing testable was proposed, so there is no evidence here either way."
    );
  });

  it("describes coverage in a sentence that names what is missing", () => {
    const coverage = measureCoverage({ domain: "physics", realNumbers: { dimensionsMatch: true } });
    expect(describeCoverage(coverage)).toBe(
      "Tested on 1 of 2 checks that apply to it (50%). Not measured: computed value compared with the target."
    );
  });

  it("never reports completeness outside 0 to 100", () => {
    const cases: { domain: LabResults["domain"]; realNumbers: Record<string, unknown>; novel?: boolean }[] = [
      { domain: "drug", realNumbers: {}, novel: true },
      { domain: "drug", realNumbers: {}, novel: false },
      { domain: "math", realNumbers: { solved: true, claimVerdict: "refuted", relationVerdict: "no_relation" } },
      { domain: "general", realNumbers: {} },
      { domain: undefined, realNumbers: { qed: 1 } },
    ];
    for (const input of cases) {
      const coverage = measureCoverage(input);
      expect(coverage.completeness).toBeGreaterThanOrEqual(0);
      expect(coverage.completeness).toBeLessThanOrEqual(100);
    }
  });
});

// ----------------------------------------------------- inside a real run

const idea: ParsedIdeaInput = {
  title: "A longer-lasting anti-inflammatory",
  summary: "Something for joint pain that does not have to be taken three times a day.",
  constraints: [],
  assumptions: [],
  targetUsers: [],
  environment: [],
  risks: [],
};

const absent = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

const cox2 = {
  key: "cox2",
  label: "COX-2",
  description: "Cyclo-oxygenase 2",
  uniprot: "P35354",
  pdb: "5KIR",
  diseaseHints: ["pain"],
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

const labsFor = (over: Partial<ExplorerLabs>): ExplorerLabs =>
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
    runCheminfo: async () => cheminfo(0.5),
    runDock: absent("Vina"),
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

const singleRound = (candidates: unknown[]) => ({
  chat: async () => JSON.stringify({ candidates }),
});

describe("the explorer attaches and uses the count", () => {
  const run = (candidates: unknown[], over: Partial<ExplorerLabs> = {}) =>
    runAutonomousExplorer({
      parsedIdea: idea,
      client: singleRound(candidates),
      domain: "drug",
      rounds: 1,
      candidatesPerRound: 4,
      labs: labsFor(over),
    });

  it("records the count on every candidate it returns", async () => {
    const report = await run([
      { title: "Docked and parsed", rationale: "r", smiles: "a", name: "n", novel: true, receptor_key: "cox2" },
    ], {
      runDock: async () => ({
        target: { key: "cox2", label: "COX-2", uniprot: "P35354", pdb: "5KIR" },
        smiles: "a",
        bestAffinity: -9.1,
        poses: [{ affinityKcalPerMol: -9.1 }],
        exhaustiveness: 8,
        seconds: 1,
      }),
    });
    expect(report.candidates[0].tested).toMatchObject({ completeness: 100, depth: "thorough" });
    expect(report.candidates[0].tested.measured).toEqual([
      "drug-likeness computed from the structure (RDKit)",
      "binding affinity against a protein (docking)",
    ]);
  });

  it("marks a candidate whose docking failed as less completely tested", async () => {
    const report = await run([
      { title: "Parsed only", rationale: "r", smiles: "a", name: "n", novel: true, receptor_key: "cox2" },
    ]);
    const candidate = report.candidates[0];
    expect(candidate.failures).toEqual(["dock: Vina is not installed"]);
    expect(candidate.tested.completeness).toBe(50);
    expect(candidate.tested.depth).toBe("partial");
    expect(candidate.tested.missing).toEqual(["binding affinity against a protein (docking)"]);
  });

  /**
   * The point of the whole exercise. Two candidates, the same score, one of
   * them backed by twice the evidence. Before this the order was whichever way
   * the model happened to list them.
   */
  it("puts the better-tested candidate first when two score the same", async () => {
    const report = await run(
      [
        // Docking fails for this one: 40 base + 15 for a QED over 0.67 = 55.
        { title: "Thin evidence", rationale: "r", smiles: "thin", name: "n", novel: true, receptor_key: "cox2" },
        // This one is docked at -5.2 (+10) with a QED of 0.7 (+15) and two
        // Lipinski violations (-10), which also lands on 55 — from two
        // measurements rather than one.
        { title: "Fuller evidence", rationale: "r", smiles: "full", name: "n", novel: true, receptor_key: "cox2" },
      ],
      {
        runCheminfo: async (smiles: string) =>
          smiles === "thin"
            ? cheminfo(0.7)
            : { ...cheminfo(0.7), lipinskiBreaks: ["molecular weight over 500", "logP over 5"] },
        runDock: async (smiles: string) => {
          if (smiles === "thin") throw new Error("Vina is not installed");
          return {
            target: { key: "cox2", label: "COX-2", uniprot: "P35354", pdb: "5KIR" },
            smiles,
            bestAffinity: -5.2,
            poses: [{ affinityKcalPerMol: -5.2 }],
            exhaustiveness: 8,
            seconds: 1,
          };
        },
      }
    );
    expect(report.candidates.map((candidate) => candidate.score)).toEqual([55, 55]);
    expect(report.candidates.map((candidate) => candidate.title)).toEqual(["Fuller evidence", "Thin evidence"]);
    expect(report.candidates.map((candidate) => candidate.tested.completeness)).toEqual([100, 50]);
    expect(report.topCandidate!.title).toBe("Fuller evidence");
  });

  it("leaves a genuinely higher score ahead of a better-tested one", async () => {
    // Coverage breaks ties; it does not outrank the measurements themselves.
    const report = await run(
      [
        { title: "Strong but thin", rationale: "r", smiles: "thin", name: "n", novel: true, receptor_key: "cox2" },
        { title: "Weak but thorough", rationale: "r", smiles: "full", name: "n", novel: true, receptor_key: "cox2" },
      ],
      {
        runCheminfo: async (smiles: string) => cheminfo(smiles === "thin" ? 0.9 : 0.3),
        runDock: async (smiles: string) => ({
          target: { key: "cox2", label: "COX-2", uniprot: "P35354", pdb: "5KIR" },
          smiles,
          bestAffinity: smiles === "thin" ? -9.9 : -4.0,
          poses: [{ affinityKcalPerMol: -1 }],
          exhaustiveness: 8,
          seconds: 1,
        }),
      }
    );
    expect(report.candidates[0].title).toBe("Strong but thin");
    expect(report.candidates[0].score).toBeGreaterThan(report.candidates[1].score);
  });

  it("counts coverage for a secondary domain on that domain's own checks", async () => {
    const report = await runAutonomousExplorer({
      parsedIdea: idea,
      client: {
        chat: async (messages: any) => {
          const prompt = String(messages[messages.length - 1]?.content ?? "");
          if (prompt.includes('"competitors_search_term"')) {
            return JSON.stringify({
              candidates: [
                {
                  title: "Sell it as a service",
                  rationale: "r",
                  market: { population: { low: 1, likely: 2, high: 3 } },
                  unit_economics: { arpu_per_month: 10, gross_margin_pct: 70, churn_per_month: 0.02, cac: 100 },
                },
              ],
            });
          }
          return JSON.stringify({ candidates: [] });
        },
      },
      domain: "drug",
      rounds: 1,
      candidatesPerRound: 2,
      secondaryDomains: ["business"],
      labs: labsFor({
        runMarketSize: async () => ({ som: { median: 1000 }, tam: { median: 5000 }, currency: "GBP" }),
        runUnitEconomics: async () => ({ ltv_to_cac: 3.5, payback_months: 10, verdict: "healthy" }),
      }),
    });
    const candidate = report.secondary![0].candidates[0];
    // Market size and unit economics measured; no competitor search term was
    // proposed, so the filings lookup is a gap.
    expect(candidate.tested.completeness).toBe(67);
    expect(candidate.tested.missing).toEqual(["competitors looked for in public filings (SEC EDGAR)"]);
  });
});

describe("what the report says about it", () => {
  const labResults = (candidates: unknown[]): LabResults =>
    ({
      domain: "drug",
      ran: {
        bioactivity: false, trials: false, targets: false, cheminfo: true, docking: false,
        circuit: false, physics: false, fda: false, protein: false, papers: false,
        market: false, unitEconomics: false, secEdgar: false, github: false,
        worldBank: false, math: false, engineering: false, europePmc: false,
        explorer: true, materials: false,
      },
      compounds: [],
      explorer: { rounds: 1, attempted: candidates.length, message: "", candidates },
    }) as unknown as LabResults;

  it("puts the evidence behind each score next to the score", () => {
    const text = describeLabResults(
      labResults([
        {
          id: "r0c1",
          round: 1,
          title: "A candidate",
          rationale: "r",
          domain: "drug",
          score: 55,
          outcomes: ["QED 0.7"],
          realNumbers: {},
          novel: true,
          tested: { measured: ["drug-likeness"], missing: ["docking"], notApplicable: [], completeness: 50, depth: "partial" },
        },
      ])
    );
    expect(text).toContain("tested on 1/2 checks");
    expect(text).toContain("The leading candidate was not tested on: docking.");
    expect(text).toContain("Weigh its score against how much was actually measured");
  });

  it("ranks a tie by evidence in the report too, not just in the data", () => {
    const text = describeLabResults(
      labResults([
        {
          id: "r0c1", round: 1, title: "Listed first, tested less", rationale: "r", domain: "drug",
          score: 70, outcomes: [], realNumbers: {}, novel: true,
          tested: { measured: ["a"], missing: ["b"], notApplicable: [], completeness: 50, depth: "partial" },
        },
        {
          id: "r0c2", round: 1, title: "Listed second, tested fully", rationale: "r", domain: "drug",
          score: 70, outcomes: [], realNumbers: {}, novel: true,
          tested: { measured: ["a", "b"], missing: [], notApplicable: [], completeness: 100, depth: "thorough" },
        },
      ])
    );
    expect(text).toContain('Best: "Listed second, tested fully"');
    expect(text.indexOf("Listed second, tested fully")).toBeLessThan(text.indexOf("Listed first, tested less"));
  });

  it("still reads correctly for a record saved before coverage existed", () => {
    // Older reports in the database have candidates with no `tested` field.
    const text = describeLabResults(
      labResults([
        {
          id: "r0c1", round: 1, title: "An older candidate", rationale: "r", domain: "drug",
          score: 61, outcomes: ["QED 0.6"], realNumbers: {},
        },
      ])
    );
    expect(text).toContain('Best: "An older candidate" at 61/100');
    expect(text).not.toContain("tested on");
    expect(text).not.toContain("was not tested on");
  });
});
