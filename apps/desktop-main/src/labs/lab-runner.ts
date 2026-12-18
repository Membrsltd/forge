// Wrapper around the Python lab runner (tools/lab-runner/runner.py) that does
// real cheminformatics (RDKit) and real molecular docking (AutoDock Vina).
//
// What the model supplies is data, never code: SMILES (validated by RDKit), a
// receptor_key (allowlisted in runner.py against files inside the app's bundled
// receptors directory), and formulas. Formulas are the one place that needs
// care, because the obvious ways to read them are built on Python's eval().
// Physics formulas are computed by walking their syntax tree, with no eval at
// all (physics_check.py). Maths goes through SymPy's parser, which does eval,
// so it is checked against a fixed vocabulary first, may contain no attribute
// access, and is evaluated with no built-ins (math_check.py).

import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, type Dirent } from "node:fs";
import { dirname, join, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";

/** import.meta, of which only the url is read. */
type ImportMetaLike = { url?: unknown };

// The packaged app runs as ESM so we use import.meta; under Jest (CommonJS) this
// throws before any code runs, so the expression is wrapped in a function that
// Jest can tolerate because it is never called during tests (pipeline.ts imports
// only the exported helpers, not MODULE_DIR itself).
const getModuleDir = (): string => {
  try {
    // eslint-disable-next-line no-new-func
    const meta = new Function("return import.meta")() as ImportMetaLike | undefined;
    if (meta?.url) return dirname(fileURLToPath(String(meta.url)));
  } catch {
    // Jest/CommonJS: fall back to process.cwd().
  }
  return process.cwd();
};
const MODULE_DIR = getModuleDir();

export type LabCapabilities = {
  python: string;
  pythonVersion?: string;
  rdkit?: string;
  openbabel?: string;
  vina?: string;
  sympy?: string;
  scipy?: string;
  numpy?: string;
  rdkitError?: string;
  vinaError?: string;
  openbabelError?: string;
  sympyError?: string;
  canCheminfo: boolean;
  canDock: boolean;
  canCircuit: boolean;
  canPhysics: boolean;
  canMath: boolean;
  canStats: boolean;
  canBusiness: boolean;
  canEngineering: boolean;
  canAlphaFold: boolean;
  canNgspice: boolean;
  canBoltz2: boolean;
  canRfdiffusion: boolean;
  canDynamics?: boolean;
  /**
   * The materials lab: runner.py's can_materials. Its curated table is
   * bundled, so this is true whenever the runner answers; false when the
   * runner was not found or the probe failed.
   */
  canMaterials?: boolean;
  /** Set when the GPU packs were found in Forge's own managed runtime. */
  managedRuntimePython?: string;
  /** How to get the missing bits, written for a non-developer. */
  installHint?: string;
};

export type CheminfoResult = {
  smilesCanonical: string;
  molecularWeight: number;
  logP: number;
  hBondDonors: number;
  hBondAcceptors: number;
  polarSurfaceArea: number;
  rotatableBonds: number;
  heavyAtoms: number;
  qedDrugLikeness: number;
  lipinskiBreaks: string[];
  veberBreaks: string[];
  structuralAlerts: { catalog: string; name: string }[];
  predictedLogBb: number;
  likelyCrossesBloodBrainBarrier: boolean;
};

export type DockResult = {
  target: {
    key: string;
    label: string;
    uniprot?: string;
    pdb?: string;
    description?: string;
    /** Measured ranking reliability for this receptor; absent when unmeasured. */
    rankingAccuracy?: {
      spearmanRho: number;
      pValue: number;
      ligands: number;
      note: string;
      measuredAgainst: string;
      method: string;
    };
  };
  smiles: string;
  bestAffinity: number;
  poses: { affinityKcalPerMol: number }[];
  exhaustiveness: number;
  seconds: number;
  reference?: { name: string; smiles: string; bestAffinity: number };
};

export type TargetSite = {
  key: string;
  label: string;
  description: string;
  uniprot?: string;
  pdb?: string;
  diseaseHints: string[];
  referenceLigand?: string;
};

const DEFAULT_TIMEOUT_MS = 300_000;

/**
 * Interpreter for the managed GPU runtime, if the user has provisioned one.
 *
 * Deliberately NOT part of guessPython's fallback chain: the managed venv only
 * holds torch and the model packages, so routing the classical labs through it
 * would break RDKit and Vina, which live in the user's own Python. Only the
 * deep-learning labs (Boltz-2, RFdiffusion) opt in, via runOneShot's
 * preferManagedRuntime flag.
 *
 * Set by registerManagedPython() at startup so this module keeps no dependency
 * on Electron's app module — it has to stay importable from tests and scripts.
 */
let managedPython: string | null = null;
export const registerManagedPython = (pythonPath: string | null) => {
  managedPython = pythonPath && existsSync(pythonPath) ? pythonPath : null;
};
export const getManagedPython = () => managedPython;

/**
 * Every place a Windows machine keeps a Python, newest layouts first.
 *
 * Needed because the previous list was POSIX only: /usr/bin/python3,
 * /opt/homebrew and $HOME/miniconda3/bin/python3. On Windows HOME is usually
 * unset, so that last one resolved to the literal string
 * "undefined/miniconda3/bin/python3", and conda puts the interpreter at
 * miniconda3\python.exe rather than under bin/. Every candidate missed, and the
 * fallback was the bare name "python3", which on Windows is a Microsoft Store
 * app-execution alias that opens the Store instead of running anything. So on
 * the packaged .exe every lab failed, which is the whole scientific half of the
 * app. gpu-runtime.ts in this same folder already handled Windows correctly;
 * this path had simply never been given the same treatment.
 */
export const windowsPythonGuesses = (): string[] => {
  const home = process.env.USERPROFILE || process.env.HOME || "";
  const localAppData = process.env.LOCALAPPDATA || (home ? win32.join(home, "AppData", "Local") : "");
  const guesses: string[] = [];
  // Conda and mamba distributions, which are what an rdkit user most likely has.
  for (const dir of ["miniconda3", "anaconda3", "miniforge3", "mambaforge"]) {
    if (home) guesses.push(win32.join(home, dir, "python.exe"));
  }
  if (localAppData) {
    for (const dir of ["miniconda3", "miniforge3"]) {
      guesses.push(win32.join(localAppData, dir, "python.exe"));
    }
    // python.org installs land in a version-named folder, so the directory is
    // read rather than guessed: Python314, Python313, Python312 and so on.
    const programs = win32.join(localAppData, "Programs", "Python");
    try {
      const versions = readdirSync(programs)
        .filter((name) => /^Python3\d+$/i.test(name))
        .sort()
        .reverse();
      for (const version of versions) guesses.push(win32.join(programs, version, "python.exe"));
    } catch {
      // No python.org install, which is not an error.
    }
  }
  for (const root of ["C:\\Python313", "C:\\Python312", "C:\\Python311", "C:\\ProgramData\\miniconda3"]) {
    guesses.push(win32.join(root, "python.exe"));
  }
  return guesses;
};

export const guessPython = (configuredPath?: string): string => {
  if (configuredPath && existsSync(configuredPath)) return configuredPath;
  const envPath = process.env.FORGE_PYTHON;
  if (envPath && existsSync(envPath)) return envPath;
  const onWindows = process.platform === "win32";
  // Common locations where a user who installed rdkit via pip or conda will
  // have their Python. We try these in turn and use whichever one answers.
  const guesses = onWindows
    ? windowsPythonGuesses()
    : [
        process.env.HOME ? join(process.env.HOME, "miniconda3", "bin", "python3") : "",
        process.env.HOME ? join(process.env.HOME, "anaconda3", "bin", "python3") : "",
        process.env.HOME ? join(process.env.HOME, "miniforge3", "bin", "python3") : "",
        "/opt/homebrew/bin/python3",
        "/usr/local/bin/python3",
        "/usr/bin/python3",
      ].filter(Boolean);
  for (const guess of guesses) {
    if (existsSync(guess)) return guess;
  }
  // Last resort, from PATH. Never "python3" on Windows: that name is the Store
  // alias, and spawning it opens the Microsoft Store rather than failing, which
  // is worse than a plain "not found".
  return onWindows ? "python" : "python3";
};

/** Electron adds resourcesPath to process; plain Node (tests, the CLI) does not. */
type ElectronProcess = { resourcesPath?: string };

/** Where the bundled runner and receptors live, in dev and in packaged app. */
/**
 * Every place the science tools might live, in priority order. Exported so a
 * failure can tell the person where Forge actually looked instead of guessing
 * that their install is broken.
 */
export const findLabRunnerCandidates = (overrideRoot?: string): string[] =>
  [
    overrideRoot,
    process.env.FORGE_LAB_ROOT,
    // Packaged: files are extracted next to the asar with the same tree
    (process as ElectronProcess).resourcesPath
      ? join((process as ElectronProcess).resourcesPath!, "app.asar.unpacked", "tools", "lab-runner")
      : undefined,
    // Dev: this file lives at apps/desktop-main/dist or /src; walk up
    resolve(MODULE_DIR, "..", "..", "..", "..", "tools", "lab-runner"),
    resolve(MODULE_DIR, "..", "..", "..", "tools", "lab-runner"),
    resolve(process.cwd(), "tools", "lab-runner"),
    // The browser adapter runs with its workspace as the working directory, so
    // walk up from there to the repository root as well.
    resolve(process.cwd(), "..", "..", "tools", "lab-runner"),
  ].filter(Boolean) as string[];

export const findLabRunner = (overrideRoot?: string) => {
  const roots = findLabRunnerCandidates(overrideRoot);
  for (const root of roots) {
    const runner = join(root, "runner.py");
    const receptors = join(root, "receptors");
    if (existsSync(runner) && existsSync(receptors)) {
      return { root, runner, receptors };
    }
  }
  return null;
};

/**
 * The dependency list that shipped with this build.
 *
 * electron-builder copies tools/lab-runner/** and unpacks it from the asar, so
 * an installed Forge carries the list on disk beside the runner it describes.
 * Returned so a missing tool can name the remedy: before this the app reported
 * "RDKit is not installed" and left the person to work out which version of
 * what, against a lab that had been tested against particular pins.
 */
export const labRequirementsPath = (overrideRoot?: string): string | null => {
  const found = findLabRunner(overrideRoot);
  if (!found) return null;
  const requirements = join(found.root, "requirements.txt");
  return existsSync(requirements) ? requirements : null;
};

/**
 * What to tell someone whose lab is missing a tool.
 *
 * Names the file that lists the versions this build was tested against, and
 * the command, rather than a bare package name.
 */
export const installHint = (overrideRoot?: string): string => {
  const requirements = labRequirementsPath(overrideRoot);
  return requirements
    ? `install the science tools with: python -m pip install -r "${requirements}"`
    : "install the science tools listed in tools/lab-runner/requirements.txt";
};

const runPython = async (
  python: string,
  runner: string,
  payload: Record<string, unknown>,
  signal?: AbortSignal,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<Record<string, unknown>> => {
  return await new Promise((resolve, reject) => {
    /*
     * A signal that is already aborted never fires "abort" again, so the
     * listener below would never run: the lab used to start, run to
     * completion and hand back a result for a run that had been cancelled.
     */
    if (signal?.aborted) {
      reject(new Error("The lab was stopped."));
      return;
    }
    const child = spawn(python, [runner], { cwd: dirname(runner), stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const abort = () => {
      child.kill("SIGKILL");
      reject(new Error("The lab was stopped."));
    };
    signal?.addEventListener("abort", abort);
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`The lab ran out of time after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      out += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      err += String(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      /**
       * "spawn python3 ENOENT" means nothing to someone who downloaded an
       * installer and has never installed Python. It is also the single most
       * likely failure on a fresh machine, because Python is not bundled, so
       * it gets a plain answer that names the cause and the fix.
       */
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === "ENOENT") {
        const install =
          process.platform === "win32"
            ? "Install Miniconda (or Python from python.org), then reopen Forge."
            : process.platform === "darwin"
              ? "Install it with: brew install python  — or install Miniconda, then reopen Forge."
              : "Install it with your package manager, for example: sudo apt install python3";
        reject(
          new Error(
            `The science tools need Python and Forge could not find it at "${python}". ${install} ` +
              "If Python is already installed somewhere unusual, set its full path in Settings."
          )
        );
        return;
      }
      if (code === "EACCES") {
        reject(new Error(`Forge found Python at "${python}" but is not allowed to run it. Check the file's permissions.`));
        return;
      }
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abort);
      if (code !== 0 && !out.trim()) {
        reject(new Error(`The lab exited with code ${code}: ${err.trim().slice(0, 240) || "no output"}`));
        return;
      }
      // Only the last stdout line is the JSON reply; Vina also writes progress text.
      const lines = out.split("\n").filter((line) => line.trim().startsWith("{"));
      const final = lines[lines.length - 1];
      try {
        resolve(JSON.parse(final));
      } catch (error) {
        reject(new Error(`The lab returned something that is not JSON: ${String(error).slice(0, 120)}`));
      }
    });
    /*
     * When Python exits before reading its input (a crash on import, a bad
     * interpreter), writing a payload larger than the pipe buffer fails with
     * EPIPE on stdin. With no listener that is an uncaught exception, which
     * takes down the main process. The failure itself is still reported: the
     * "close" handler above turns the exit into the lab's own error, or keeps
     * a reply the child wrote before it went. Checked with typeof because a
     * test stand-in for the child may give stdin no event methods.
     */
    if (typeof child.stdin.on === "function") child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(payload));
  });
};

