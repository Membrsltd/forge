import Database from "better-sqlite3";
import { exploreCandidates } from "../analysis-agents.js";
import * as explorerModule from "../labs/explorer.js";
import type { ExplorerLabs } from "../labs/explorer.js";
import type { VariationLabs } from "../labs/variation.js";
import {
  applyMigrationsForTest,
  createJob,
  createProject,
  getLatestReport,
  getReportByJob,
  saveReport,
  type LabResults,
  type ParsedIdeaInput,
  type ReportPayload,
} from "../db.js";

/**
 * Stressing and repairing secondary-domain winners, respecting the shared
 * exploration wall-clock budget and cancellation signal, and round-tripping the
 * new subsystem + secondarySurvival fields through SQLite.
 *
 * Offline throughout: fake labs, fake explorer outputs, scripted client —
 * no API key, no network, no Python.
 */

const idea: ParsedIdeaInput = {
  title: "An ion thruster for a cubesat",
  summary: "A small electric thruster with a mounting bracket and hosted delta-v service.",
  constraints: ["under 2 kg"],
  assumptions: [],
  targetUsers: ["smallsat operators"],
  environment: ["low earth orbit"],
  risks: [],
};

const BEAM_FIXABLE = {
  length_m: 2,
  width_m: 0.05,
  height_m: 0.1,
  load_N_per_m: 17_000,
  youngs_modulus_Pa: 200e9,
  yield_strength_Pa: 250e6,
};

const BEAM_WEAKER = { ...BEAM_FIXABLE, height_m: 0.08 };

// Under 60 kN/m, baseline safety factor is ~0.69 ("fails") and even the
// strongest single lever leaves every varied condition below 1.3 ("fails"),
// so runRedesign keeps nothing and the chain proceeds to runRedesignPath.
const BEAM_OVERLOADED = {
  length_m: 2,
  width_m: 0.05,
  height_m: 0.1,
  load_N_per_m: 60_000,
  youngs_modulus_Pa: 200e9,
  yield_strength_Pa: 250e6,
};

const HEALTHY_ECONOMICS = {
  arpu_per_month: 18,
  gross_margin_pct: 72,
  churn_per_month: 0.06,
  cac: 45,
};

const beamLab = (args: Record<string, number>) => {
  const { length_m, width_m, height_m, load_N_per_m } = args;
  const E = args.youngs_modulus_Pa ?? 200e9;
  const yieldStrength = args.yield_strength_Pa ?? 250e6;
  if (!(length_m > 0 && width_m > 0 && height_m > 0 && load_N_per_m > 0)) {
    return { error: "dimensions must be positive" };
  }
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

const unitEconomicsLab = (args: {
  arpuPerMonth: number;
  grossMarginPct: number;
  churnPerMonth: number;
  cac: number;
}) => {
  const monthlyMargin = args.arpuPerMonth * (args.grossMarginPct / 100);
  const expectedMonths = 1 / Math.max(args.churnPerMonth, 1e-6);
  const ltv = monthlyMargin * expectedMonths;
  const ltvToCac = ltv / Math.max(args.cac, 1e-6);
  const paybackMonths = args.cac / Math.max(monthlyMargin, 1e-6);
  const verdict =
    ltvToCac >= 3 && paybackMonths <= 18 ? "healthy" : ltvToCac >= 1.5 ? "risky" : "underwater";
  return {
    arpu_per_month: args.arpuPerMonth,
    gross_margin_pct: args.grossMarginPct,
    churn_per_month: args.churnPerMonth,
    cac: args.cac,
    monthly_contribution_margin: monthlyMargin,
    expected_lifetime_months: expectedMonths,
    ltv,
    ltv_to_cac: ltvToCac,
    payback_months: paybackMonths,
    verdict,
  };
};

const unavailable = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

const explorerLabs = (over: Partial<ExplorerLabs> = {}): ExplorerLabs =>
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
    runPhysicsCheck: async () => ({
      formula: "m_dot*v_e",
      siValue: "0.0412 N",
      dimensions: "newton",
      targetDimensions: "newton",
      dimensionsMatch: true,
      ratioActualOverTarget: 1.03,
      withinTolerance: true,
    }),
    runBeamBending: async (args: Record<string, number>) => beamLab(args),
    runMarketSize: async () => ({ som: { median: 4_000_000 }, tam: { median: 310_000_000 }, currency: "GBP" }),
    runUnitEconomics: async (args: {
      arpuPerMonth: number;
      grossMarginPct: number;
      churnPerMonth: number;
      cac: number;
    }) => unitEconomicsLab(args),
    runColumnBuckling: unavailable("the column lab"),
    runHeatConduction: unavailable("the heat lab"),
    runMaterialLookup: unavailable("the materials table"),
    runCheminfo: unavailable("RDKit"),
    runDock: unavailable("Vina"),
    runAlphaFoldDock: unavailable("AlphaFold docking"),
    runCircuit: unavailable("the circuit solver"),
    runCircuitDynamic: unavailable("the dynamic circuit solver"),
    runMathSolve: unavailable("SymPy"),
    runMathConjecture: unavailable("the conjecture checker"),
    runMathDiscover: unavailable("the relation search"),
    runBoltz2: unavailable("Boltz-2"),
    runUniprotSequence: unavailable("the UniProt lookup"),
    fetchChemblBioactivity: async () => null,
    fetchClinicalTrials: async () => null,
    fetchOpenFda: async () => null,
    fetchSecEdgar: async () => null,
    ...over,
  }) as unknown as ExplorerLabs;

