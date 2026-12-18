/**
 * Which labs the Simulator Lab can use this run, and why each missing one is
 * missing, read from the one existing probe: probeLabs() in lab-runner.ts.
 * Nothing here probes again or runs Python; it only reads the probe's answer.
 *
 * The answer fills the shared slots A's contract already has for this,
 * SimLabStatus["labsAvailable"] and SimLabStatus["labsMissing"] in
 * simlab/types.ts, so the simlab:events payload can carry it as is.
 * (SimLabCaps in that file is the job's budget, not lab availability.)
 *
 * Only labs the probe actually checks are reported: cheminfo, docking,
 * circuit, physics, math, engineering, stats, the business lab (its two tools,
 * market and unitEconomics, which agent.ts gates on canBusiness), dynamics,
 * ngspice, Boltz-2 and materials (probeLabs' canMaterials, runner.py's
 * can_materials). The web-service labs (papers, trials and the rest) are not
 * probed at all, so nothing is claimed about them, available or not.
 *
 * Beside the shared slots, `labTools` names the tool behind each lab and the
 * version the probe reported. probeLabs() gives versions for the Python
 * packages and Python itself, but none for ngspice, Boltz-2 or the bundled
 * materials table, so those say "version not reported" rather than a made-up
 * one.
 *
 * AutoDock Vina has no Windows build, so docking is Linux/macOS-only in
 * practice. On Windows, docking is reported missing for that reason rather
 * than as a package the user forgot to install.
 */
import { probeLabs, type LabCapabilities } from "./lab-runner.js";
import type { SimLabMeasurement, SimLabMissingLab, SimLabStatus, SimLabTool } from "../simlab/types.js";

/** The lab-availability slots of the shared simlab:events payload. */
/**
 * A's status slots, for the bridge below. Note that A's SimLabStatus types
 * both slots as SimLabTool, which has no name for four labs probeLabs
 * answers for (stats, dynamics, ngspice, boltz2), so the full report below
 * uses its own wider SimLabProbedLab and simLabStatusSlots() narrows.
 */
type SimLabLabs = Pick<SimLabStatus, "labsAvailable" | "labsMissing">;

/** A lab the probe checks: a shared SimLabTool, or a lab with no SimLabTool of its own. */
export type SimLabProbedLab = SimLabTool | "stats" | "dynamics" | "ngspice" | "boltz2";

/**
 * One tool behind a lab. `version` is the version probeLabs() reported,
 * "not installed" when it reported the package absent, or
 * "version not reported" when it never reports a version for that tool.
 */
export type SimLabLabTool = { name: string; version: string };

/** The tools behind one probed lab. */
export type SimLabLabTools = { lab: SimLabProbedLab; tools: SimLabLabTool[] };

/** The shared slots plus the tool and version behind every probed lab. */
/** A missing lab as this report records it: wider than A's SimLabMissingLab. */
export type SimLabProbedMissing = { lab: SimLabProbedLab; reason: string };

/**
 * Every lab probeLabs() answers for, available or missing, with the tool and
 * version behind each. Shaped like A's status slots but keyed by
 * SimLabProbedLab, so no probed lab is dropped for want of a name in
 * SimLabTool; simLabStatusSlots() narrows it to what A's SimLabStatus takes.
 */
export type SimLabLabReport = {
  labsAvailable: SimLabProbedLab[];
  labsMissing: SimLabProbedMissing[];
  labTools: SimLabLabTools[];
};

/** The reason given for docking on Windows. */
export const DOCKING_NO_WINDOWS_BUILD =
  "AutoDock Vina has no Windows build, so docking runs on Linux and macOS only";

/** A Python package the lab runner reports a version (and maybe an error) for. */
type Pack = "rdkit" | "openbabel" | "vina" | "sympy" | "scipy" | "numpy";

const PACK_ERROR: Partial<Record<Pack, keyof LabCapabilities>> = {
  rdkit: "rdkitError",
  openbabel: "openbabelError",
  vina: "vinaError",
  sympy: "sympyError",
};

const PACKS: Pack[] = ["rdkit", "openbabel", "vina", "sympy", "scipy", "numpy"];

/** A tool named on its own, with no Python package version behind it. */
type BareTool = "python" | "ngspice" | "boltz2" | "materials table (bundled)";

/**
 * Each probed lab: the probe flag that decides it, the packages that flag
 * needs (the same rules as runner.py's probe), and the tool to name when it
 * needs no package (`bare`: python for engineering, or a tool the probe only
 * answers yes or no for).
 */
const PROBED_LABS: { lab: SimLabProbedLab; flag: keyof LabCapabilities; needs: Pack[]; bare?: BareTool }[] = [
  { lab: "cheminfo", flag: "canCheminfo", needs: ["rdkit"] },
  { lab: "docking", flag: "canDock", needs: ["rdkit", "openbabel", "vina"] },
  { lab: "circuit", flag: "canCircuit", needs: ["numpy"] },
  { lab: "physics", flag: "canPhysics", needs: ["sympy", "scipy"] },
  { lab: "math", flag: "canMath", needs: ["sympy"] },
  { lab: "engineering", flag: "canEngineering", needs: [], bare: "python" },
  { lab: "stats", flag: "canStats", needs: ["scipy"] },
  { lab: "market", flag: "canBusiness", needs: ["numpy"] },
  { lab: "unitEconomics", flag: "canBusiness", needs: ["numpy"] },
  { lab: "dynamics", flag: "canDynamics", needs: ["numpy", "scipy"] },
  { lab: "ngspice", flag: "canNgspice", needs: [], bare: "ngspice" },
  { lab: "boltz2", flag: "canBoltz2", needs: [], bare: "boltz2" },
  { lab: "materials", flag: "canMaterials", needs: [], bare: "materials table (bundled)" },
];