const INSTALL_HINT =
  "Install the lab packs by running this once in a terminal (all free to install): " +
  "`pip install --user rdkit vina openbabel-wheel meeko gemmi`";

export const probeLabs = async (options?: { pythonPath?: string; signal?: AbortSignal; root?: string }): Promise<LabCapabilities> => {
  const python = guessPython(options?.pythonPath);
  const runner = findLabRunner(options?.root);
  if (!runner) {
    return {
      python,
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
      canDynamics: false,
      canMaterials: false,
      // Says where it looked, because "reinstall" is the wrong advice when the
      // files are present and only the path lookup missed them. That happens in
      // the browser adapter, whose working directory is apps/web rather than the
      // repository root, so the cwd-relative candidate does not resolve.
      installHint:
        `Forge could not find its science tools (runner.py and the receptors folder). It looked in: ` +
        `${findLabRunnerCandidates().join(" · ")}. If you are running from source, set FORGE_LAB_ROOT ` +
        `to the tools/lab-runner folder. If you installed Forge normally, reinstalling will restore them.`,
    };
  }
  try {
    const reply = (await runPython(python, runner.runner, { command: "probe" }, options?.signal, 20_000)) as Record<string, unknown>;
    const capabilities: LabCapabilities = {
      python: String(reply.python ?? python),
      pythonVersion: reply.version as string | undefined,
      rdkit: reply.rdkit as string | undefined,
      openbabel: reply.openbabel as string | undefined,
      vina: reply.vina as string | undefined,
      sympy: reply.sympy as string | undefined,
      scipy: reply.scipy as string | undefined,
      numpy: reply.numpy as string | undefined,
      rdkitError: reply.rdkit_error as string | undefined,
      openbabelError: reply.openbabel_error as string | undefined,
      vinaError: reply.vina_error as string | undefined,
      sympyError: reply.sympy_error as string | undefined,
      canCheminfo: reply.can_cheminfo === true,
      canDock: reply.can_dock === true,
      canCircuit: reply.can_circuit === true,
      canPhysics: reply.can_physics === true,
      canMath: reply.can_math === true,
      canStats: reply.can_stats === true,
      canBusiness: reply.can_business === true,
      canEngineering: reply.can_engineering === true,
      canAlphaFold: reply.can_alphafold === true,
      canNgspice: reply.can_ngspice === true,
      canBoltz2: reply.can_boltz2 === true,
      canRfdiffusion: reply.can_rfdiffusion === true,
      canDynamics: reply.can_dynamics === true,
      canMaterials: reply.can_materials === true,
    };
    // The GPU packs live in the managed runtime, not the user's Python, so the
    // probe above cannot see them. Ask that interpreter separately.
    if (managedPython && (!capabilities.canBoltz2 || !capabilities.canRfdiffusion)) {
      try {
        const gpuReply = (await runPython(managedPython, runner.runner, { command: "probe" }, options?.signal, 20_000)) as Record<string, unknown>;
        capabilities.canBoltz2 = capabilities.canBoltz2 || gpuReply.can_boltz2 === true;
        capabilities.canRfdiffusion = capabilities.canRfdiffusion || gpuReply.can_rfdiffusion === true;
        capabilities.managedRuntimePython = managedPython;
      } catch {
        /* a broken managed runtime must not fail the whole probe */
      }
    }
    if (!capabilities.canDock) capabilities.installHint = INSTALL_HINT;
    return capabilities;
  } catch (error) {
    return {
      python,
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
      canDynamics: false,
      canMaterials: false,
      installHint: `No Python with RDKit was found (${error instanceof Error ? error.message.slice(0, 120) : "unknown"}). ${INSTALL_HINT}`,
    };
  }
};

