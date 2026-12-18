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
 * circuit, physics, math and engineering. The web-service labs (papers,
 * trials, market and the rest) are not probed, so nothing is claimed about
 * them here, available or not.
 *
 * AutoDock Vina has no Windows build, so docking is Linux/macOS-only in
 * practice. On Windows, docking is reported missing for that reason rather
 * than as a package the user forgot to install.
 */
import { probeLabs, type LabCapabilities } from "./lab-runner.js";
import type { SimLabMeasurement, SimLabMissingLab, SimLabStatus, SimLabTool } from "../simlab/types.js";

/** The lab-availability slots of the shared simlab:events payload. */
type SimLabLabs = Pick<SimLabStatus, "labsAvailable" | "labsMissing">;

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

/**
 * Each probed lab: the probe flag that decides it, and the packages that flag
 * needs (the same rules as runner.py's probe), used only to name the reason.
 */
const PROBED_LABS: { lab: SimLabTool; flag: keyof LabCapabilities; needs: Pack[] }[] = [
  { lab: "cheminfo", flag: "canCheminfo", needs: ["rdkit"] },
  { lab: "docking", flag: "canDock", needs: ["rdkit", "openbabel", "vina"] },
  { lab: "circuit", flag: "canCircuit", needs: ["numpy"] },
  { lab: "physics", flag: "canPhysics", needs: ["sympy", "scipy"] },
  { lab: "math", flag: "canMath", needs: ["sympy"] },
  { lab: "engineering", flag: "canEngineering", needs: [] },
];

/** Why the probe said no: the missing packages and their import errors, or the probe's own hint. */
const reasonMissing = (probe: LabCapabilities, lab: SimLabTool, needs: Pack[], platform: NodeJS.Platform): string => {
  if (lab === "docking" && platform === "win32" && !probe.vina) return DOCKING_NO_WINDOWS_BUILD;
  // No package versions at all: the probe never reached Python (no runner,
  // no interpreter), and its hint says which.
  const sawPython = (["rdkit", "openbabel", "vina", "sympy", "scipy", "numpy"] as Pack[]).some((p) => probe[p]);
  const missing = needs.filter((p) => !probe[p]);
  if (sawPython && missing.length > 0) {
    return missing
      .map((p) => {
        const errorKey = PACK_ERROR[p];
        const error = errorKey ? probe[errorKey] : undefined;
        return typeof error === "string" && error ? `${p} not installed (${error})` : `${p} not installed`;
      })
      .join("; ");
  }
  return probe.installHint ?? "the lab probe reported it unavailable and gave no reason";
};

/**
 * Splits one probe result into available and missing labs, each missing lab
 * with the real reason. `platform` defaults to this machine's.
 */
export const simLabLabsFromProbe = (
  probe: LabCapabilities,
  platform: NodeJS.Platform = process.platform
): SimLabLabs => {
  const labsAvailable: string[] = [];
  const labsMissing: SimLabMissingLab[] = [];
  for (const { lab, flag, needs } of PROBED_LABS) {
    if (probe[flag] === true) labsAvailable.push(lab);
    else labsMissing.push({ lab, reason: reasonMissing(probe, lab, needs, platform) });
  }
  return { labsAvailable, labsMissing };
};

/**
 * Runs the existing probeLabs() once and reports the labs. `probe` is there
 * so tests can pass a fake; callers leave it out.
 */
export const probeSimLabLabs = async (
  options: { pythonPath?: string; signal?: AbortSignal; root?: string; platform?: NodeJS.Platform } = {},
  probe: typeof probeLabs = probeLabs
): Promise<SimLabLabs> => {
  const result = await probe({ pythonPath: options.pythonPath, signal: options.signal, root: options.root });
  return simLabLabsFromProbe(result, options.platform);
};

/**
 * A measurement from `tool`, or, when that tool is missing this run,
 * "not measured: <tool> not installed" with no value: a figure from a tool
 * that could not run is never kept.
 */
export const measurementOrNotInstalled = (
  labs: SimLabLabs,
  input: { name: string; tool: SimLabTool; value: number; unit: string }
): SimLabMeasurement => {
  if (labs.labsMissing.some((m) => m.lab === input.tool)) {
    return { measured: false, name: input.name, provenance: `not measured: ${input.tool} not installed` };
  }
  return { measured: true, name: input.name, value: input.value, unit: input.unit, provenance: input.tool };
};
