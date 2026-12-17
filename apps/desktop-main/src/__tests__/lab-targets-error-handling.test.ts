/**
 * listTargets with an unreadable receptors folder (labs/lab-runner.ts).
 *
 * The first error-handling pass stopped an unreadable receptors folder from
 * throwing out of every caller, by returning no targets from a bare catch.
 * That kept runs alive but hid the failure: the agent then offered no docking
 * target and said nothing about why. listTargets now reports the reason
 * through an optional `onProblem`, and the agent records it in skipped. A
 * readable folder behaves exactly as before.
 *
 * Options are passed as variables / `never` so the suite compiles against older code.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listTargets } from "../labs/lab-runner.js";
import { realLabTools, runLabAgent, type LabTools } from "../labs/agent.js";
import type { ParsedIdeaInput } from "../db.js";

type Problem = { kind: string; path: string; message: string };

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "forge-targets-"));
  writeFileSync(join(root, "runner.py"), "");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const unreadable = () => {
  // A file where the folder should be: readdir fails with ENOTDIR.
  writeFileSync(join(root, "receptors"), "not a folder");
  return root;
};

describe("listTargets reasons", () => {
  it("reports an unreadable receptors folder, and still returns no targets", () => {
    const problems: Problem[] = [];
    const options = { onProblem: (problem: Problem) => void problems.push(problem) };
    const targets = (listTargets as (root?: string, options?: unknown) => unknown[])(unreadable(), options);
    expect(targets).toEqual([]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ kind: "unreadable", path: join(root, "receptors") });
    expect(problems[0]!.message).toMatch(/ENOTDIR/);
  });

  it("lists a readable folder exactly as before and reports nothing", () => {
    const problems: Problem[] = [];
    const options = { onProblem: (problem: Problem) => void problems.push(problem) };
    const withOptions = (listTargets as (root?: string, options?: unknown) => unknown[])(undefined, options);
    expect(withOptions).toEqual(listTargets());
    expect(withOptions.length).toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });
});

// ---------------------------------------------------------------- the agent

const idea: ParsedIdeaInput = {
  title: "A once-daily inhaled bronchodilator",
  summary: "A long-acting beta agonist for asthma.",
  constraints: [],
  assumptions: [],
  targetUsers: ["asthma patients"],
  environment: [],
  risks: [],
};

const capabilities = {
  python: "/fake/python3",
  canCheminfo: false,
  canDock: false,
  canCircuit: false,
  canPhysics: false,
  canMath: false,
  canStats: false,
  canBusiness: false,
  canEngineering: false,
  canAlphaFold: false,
  canNgspice: false,
  canBoltz2: false,
  canRfdiffusion: false,
};

const quiet = async () => null;
const runDrug = (targetsRoot: string | undefined) =>
  runLabAgent({
    parsedIdea: idea,
    compoundChecks: null,
    client: { chat: async () => JSON.stringify({ domain: "drug", data: { disease: "asthma" } }) } as never,
    tools: {
      ...realLabTools,
      // The real listTargets, pointed at the fixture root (or the bundled one).
      listTargets: ((_root?: string, options?: unknown) =>
        (realLabTools.listTargets as (root?: string, options?: unknown) => ReturnType<typeof listTargets>)(targetsRoot, options)) as LabTools["listTargets"],
      probeLabs: async () => capabilities,
      fetchChemblBioactivity: quiet,
      fetchClinicalTrials: quiet,
      fetchDiseaseTargets: quiet,
      fetchOpenFda: quiet,
      fetchSecEdgar: quiet,
      fetchGithubRepos: quiet,
      fetchUniProtTarget: quiet,
      fetchWorldBankIndicator: quiet,
      fetchEuropePmc: quiet,
      fetchScholarlyPapers: async () => [],
    } as LabTools,
  });

describe("the agent with an unreadable receptors folder", () => {
  it("says in skipped why no docking target was offered", async () => {
    const outcome = await runDrug(unreadable());
    const skipped = outcome.labResults!.skipped!;
    const note = skipped.find((entry) => entry.startsWith("Docking targets:"));
    expect(note).toBeDefined();
    expect(note).toMatch(/^Docking targets: the receptors folder could not be read \(ENOTDIR[^)]*\), so no receptor was offered\.$/);
  });

  it("is unchanged with the bundled, readable folder", async () => {
    const outcome = await runDrug(undefined);
    // The exact value the code before this change produced for this run.
    expect(outcome.labResults!.skipped).toEqual(["Docking tools (RDKit, Vina, Open Babel) are not installed."]);
  });
});