/** Why listTargets returned no targets although a lab runner was found. */
export type TargetsProblem = { kind: "unreadable"; path: string; message: string };

export const listTargets = (
  root?: string,
  options: { onProblem?: (problem: TargetsProblem) => void } = {}
): TargetSite[] => {
  const runner = findLabRunner(root);
  if (!runner) return [];
  const targets: TargetSite[] = [];
  /*
   * The folder exists (findLabRunner checked), but may still be unreadable: a
   * file where the folder should be, or no permission. Unguarded, that threw
   * out of every caller, and the explorer calls this once per run, so a broken
   * receptors folder ended the whole exploration. No readable folder means no
   * targets, the same answer as no runner at all -- and the reason goes to
   * onProblem, so a caller can say why no receptor was offered.
   */
  let entries: Dirent[];
  try {
    entries = readdirSync(runner.receptors, { withFileTypes: true });
  } catch (error) {
    options.onProblem?.({
      kind: "unreadable",
      path: runner.receptors,
      // Read .message structurally: fs errors can come from another realm
      // (Jest's module sandbox), where instanceof Error is false.
      message: String(typeof (error as { message?: unknown })?.message === "string" ? (error as Error).message : error).slice(0, 200),
    });
    return [];
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      const siteFile = join(runner.receptors, entry.name, "site.json");
      const site = JSON.parse(readFileSync(siteFile, "utf8"));
      targets.push({
        key: String(site.key ?? entry.name),
        label: String(site.label ?? entry.name),
        description: String(site.description ?? ""),
        uniprot: site.uniprot,
        pdb: site.pdb,
        diseaseHints: Array.isArray(site.disease_hints) ? site.disease_hints.map(String) : [],
        referenceLigand: site.reference_ligand,
      });
    } catch {
      // Skip a receptor directory that doesn't parse: it would fail at dock time anyway.
    }
  }
  return targets;
};

export const runCheminfo = async (
  smiles: string,
  options?: { pythonPath?: string; signal?: AbortSignal; root?: string }
): Promise<CheminfoResult> => {
  const python = guessPython(options?.pythonPath);
  const runner = findLabRunner(options?.root);
  if (!runner) throw new Error("The lab runner is not bundled with this build.");
  const reply = (await runPython(python, runner.runner, { command: "cheminfo", args: { smiles } }, options?.signal, 60_000)) as Record<string, unknown>;
  if (reply.error) throw new Error(String(reply.error));
  return {
    smilesCanonical: String(reply.smiles_canonical ?? smiles),
    molecularWeight: Number(reply.molecular_weight),
    logP: Number(reply.logp_crippen),
    hBondDonors: Number(reply.h_bond_donors),
    hBondAcceptors: Number(reply.h_bond_acceptors),
    polarSurfaceArea: Number(reply.polar_surface_area),
    rotatableBonds: Number(reply.rotatable_bonds),
    heavyAtoms: Number(reply.heavy_atoms),
    qedDrugLikeness: Number(reply.qed_drug_likeness),
    lipinskiBreaks: Array.isArray(reply.lipinski_breaks) ? (reply.lipinski_breaks as string[]) : [],
    veberBreaks: Array.isArray(reply.veber_breaks) ? (reply.veber_breaks as string[]) : [],
    structuralAlerts: Array.isArray(reply.structural_alerts) ? (reply.structural_alerts as { catalog: string; name: string }[]) : [],
    predictedLogBb: Number(reply.predicted_log_bb),
    likelyCrossesBloodBrainBarrier: reply.likely_crosses_blood_brain_barrier === true,
  };
};

/**
 * A molecule the generator assembled, which nobody has necessarily made.
 *
 * `activity` is a sentence rather than a number on purpose: there is no
 * measurement, and a field shaped like a figure invites one to be invented.
 */
export type GeneratedMolecule = {
  smiles: string;
  molecularWeight: number;
  logP: number;
  qedDrugLikeness: number;
  /** Tanimoto to the nearest seed. A shape comparison, not an activity. */
  similarityToNearestSeed: number;
  activity: string;
};

/**
 * The part every seed shared, and how much of a seed that was.
 *
 * The share is what a reader needs. A core that is nearly the whole molecule
 * means the products are close analogues and little else was possible; a small
 * one means the scaffold itself was open to change. The molecules alone do not
 * show which happened.
 */
export type DerivedCore = {
  atoms: number;
  bonds: number;
  smarts: string;
  shareOfSmallestSeed: number;
};

export type GeneratedMolecules = {
  molecules: GeneratedMolecule[];
  fragments: number;
  assembled: number;
  seeds: number;
  /** Seeds below lead-like size, which ChEMBL files alongside real molecules. */
  seedsDroppedAsFragments: number;
  pharmacophoreFeaturesRequired: number;
  /** Null when the seeds shared too little to constrain a build at all. */
  derivedCore: DerivedCore | null;
  /** Which generator ran: "crem" when its database was available, else "brics". */
  method: "crem" | "brics";
  /** The swap radius, when CReM ran. */
  cremRadius: number | null;
  note: string;
};

/**
 * Build new molecules from the fragments of molecules that were measured.
 *
 * `pharmacophore` is a list of SMARTS, all of which a product must contain.
 * All, not any: asking only for the coxib aryl sulfone returned terphenyls
 * that had lost the heterocycle the two rings hang from, and not one of them
 * was a COX-2 inhibitor however well it scored for drug-likeness.
 */
