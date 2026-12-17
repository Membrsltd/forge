/**
 * Deterministic stand-ins for everything outside the code being timed.
 *
 * No network, no Python, no model. The labs do the same arithmetic as the
 * fakes in src/__tests__ (beam bending, Euler buckling, Fourier conduction,
 * unit economics), so the engine under test sees inputs that really move its
 * numbers, and every value is a pure function of a seeded PRNG: two runs of a
 * benchmark do identical work.
 */
import type { ParsedIdeaInput } from "../db.js";
import type { ExplorerCandidate, ExplorerLabs } from "../labs/explorer.js";
import type { VariationLabs } from "../labs/variation.js";
import { makeRandom } from "../labs/stress-mix.js";

/** mulberry32: tiny, fast and fully deterministic. */
// Same generator the stress mix samples with; one definition, re-exported for the bench.
export { makeRandom };

const hashString = (text: string): number => {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

export const idea: ParsedIdeaInput = {
  title: "A lighter wall-mounted shelf bracket with a subscription fitting service",
  summary: "A bracket that carries a loaded shelf with margin, ships flat, and is installed by a paid service.",
  constraints: ["under 1 kg", "safety factor of at least 2"],
  assumptions: [],
  targetUsers: ["renters"],
  environment: ["indoors"],
  risks: [],
};

// ---------------------------------------------------------------- labs

export const MATERIALS: Record<string, { E: number; yieldPa: number; density: number; k: number }> = {
  "S275 steel": { E: 210e9, yieldPa: 275e6, density: 7850, k: 45 },
  "6061-T6 aluminium": { E: 69e9, yieldPa: 276e6, density: 2700, k: 167 },
  "Ti-6Al-4V": { E: 114e9, yieldPa: 880e6, density: 4430, k: 6.7 },
  CFRP: { E: 70e9, yieldPa: 600e6, density: 1600, k: 5 },
  "ABS plastic": { E: 2.3e9, yieldPa: 44e6, density: 1050, k: 0.17 },
  oak: { E: 12e9, yieldPa: 50e6, density: 750, k: 0.16 },
  bamboo: { E: 18e9, yieldPa: 120e6, density: 700, k: 0.2 },
};
const MATERIAL_NAMES = Object.keys(MATERIALS);

/** The first of `keys` in `args` that is a finite number. */
const firstFiniteArg = (args: Record<string, unknown>, ...keys: string[]): number | undefined => {
  for (const key of keys) {
    const value = Number(args[key]);
    if (args[key] !== undefined && Number.isFinite(value)) return value;
  }
  return undefined;
};

const beamLab = (args: Record<string, unknown>) => {
  const L = firstFiniteArg(args, "length_m", "span_m") ?? 0;
  const b = firstFiniteArg(args, "width_m") ?? 0;
  const h = firstFiniteArg(args, "height_m") ?? 0;
  const w = firstFiniteArg(args, "load_N_per_m") ?? 0;
  const E = firstFiniteArg(args, "youngs_modulus_Pa", "youngsModulusPa") ?? 200e9;
  const yieldPa = firstFiniteArg(args, "yield_strength_Pa", "yieldStrengthPa") ?? 250e6;
  if (!(L > 0 && b > 0 && h > 0 && w > 0)) return { error: "dimensions must be positive" };
  const I = (b * h ** 3) / 12;
  const sigma = ((w * L * L) / 8) * (h / 2) / I;
  const safetyFactor = yieldPa / sigma;
  return {
    beam: { length_m: L, width_m: b, height_m: h },
    max_bending_stress_MPa: sigma / 1e6,
    max_deflection_mm: ((5 * w * L ** 4) / (384 * E * I)) * 1000,
    safety_factor: safetyFactor,
    safety_verdict: safetyFactor >= 2 ? "safe" : safetyFactor >= 1.3 ? "marginal" : "fails",
  };
};

const columnLab = (args: Record<string, unknown>) => {
  const L = firstFiniteArg(args, "length_m") ?? 0;
  const E = firstFiniteArg(args, "youngs_modulus_Pa", "youngsModulusPa") ?? 200e9;
  const given = firstFiniteArg(args, "second_moment_m4");
  const b = firstFiniteArg(args, "width_m") ?? 0;
  const h = firstFiniteArg(args, "height_m") ?? 0;
  const I = given ?? Math.min((b * h ** 3) / 12, (h * b ** 3) / 12);
  if (!(L > 0 && I > 0)) return { error: "length_m must be positive" };
  return { euler_critical_load_kN: (Math.PI ** 2 * E * I) / (L * L) / 1000, length_m: L };
};

const heatLab = (args: Record<string, unknown>) => {
  const k = firstFiniteArg(args, "thermal_conductivity_W_per_mK", "thermalConductivityWPerMK") ?? 0;
  const a = firstFiniteArg(args, "area_m2") ?? 0;
  const t = firstFiniteArg(args, "thickness_m") ?? 0;
  const dT = firstFiniteArg(args, "delta_T_K") ?? 0;
  if (!(k > 0 && a > 0 && t > 0)) return { error: "thermal_conductivity, area and thickness must be positive" };
  return { heat_flow_W: (k * a * dT) / t };
};

const economicsLab = (args: { arpuPerMonth: number; grossMarginPct: number; churnPerMonth: number; cac: number }) => {
  const contribution = args.arpuPerMonth * (args.grossMarginPct / 100);
  const ltv = contribution / Math.max(args.churnPerMonth, 1e-6);
  const payback = args.cac / Math.max(contribution, 1e-6);
  const ltvToCac = ltv / Math.max(args.cac, 1e-6);
  return {
    monthly_contribution_margin: contribution,
    ltv,
    ltv_to_cac: ltvToCac,
    payback_months: payback,
    verdict: ltvToCac >= 3 && payback <= 18 ? "healthy" : ltvToCac >= 1.5 ? "risky" : "underwater",
  };
};

const materialLookup = async ({ name }: { name: string }) => {
  const entry = MATERIALS[name];
  if (!entry) throw new Error(`no match for "${name}"`);
  return {
    key: name.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    query: name,
    source: "curated" as const,
    provenance: "bench fixture",
    densityKgPerM3: entry.density,
    youngsModulusPa: entry.E,
    yieldStrengthPa: entry.yieldPa,
    thermalConductivityWPerMK: entry.k,
  };
};

/** Deterministic RDKit/Vina stand-ins keyed on the SMILES string. */
const cheminfoFor = (smiles: string) => {
  const r = makeRandom(hashString(smiles));
  return {
    smilesCanonical: smiles,
    molecularWeight: 150 + r() * 350,
    logP: -1 + r() * 6,
    hBondDonors: Math.floor(r() * 5),
    hBondAcceptors: Math.floor(r() * 9),
    polarSurfaceArea: 20 + r() * 120,
    rotatableBonds: Math.floor(r() * 10),
    heavyAtoms: 10 + Math.floor(r() * 30),
    qedDrugLikeness: 0.2 + r() * 0.7,
    lipinskiBreaks: r() > 0.8 ? ["MW > 500"] : [],
    veberBreaks: [],
    structuralAlerts: [],
    predictedLogBb: -1 + r(),
    likelyCrossesBloodBrainBarrier: r() > 0.5,
  };
};

const COX2 = {
  key: "cox2",
  label: "COX-2",
  description: "Cyclo-oxygenase 2",
  uniprot: "P35354",
  pdb: "5KIR",
  diseaseHints: ["pain", "inflammation"],
  referenceLigand: "celecoxib",
};

const unavailable = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

export const explorerLabs = (): ExplorerLabs =>
  ({
    listTargets: () => [COX2],
    probeLabs: async () => ({
      python: "/bench/python3",
      pythonVersion: "3.11.0",
      canCheminfo: true,
      canDock: true,
      canCircuit: false,
      canPhysics: false,
      canMath: false,
      canStats: false,
      canBusiness: true,
      canEngineering: true,
      canAlphaFold: false,
      canNgspice: false,
      canBoltz2: false,
      canRfdiffusion: false,
    }),
    runCheminfo: async (smiles: string) => cheminfoFor(smiles),
    runDock: async (smiles: string) => {
      const affinity = -5 - makeRandom(hashString(`dock:${smiles}`))() * 6;
      return {
        target: { key: COX2.key, label: COX2.label, uniprot: COX2.uniprot, pdb: COX2.pdb },
        smiles,
        bestAffinity: affinity,
        poses: [{ affinityKcalPerMol: affinity }],
        exhaustiveness: 8,
        seconds: 0,
      };
    },
    runAlphaFoldDock: unavailable("AlphaFold docking"),
    runMaterialLookup: materialLookup,
    runPhysicsCheck: unavailable("the units check"),
    runCircuit: unavailable("the circuit solver"),
    runCircuitDynamic: unavailable("the dynamic circuit solver"),
    runMarketSize: async () => ({ som: { median: 4_000_000 }, sam: { median: 40_000_000 }, tam: { median: 310_000_000 }, currency: "GBP" }),
    runUnitEconomics: async (args: Parameters<typeof economicsLab>[0]) => economicsLab(args),
    runMathSolve: unavailable("SymPy"),
    runMathConjecture: unavailable("the conjecture checker"),
    runMathDiscover: unavailable("the relation search"),
    runBeamBending: async (args: Record<string, unknown>) => beamLab(args),
    runColumnBuckling: async (args: Record<string, unknown>) => columnLab(args),
    runHeatConduction: async (args: Record<string, unknown>) => heatLab(args),
    runBoltz2: unavailable("Boltz-2"),
    runUniprotSequence: unavailable("the UniProt lookup"),
    // The real ones reach public APIs; here they fail the way an offline machine does.
    fetchChemblBioactivity: unavailable("ChEMBL (offline)"),
    fetchClinicalTrials: unavailable("ClinicalTrials.gov (offline)"),
    fetchOpenFda: unavailable("openFDA (offline)"),
    fetchSecEdgar: unavailable("SEC EDGAR (offline)"),
  }) as unknown as ExplorerLabs;

export const variationLabs = (): VariationLabs =>
  ({
    runBeamBending: async (args: Record<string, unknown>) => beamLab(args),
    runColumnBuckling: async (args: Record<string, unknown>) => columnLab(args),
    runHeatConduction: async (args: Record<string, unknown>) => heatLab(args),
    runMaterialLookup: materialLookup,
    runCircuit: async (components: { kind: string; value: number }[]) => {
      const supply = components.find((part) => part.kind === "V")?.value ?? 0;
      const [top, bottom] = components.filter((part) => part.kind === "R");
      const total = (top?.value ?? 1) + (bottom?.value ?? 1);
      return { nodeVoltages: { "0": 0, in: supply, out: (supply * (bottom?.value ?? 1)) / total }, elements: [], totalResistorPowerW: (supply * supply) / total, size: 3 };
    },
    runDock: unavailable("Vina"),
    runUnitEconomics: async (args: Parameters<typeof economicsLab>[0]) => economicsLab(args),
  }) as unknown as VariationLabs;

// ---------------------------------------------------------------- model

const MECHANISMS = ["gusset", "truss", "cantilever", "folded", "laminated", "ribbed", "tubular", "flanged", "hollow", "tapered", "box-section", "I-section"];
const FRAGMENTS = ["c1ccccc1", "C(=O)O", "N", "S(=O)(=O)N", "F", "Cl", "OC", "CC", "c1ccncc1", "C#N", "O", "C(F)(F)F"];

/**
 * A stand-in for the language model that answers whatever the explorer asks,
 * with as many candidates as it asked for. It reads the count and the domain
 * from the prompt, so the workload is set by the explorer's own settings and
 * not by a script that could drift from them. Titles are numbered so the
 * explorer's de-duplication never shrinks the run.
 */
export const stubClient = (seed = 1) => {
  const random = makeRandom(seed);
  let serial = 0;
  let calls = 0;
  const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)]!;
  const between = (low: number, high: number) => low + random() * (high - low);

  const engineering = () => {
    const material = pick(MATERIAL_NAMES);
    const mechanism = pick(MECHANISMS);
    return {
      title: `${mechanism} ${material} bracket #${(serial += 1)}`,
      rationale: `A ${mechanism} section in ${material} to carry the shelf load with less mass.`,
      material,
      beam: { length_m: between(0.2, 2), width_m: between(0.02, 0.08), height_m: between(0.03, 0.15), load_N_per_m: between(1000, 20000) },
      column: { length_m: between(0.5, 3), width_m: between(0.02, 0.1), height_m: between(0.02, 0.1), end_conditions: "pin-pin" },
      heat: { area_m2: between(0.01, 0.5), thickness_m: between(0.002, 0.02), delta_T_K: between(5, 40) },
    };
  };

  const business = () => ({
    title: `fitting service plan #${(serial += 1)}`,
    rationale: `A ${pick(["subscription", "per-visit", "bundled", "referral"])} model for installation.`,
    competitors_search_term: "home installation service",
    market: {
      population: { low: 1e5, likely: between(2e5, 8e5), high: 2e6 },
      addressable_share: { low: 0.01, likely: between(0.02, 0.1), high: 0.2 },
      spend_per_user_per_year: { low: 20, likely: between(40, 120), high: 300 },
      currency: "GBP",
    },
    unit_economics: { arpu_per_month: between(5, 40), gross_margin_pct: between(30, 85), churn_per_month: between(0.01, 0.12), cac: between(10, 120) },
  });

  const drug = () => {
    const smiles = Array.from({ length: 3 + Math.floor(random() * 4) }, () => pick(FRAGMENTS)).join("");
    return {
      title: `COX-2 analogue #${(serial += 1)}`,
      rationale: `A ${pick(MECHANISMS)} substitution on the core to slow clearance.`,
      smiles: `${smiles}#${serial}`,
      name: `analogue ${serial}`,
      novel: random() > 0.5,
      receptor_key: "cox2",
      disease: "osteoarthritis",
    };
  };

  return {
    calls: () => calls,
    chat: async (messages: { content?: unknown }[]) => {
      calls += 1;
      const prompt = String(messages[messages.length - 1]?.content ?? "");
      const countMatch =
        prompt.match(/Propose (\d+) genuinely different/) ??
        prompt.match(/Generate (\d+) REFINED/) ??
        prompt.match(/Propose (\d+) approach/);
      if (!countMatch) {
        // Any other question in the analysis path (route planning, redesign):
        // a well-formed, empty answer, so the engine takes its no-suggestion branch.
        return JSON.stringify({ candidates: [], steps: [] });
      }
      const count = Number(countMatch[1]);
      const make = prompt.includes('"beam":{"length_m"')
        ? engineering
        : prompt.includes('"competitors_search_term"')
          ? business
          : prompt.includes('"receptor_key"')
            ? drug
            : null;
      if (!make) return JSON.stringify({ candidates: [] });
      const candidates = Array.from({ length: count }, () => {
        const candidate: Record<string, unknown> = make();
        if (prompt.includes("Two approaches scored highest")) {
          candidate.from_a = "the section";
          candidate.from_b = "the material";
        }
        return candidate;
      });
      return JSON.stringify({ candidates });
    },
  };
};

