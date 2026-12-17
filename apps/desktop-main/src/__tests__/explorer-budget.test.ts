import {
  candidateDistance,
  compareCandidates,
  DEFAULT_EXPLORER_BUDGET_MS,
  DEFAULT_EXPLORER_CONCURRENCY,
  runAutonomousExplorer,
  scoreForDomain,
  selectDiverseSeeds,
  type ExplorerCandidate,
  type ExplorerLabs,
} from "../labs/explorer.js";
import type { ParsedIdeaInput } from "../db.js";

const idea: ParsedIdeaInput = {
  title: "A targeted anti-inflammatory",
  summary: "Reduce joint inflammation with fewer side effects and real-world durability.",
  constraints: ["oral dose"],
  assumptions: [],
  targetUsers: ["patients"],
  environment: [],
  risks: [],
};

const cox2 = {
  key: "cox2",
  label: "COX-2",
  description: "Cyclo-oxygenase 2",
  uniprot: "P35354",
  pdb: "5KIR",
  diseaseHints: ["pain", "inflammation"],
};

const pparg = {
  key: "pparg",
  label: "PPARG",
  description: "Peroxisome proliferator-activated receptor gamma",
  uniprot: "P37231",
  pdb: "2PRG",
  diseaseHints: ["inflammation"],
};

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

const makeLabs = (over: Partial<ExplorerLabs> = {}): ExplorerLabs =>
  ({
    listTargets: () => [cox2, pparg],
    probeLabs: async () => capabilities(),
    runCheminfo: async () => ({
      smilesCanonical: "CCO",
      molecularWeight: 180,
      logP: 1.2,
      hBondDonors: 1,
      hBondAcceptors: 4,
      polarSurfaceArea: 63,
      rotatableBonds: 3,
      heavyAtoms: 13,
      qedDrugLikeness: 0.6,
      lipinskiBreaks: [],
      veberBreaks: [],
      structuralAlerts: [],
      predictedLogBb: 0,
      likelyCrossesBloodBrainBarrier: false,
    }),
    runDock: async (_smiles: string, receptorKey: string) => ({
      target: receptorKey === "pparg" ? pparg : cox2,
      smiles: "CCO",
      bestAffinity: -7.5,
      poses: [{ affinityKcalPerMol: -7.5 }],
      exhaustiveness: 8,
      seconds: 1,
    }),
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
    fetchChemblBioactivity: async () => null,
    fetchClinicalTrials: async () => null,
    fetchOpenFda: async () => null,
    fetchSecEdgar: async () => null,
    ...over,
  }) as ExplorerLabs;

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const flushMicrotasks = async (rounds = 8) => {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
};