export const runGenerateAnalogues = async (
  args: {
    seeds: string[];
    pharmacophore?: string[];
    limit?: number;
    minSimilarity?: number;
    /** A CReM fragment database. Absent or missing, BRICS is used instead. */
    cremDb?: string;
    /** How far a swap may reach, 1 to 3. Larger is more novel and less certain. */
    cremRadius?: number;
  },
  options?: { pythonPath?: string; signal?: AbortSignal; root?: string }
): Promise<GeneratedMolecules> => {
  const python = guessPython(options?.pythonPath);
  const runner = findLabRunner(options?.root);
  if (!runner) throw new Error("The lab runner is not bundled with this build.");
  const reply = (await runPython(
    python,
    runner.runner,
    { command: "generate_analogues", args },
    options?.signal,
    120_000
  )) as Record<string, unknown>;
  if (reply.error) throw new Error(String(reply.error));
  const rows = Array.isArray(reply.molecules) ? (reply.molecules as Record<string, unknown>[]) : [];
  return {
    molecules: rows.map((row) => ({
      smiles: String(row.smiles ?? ""),
      molecularWeight: Number(row.molecular_weight),
      logP: Number(row.logp_crippen),
      qedDrugLikeness: Number(row.qed_drug_likeness),
      similarityToNearestSeed: Number(row.similarity_to_nearest_seed),
      activity: String(row.activity ?? "not measured: no assay has been run on this molecule"),
    })),
    fragments: Number(reply.fragments ?? 0),
    assembled: Number(reply.assembled ?? 0),
    seeds: Number(reply.seeds ?? 0),
    seedsDroppedAsFragments: Number(reply.seeds_dropped_as_fragments ?? 0),
    method: reply.method === "crem" ? "crem" : "brics",
    cremRadius: Number.isFinite(Number(reply.crem_radius)) ? Number(reply.crem_radius) : null,
    pharmacophoreFeaturesRequired: Number(reply.pharmacophore_features_required ?? 0),
    derivedCore: (() => {
      const core = reply.pharmacophore_derived as Record<string, unknown> | null | undefined;
      if (!core) return null;
      return {
        atoms: Number(core.atoms ?? 0),
        bonds: Number(core.bonds ?? 0),
        smarts: String(core.smarts ?? ""),
        shareOfSmallestSeed: Number(core.share_of_smallest_seed ?? 0),
      };
    })(),
    note: String(reply.note ?? ""),
  };
};

/**
 * How well shape similarity ranks potency for one target, measured.
 *
 * The lab shows a similarity figure beside every molecule it assembles. This
 * says what that figure is worth, from the target's own published data, so a
 * reader can weigh it instead of guessing.
 */
export type SimilarityRanking = {
  /** Spearman rho against measured potency. Null when it could not be computed. */
  spearmanRho: number | null;
  molecules: number;
  /** The pChEMBL span the figure was measured over; a narrow one flatters it. */
  potencyRange: [number, number];
  referencePchembl: number;
  method: string;
  /** Plain words, so a reader need not know what a rho of 0.4 means. */
  strength: string;
};

export const runSimilarityBenchmark = async (
  measured: { smiles: string; pchembl: number }[],
  options?: { pythonPath?: string; signal?: AbortSignal; root?: string }
): Promise<SimilarityRanking> => {
  const python = guessPython(options?.pythonPath);
  const runner = findLabRunner(options?.root);
  if (!runner) throw new Error("The lab runner is not bundled with this build.");
  const reply = (await runPython(
    python,
    runner.runner,
    { command: "similarity_benchmark", args: { measured } },
    options?.signal,
    120_000
  )) as Record<string, unknown>;
  if (reply.error) throw new Error(String(reply.error));
  const range = Array.isArray(reply.potency_range) ? (reply.potency_range as number[]) : [0, 0];
  const rho = Number(reply.spearman_rho);
  return {
    spearmanRho: Number.isFinite(rho) ? rho : null,
    molecules: Number(reply.molecules ?? 0),
    potencyRange: [Number(range[0] ?? 0), Number(range[1] ?? 0)],
    referencePchembl: Number(reply.reference_pchembl ?? 0),
    method: String(reply.method ?? ""),
    strength: String(reply.strength ?? "unknown"),
  };
};

/**
 * A potency prediction, or an honest refusal to make one.
 *
 * A molecule with nothing measured near it gets `predictedPchembl: null` and
 * a reason, never a number: arithmetic will always produce one, and a figure
 * with no evidence behind it is the most expensive kind of answer.
 */
export type ActivityPrediction = {
  smiles: string;
  predictedPchembl: number | null;
  nearestNeighbour: number | null;
  reason?: string;
};

export type ActivityModel = {
  usable: boolean;
  /** Present when not usable: why it predicts nothing. */
  reason?: string;
  method?: string;
  neighbours?: number;
  molecules: number;
  /**
   * Held-out error in log units, with the neighbour count chosen inside the
   * loop rather than outside it. Choosing k by leave-one-out and then
   * reporting that same leave-one-out error flatters the result.
   */
  rmse: number;
  /** The same figure with k chosen on all the data: always the kinder one. */
  rmseOptimistic: number;
  /** True when the honest figure was too costly to compute at this size. */
  rmseIsOptimistic: boolean;
  /** Standard deviation of the measurements. An RMSE means nothing without it. */
  spreadOfMeasurements: number;
  /** The error no honest model can beat, given the noise in public assay data. */
  noiseFloor: number;
  belowNoiseFloor: boolean;
  /** Set when the error beats the noise, which means leakage, not skill. */
  overtrainingWarning: string | null;
  /**
   * Distribution-free interval half-widths by confidence, in log units, from
   * the held-out errors themselves. Null at a confidence the sample cannot
   * support, which is said rather than filled in.
   */
  intervalHalfWidths: Record<string, number | null>;
  baselineRmse: number;
  betterThanMeanPercent?: number;
  mae?: number;
  pearson?: number | null;
  potencyRange?: [number, number];
  /** The nearest-neighbour similarity a query must clear to be answered. */
  applicabilityFloor?: number;
  accuracyInWords?: string;
  predictions: ActivityPrediction[];
};

/**
 * Predict potency from a target's own measurements, with its error measured.
 *
 * Read-across over fingerprints: standard, and the only prediction defensible
 * here because its error can be measured rather than assumed. It returns
 * `usable: false` when it cannot beat predicting the average of the training
 * set, which is the only sense in which a model can be said to work at all.
 */