const variationLabs = (over: Partial<VariationLabs> = {}): VariationLabs =>
  ({
    runBeamBending: async (args: Record<string, number>) => beamLab(args),
    runUnitEconomics: async (args: {
      arpuPerMonth: number;
      grossMarginPct: number;
      churnPerMonth: number;
      cac: number;
    }) => unitEconomicsLab(args),
    runColumnBuckling: unavailable("the column lab"),
    runHeatConduction: unavailable("the heat lab"),
    runMaterialLookup: unavailable("the materials table"),
    runCircuit: unavailable("the circuit solver"),
    runDock: unavailable("Vina"),
    ...over,
  }) as unknown as VariationLabs;

const makeClient = (options?: { engineeringCandidates?: Record<string, unknown>[] }) => {
  const engineeringCandidates = options?.engineeringCandidates ?? [
    { title: "Thinner bracket", rationale: "Saves mass.", beam: BEAM_WEAKER },
    { title: "Deeper bracket", rationale: "More height buys margin.", beam: BEAM_FIXABLE },
  ];
  return {
    chat: async (messages: any) => {
      const prompt = String(messages[messages.length - 1]?.content ?? "");
      if (prompt.includes("Two approaches scored highest")) return JSON.stringify({ candidates: [] });
      if (prompt.includes("REFINED variants")) return JSON.stringify({ candidates: [] });
      if (prompt.includes("ordered route")) {
        return JSON.stringify({
          steps: [{ action: "Size the bracket.", success: "Safety factor >= 2.", grounding: [], assumptions: [] }],
        });
      }
      if (prompt.includes('"formula":"expression with unit symbols"')) {
        return JSON.stringify({
          candidates: [
            {
              title: "Higher exhaust velocity",
              rationale: "Run the grid hotter.",
              formula: "m_dot*v_e",
              substitutions: { m_dot: "0.000002*kg/s", v_e: "20600*m/s" },
              target: "0.04*N",
            },
          ],
        });
      }
      if (prompt.includes('"beam":{"length_m"')) {
        return JSON.stringify({ candidates: engineeringCandidates });
      }
      if (prompt.includes('"competitors_search_term"')) {
        return JSON.stringify({
          candidates: [
            {
              title: "Delta-v as a service",
              rationale: "Operators buy manoeuvres, not hardware.",
              market: { population: { low: 500, likely: 1200, high: 3000 } },
              unit_economics: HEALTHY_ECONOMICS,
            },
          ],
        });
      }
      return JSON.stringify({ candidates: [] });
    },
  };
};