describe("explorer bounded concurrency, budget, cancellation, diversity and unscored domains", () => {
  describe("bounded concurrency", () => {
    it("runs candidates with bounded default concurrency (~3) instead of serially", async () => {
      expect(DEFAULT_EXPLORER_CONCURRENCY).toBe(3);
      let inFlight = 0;
      let peakInFlight = 0;
      const gates = Array.from({ length: 7 }, () => deferred<void>());

      const reportPromise = runAutonomousExplorer({
        parsedIdea: idea,
        client: {
          chat: async () =>
            JSON.stringify({
              candidates: Array.from({ length: 7 }, (_, i) => ({
                title: `Candidate ${i + 1}`,
                rationale: "r",
                smiles: `s-${i}`,
                novel: true,
                receptor_key: "cox2",
              })),
            }),
        },
        domain: "drug",
        rounds: 1,
        candidatesPerRound: 7,
        labs: makeLabs({
          runCheminfo: async (smiles: string) => {
            const idx = Number(smiles.split("-")[1]);
            inFlight += 1;
            peakInFlight = Math.max(peakInFlight, inFlight);
            await gates[idx]!.promise;
            inFlight -= 1;
            return {
              smilesCanonical: smiles,
              molecularWeight: 180,
              logP: 1.2,
              hBondDonors: 1,
              hBondAcceptors: 4,
              polarSurfaceArea: 63,
              rotatableBonds: 3,
              heavyAtoms: 13,
              qedDrugLikeness: 0.7,
              lipinskiBreaks: [],
              veberBreaks: [],
              structuralAlerts: [],
              predictedLogBb: 0,
              likelyCrossesBloodBrainBarrier: false,
            };
          },
        }),
      });

      await flushMicrotasks();
      expect(inFlight).toBe(3);

      // Release in reverse/staggered batches and verify the pool refills up to 3.
      gates[2]!.resolve();
      gates[0]!.resolve();
      await flushMicrotasks();
      expect(peakInFlight).toBe(3);
      expect(inFlight).toBe(3);

      for (const gate of gates) gate.resolve();
      const report = await reportPromise;
      expect(peakInFlight).toBe(3);
      expect(report.attempted).toBe(7);
      expect(report.candidates).toHaveLength(7);
    });

    it("supports configurable concurrency=1 for strict serial ordering and concurrency=2", async () => {
      const serialEvents: string[] = [];
      const serialReport = await runAutonomousExplorer({
        parsedIdea: idea,
        client: {
          chat: async () =>
            JSON.stringify({
              candidates: [0, 1, 2].map((i) => ({
                title: `Serial ${i}`,
                rationale: "r",
                smiles: `s-${i}`,
                novel: true,
                receptor_key: "cox2",
              })),
            }),
        },
        domain: "drug",
        rounds: 1,
        candidatesPerRound: 3,
        concurrency: 1,
        labs: makeLabs({
          runCheminfo: async (smiles: string) => {
            serialEvents.push(`start:${smiles}`);
            await Promise.resolve();
            serialEvents.push(`end:${smiles}`);
            return {
              smilesCanonical: smiles,
              molecularWeight: 180,
              logP: 1.2,
              hBondDonors: 1,
              hBondAcceptors: 4,
              polarSurfaceArea: 63,
              rotatableBonds: 3,
              heavyAtoms: 13,
              qedDrugLikeness: 0.7,
              lipinskiBreaks: [],
              veberBreaks: [],
              structuralAlerts: [],
              predictedLogBb: 0,
              likelyCrossesBloodBrainBarrier: false,
            };
          },
        }),
      });
      expect(serialEvents).toEqual(["start:s-0", "end:s-0", "start:s-1", "end:s-1", "start:s-2", "end:s-2"]);
      expect(serialReport.candidates).toHaveLength(3);

      let inFlight = 0;
      let peak = 0;
      await runAutonomousExplorer({
        parsedIdea: idea,
        client: {
          chat: async () =>
            JSON.stringify({
              candidates: [0, 1, 2, 3, 4].map((i) => ({
                title: `Bounded ${i}`,
                rationale: "r",
                smiles: `b-${i}`,
                novel: true,
                receptor_key: "cox2",
              })),
            }),
        },
        domain: "drug",
        rounds: 1,
        candidatesPerRound: 5,
        concurrency: 2,
        labs: makeLabs({
          runCheminfo: async (smiles: string) => {
            inFlight += 1;
            peak = Math.max(peak, inFlight);
            await new Promise((resolve) => setTimeout(resolve, 5));
            inFlight -= 1;
            return {
              smilesCanonical: smiles,
              molecularWeight: 180,
              logP: 1.2,
              hBondDonors: 1,
              hBondAcceptors: 4,
              polarSurfaceArea: 63,
              rotatableBonds: 3,
              heavyAtoms: 13,
              qedDrugLikeness: 0.7,
              lipinskiBreaks: [],
              veberBreaks: [],
              structuralAlerts: [],
              predictedLogBb: 0,
              likelyCrossesBloodBrainBarrier: false,
            };
          },
        }),
      });
      expect(peak).toBe(2);
    });

    it("preserves deterministic dedupe and log ordering when concurrent candidates finish out of order", async () => {
      const gates = [deferred<void>(), deferred<void>(), deferred<void>()];
      const logs: string[] = [];

      const reportPromise = runAutonomousExplorer({
        parsedIdea: idea,
        client: {
          chat: async () =>
            JSON.stringify({
              candidates: [
                { title: "Duplicate", rationale: "first", smiles: "c-0", novel: true, receptor_key: "cox2" },
                { title: "Unique", rationale: "second", smiles: "c-1", novel: true, receptor_key: "cox2" },
                { title: "DUPLICATE", rationale: "third", smiles: "c-2", novel: true, receptor_key: "cox2" },
              ],
            }),
        },
        domain: "drug",
        rounds: 1,
        candidatesPerRound: 3,
        concurrency: 3,
        logger: (line) => logs.push(line),
        labs: makeLabs({
          runCheminfo: async (smiles: string) => {
            const idx = Number(smiles.split("-")[1]);
            await gates[idx]!.promise;
            return {
              smilesCanonical: smiles,
              molecularWeight: 180,
              logP: 1.2,
              hBondDonors: 1,
              hBondAcceptors: 4,
              polarSurfaceArea: 63,
              rotatableBonds: 3,
              heavyAtoms: 13,
              qedDrugLikeness: 0.7,
              lipinskiBreaks: [],
              veberBreaks: [],
              structuralAlerts: [],
              predictedLogBb: 0,
              likelyCrossesBloodBrainBarrier: false,
            };
          },
        }),
      });

      await flushMicrotasks();
      // Complete candidate 3 first, then candidate 2, then candidate 1.
      gates[2]!.resolve();
      await flushMicrotasks();
      gates[1]!.resolve();
      await flushMicrotasks();
      gates[0]!.resolve();

      const report = await reportPromise;
      expect(report.candidates.map((c) => c.title)).toEqual(["Duplicate", "Unique"]);
      expect(logs[1]).toContain('candidate 1/3: "Duplicate"');
      expect(logs[2]).toContain('candidate 2/3: "Unique"');
      expect(logs[3]).toContain('candidate 3/3: "DUPLICATE"');
    });
  });

  describe("wall-clock budget", () => {
    it("has a sensible default wall-clock budget", () => {
      expect(DEFAULT_EXPLORER_BUDGET_MS).toBeGreaterThan(60_000);
    });

    it("cuts short mid-round and returns ranked partial results when budgetMs expires", async () => {
      let virtualTime = 0;
      const chatCalls: number[] = [];

      const report = await runAutonomousExplorer({
        parsedIdea: idea,
        client: {
          chat: async () => {
            chatCalls.push(chatCalls.length + 1);
            return JSON.stringify({
              candidates: [
                { title: "Low scorer", rationale: "r", smiles: "low", novel: true, receptor_key: "cox2" },
                { title: "Top scorer", rationale: "r", smiles: "high", novel: true, receptor_key: "cox2" },
                { title: "Mid scorer", rationale: "r", smiles: "mid", novel: true, receptor_key: "cox2" },
                { title: "Unreached", rationale: "r", smiles: "never", novel: true, receptor_key: "cox2" },
              ],
            });
          },
        },
        domain: "drug",
        rounds: 3,
        candidatesPerRound: 4,
        concurrency: 1,
        budgetMs: 250,
        crossoverCount: 2,
        secondaryDomains: ["business"],
        now: () => virtualTime,
        labs: makeLabs({
          runCheminfo: async (smiles: string) => {
            virtualTime += 100;
            const qedMap: Record<string, number> = { low: 0.3, high: 0.8, mid: 0.55 };
            return {
              smilesCanonical: smiles,
              molecularWeight: 180,
              logP: 1.2,
              hBondDonors: 1,
              hBondAcceptors: 4,
              polarSurfaceArea: 63,
              rotatableBonds: 3,
              heavyAtoms: 13,
              qedDrugLikeness: qedMap[smiles] ?? 0.3,
              lipinskiBreaks: [],
              veberBreaks: [],
              structuralAlerts: [],
              predictedLogBb: 0,
              likelyCrossesBloodBrainBarrier: false,
            };
          },
          runDock: async (smiles: string) => ({
            target: cox2,
            smiles,
            bestAffinity: smiles === "high" ? -9.5 : smiles === "mid" ? -7.5 : -4.5,
            poses: [{ affinityKcalPerMol: -7.5 }],
            exhaustiveness: 8,
            seconds: 1,
          }),
        }),
      });

      expect(chatCalls).toEqual([1]);
      expect(report.attempted).toBe(3);
      expect(report.candidates.map((c) => c.title)).toEqual(["Top scorer", "Mid scorer", "Low scorer"]);
      expect(report.topCandidate?.title).toBe("Top scorer");
      expect(report.secondary).toBeUndefined();
      expect(report.truncated).toEqual({
        reason: "budget",
        elapsedMs: 300,
        budgetMs: 250,
        completedRounds: 1,
        plannedRounds: 3,
        skippedCandidates: 1,
      });
      expect(report.message).toContain("Cut short");
      expect(report.message).toContain("ranked partial results");
    });

    it("cuts short between rounds without calling the model again", async () => {
      let virtualTime = 0;
      let chatCount = 0;

      const report = await runAutonomousExplorer({
        parsedIdea: idea,
        client: {
          chat: async () => {
            chatCount += 1;
            return JSON.stringify({
              candidates: [
                { title: "Round 1 A", rationale: "r", smiles: "a", novel: true, receptor_key: "cox2" },
                { title: "Round 1 B", rationale: "r", smiles: "b", novel: true, receptor_key: "cox2" },
              ],
            });
          },
        },
        domain: "drug",
        rounds: 3,
        candidatesPerRound: 2,
        concurrency: 1,
        budgetMs: 200,
        now: () => virtualTime,
        labs: makeLabs({
          runCheminfo: async (smiles: string) => {
            virtualTime += 100;
            return {
              smilesCanonical: smiles,
              molecularWeight: 180,
              logP: 1.2,
              hBondDonors: 1,
              hBondAcceptors: 4,
              polarSurfaceArea: 63,
              rotatableBonds: 3,
              heavyAtoms: 13,
              qedDrugLikeness: 0.7,
              lipinskiBreaks: [],
              veberBreaks: [],
              structuralAlerts: [],
              predictedLogBb: 0,
              likelyCrossesBloodBrainBarrier: false,
            };
          },
        }),
      });

      expect(chatCount).toBe(1);
      expect(report.attempted).toBe(2);
      expect(report.truncated).toEqual({
        reason: "budget",
        elapsedMs: 200,
        budgetMs: 200,
        completedRounds: 1,
        plannedRounds: 3,
        skippedCandidates: 0,
      });
    });

    it("does not mark truncated when all planned work finishes within budget", async () => {
      let virtualTime = 0;
      const report = await runAutonomousExplorer({
        parsedIdea: idea,
        client: {
          chat: async () =>
            JSON.stringify({
              candidates: [
                { title: "One", rationale: "r", smiles: "a", novel: true, receptor_key: "cox2" },
                { title: "Two", rationale: "r", smiles: "b", novel: true, receptor_key: "cox2" },
              ],
            }),
        },
        domain: "drug",
        rounds: 1,
        candidatesPerRound: 2,
        budgetMs: 200,
        now: () => virtualTime,
        labs: makeLabs({
          runCheminfo: async (smiles: string) => {
            virtualTime += 100;
            return {
              smilesCanonical: smiles,
              molecularWeight: 180,
              logP: 1.2,
              hBondDonors: 1,
              hBondAcceptors: 4,
              polarSurfaceArea: 63,
              rotatableBonds: 3,
              heavyAtoms: 13,
              qedDrugLikeness: 0.7,
              lipinskiBreaks: [],
              veberBreaks: [],
              structuralAlerts: [],
              predictedLogBb: 0,
              likelyCrossesBloodBrainBarrier: false,
            };
          },
        }),
      });

      expect(report.truncated).toBeUndefined();
      expect(report.message).not.toContain("Cut short");
    });

    it("enforces real wall-clock budgetMs using default Date.now", async () => {
      const report = await runAutonomousExplorer({
        parsedIdea: idea,
        client: {
          chat: async () =>
            JSON.stringify({
              candidates: [0, 1, 2, 3, 4].map((i) => ({
                title: `Timed ${i}`,
                rationale: "r",
                smiles: `t-${i}`,
                novel: true,
                receptor_key: "cox2",
              })),
            }),
        },
        domain: "drug",
        rounds: 2,
        candidatesPerRound: 5,
        concurrency: 1,
        budgetMs: 35,
        labs: makeLabs({
          runCheminfo: async (smiles: string) => {
            await new Promise((resolve) => setTimeout(resolve, 25));
            return {
              smilesCanonical: smiles,
              molecularWeight: 180,
              logP: 1.2,
              hBondDonors: 1,
              hBondAcceptors: 4,
              polarSurfaceArea: 63,
              rotatableBonds: 3,
              heavyAtoms: 13,
              qedDrugLikeness: 0.7,
              lipinskiBreaks: [],
              veberBreaks: [],
              structuralAlerts: [],
              predictedLogBb: 0,
              likelyCrossesBloodBrainBarrier: false,
            };
          },
        }),
      });

      expect(report.truncated?.reason).toBe("budget");
      expect(report.attempted).toBeGreaterThanOrEqual(1);
      expect(report.attempted).toBeLessThan(5);
    });
  });

  describe("cancellation inside the fan-out", () => {
    it("aborts hanging in-flight lab calls immediately without waiting for them to settle", async () => {
      const controller = new AbortController();
      const started: string[] = [];

      const reportPromise = runAutonomousExplorer({
        parsedIdea: idea,
        client: {
          chat: async () =>
            JSON.stringify({
              candidates: [0, 1, 2, 3, 4].map((i) => ({
                title: `Hang ${i}`,
                rationale: "r",
                smiles: `h-${i}`,
                novel: true,
                receptor_key: "cox2",
              })),
            }),
        },
        domain: "drug",
        rounds: 2,
        candidatesPerRound: 5,
        concurrency: 2,
        signal: controller.signal,
        labs: makeLabs({
          runCheminfo: (smiles: string) => {
            started.push(smiles);
            return new Promise(() => {});
          },
        }),
      });

      await flushMicrotasks();
      expect(started).toEqual(["h-0", "h-1"]);

      controller.abort();
      const report = await reportPromise;

      expect(started).toEqual(["h-0", "h-1"]);
      expect(report.attempted).toBe(0);
      expect(report.candidates).toEqual([]);
      expect(report.truncated?.reason).toBe("cancelled");
      expect(report.truncated?.skippedCandidates).toBe(5);
      expect(report.message).toContain("cancelled");
    });

    it("stops between sequential lab tools for a single candidate when aborted", async () => {
      const controller = new AbortController();
      const dockCalls: string[] = [];
      const chemblCalls: string[] = [];

      const report = await runAutonomousExplorer({
        parsedIdea: idea,
        client: {
          chat: async () =>
            JSON.stringify({
              candidates: [
                { title: "Known", rationale: "r", smiles: "s1", name: "celecoxib", novel: false, receptor_key: "cox2" },
              ],
            }),
        },
        domain: "drug",
        rounds: 1,
        candidatesPerRound: 2,
        signal: controller.signal,
        labs: makeLabs({
          runCheminfo: async () => {
            controller.abort();
            return {
              smilesCanonical: "s1",
              molecularWeight: 180,
              logP: 1.2,
              hBondDonors: 1,
              hBondAcceptors: 4,
              polarSurfaceArea: 63,
              rotatableBonds: 3,
              heavyAtoms: 13,
              qedDrugLikeness: 0.7,
              lipinskiBreaks: [],
              veberBreaks: [],
              structuralAlerts: [],
              predictedLogBb: 0,
              likelyCrossesBloodBrainBarrier: false,
            };
          },
          runDock: async (smiles: string) => {
            dockCalls.push(smiles);
            return {
              target: cox2,
              smiles,
              bestAffinity: -8,
              poses: [{ affinityKcalPerMol: -8 }],
              exhaustiveness: 8,
              seconds: 1,
            };
          },
          fetchChemblBioactivity: async (name: string) => {
            chemblCalls.push(name);
            return null;
          },
        }),
      });

      expect(dockCalls).toEqual([]);
      expect(chemblCalls).toEqual([]);
      expect(report.truncated?.reason).toBe("cancelled");
      expect(report.candidates[0]?.failures).toBeUndefined();
    });

    it("stops immediately before probing labs when signal is already aborted", async () => {
      const controller = new AbortController();
      controller.abort();
      const probeLabs = jest.fn(async () => capabilities());
      const chat = jest.fn(async () => "{}");

      const report = await runAutonomousExplorer({
        parsedIdea: idea,
        client: { chat },
        domain: "drug",
        signal: controller.signal,
        labs: makeLabs({ probeLabs }),
      });

      expect(probeLabs).not.toHaveBeenCalled();
      expect(chat).not.toHaveBeenCalled();
      expect(report.truncated?.reason).toBe("cancelled");
      expect(report.candidates).toEqual([]);
    });

    it("aborts a hanging Boltz-2 verification pass immediately on cancel", async () => {
      const controller = new AbortController();
      const boltzStarted = deferred<void>();

      const reportPromise = runAutonomousExplorer({
        parsedIdea: idea,
        client: {
          chat: async () =>
            JSON.stringify({
              candidates: [
                { title: "AF Candidate", rationale: "r", smiles: "lig", novel: true, receptor_key: null, alphafold_target: "P37231" },
              ],
            }),
        },
        domain: "drug",
        rounds: 1,
        candidatesPerRound: 2,
        allowMsaServer: true,
        signal: controller.signal,
        labs: makeLabs({
          probeLabs: async () => capabilities({ canBoltz2: true }),
          runAlphaFoldDock: async ({ smiles }) => ({
            target: { key: "P37231", label: "PPARG", uniprot: "P37231", pdb: "", description: "predicted" },
            smiles,
            bestAffinity: -9.0,
            poses: [{ affinityKcalPerMol: -9.0 }],
            exhaustiveness: 8,
            seconds: 1,
          }),
          runUniprotSequence: async () => ({ uniprot: "P37231", label: "PPARG", sequence: "MGETL", length: 5 }),
          runBoltz2: () => {
            boltzStarted.resolve();
            return new Promise(() => {});
          },
        }),
      });

      await boltzStarted.promise;
      controller.abort();
      const report = await reportPromise;

      expect(report.truncated?.reason).toBe("cancelled");
      expect(report.candidates).toHaveLength(1);
    });
  });

  describe("diversity-aware round 2+ seeding", () => {
    const makeCandidate = (over: Partial<ExplorerCandidate>): ExplorerCandidate => ({
      id: "r0c1",
      round: 1,
      origin: "proposed",
      title: "Candidate",
      rationale: "Standard mechanism",
      domain: "drug",
      score: 70,
      outcomes: [],
      realNumbers: {},
      tested: { measured: ["a", "b"], missing: [], notApplicable: [], completeness: 100, depth: "thorough" },
      ...over,
    });

    it("measures higher distance between genuinely different candidates than near-clones", () => {
      const best = makeCandidate({
        title: "Celecoxib methyl sulfone",
        rationale: "Selective COX-2 inhibitor targeting prostaglandin synthesis in synovial tissue",
        smiles: "CC1=CC=C(C=C1)C2=CC(=NN2C3=CC=C(C=C3)S(C)(=O)=O)C(F)(F)F",
        realNumbers: { receptorLabel: "COX-2", qed: 0.72, bestAffinityKcalPerMol: -9.5 },
      });
      const clone = makeCandidate({
        title: "Celecoxib ethyl sulfone",
        rationale: "Selective COX-2 inhibitor targeting prostaglandin synthesis in synovial tissue",
        smiles: "CCC1=CC=C(C=C1)C2=CC(=NN2C3=CC=C(C=C3)S(C)(=O)=O)C(F)(F)F",
        realNumbers: { receptorLabel: "COX-2", qed: 0.70, bestAffinityKcalPerMol: -9.2 },
      });
      const distinct = makeCandidate({
        title: "Allosteric PPARG agonist",
        rationale: "Nuclear hormone receptor activation downregulating macrophage cytokine transcription",
        smiles: "O=C(O)CN1C(=O)SC(Cc2ccc(OCCn3ccc4ccccc43)cc2)C1=O",
        realNumbers: { receptorLabel: "PPARG", qed: 0.68, bestAffinityKcalPerMol: -8.3 },
      });

      expect(candidateDistance(best, distinct)).toBeGreaterThan(candidateDistance(best, clone));
    });

    it("picks the best candidate plus the most different strong one rather than a near-clone or broken outlier", () => {
      const best = makeCandidate({
        id: "r0c1",
        title: "Celecoxib methyl sulfone",
        rationale: "Selective COX-2 inhibitor targeting prostaglandin synthesis",
        smiles: "CC1=CC=C(C=C1)C2=CC(=NN2C3=CC=C(C=C3)S(C)(=O)=O)C(F)(F)F",
        score: 85,
        realNumbers: { receptorLabel: "COX-2", qed: 0.72, bestAffinityKcalPerMol: -9.5 },
      });
      const nearClone = makeCandidate({
        id: "r0c2",
        title: "Celecoxib ethyl sulfone",
        rationale: "Selective COX-2 inhibitor targeting prostaglandin synthesis",
        smiles: "CCC1=CC=C(C=C1)C2=CC(=NN2C3=CC=C(C=C3)S(C)(=O)=O)C(F)(F)F",
        score: 84,
        realNumbers: { receptorLabel: "COX-2", qed: 0.71, bestAffinityKcalPerMol: -9.3 },
      });
      const diverseStrong = makeCandidate({
        id: "r0c3",
        title: "Allosteric PPARG modulator",
        rationale: "Nuclear receptor activation suppressing synovial macrophage cytokines",
        smiles: "O=C(O)CN1C(=O)SC(Cc2ccc(OCCn3ccc4ccccc43)cc2)C1=O",
        score: 78,
        realNumbers: { receptorLabel: "PPARG", qed: 0.68, bestAffinityKcalPerMol: -8.3 },
      });
      const brokenOutlier = makeCandidate({
        id: "r0c4",
        title: "Random boron cage polymer",
        rationale: "Unrelated speculative boron cluster",
        smiles: "B12B3B1B23",
        score: 15,
        realNumbers: { receptorLabel: "TRPV1", qed: 0.1, bestAffinityKcalPerMol: -2.0 },
      });

      const ranked = [best, nearClone, diverseStrong, brokenOutlier];

      const diverseSeeds = selectDiverseSeeds(ranked, 2);
      expect(diverseSeeds.map((c) => c.id)).toEqual(["r0c1", "r0c3"]);

      const topNOnly = selectDiverseSeeds(ranked, 2, 0);
      expect(topNOnly.map((c) => c.id)).toEqual(["r0c1", "r0c2"]);

      expect(selectDiverseSeeds(ranked, 1).map((c) => c.id)).toEqual(["r0c1"]);
    });

    it("seeds round 2 in runAutonomousExplorer with the best plus the most different strong candidate", async () => {
      const round1Proposals = [
        {
          title: "Celecoxib methyl sulfone",
          rationale: "Selective COX-2 inhibitor targeting prostaglandin synthesis",
          smiles: "CC1=CC=C(C=C1)C2=CC(=NN2C3=CC=C(C=C3)S(C)(=O)=O)C(F)(F)F",
          novel: true,
          receptor_key: "cox2",
        },
        {
          title: "Celecoxib ethyl sulfone",
          rationale: "Selective COX-2 inhibitor targeting prostaglandin synthesis",
          smiles: "CCC1=CC=C(C=C1)C2=CC(=NN2C3=CC=C(C=C3)S(C)(=O)=O)C(F)(F)F",
          novel: true,
          receptor_key: "cox2",
        },
        {
          title: "Allosteric PPARG modulator",
          rationale: "Nuclear receptor activation suppressing synovial macrophage cytokines",
          smiles: "O=C(O)CN1C(=O)SC(Cc2ccc(OCCn3ccc4ccccc43)cc2)C1=O",
          novel: true,
          receptor_key: "pparg",
        },
      ];

      const runWithDiversity = async (diversityWeight?: number) => {
        const prompts: string[] = [];
        let call = 0;
        await runAutonomousExplorer({
          parsedIdea: idea,
          client: {
            chat: async (messages: any) => {
              prompts.push(String(messages[messages.length - 1]?.content ?? ""));
              call += 1;
              if (call === 1) return JSON.stringify({ candidates: round1Proposals });
              return JSON.stringify({ candidates: [] });
            },
          },
          domain: "drug",
          rounds: 2,
          candidatesPerRound: 3,
          keepTopPerRound: 2,
          diversityWeight,
          labs: makeLabs({
            runCheminfo: async (smiles: string) => ({
              smilesCanonical: smiles,
              molecularWeight: 180,
              logP: 1.2,
              hBondDonors: 1,
              hBondAcceptors: 4,
              polarSurfaceArea: 63,
              rotatableBonds: 3,
              heavyAtoms: 13,
              qedDrugLikeness: 0.7,
              lipinskiBreaks: [],
              veberBreaks: [],
              structuralAlerts: [],
              predictedLogBb: 0,
              likelyCrossesBloodBrainBarrier: false,
            }),
            runDock: async (smiles: string, receptorKey: string) => ({
              target: receptorKey === "pparg" ? pparg : cox2,
              smiles,
              bestAffinity: smiles.startsWith("CCC") ? -8.5 : smiles.startsWith("CC") ? -9.5 : -7.5,
              poses: [{ affinityKcalPerMol: -8.0 }],
              exhaustiveness: 8,
              seconds: 1,
            }),
          }),
        });
        return prompts[1]!;
      };

      const round2Default = await runWithDiversity();
      expect(round2Default).toContain("Celecoxib methyl sulfone");
      expect(round2Default).toContain("Allosteric PPARG modulator");
      expect(round2Default).not.toContain("Celecoxib ethyl sulfone");
      expect(round2Default).toContain("distinct seed directions");

      const round2TopN = await runWithDiversity(0);
      expect(round2TopN).toContain("Celecoxib methyl sulfone");
      expect(round2TopN).toContain("Celecoxib ethyl sulfone");
      expect(round2TopN).not.toContain("Allosteric PPARG modulator");
    });
  });

  describe("unscored domains", () => {
    it("returns null instead of a flat 50 when a domain has no rubric", () => {
      expect(scoreForDomain("software", {}, [])).toBeNull();
      expect(scoreForDomain("general", {}, [])).toBeNull();
      expect(scoreForDomain(undefined, {}, [])).toBeNull();
      expect(scoreForDomain("physics", { dimensionsMatch: true, ratioActualOverTarget: 1 }, [])).toBe(90);
    });

    it("ranks unscored candidates by coverage rather than invented score ties", () => {
      const thin: ExplorerCandidate = {
        id: "r0c1",
        round: 1,
        origin: "proposed",
        title: "Thin",
        rationale: "r",
        domain: "software",
        score: 0,
        unscored: true,
        outcomes: [],
        realNumbers: {},
        tested: { measured: [], missing: ["a", "b"], notApplicable: [], completeness: 0, depth: "thin" },
      };
      const thorough: ExplorerCandidate = {
        ...thin,
        id: "r0c2",
        title: "Thorough",
        tested: { measured: ["a", "b"], missing: [], notApplicable: [], completeness: 100, depth: "thorough" },
      };
      const scored: ExplorerCandidate = {
        ...thin,
        id: "r0c3",
        domain: "physics",
        score: 45,
        unscored: false,
      };

      expect([thin, thorough].sort(compareCandidates).map((c) => c.title)).toEqual(["Thorough", "Thin"]);
      expect([thin, scored].sort(compareCandidates).map((c) => c.id)).toEqual(["r0c3", "r0c1"]);
    });

    it("reports unscored domains as unscored without fabricating 50/100 in logs, prompts, or summary", async () => {
      const logs: string[] = [];
      const prompts: string[] = [];
      let call = 0;

      const report = await runAutonomousExplorer({
        parsedIdea: idea,
        client: {
          chat: async (messages: any) => {
            prompts.push(String(messages[messages.length - 1]?.content ?? ""));
            call += 1;
            if (call === 1) {
              return JSON.stringify({
                candidates: [
                  { title: "Architecture A", rationale: "First approach" },
                  { title: "Architecture B", rationale: "Second approach" },
                ],
              });
            }
            return JSON.stringify({
              candidates: [{ title: "Architecture A v2", rationale: "Refined" }],
            });
          },
        },
        domain: "software",
        domainSchema: '{"title":"short label","rationale":"one-line why"}',
        rounds: 2,
        candidatesPerRound: 2,
        logger: (line) => logs.push(line),
        labs: makeLabs(),
      });

      expect(report.candidates.length).toBeGreaterThanOrEqual(2);
      for (const candidate of report.candidates) {
        expect(candidate.unscored).toBe(true);
        expect(candidate.score).not.toBe(50);
      }
      expect(logs.some((line) => line.includes("unscored"))).toBe(true);
      expect(logs.some((line) => line.includes("50/100"))).toBe(false);
      expect(prompts[1]).toContain("unscored");
      expect(prompts[1]).not.toContain("50/100");
      expect(report.message).toContain("unscored — no domain rubric");
      expect(report.message).not.toContain("50/100");
    });
  });
});