export const runActivityModel = async (
  args: { measured: { smiles: string; pchembl: number }[]; queries?: string[] },
  options?: { pythonPath?: string; signal?: AbortSignal; root?: string }
): Promise<ActivityModel> => {
  const python = guessPython(options?.pythonPath);
  const runner = findLabRunner(options?.root);
  if (!runner) throw new Error("The lab runner is not bundled with this build.");
  const reply = (await runPython(
    python,
    runner.runner,
    { command: "activity_model", args },
    options?.signal,
    180_000
  )) as Record<string, unknown>;
  if (reply.error) throw new Error(String(reply.error));
  const rows = Array.isArray(reply.predictions) ? (reply.predictions as Record<string, unknown>[]) : [];
  const range = Array.isArray(reply.potency_range) ? (reply.potency_range as number[]) : undefined;
  const pearson = Number(reply.pearson);
  return {
    usable: reply.usable === true,
    reason: reply.reason === undefined ? undefined : String(reply.reason),
    method: reply.method === undefined ? undefined : String(reply.method),
    neighbours: Number.isFinite(Number(reply.neighbours)) ? Number(reply.neighbours) : undefined,
    molecules: Number(reply.molecules ?? 0),
    rmse: Number(reply.rmse ?? Number.NaN),
    rmseOptimistic: Number(reply.rmse_optimistic ?? reply.rmse ?? Number.NaN),
    rmseIsOptimistic: reply.rmse_is_optimistic === true,
    spreadOfMeasurements: Number(reply.spread_of_measurements ?? Number.NaN),
    noiseFloor: Number(reply.noise_floor ?? Number.NaN),
    belowNoiseFloor: reply.below_noise_floor === true,
    overtrainingWarning: reply.overtraining_warning == null ? null : String(reply.overtraining_warning),
    intervalHalfWidths: (reply.interval_half_widths as Record<string, number | null>) ?? {},
    baselineRmse: Number(reply.baseline_rmse ?? Number.NaN),
    betterThanMeanPercent: Number.isFinite(Number(reply.better_than_mean_percent))
      ? Number(reply.better_than_mean_percent)
      : undefined,
    mae: Number.isFinite(Number(reply.mae)) ? Number(reply.mae) : undefined,
    pearson: Number.isFinite(pearson) ? pearson : null,
    potencyRange: range ? [Number(range[0]), Number(range[1])] : undefined,
    applicabilityFloor: Number.isFinite(Number(reply.applicability_floor))
      ? Number(reply.applicability_floor)
      : undefined,
    accuracyInWords: reply.accuracy_in_words === undefined ? undefined : String(reply.accuracy_in_words),
    predictions: rows.map((row) => {
      const predicted = Number(row.predicted_pchembl);
      const nearest = Number(row.nearest_neighbour);
      return {
        smiles: String(row.smiles ?? ""),
        predictedPchembl: Number.isFinite(predicted) ? predicted : null,
        nearestNeighbour: Number.isFinite(nearest) ? nearest : null,
        reason: row.reason === undefined ? undefined : String(row.reason),
      };
    }),
  };
};

/** A molecule drawn, with the atoms that differ from its parent picked out. */
export type MoleculeDrawing = {
  smiles: string;
  svg: string | null;
  atoms: number;
  changedAtoms: number;
  /** Why there is no drawing, when there is none. */
  error?: string;
};

/**
 * Draw molecules, in one call.
 *
 * A run has dozens and a subprocess apiece would cost more than the drawing
 * itself, so the whole set goes in together. A structure that cannot be read
 * comes back with its reason and no drawing, rather than taking the batch
 * down with it.
 */
export const runMoleculeDrawings = async (
  molecules: { smiles: string; parent?: string }[],
  options?: { width?: number; height?: number; pythonPath?: string; signal?: AbortSignal; root?: string }
): Promise<MoleculeDrawing[]> => {
  if (molecules.length === 0) return [];
  const python = guessPython(options?.pythonPath);
  const runner = findLabRunner(options?.root);
  if (!runner) throw new Error("The lab runner is not bundled with this build.");
  const reply = (await runPython(
    python,
    runner.runner,
    {
      command: "molecule_svg",
      args: { molecules, width: options?.width ?? 240, height: options?.height ?? 150 },
    },
    options?.signal,
    120_000
  )) as Record<string, unknown>;
  if (reply.error) throw new Error(String(reply.error));
  const rows = Array.isArray(reply.molecules) ? (reply.molecules as Record<string, unknown>[]) : [];
  return rows.map((row) => ({
    smiles: String(row.smiles ?? ""),
    svg: typeof row.svg === "string" ? row.svg : null,
    atoms: Number(row.atoms ?? 0),
    changedAtoms: Number(row.changed_atoms ?? 0),
    error: row.error === undefined ? undefined : String(row.error),
  }));
};

export const runDock = async (
  smiles: string,
  receptorKey: string,
  options?: { pythonPath?: string; signal?: AbortSignal; root?: string; exhaustiveness?: number }
): Promise<DockResult> => {
  const python = guessPython(options?.pythonPath);
  const runner = findLabRunner(options?.root);
  if (!runner) throw new Error("The lab runner is not bundled with this build.");
  const reply = (await runPython(
    python,
    runner.runner,
    {
      command: "dock",
      args: {
        smiles,
        receptor_key: receptorKey,
        receptors_dir: runner.receptors,
        exhaustiveness: options?.exhaustiveness ?? 8,
      },
    },
    options?.signal,
    300_000
  )) as Record<string, unknown>;
  if (reply.error) throw new Error(String(reply.error));
  const target = reply.target as Record<string, unknown>;
  const poses = (reply.poses as Record<string, unknown>[]).map((pose) => ({
    affinityKcalPerMol: Number(pose.affinity_kcal_per_mol),
  }));
  const reference = reply.reference as Record<string, unknown> | undefined;
  return {
    target: {
      key: String(target.key),
      label: String(target.label),
      uniprot: target.uniprot as string | undefined,
      pdb: target.pdb as string | undefined,
      description: target.description as string | undefined,
      // Mapped field by field like everything else across this boundary,
      // because snake_case arriving where camelCase is expected has silently
      // written nulls here before.
      rankingAccuracy: target.ranking_accuracy
        ? (() => {
            const accuracy = target.ranking_accuracy as Record<string, unknown>;
            return {
              spearmanRho: Number(accuracy.spearman_rho),
              pValue: Number(accuracy.p_value),
              ligands: Number(accuracy.ligands),
              note: String(accuracy.note ?? ""),
              measuredAgainst: String(accuracy.measured_against ?? ""),
              method: String(accuracy.method ?? ""),
            };
          })()
        : undefined,
    },
    smiles: String(reply.smiles ?? smiles),
    bestAffinity: Number(reply.best_affinity_kcal_per_mol),
    poses,
    exhaustiveness: Number(reply.exhaustiveness ?? options?.exhaustiveness ?? 8),
    seconds: Number(reply.seconds ?? 0),
    reference: reference
      ? {
          name: String(reference.name),
          smiles: String(reference.smiles),
          bestAffinity: Number(reference.best_affinity_kcal_per_mol),
        }
      : undefined,
  };
};


// -------- Circuit simulation (Modified Nodal Analysis)

export type CircuitComponent = {
  kind: "R" | "V" | "I" | "C" | "L" | "OA";
  name: string;
  nodes: string[];
  value: number;
};

export type CircuitResult = {
  nodeVoltages: Record<string, number>;
  elements: { name: string; kind: string; nodes: string[]; vDrop?: number; current?: number; power?: number }[];
  totalResistorPowerW: number;
  size: number;
};

export const runCircuit = async (
  components: CircuitComponent[],
  options?: { pythonPath?: string; signal?: AbortSignal; root?: string }
): Promise<CircuitResult> => {
  const python = guessPython(options?.pythonPath);
  const runner = findLabRunner(options?.root);
  if (!runner) throw new Error("The lab runner is not bundled with this build.");
  const reply = (await runPython(python, runner.runner, { command: "circuit", args: { components } }, options?.signal, 30_000)) as Record<string, unknown>;
  if (reply.error) throw new Error(String(reply.error));
  const elements = (reply.elements as Record<string, unknown>[]).map((element) => ({
    name: String(element.name),
    kind: String(element.kind),
    nodes: (element.nodes as string[]) ?? [],
    vDrop: element.v_drop === undefined ? undefined : Number(element.v_drop),
    current: element.current === undefined ? undefined : Number(element.current),
    power: element.power === undefined ? undefined : Number(element.power),
  }));
  return {
    nodeVoltages: reply.node_voltages as Record<string, number>,
    elements,
    totalResistorPowerW: Number(reply.total_resistor_power_W ?? 0),
    size: Number(reply.size ?? 0),
  };
};