// ---------------------------------------------------------------- ranked candidates

/**
 * Synthetic, already-measured candidates for the ranking and diversity
 * functions: varied text, numeric measurements, categorical keys and, for a
 * share of them, SMILES, so every branch of candidateDistance does work.
 */
export const syntheticCandidates = (count: number, seed = 7): ExplorerCandidate[] => {
  const random = makeRandom(seed);
  const pick = <T,>(items: T[]) => items[Math.floor(random() * items.length)]!;
  return Array.from({ length: count }, (_, index) => {
    const material = pick(MATERIAL_NAMES);
    const withSmiles = index % 3 === 0;
    const unscored = index % 17 === 0;
    const measured = ["beam", "column", "heat", "material"].filter(() => random() > 0.3);
    return {
      id: `r${index % 5}c${index + 1}`,
      round: index % 5,
      title: `${pick(MECHANISMS)} ${material} bracket ${index}`,
      rationale: `A ${pick(MECHANISMS)} ${pick(MECHANISMS)} section using ${material} for the ${pick(["shelf", "rail", "arm", "mount"])} with ${pick(["welded", "bolted", "bonded"])} joints.`,
      domain: "engineering",
      score: unscored ? 0 : Math.round(random() * 100),
      ...(unscored ? { unscored: true } : {}),
      outcomes: [`safety factor ${(random() * 5).toFixed(2)}`],
      realNumbers: {
        safetyFactor: random() * 5,
        deflectionMm: random() * 20,
        stressMPa: random() * 300,
        eulerCriticalLoadKN: random() * 500,
        heatFlowW: random() * 100,
        materialName: material,
        material: { key: material.toLowerCase(), name: material, provenance: "bench" },
      },
      ...(withSmiles ? { smiles: Array.from({ length: 4 + (index % 5) }, () => pick(FRAGMENTS)).join("") } : {}),
      tested: {
        measured,
        missing: ["beam", "column", "heat", "material"].filter((check) => !measured.includes(check)),
        notApplicable: [],
        completeness: Math.round((measured.length / 4) * 100),
        depth: measured.length >= 3 ? "thorough" : measured.length >= 2 ? "partial" : "thin",
      },
      origin: "proposed",
    } as ExplorerCandidate;
  });
};

// ---------------------------------------------------------------- offline guard

/**
 * Make any attempt to reach the network or start a process (Python labs,
 * the model CLIs) throw, and fail the suite afterwards if one was attempted.
 * A benchmark that quietly hit a real lab would be timing that lab.
 */
export const guardOffline = () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const childProcess = require("node:child_process") as typeof import("node:child_process");
  const spies: jest.SpyInstance[] = [];
  beforeAll(() => {
    if (typeof globalThis.fetch === "function") {
      spies.push(jest.spyOn(globalThis, "fetch").mockImplementation(async () => {
        throw new Error("Network access is not allowed in benchmarks.");
      }));
    }
    for (const name of ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync"] as const) {
      spies.push(jest.spyOn(childProcess, name).mockImplementation((() => {
        throw new Error(`child_process.${name} is not allowed in benchmarks.`);
      }) as never));
    }
  });
  afterAll(() => {
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      spy.mockRestore();
    }
  });
};