const toolsFor = (probe: LabCapabilities, needs: Pack[], bare: BareTool | undefined): SimLabLabTool[] => {
  if (bare === "python") return [{ name: "python", version: probe.pythonVersion ?? "version not reported" }];
  if (bare) return [{ name: bare, version: "version not reported" }];
  return needs.map((p) => ({ name: p, version: probe[p] ?? "not installed" }));
};

/** Why the probe said no: the missing packages and their import errors, or the probe's own hint. */
const reasonMissing = (probe: LabCapabilities, lab: SimLabProbedLab, needs: Pack[], platform: NodeJS.Platform): string => {
  if (lab === "docking" && platform === "win32" && !probe.vina) return DOCKING_NO_WINDOWS_BUILD;
  // No package versions at all: the probe never reached Python (no runner,
  // no interpreter), and its hint says which.
  const sawPython = PACKS.some((p) => probe[p]);
  if (!sawPython) return probe.installHint ?? "the lab probe reported it unavailable and gave no reason";
  const missing = needs.filter((p) => !probe[p]);
  if (missing.length > 0) {
    return missing
      .map((p) => {
        const errorKey = PACK_ERROR[p];
        const error = errorKey ? probe[errorKey] : undefined;
        return typeof error === "string" && error ? `${p} not installed (${error})` : `${p} not installed`;
      })
      .join("; ");
  }
  // Python answered and every package is there, but the check still said no
  // (ngspice, Boltz-2, materials): the probe gives a bare false and nothing more.
  return `${lab} not installed (probeLabs reports only that its check failed, with no error text)`;
};

/**
 * Splits one probe result into available and missing labs, each missing lab
 * with the real reason, and lists the tool and version behind every lab.
 * `platform` defaults to this machine's.
 */
export const simLabLabsFromProbe = (
  probe: LabCapabilities,
  platform: NodeJS.Platform = process.platform
): SimLabLabReport => {
  const labsAvailable: SimLabProbedLab[] = [];
  const labsMissing: SimLabProbedMissing[] = [];
  const labTools: SimLabLabTools[] = [];
  for (const { lab, flag, needs, bare } of PROBED_LABS) {
    if (probe[flag] === true) labsAvailable.push(lab);
    else labsMissing.push({ lab, reason: reasonMissing(probe, lab, needs, platform) });
    labTools.push({ lab, tools: toolsFor(probe, needs, bare) });
  }
  return { labsAvailable, labsMissing, labTools };
};

/**
 * The probed labs that A's SimLabTool has no name for. Compile-checked below
 * against the type, so adding a probed lab that SimLabTool does not name, or
 * A giving one of these a name, breaks the build rather than slipping past.
 */
export const LABS_OUTSIDE_SIMLAB_TOOL = ["stats", "dynamics", "ngspice", "boltz2"] as const;

const outsideListed: [Exclude<SimLabProbedLab, SimLabTool>] extends [(typeof LABS_OUTSIDE_SIMLAB_TOOL)[number]]
  ? [(typeof LABS_OUTSIDE_SIMLAB_TOOL)[number]] extends [Exclude<SimLabProbedLab, SimLabTool>]
    ? true
    : false
  : false = true;
void outsideListed;

const OUTSIDE: ReadonlySet<string> = new Set(LABS_OUTSIDE_SIMLAB_TOOL);
const isSimLabTool = (lab: SimLabProbedLab): lab is SimLabTool => !OUTSIDE.has(lab);

/**
 * Narrows a full report to A's SimLabStatus slots, which hold SimLabTool
 * only. The labs SimLabTool cannot name are not silently dropped: they are
 * returned in `notInStatus`, so a caller can still report them. Every reason
 * carries through unchanged.
 */
export const simLabStatusSlots = (
  report: SimLabLabReport
): SimLabLabs & { notInStatus: SimLabProbedLab[] } => {
  const notInStatus: SimLabProbedLab[] = [];
  const labsAvailable: SimLabTool[] = [];
  const labsMissing: SimLabMissingLab[] = [];
  for (const lab of report.labsAvailable) {
    if (isSimLabTool(lab)) labsAvailable.push(lab);
    else notInStatus.push(lab);
  }
  for (const missing of report.labsMissing) {
    if (isSimLabTool(missing.lab)) labsMissing.push({ lab: missing.lab, reason: missing.reason });
    else notInStatus.push(missing.lab);
  }
  return { labsAvailable, labsMissing, notInStatus };
};

/**
 * Runs the existing probeLabs() once and reports the labs. `probe` is there
 * so tests can pass a fake; callers leave it out.
 */
export const probeSimLabLabs = async (
  options: { pythonPath?: string; signal?: AbortSignal; root?: string; platform?: NodeJS.Platform } = {},
  probe: typeof probeLabs = probeLabs
): Promise<SimLabLabReport> => {
  const result = await probe({ pythonPath: options.pythonPath, signal: options.signal, root: options.root });
  return simLabLabsFromProbe(result, options.platform);
};

/**
 * A measurement from `tool`, or, when that tool is missing this run,
 * "not measured: <tool> not installed" with no value: a figure from a tool
 * that could not run is never kept.
 */
export const measurementOrNotInstalled = (
  // Only the missing list is read, by name, so this takes the full report as
  // well as A's narrower status slots.
  labs: { labsMissing: readonly { lab: SimLabProbedLab; reason: string }[] },
  input: { name: string; tool: SimLabTool; value: number; unit: string }
): SimLabMeasurement => {
  if (labs.labsMissing.some((m) => m.lab === input.tool)) {
    return { measured: false, name: input.name, provenance: `not measured: ${input.tool} not installed` };
  }
  return { measured: true, name: input.name, value: input.value, unit: input.unit, provenance: input.tool };
};