// -------- Physics / units check (SymPy + scipy.constants)

export type PhysicsCheckArgs = {
  formula: string;
  substitutions?: Record<string, string>;
  target?: string;
  tolerancePct?: number;
};

export type PhysicsCheckResult = {
  formula: string;
  siValue?: string;
  /** siValue as a plain number plus its unit; see LabPhysicsCheck in db.ts. */
  siMagnitude?: number;
  siUnit?: string;
  dimensions?: string;
  targetSi?: string;
  targetDimensions?: string;
  dimensionsMatch?: boolean;
  ratioActualOverTarget?: number;
  withinTolerance?: boolean;
  error?: string;
};

export const runPhysicsCheck = async (
  args: PhysicsCheckArgs,
  options?: { pythonPath?: string; signal?: AbortSignal; root?: string }
): Promise<PhysicsCheckResult> => {
  const python = guessPython(options?.pythonPath);
  const runner = findLabRunner(options?.root);
  if (!runner) throw new Error("The lab runner is not bundled with this build.");
  const payload: Record<string, unknown> = {
    command: "physics_check",
    args: { formula: args.formula, substitutions: args.substitutions ?? {}, target: args.target, tolerance_pct: args.tolerancePct ?? 5 },
  };
  const reply = (await runPython(python, runner.runner, payload, options?.signal, 60_000)) as Record<string, unknown>;
  return {
    formula: String(reply.formula ?? args.formula),
    siValue: reply.si_value as string | undefined,
    siMagnitude: reply.si_magnitude == null ? undefined : Number(reply.si_magnitude),
    siUnit: reply.si_unit as string | undefined,
    dimensions: reply.dimensions as string | undefined,
    targetSi: reply.target_si as string | undefined,
    targetDimensions: reply.target_dimensions as string | undefined,
    dimensionsMatch: reply.dimensions_match as boolean | undefined,
    ratioActualOverTarget: reply.ratio_actual_over_target == null ? undefined : Number(reply.ratio_actual_over_target),
    withinTolerance: reply.within_tolerance as boolean | undefined,
    error: reply.error as string | undefined,
  };
};

// -------- Simple one-shot wrappers for the smaller Python commands

const runOneShot = async (
  command: string,
  args: Record<string, unknown>,
  options?: { pythonPath?: string; signal?: AbortSignal; root?: string; timeoutMs?: number; preferManagedRuntime?: boolean }
): Promise<Record<string, unknown>> => {
  // GPU labs run in the managed runtime when one exists; everything else uses
  // the user's own Python, where RDKit and Vina live.
  const python =
    options?.preferManagedRuntime && managedPython && !options?.pythonPath
      ? managedPython
      : guessPython(options?.pythonPath);
  const runner = findLabRunner(options?.root);
  if (!runner) throw new Error("The lab runner is not bundled with this build.");
  const reply = (await runPython(python, runner.runner, { command, args }, options?.signal, options?.timeoutMs ?? 60_000)) as Record<string, unknown>;
  if (reply.error) throw new Error(String(reply.error));
  return reply;
};

export const runMathSolve = (args: { equation: string; unknown?: string; numericOnly?: boolean }, options?: { pythonPath?: string; signal?: AbortSignal }) =>
  runOneShot("math_solve", { equation: args.equation, unknown: args.unknown ?? "x", numeric_only: args.numericOnly ?? false }, options);

/** One root from the math lab: a numeric value when it has one, else the exact form. */
export type MathSolution = { numeric?: unknown; exact?: unknown };
export type MathCalcOperation = "integrate" | "differentiate" | "limit" | "simplify";
export type StatsPowerKind = "t_test" | "proportion";

export const runMathCalc = (args: { operation: MathCalcOperation; expression: string; variable?: string; point?: string }, options?: { pythonPath?: string; signal?: AbortSignal }) =>
  runOneShot("math_calc", { operation: args.operation, expression: args.expression, variable: args.variable ?? "x", point: args.point }, options);

export type MathConjectureResult = {
  claim: string;
  relation: string;
  variables: string[];
  verdict: "refuted" | "proved" | "unsettled";
  conclusion: string;
  pointsTested?: number;
  counterexample?: Record<string, number>;
  proofMethod?: string | null;
  undefinedAt?: string[];
  limitation?: string;
  simplifiedDifference?: string;
};

/**
 * Decide a claimed identity or inequality: refuted with a counterexample,
 * proved with the method that settled it, or unsettled and saying so.
 *
 * Kept separate from runMathSolve because the two answer different questions.
 * Solving computes a value; this one establishes, or fails to establish, that
 * something holds — and the difference matters enough to the reader that it
 * should not be buried in one call.
 */
export const runMathConjecture = (
  args: { claim: string; variables?: Record<string, [number, number]>; integerOnly?: boolean; samples?: number },
  options?: { pythonPath?: string; signal?: AbortSignal },
) =>
  runOneShot("math_conjecture", {
    claim: args.claim,
    variables: args.variables,
    integer_only: args.integerOnly ?? false,
    samples: args.samples ?? 20_000,
  }, options) as Promise<MathConjectureResult>;

export type MathDiscoverResult = {
  points: number;
  xRange: [number, number];
  formsTried: number;
  degreesOfFreedom: number;
  verdict: "exact_fit" | "approximate_fit" | "underdetermined" | "no_relation_found";
  conclusion: string;
  best: {
    form: string;
    expression: string;
    parameters: Record<string, number>;
    parameterCount: number;
    rmsError: number;
    worstError: number;
    rSquared: number | null;
    relativeRms: number | null;
    exact: boolean;
    bic: number | null;
  };
  ranked: MathDiscoverResult["best"][];
};

/**
 * Fit a closed-form relation to data and report what the fit is worth.
 *
 * The verdict carries the honesty: an exact fit over enough points is stated as
 * consistent with a relation rather than as one, too few points for the
 * constants is "underdetermined", and data no listed shape explains comes back
 * as "no_relation_found" instead of the closest curve dressed as a finding.
 */
export const runMathDiscover = (
  args: { x: number[]; y: number[]; forms?: string[] },
  options?: { pythonPath?: string; signal?: AbortSignal },
) =>
  runOneShot("math_discover", { x: args.x, y: args.y, forms: args.forms }, options) as Promise<MathDiscoverResult>;

export const runStatsPower = (args: { kind: StatsPowerKind; effectSize?: number; p1?: number; p2?: number; alpha?: number; power?: number }, options?: { pythonPath?: string; signal?: AbortSignal }) =>
  runOneShot("stats_power", { kind: args.kind, effect_size: args.effectSize, p1: args.p1, p2: args.p2, alpha: args.alpha, power: args.power }, options);

export const runMarketSize = (args: {
  population: { low: number; likely: number; high: number };
  addressableShare: { low: number; likely: number; high: number };
  spendPerUserPerYear: { low: number; likely: number; high: number };
  samShare: { low: number; likely: number; high: number };
  somShare: { low: number; likely: number; high: number };
  currency?: string;
}, options?: { pythonPath?: string; signal?: AbortSignal }) =>
  runOneShot("market_size", {
    population: args.population,
    addressable_share: args.addressableShare,
    spend_per_user_per_year: args.spendPerUserPerYear,
    sam_share: args.samShare,
    som_share: args.somShare,
    currency: args.currency ?? "GBP",
  }, options);