const freshOutcome = (
  domain: LabResults["domain"] = "physics",
  secondaryDomains: NonNullable<LabResults["secondaryDomains"]> = ["engineering", "business"]
): { message: string; labResults: LabResults } => ({
  message: "Real-world checks ran.",
  labResults: {
    domain,
    secondaryDomains,
    ran: {
      bioactivity: false, trials: false, targets: false, cheminfo: false, docking: false,
      circuit: false, physics: true, fda: false, protein: false, papers: false,
      market: true, unitEconomics: true, secEdgar: false, github: false,
      worldBank: false, math: false, engineering: true, europePmc: false,
      explorer: false, materials: false,
    },
    compounds: [],
  } as unknown as LabResults,
});

describe("secondary-domain survival and repair in analysis-agents", () => {
  it("stresses and repairs each secondary domain's winning candidate without keeping raw attempt reports", async () => {
    const outcome = freshOutcome("physics", ["engineering", "business"]);

    await exploreCandidates(outcome, {
      parsedIdea: idea,
      client: makeClient(),
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: variationLabs(),
    });

    const secondarySurvival = outcome.labResults.explorer?.secondarySurvival;
    expect(secondarySurvival).toBeDefined();
    expect(secondarySurvival).toHaveLength(2);

    const [engineering, business] = secondarySurvival!;
    // Picked the higher-scoring engineering winner ("Deeper bracket"), not the first proposal.
    expect(engineering.domain).toBe("engineering");
    expect(engineering.candidateTitle).toBe("Deeper bracket");
    expect(engineering.skippedForTime).toBeUndefined();
    expect(engineering.variation?.broke).toEqual([
      { label: "safety factor", underConditions: ["25% over the stated load", "50% over the stated load"] },
    ]);
    expect(engineering.redesign).toBeDefined();
    expect(engineering.redesign!.kept).toMatchObject({
      lever: "deeper-section",
      breaksBefore: 2,
      breaksAfter: 0,
      regressed: [],
    });
    // Raw re-measurement reports are dropped from persisted redesign attempts.
    for (const attempt of engineering.redesign!.attempts) {
      expect("report" in attempt).toBe(false);
    }
    expect("report" in engineering.redesign!.kept!).toBe(false);

    // Secondary business winner was stressed via its unit_economics proposal.
    expect(business.domain).toBe("business");
    expect(business.candidateTitle).toBe("Delta-v as a service");
    expect(business.skippedForTime).toBeUndefined();
    expect(business.variation).toBeDefined();
    expect(business.variation!.outcomes.length).toBeGreaterThan(0);
    expect(business.variation!.baseline.verdict).toBe("healthy");
    expect(business.variation!.broke.length).toBeGreaterThan(0);
    expect(business.redesign).toBeDefined();
    for (const attempt of business.redesign!.attempts) {
      expect("report" in attempt).toBe(false);
    }
  });

  it("chains into runRedesignPath for a secondary winner when a single lever keeps nothing", async () => {
    const outcome = freshOutcome("physics", ["engineering"]);

    await exploreCandidates(outcome, {
      parsedIdea: idea,
      client: makeClient({
        engineeringCandidates: [
          { title: "Overloaded bracket", rationale: "Exceeds single-lever recovery.", beam: BEAM_OVERLOADED },
        ],
      }),
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: variationLabs(),
    });

    const [engineering] = outcome.labResults.explorer!.secondarySurvival!;
    expect(engineering.redesign).toBeDefined();
    expect(engineering.redesign!.kept).toBeUndefined();
    expect(engineering.redesignPath).toBeDefined();
    expect(engineering.redesignPath!.attempted).toBe(true);
    expect(engineering.redesignPath!.saved).toBe(false);
    expect(engineering.redesignPath!.stoppedBecause).toBe("stalled");
    for (const step of engineering.redesignPath!.steps) {
      expect("report" in step).toBe(false);
    }
  });

  it("preserves idea-level unitEconomics precedence over candidate inputs for the primary winner", async () => {
    const primaryEconSpy = jest.fn(async (args: any) => unitEconomicsLab(args));
    const outcome = freshOutcome("business", []);
    outcome.labResults.unitEconomics = {
      arpuPerMonth: 100,
      grossMarginPct: 80,
      churnPerMonth: 0.02,
      cac: 200,
      monthlyContributionMargin: 80,
      expectedLifetimeMonths: 50,
      ltv: 4000,
      ltvToCac: 20,
      paybackMonths: 2.5,
      verdict: "healthy",
    };

    const client = {
      chat: async (messages: any) => {
        const prompt = String(messages[messages.length - 1]?.content ?? "");
        if (prompt.includes("Two approaches scored highest")) return JSON.stringify({ candidates: [] });
        if (prompt.includes("REFINED variants")) return JSON.stringify({ candidates: [] });
        if (prompt.includes("ordered route")) return JSON.stringify({ steps: [] });
        if (prompt.includes('"competitors_search_term"')) {
          return JSON.stringify({
            candidates: [
              {
                title: "Candidate with own economics",
                rationale: "Proposal carries lower ARPU than idea-level lab.",
                market: { population: { low: 500, likely: 1200, high: 3000 } },
                unit_economics: HEALTHY_ECONOMICS,
                unitEconomics: {
                  arpuPerMonth: 18,
                  grossMarginPct: 72,
                  churnPerMonth: 0.06,
                  cac: 45,
                },
              },
            ],
          });
        }
        return JSON.stringify({ candidates: [] });
      },
    };

    await exploreCandidates(outcome, {
      parsedIdea: idea,
      client,
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: variationLabs({
        runUnitEconomics: primaryEconSpy as unknown as VariationLabs["runUnitEconomics"],
      }),
    });

    expect(primaryEconSpy).toHaveBeenCalled();
    expect(primaryEconSpy.mock.calls[0][0]).toMatchObject({
      arpuPerMonth: 100,
      grossMarginPct: 80,
      churnPerMonth: 0.02,
      cac: 200,
    });
  });

  it("records secondary winners with missing or empty inputs as untested rather than clean", async () => {
    const beamSpy = jest.fn(async (args: Record<string, number>) => beamLab(args));
    const econSpy = jest.fn(async (args: any) => unitEconomicsLab(args));
    const outcome = freshOutcome("physics", ["engineering", "business"]);

    const emptyTested = {
      measured: [] as string[],
      missing: [] as string[],
      notApplicable: [] as string[],
      completeness: 0,
      depth: "thin" as const,
    };
    const explorerSpy = jest.spyOn(explorerModule, "runAutonomousExplorer").mockResolvedValue({
      rounds: 1,
      attempted: 1,
      message: "Explored fake candidates.",
      topCandidate: {
        id: "r0c1",
        round: 1,
        origin: "proposed",
        title: "Primary physics candidate",
        rationale: "Nominal physics.",
        domain: "physics",
        score: 90,
        outcomes: ["within tolerance"],
        realNumbers: { ratioActualOverTarget: 1.01 },
        tested: emptyTested,
      },
      candidates: [
        {
          id: "r0c1",
          round: 1,
          origin: "proposed",
          title: "Primary physics candidate",
          rationale: "Nominal physics.",
          domain: "physics",
          score: 90,
          outcomes: ["within tolerance"],
          realNumbers: { ratioActualOverTarget: 1.01 },
          tested: emptyTested,
        },
      ],
      secondary: [
        {
          domain: "engineering",
          attempted: 1,
          topCandidateId: "engineering-r0c1",
          candidates: [
            {
              id: "engineering-r0c1",
              round: 1,
              origin: "proposed",
              title: "Bracket without inputs",
              rationale: "Missing beam dimensions.",
              domain: "engineering",
              score: 50,
              outcomes: [],
              realNumbers: {},
              tested: emptyTested,
            },
          ],
        },
        {
          domain: "business",
          attempted: 1,
          topCandidateId: "business-r0c1",
          candidates: [
            {
              id: "business-r0c1",
              round: 1,
              origin: "proposed",
              title: "Service with empty inputs",
              rationale: "Empty proposal object.",
              domain: "business",
              score: 50,
              outcomes: [],
              realNumbers: {},
              inputs: {},
              tested: emptyTested,
            },
          ],
        },
      ],
    });

    try {
      await exploreCandidates(outcome, {
        parsedIdea: idea,
        client: makeClient(),
        depth: "fast",
        labs: explorerLabs(),
        variationLabs: variationLabs({
          runBeamBending: beamSpy as unknown as VariationLabs["runBeamBending"],
          runUnitEconomics: econSpy as unknown as VariationLabs["runUnitEconomics"],
        }),
      });
    } finally {
      explorerSpy.mockRestore();
    }

    expect(beamSpy).not.toHaveBeenCalled();
    expect(econSpy).not.toHaveBeenCalled();
    expect(outcome.labResults.explorer?.secondarySurvival).toEqual([
      {
        domain: "engineering",
        candidateId: "engineering-r0c1",
        candidateTitle: "Bracket without inputs",
        variation: {
          candidateId: "engineering-r0c1",
          candidateTitle: "Bracket without inputs",
          baseline: {},
          outcomes: [],
          notModelled: [],
          survived: [],
          broke: [],
          untested: [{ subsystem: "engineering", why: "no proposal inputs to vary" }],
        },
      },
      {
        domain: "business",
        candidateId: "business-r0c1",
        candidateTitle: "Service with empty inputs",
        variation: {
          candidateId: "business-r0c1",
          candidateTitle: "Service with empty inputs",
          baseline: {},
          outcomes: [],
          notModelled: [],
          survived: [],
          broke: [],
          untested: [{ subsystem: "business", why: "no proposal inputs to vary" }],
        },
      },
    ]);
    expect(outcome.message).toContain("no proposal inputs to vary");
  });

  it("marks unreached secondary disciplines skippedForTime and flags repairSkippedForTime when budget runs out after variation before redesign", async () => {
    // Fast budget is 5 * 60_000 = 300_000 ms. Keep elapsed time inside budget
    // across all 5 runVariations beam calls (baseline + 4 varied conditions),
    // exhausting the budget on the 5th call so redesign is not attempted.
    let currentTime = 0;
    let secondaryBeamCalls = 0;
    const secondaryEconSpy = jest.fn(async (args: any) => unitEconomicsLab(args));

    const outcome = freshOutcome("physics", ["engineering", "business"]);
    await exploreCandidates(outcome, {
      parsedIdea: idea,
      client: makeClient(),
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: variationLabs({
        runBeamBending: async (args: Record<string, number>) => {
          secondaryBeamCalls += 1;
          if (secondaryBeamCalls >= 5) {
            currentTime = 350_000;
          }
          return beamLab(args);
        },
        runUnitEconomics: secondaryEconSpy as unknown as VariationLabs["runUnitEconomics"],
      }),
      now: () => currentTime,
    });

    const secondarySurvival = outcome.labResults.explorer?.secondarySurvival;
    expect(secondarySurvival).toBeDefined();
    expect(secondarySurvival).toHaveLength(2);

    const [engineering, business] = secondarySurvival!;
    expect(engineering.domain).toBe("engineering");
    expect(engineering.variation).toBeDefined();
    expect(engineering.variation!.broke.length).toBeGreaterThan(0);
    expect(engineering.redesign).toBeUndefined();
    expect(engineering.redesignPath).toBeUndefined();
    expect(engineering.skippedForTime).toBeUndefined();
    expect(engineering.repairSkippedForTime).toBe("redesign");

    expect(business.domain).toBe("business");
    expect(business.candidateTitle).toBe("Delta-v as a service");
    expect(business.skippedForTime).toBe(true);
    expect(business.variation).toBeUndefined();
    expect(business.redesign).toBeUndefined();
    expect(business.redesignPath).toBeUndefined();
    expect(secondaryEconSpy).not.toHaveBeenCalled();
    expect(outcome.message).toContain("Secondary repair skipped for time: engineering (redesign)");
    expect(outcome.message).toContain("Secondary survival skipped for time: business");
  });

  it("flags repairSkippedForTime as redesignPath when budget runs out after redesign before redesignPath", async () => {
    let currentTime = 0;
    let secondaryBeamCalls = 0;

    const outcome = freshOutcome("physics", ["engineering"]);
    await exploreCandidates(outcome, {
      parsedIdea: idea,
      client: makeClient({
        engineeringCandidates: [
          { title: "Overloaded bracket", rationale: "Exceeds single-lever recovery.", beam: BEAM_OVERLOADED },
        ],
      }),
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: variationLabs({
        runBeamBending: async (args: Record<string, number>) => {
          secondaryBeamCalls += 1;
          // First 5 calls are runVariations; 6th+ call is inside runRedesign.
          // Exceed budget during runRedesign so redesign finishes with kept: undefined
          // and runRedesignPath is skipped for time.
          if (secondaryBeamCalls >= 6) {
            currentTime = 350_000;
          }
          return beamLab(args);
        },
      }),
      now: () => currentTime,
    });

    const [engineering] = outcome.labResults.explorer!.secondarySurvival!;
    expect(engineering.domain).toBe("engineering");
    expect(engineering.variation).toBeDefined();
    expect(engineering.variation!.broke.length).toBeGreaterThan(0);
    expect(engineering.redesign).toBeDefined();
    expect(engineering.redesign!.kept).toBeUndefined();
    expect(engineering.redesignPath).toBeUndefined();
    expect(engineering.skippedForTime).toBeUndefined();
    expect(engineering.repairSkippedForTime).toBe("redesignPath");
    expect(outcome.message).toContain("Secondary repair skipped for time: engineering (redesignPath)");
  });

  it("marks all secondary disciplines skippedForTime when the budget is already exhausted before the secondary pass", async () => {
    let currentTime = 0;
    const secondaryBeamSpy = jest.fn(async (args: Record<string, number>) => beamLab(args));
    const secondaryEconSpy = jest.fn(async (args: any) => unitEconomicsLab(args));

    // Primary is engineering here so primary variation runs, and secondary is business.
    const outcome = freshOutcome("engineering", ["business"]);
    const client = {
      chat: async (messages: any) => {
        const prompt = String(messages[messages.length - 1]?.content ?? "");
        if (prompt.includes("Two approaches scored highest")) return JSON.stringify({ candidates: [] });
        if (prompt.includes("REFINED variants")) return JSON.stringify({ candidates: [] });
        if (prompt.includes("ordered route")) return JSON.stringify({ steps: [] });
        if (prompt.includes('"beam":{"length_m"')) {
          return JSON.stringify({ candidates: [{ title: "Primary bracket", rationale: "Primary.", beam: BEAM_FIXABLE }] });
        }
        if (prompt.includes('"competitors_search_term"')) {
          return JSON.stringify({
            candidates: [
              { title: "Hosted service", rationale: "Secondary.", unit_economics: HEALTHY_ECONOMICS },
            ],
          });
        }
        return JSON.stringify({ candidates: [] });
      },
    };

    let primaryVariationStarted = false;
    await exploreCandidates(outcome, {
      parsedIdea: idea,
      client,
      depth: "fast",
      labs: explorerLabs(),
      variationLabs: variationLabs({
        runBeamBending: async (args: Record<string, number>) => {
          if (!primaryVariationStarted) {
            primaryVariationStarted = true;
            // Exceed the 5-minute fast budget during primary survival so the
            // secondary pass finds zero budget remaining.
            currentTime = 310_000;
          }
          return secondaryBeamSpy(args);
        },
        runUnitEconomics: secondaryEconSpy as unknown as VariationLabs["runUnitEconomics"],
      }),
      now: () => currentTime,
    });

    // Primary still got its variation report, while secondary was marked skippedForTime.
    expect(outcome.labResults.explorer?.variation).toBeDefined();
    const secondarySurvival = outcome.labResults.explorer?.secondarySurvival;
    expect(secondarySurvival).toEqual([
      {
        domain: "business",
        candidateId: "business-r0c1",
        candidateTitle: "Hosted service",
        skippedForTime: true,
        // Which of the two causes it was, so "for time" is not asserted of a
        // discipline that a cancellation, not the clock, left unmeasured.
        skippedBecause: "budget",
      },
    ]);
    expect(secondaryEconSpy).not.toHaveBeenCalled();
  });

  it("stops before the secondary pass when options.signal is aborted during primary survival", async () => {
    const controller = new AbortController();
    const secondaryEconSpy = jest.fn(async (args: any) => unitEconomicsLab(args));
    const outcome = freshOutcome("engineering", ["business"]);

    const client = {
      chat: async (messages: any) => {
        const prompt = String(messages[messages.length - 1]?.content ?? "");
        if (prompt.includes("Two approaches scored highest")) return JSON.stringify({ candidates: [] });
        if (prompt.includes("REFINED variants")) return JSON.stringify({ candidates: [] });
        if (prompt.includes("ordered route")) return JSON.stringify({ steps: [] });
        if (prompt.includes('"beam":{"length_m"')) {
          return JSON.stringify({ candidates: [{ title: "Primary bracket", rationale: "Primary.", beam: BEAM_FIXABLE }] });
        }
        if (prompt.includes('"competitors_search_term"')) {
          return JSON.stringify({
            candidates: [
              { title: "Hosted service", rationale: "Secondary.", unit_economics: HEALTHY_ECONOMICS },
            ],
          });
        }
        return JSON.stringify({ candidates: [] });
      },
    };

    await exploreCandidates(outcome, {
      parsedIdea: idea,
      client,
      depth: "fast",
      signal: controller.signal,
      labs: explorerLabs(),
      variationLabs: variationLabs({
        runBeamBending: async (args: Record<string, number>) => {
          controller.abort();
          return beamLab(args);
        },
        runUnitEconomics: secondaryEconSpy as unknown as VariationLabs["runUnitEconomics"],
      }),
    });

    /*
     * Explorer produced the secondary candidate, then primary variation
     * triggered the abort, so the secondary survival pass must do no work --
     * and must say that it did none.
     *
     * This previously asserted `secondarySurvival` was undefined. Dropping the
     * disciplines entirely is what the record used to do, and it left a
     * cancelled run indistinguishable from one where the discipline was never
     * explored: the budget twin of this gate recorded skippedForTime and a
     * sentence, this one recorded nothing. The assertion is now stricter --
     * still no lab call, and the reason is on the record.
     */
    expect(outcome.labResults.explorer?.secondary).toHaveLength(1);
    expect(secondaryEconSpy).not.toHaveBeenCalled();
    expect(outcome.labResults.explorer?.secondarySurvival).toEqual([
      {
        domain: "business",
        candidateId: "business-r0c1",
        candidateTitle: "Hosted service",
        skippedForTime: true,
        skippedBecause: "cancelled",
      },
    ]);
    expect(outcome.message).toContain("Secondary survival not measured, the run was cancelled: business");
    /*
     * And NOT the budget sentence. Asserting only that the right sentence is
     * present let a change that emits both pass -- the message would then say
     * the run was cancelled and that the clock ran out, about one discipline.
     */
    expect(outcome.message).not.toContain("Secondary survival skipped for time");
  });
});