describe("explorer default run size", () => {
  /** An AI that proposes exactly as many drug candidates as it is asked for, each a new structure. */
  const sizingClient = () => {
    const asked: number[] = [];
    let made = 0;
    return {
      asked,
      chat: async (messages: { content: string }[]) => {
        const prompt = messages.map((entry) => entry.content).join("\n");
        const count = Number(/(?:Propose|Generate) (\d+) /.exec(prompt)?.[1] ?? 0);
        asked.push(count);
        return JSON.stringify({
          candidates: Array.from({ length: count }, () => {
            made += 1;
            return { title: `Candidate ${made}`, rationale: "r", smiles: `C${"C".repeat(made)}O`, novel: true, receptor_key: "cox2" };
          }),
        });
      },
    };
  };

  it("by default asks for 6 candidates in each of 2 rounds and measures all 12", async () => {
    const client = sizingClient();
    const report = await runAutonomousExplorer({ parsedIdea: idea, client, domain: "drug", labs: makeLabs() });
    expect(client.asked).toEqual([6, 6]);
    expect(report.rounds).toBe(2);
    expect(report.attempted).toBe(12);
  });

  it("honours a smaller explicit setting: 1 round of 3", async () => {
    const client = sizingClient();
    const report = await runAutonomousExplorer({ parsedIdea: idea, client, domain: "drug", labs: makeLabs(), rounds: 1, candidatesPerRound: 3 });
    expect(client.asked).toEqual([3]);
    expect(report.rounds).toBe(1);
    expect(report.attempted).toBe(3);
  });
});