export const runUnitEconomics = (args: { arpuPerMonth: number; grossMarginPct: number; churnPerMonth: number; cac: number }, options?: { pythonPath?: string; signal?: AbortSignal }) =>
  runOneShot("unit_economics", {
    arpu_per_month: args.arpuPerMonth, gross_margin_pct: args.grossMarginPct, churn_per_month: args.churnPerMonth, cac: args.cac,
  }, options);

export type BeamBendingArgs = {
  length_m: number;
  width_m: number;
  height_m: number;
  load_N_per_m: number;
  youngs_modulus_Pa?: number;
  yield_strength_Pa?: number;
};

export type ColumnBucklingArgs = {
  length_m: number;
  width_m: number;
  height_m: number;
  youngs_modulus_Pa?: number;
  end_conditions?: string;
};

export type HeatConductionArgs = {
  thermal_conductivity_W_per_mK: number;
  area_m2: number;
  thickness_m: number;
  delta_T_K: number;
};

export const runBeamBending = (args: Record<string, number>, options?: { pythonPath?: string; signal?: AbortSignal }) =>
  runOneShot("beam_bending", args, options);

export const runColumnBuckling = (args: Record<string, unknown>, options?: { pythonPath?: string; signal?: AbortSignal }) =>
  runOneShot("column_buckling", args, options);

export const runHeatConduction = (args: Record<string, number>, options?: { pythonPath?: string; signal?: AbortSignal }) =>
  runOneShot("heat_conduction", args, options);

export type DynamicsKind = "motion" | "spring_mass_damper" | "lumped_thermal" | "battery_discharge";

export type DynamicsLimit = {
  figure: string;
  op: "<=" | ">=";
  value: number;
};

export type DynamicsArgs = {
  kind: DynamicsKind;
  duration_s: number;
  limit?: DynamicsLimit;
  [parameter: string]: unknown;
};

export type DynamicsResult = {
  kind: DynamicsKind;
  figures: Record<string, number | null>;
  series: { t_s: number[]; [channel: string]: number[] };
  convergence_pct: number;
  verdict: "meets" | "fails" | null;
  verdict_reason?: string;
  limit?: DynamicsLimit;
  stopped_because: string;
  assumptions: string[];
};

export const runDynamics = (
  args: DynamicsArgs,
  options?: { pythonPath?: string; signal?: AbortSignal; root?: string; timeoutMs?: number }
): Promise<DynamicsResult> =>
  runOneShot("dynamics", args as Record<string, unknown>, { ...options, timeoutMs: options?.timeoutMs ?? 60_000 }) as Promise<DynamicsResult>;

export type AlphaFoldDockResult = {
  target: { key: string; label: string; uniprot: string; pdb: string; description: string };
  smiles: string;
  bestAffinity: number;
  poses: { affinityKcalPerMol: number }[];
  exhaustiveness: number;
  seconds: number;
};

export const runAlphaFoldDock = (args: { smiles: string; target: string; label?: string }, options?: { pythonPath?: string; signal?: AbortSignal }): Promise<AlphaFoldDockResult> =>
  runOneShot("dock_alphafold", args, { ...options, timeoutMs: 300_000 }) as Promise<AlphaFoldDockResult>;

/** Exactly what tools/lab-runner/materials.py prints, in its own naming. */
type MaterialReply = {
  key?: string | null;
  query?: string;
  source?: string;
  provenance?: string;
  category?: string;
  density_kg_per_m3?: number | null;
  youngs_modulus_Pa?: number | null;
  yield_strength_Pa?: number | null;
  ultimate_tensile_strength_Pa?: number | null;
  thermal_conductivity_W_per_mK?: number | null;
  specific_heat_J_per_kgK?: number | null;
  melting_point_K?: number | null;
  poissons_ratio?: number | null;
  bandgap_eV?: number | null;
  aliases?: string[];
  wikidata?: { name: string; description: string; wikidata_id: string; url: string };
  error?: string;
};

/**
 * A materials lookup, in this codebase's naming.
 *
 * Every other lab result is translated from the Python runner's snake_case into
 * camelCase here, at this boundary — see runCheminfo, which maps field by
 * field. Materials alone used to pass the Python shape straight through, so one
 * report could carry `physicsChecks[].siValue` next to
 * `materials[].density_kg_per_m3`. Reading that output, I looked for the wrong
 * key three times in a row and twice concluded a working lab had returned
 * nothing. Units stay in the names, because a bare `density` invites the reader
 * to guess.
 */
export type MaterialRecord = {
  key: string | null;
  query: string;
  source: "curated" | "wikidata";
  provenance?: string;
  category?: string;
  densityKgPerM3?: number | null;
  youngsModulusPa?: number | null;
  yieldStrengthPa?: number | null;
  ultimateTensileStrengthPa?: number | null;
  thermalConductivityWPerMK?: number | null;
  specificHeatJPerKgK?: number | null;
  meltingPointK?: number | null;
  poissonsRatio?: number | null;
  bandgapEv?: number | null;
  aliases?: string[];
  wikidata?: { name: string; description: string; wikidataId: string; url: string };
};

export const runMaterialLookup = async (
  /** offline: the curated table only, without asking Wikidata (research off). */
  args: { name: string; offline?: boolean },
  options?: { pythonPath?: string; signal?: AbortSignal }
): Promise<MaterialRecord> => {
  const reply = (await runOneShot("material_lookup", args, options)) as MaterialReply;
  return {
    key: reply.key ?? null,
    query: String(reply.query ?? args.name),
    source: reply.source === "wikidata" ? "wikidata" : "curated",
    provenance: reply.provenance,
    category: reply.category,
    densityKgPerM3: reply.density_kg_per_m3 ?? null,
    youngsModulusPa: reply.youngs_modulus_Pa ?? null,
    yieldStrengthPa: reply.yield_strength_Pa ?? null,
    ultimateTensileStrengthPa: reply.ultimate_tensile_strength_Pa ?? null,
    thermalConductivityWPerMK: reply.thermal_conductivity_W_per_mK ?? null,
    specificHeatJPerKgK: reply.specific_heat_J_per_kgK ?? null,
    meltingPointK: reply.melting_point_K ?? null,
    poissonsRatio: reply.poissons_ratio ?? null,
    bandgapEv: reply.bandgap_eV ?? null,
    aliases: reply.aliases,
    wikidata: reply.wikidata
      ? {
          name: reply.wikidata.name,
          description: reply.wikidata.description,
          wikidataId: reply.wikidata.wikidata_id,
          url: reply.wikidata.url,
        }
      : undefined,
  };
};

export const runMaterialList = (args: { category?: string } = {}, options?: { pythonPath?: string; signal?: AbortSignal }): Promise<{ total: number; materials: { key: string; category: string; aliases: string[] }[] }> =>
  runOneShot("material_list", args, options) as Promise<{ total: number; materials: { key: string; category: string; aliases: string[] }[] }>;

// ngspice: AC + transient circuit analysis. Pure-Python MNA stays as the DC fallback.
// The AI picks "op" (DC, same as MNA), "tran" (switching regulators, oscillators) or
// "ac" (filter frequency response). Requires the user's host to have ngspice installed.
export type NgspiceComponent = { kind: "V" | "I" | "R" | "C" | "L"; name: string; nodes: string[]; value: number; ac?: number };
export type NgspiceResult = {
  analysis?: string;
  backend: "ngspice" | "none";
  measurements?: Record<string, [number, number][]>;
  summary?: Record<string, number>;
  seconds?: number;
  source?: string;
  stdout_tail?: string;
  error?: string;
};