describe("persisting subsystem variation and secondarySurvival in SQLite", () => {
  it("round-trips subsystem, subsystems, untested, and secondarySurvival through saveReport and getLatestReport/getReportByJob", () => {
    const db = new Database(":memory:");
    applyMigrationsForTest(db);
    const project = createProject(db, "Subsystems round-trip test");
    const job = createJob(db, project.id, ["realworld"]);

    const payload: ReportPayload = {
      reportVersion: 1,
      generatedAt: "2026-12-16T00:00:00.000Z",
      summary: "Multi-subsystem stress check.",
      scorecard: {
        overall: 76,
        technicalPlausibility: 80,
        noveltyRisk: 72,
        complexity: 75,
        costRealism: 74,
        assumptionImpact: 78,
      },
      assumptions: ["Nominal supply rail."],
      risks: ["Overload under peak conditions."],
      evidence: { count: 0, highlights: [] },
      prototypePlan: ["Bench test bracket and divider."],
      labResults: {
        domain: "engineering",
        secondaryDomains: ["circuit", "business"],
        ran: {
          bioactivity: false, trials: false, targets: false, cheminfo: false, docking: false,
          circuit: true, physics: false, fda: false, protein: false, papers: false,
          market: false, unitEconomics: true, secEdgar: false, github: false,
          worldBank: false, math: false, engineering: true, europePmc: false,
          explorer: true, materials: false,
        },
        compounds: [],
        explorer: {
          rounds: 1,
          attempted: 2,
          message: "Explored engineering and secondary domains.",
          topCandidateId: "r0c1",
          candidates: [
            {
              id: "r0c1",
              round: 0,
              title: "Composite bracket",
              rationale: "Stiff and light.",
              domain: "engineering",
              score: 80,
              outcomes: ["safety factor 2.45 (safe)"],
              realNumbers: { safetyFactor: 2.45 },
            },
          ],
          variation: {
            candidateId: "r0c1",
            candidateTitle: "Composite bracket",
            baseline: { safetyFactor: 2.45 },
            outcomes: [
              {
                condition: {
                  key: "load-125",
                  label: "25% over the stated load",
                  kind: "load",
                  basis: "routine overload margin",
                },
                measured: { safetyFactor: 1.96 },
                deltas: [
                  {
                    key: "safetyFactor",
                    label: "safety factor",
                    baseline: 2.45,
                    varied: 1.96,
                    changePct: -20,
                    broke: true,
                    standard: "under 2 is marginal",
                  },
                ],
                verdict: "breaks",
                subsystem: "beam",
              },
            ],
            notModelled: [],
            survived: ["maximum deflection"],
            broke: [{ label: "safety factor", underConditions: ["25% over the stated load"], subsystem: "beam" }],
            subsystems: [{ key: "beam", label: "beam bending", measured: 2 }],
            untested: [{ subsystem: "column", why: "no axial load stated" }],
          },
          secondarySurvival: [
            {
              domain: "circuit",
              candidateId: "circuit-r0c1",
              candidateTitle: "100R / 1k divider",
              variation: {
                candidateId: "circuit-r0c1",
                candidateTitle: "100R / 1k divider",
                baseline: { worstResistorPowerW: 0.119 },
                outcomes: [
                  {
                    condition: {
                      key: "supply-high",
                      label: "supply 10% high",
                      kind: "supply",
                      basis: "±10% supply rail",
                    },
                    measured: { worstResistorPowerW: 0.144 },
                    deltas: [
                      {
                        key: "worstResistorPowerW",
                        label: "power in the hottest resistor",
                        baseline: 0.119,
                        varied: 0.144,
                        changePct: 21,
                        broke: true,
                        standard: "the design rates its resistors at 0.13 W",
                      },
                    ],
                    verdict: "breaks",
                    subsystem: "circuit",
                  },
                ],
                notModelled: [],
                survived: ["voltage at node OUT"],
                broke: [{ label: "power in the hottest resistor", underConditions: ["supply 10% high"], subsystem: "circuit" }],
                subsystems: [{ key: "circuit", label: "circuit", measured: 4 }],
                untested: [{ subsystem: "circuit", why: "transient thermal soak" }],
              },
              redesign: {
                candidateId: "circuit-r0c1",
                candidateTitle: "100R / 1k divider",
                attempted: true,
                attempts: [
                  {
                    lever: "shunt-up",
                    label: "20% higher shunt resistor",
                    variable: "netlist.R2.value",
                    from: 1000,
                    to: 1200,
                    breaksBefore: 1,
                    breaksAfter: 0,
                    fixed: ["power in the hottest resistor"],
                    regressed: [],
                    verdict: "kept",
                  },
                ],
                kept: {
                  lever: "shunt-up",
                  label: "20% higher shunt resistor",
                  variable: "netlist.R2.value",
                  from: 1000,
                  to: 1200,
                  breaksBefore: 1,
                  breaksAfter: 0,
                  fixed: ["power in the hottest resistor"],
                  regressed: [],
                },
              },
            },
            {
              domain: "business",
              candidateId: "business-r0c1",
              candidateTitle: "Hosted service",
              skippedForTime: true,
            },
            {
              domain: "math",
              candidateId: "math-r0c1",
              candidateTitle: "Solver check",
              repairSkippedForTime: "redesign",
            },
          ],
        },
      },
    };

    saveReport(db, project.id, job.id, payload);

    const latest = getLatestReport(db, project.id);
    const byJob = getReportByJob(db, job.id);

    for (const stored of [latest, byJob]) {
      expect(stored).not.toBeNull();
      const explorer = stored!.payload.labResults!.explorer!;
      expect(explorer.variation!.subsystems).toEqual([{ key: "beam", label: "beam bending", measured: 2 }]);
      expect(explorer.variation!.untested).toEqual([{ subsystem: "column", why: "no axial load stated" }]);
      expect(explorer.variation!.outcomes[0].subsystem).toBe("beam");
      expect(explorer.variation!.broke[0].subsystem).toBe("beam");
      expect(explorer.secondarySurvival).toEqual(payload.labResults!.explorer!.secondarySurvival);
    }

    db.close();
  });
});
