import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runAutonomousExplorer, type ExplorerLabs } from "../labs/explorer.js";
import type { ParsedIdeaInput } from "../db.js";

const DYNAMICS_PY = resolve(__dirname, "../../../../tools/lab-runner/dynamics.py");

type KindSpec = {
  kind: string;
  requiredFields: string[];
  figures: string[];
};

const parseDynamicsPy = (source: string): KindSpec[] => {
  const figuresBlock = source.match(/FIGURES_BY_KIND[^=]*=\s*\{([\s\S]*?)\n\}/);
  if (!figuresBlock) throw new Error("Could not locate FIGURES_BY_KIND in dynamics.py");

  const topDuration = source.match(/def simulate_dynamics\([\s\S]*?_require_float\(args,\s*"([^"]+)"/);
  const commonFields = topDuration ? [topDuration[1]!] : [];

  const specs: KindSpec[] = [];
  const kindRe = /"([a-z_]+)"\s*:\s*\(([\s\S]*?)\)/g;
  let match: RegExpExecArray | null;
  while ((match = kindRe.exec(figuresBlock[1]!)) !== null) {
    const kind = match[1]!;
    const figures = Array.from(match[2]!.matchAll(/"([^"]+)"/g), (m) => m[1]!);

    const fnRe = new RegExp(`def _simulate_${kind}\\([\\s\\S]*?(?=\\ndef |\\n# -|$)`);
    const fnMatch = source.match(fnRe);
    if (!fnMatch) throw new Error(`Could not locate _simulate_${kind} in dynamics.py`);
    const fields = Array.from(fnMatch[0].matchAll(/_require_float\(args,\s*"([^"]+)"/g), (m) => m[1]!);

    specs.push({
      kind,
      requiredFields: [...new Set([...fields, ...commonFields])],
      figures,
    });
  }
  return specs;
};

const unavailable = (name: string) => async (): Promise<never> => {
  throw new Error(`${name} is not installed`);
};

const makeLabs = (): ExplorerLabs => ({
  listTargets: () => [],
  probeLabs: async () => ({
    python: "/fake/python3",
    canCheminfo: false,
    canDock: false,
    canCircuit: false,
    canPhysics: true,
    canMath: false,
    canStats: false,
    canBusiness: false,
    canEngineering: true,
    canAlphaFold: false,
    canNgspice: false,
    canBoltz2: false,
    canRfdiffusion: false,
    canDynamics: true,
  }),
  runCheminfo: unavailable("RDKit"),
  runDock: unavailable("Vina"),
  runAlphaFoldDock: unavailable("AlphaFold"),
  runMaterialLookup: unavailable("materials"),
  runPhysicsCheck: unavailable("physics"),
  runCircuit: unavailable("circuit"),
  runCircuitDynamic: unavailable("circuit_dynamic"),
  runMarketSize: unavailable("market"),
  runUnitEconomics: unavailable("unit_econ"),
  runMathSolve: unavailable("math_solve"),
  runMathConjecture: unavailable("math_conjecture"),
  runMathDiscover: unavailable("math_discover"),
  runBeamBending: unavailable("beam"),
  runColumnBuckling: unavailable("column"),
  runHeatConduction: unavailable("heat"),
  runBoltz2: unavailable("boltz2"),
  runUniprotSequence: unavailable("uniprot"),
  runDynamics: unavailable("dynamics"),
  fetchChemblBioactivity: unavailable("chembl"),
  fetchClinicalTrials: unavailable("trials"),
  fetchOpenFda: unavailable("fda"),
  fetchSecEdgar: unavailable("sec"),
});

const idea: ParsedIdeaInput = {
  title: "Thermal release actuator",
  summary: "Heated latch with spring return and battery pack.",
  constraints: ["peak temperature <= 85 C"],
  assumptions: [],
  targetUsers: ["field engineers"],
  environment: ["ambient 20 C"],
  risks: [],
};

describe("explorer dynamics prompt matches tools/lab-runner/dynamics.py", () => {
  const source = readFileSync(DYNAMICS_PY, "utf8");
  const specs = parseDynamicsPy(source);

  it("derives all four kinds with required fields and figures from dynamics.py", () => {
    expect(specs.map((s) => s.kind).sort()).toEqual([
      "battery_discharge",
      "lumped_thermal",
      "motion",
      "spring_mass_damper",
    ]);
    for (const spec of specs) {
      expect(spec.requiredFields.length).toBeGreaterThanOrEqual(5);
      expect(spec.requiredFields).toContain("duration_s");
      expect(spec.figures.length).toBeGreaterThanOrEqual(3);
    }
  });

  it.each(["physics", "engineering"] as const)(
    "includes every required field, every limit figure, JSON object shape, and limit rule in %s prompts",
    async (domain) => {
      const prompts: string[] = [];
      const client = {
        chat: async (messages: any) => {
          prompts.push(String(messages[messages.length - 1]?.content ?? ""));
          return JSON.stringify({ candidates: [] });
        },
      };

      await runAutonomousExplorer({
        parsedIdea: idea,
        client,
        domain,
        rounds: 1,
        candidatesPerRound: 2,
        labs: makeLabs(),
      });

      expect(prompts).toHaveLength(1);
      const prompt = prompts[0]!;

      // Shown as a JSON object rather than a quoted string.
      expect(prompt).toContain('"dynamics":{"kind":');
      expect(prompt).not.toContain('"dynamics":"');

      // Keeps the rule that a limit is given only when the idea states a requirement.
      expect(prompt).toMatch(/limit[\s\S]*requirement/i);
      expect(prompt).toMatch(/omit/i);

      // Every kind, every required field, and every valid limit figure from dynamics.py.
      for (const spec of specs) {
        expect(prompt).toContain(spec.kind);
        for (const field of spec.requiredFields) {
          expect(prompt).toContain(field);
        }
        for (const figure of spec.figures) {
          expect(prompt).toContain(figure);
        }
      }
    }
  );
});