/**
 * AC and transient analysis in pure NumPy — no ngspice, no native binary, no
 * sudo. Covers linear RLC networks with independent sources and ideal op-amps,
 * which is nearly everything proposed at the feasibility stage. ngspice stays
 * available for real semiconductor device models.
 */
export type CircuitNodeSummary = {
  // AC analysis (circuit_dynamic.py, ac summary)
  max_dB?: number;
  min_dB?: number;
  dB_at_f_start?: number;
  dB_at_f_stop?: number;
  /** Present only when the response crosses -3 dB. */
  minus_3dB?: { frequency_Hz?: number; [key: string]: unknown };
  shape?: string;
  // Transient analysis (circuit_dynamic.py, tran summary)
  max?: number;
  min?: number;
  final?: number;
  mean?: number;
  peak_to_peak?: number;
  settling_time_s?: number;
};

export type DynamicCircuitResult = {
  analysis: "ac" | "tran";
  backend: "forge-mna";
  frequencies_Hz?: number[];
  time_s?: number[];
  nodes: Record<string, number[] | { magnitude: number[]; dB: number[]; phase_deg: number[] }>;
  summary: Record<string, CircuitNodeSummary>;
  method?: string;
  points: number;
};

export const runCircuitDynamic = (
  args: {
    netlist: NgspiceComponent[];
    analysis: {
      type: "ac" | "tran";
      sweep?: "dec" | "oct" | "lin";
      points_per_decade?: number;
      f_start?: number;
      f_stop?: number;
      step_s?: number;
      stop_s?: number;
      method?: "backward_euler" | "trapezoidal";
      use_initial_conditions?: boolean;
    };
    measure_nodes: string[];
  },
  options?: { pythonPath?: string; signal?: AbortSignal }
): Promise<DynamicCircuitResult> =>
  runOneShot("circuit_dynamic", args, { ...options, timeoutMs: 120_000 }) as Promise<DynamicCircuitResult>;

export const runCircuitNgspice = (
  args: {
    netlist: NgspiceComponent[];
    analysis: { type: "op" | "tran" | "ac"; step_s?: number; stop_s?: number; sweep?: "dec" | "oct" | "lin"; points_per_decade?: number; f_start?: number; f_stop?: number };
    measure_nodes: string[];
  },
  options?: { pythonPath?: string; signal?: AbortSignal }
): Promise<NgspiceResult> =>
  runOneShot("circuit_ngspice", args, { ...options, timeoutMs: 90_000 }) as Promise<NgspiceResult>;

// Boltz-2: 2026 deep-learning protein-ligand affinity. GPU lab pack (8+ GB VRAM).
// Needs `pip install boltz` and model weights (auto-downloaded on first run).
// When not installed, returns an error with install hints; Vina stays as default.
/**
 * Boltz-2's affinity contract, verified against a real run:
 * log_ic50_um is log10(IC50) with IC50 in micromolar and LOWER MEANING
 * STRONGER. Deriving ic50_um and a negative kcal/mol in the Python layer keeps
 * that inversion in one place — reading the raw value as "bigger is better"
 * ranks the weakest candidates first.
 */
export type Boltz2Result = {
  backend: "boltz2" | "none";
  /** log10(IC50) with IC50 in micromolar. Lower is stronger. */
  log_ic50_um?: number | null;
  /** IC50 in micromolar, derived from log_ic50_um. Lower is stronger. */
  ic50_um?: number | null;
  pic50?: number | null;
  /** Binding free energy, negative by convention, comparable with Vina. */
  affinity_kcal_per_mol?: number | null;
  /** 0..1 probability the ligand binds at all. */
  binder_probability?: number | null;
  ligand_iptm?: number | null;
  seconds?: number;
  used_fused_kernels?: boolean;
  needs?: string;
  files_produced?: string[];
  error?: string;
};

/**
 * Boltz-2 needs a multiple-sequence alignment for the protein. Generating one
 * locally requires a sequence database far too large to ship, so the practical
 * option is the public MMseqs2 server — which sends the protein sequence off
 * this machine. For a tool someone may point at an unpublished target that must
 * be a deliberate choice, so `allowMsaServer` has no default: without it (or a
 * local `msaPath`) the call returns a result carrying `needs: "msa"` rather
 * than quietly uploading anything.
 */
export const runBoltz2 = (
  args: { sequence: string; smiles: string; label?: string; allowMsaServer?: boolean; msaPath?: string; fast?: boolean },
  options?: { pythonPath?: string; signal?: AbortSignal }
): Promise<Boltz2Result> =>
  runOneShot(
    "boltz2",
    {
      sequence: args.sequence,
      smiles: args.smiles,
      label: args.label,
      allow_msa_server: args.allowMsaServer === true,
      msa_path: args.msaPath,
      fast: args.fast !== false,
    },
    { ...options, timeoutMs: 1_800_000, preferManagedRuntime: true }
  ) as Promise<Boltz2Result>;

export type UniprotSequence = { uniprot: string; label: string; sequence: string; length: number; organism?: string; error?: string };

/** Boltz-2 needs a sequence where docking needs a structure. */
export const runUniprotSequence = (args: { target: string }, options?: { pythonPath?: string; signal?: AbortSignal }): Promise<UniprotSequence> =>
  runOneShot("uniprot_sequence", args, { ...options, timeoutMs: 60_000 }) as Promise<UniprotSequence>;

export type Boltz2WeightsStatus = { present: boolean; path: string; bytes: number; required_bytes: number };

/** Are the multi-GB Boltz-2 weights already downloaded? */
export const boltz2WeightsStatus = (options?: { pythonPath?: string; signal?: AbortSignal }): Promise<Boltz2WeightsStatus> =>
  runOneShot("boltz2_weights_status", {}, { ...options, timeoutMs: 30_000, preferManagedRuntime: true }) as Promise<Boltz2WeightsStatus>;

/**
 * Fetch the weights deliberately rather than letting the first real prediction
 * stall for many minutes with no explanation.
 */
export const boltz2DownloadWeights = (args: { force?: boolean } = {}, options?: { pythonPath?: string; signal?: AbortSignal }) =>
  runOneShot("boltz2_download_weights", args, { ...options, timeoutMs: 2_400_000, preferManagedRuntime: true }) as Promise<{
    ok?: boolean;
    already_present?: boolean;
    present?: boolean;
    bytes?: number;
    path?: string;
    error?: string;
  }>;

// RFdiffusion: generative de novo protein binder design. GPU lab pack (12+ GB VRAM).
// The "Spider-Man cross-species DNA" step — Forge stops screening existing compounds
// and starts designing new binders against a receptor's hotspot residues.
export type RfdiffusionResult = {
  backend: "rfdiffusion" | "none";
  designs?: { pdb_path: string; plddt: number | null }[];
  n_designs_produced?: number;
  out_dir?: string;
  seconds?: number;
  error?: string;
};

export const runRfdiffusion = (
  args: { target_pdb: string; target_hotspots: string[]; binder_length?: number; n_designs?: number; out_dir?: string },
  options?: { pythonPath?: string; signal?: AbortSignal }
): Promise<RfdiffusionResult> =>
  runOneShot("rfdiffusion", args, { ...options, timeoutMs: 3_600_000, preferManagedRuntime: true }) as Promise<RfdiffusionResult>;