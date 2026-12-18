import type { LabCapabilities } from "../labs/lab-runner.js";
import {
  DOCKING_NO_WINDOWS_BUILD,
  measurementOrNotInstalled,
  probeSimLabLabs,
  simLabLabsFromProbe,
} from "../labs/simlab-caps.js";

/*
 * simlab-caps turns one probeLabs() result into the shared
 * SimLabStatus["labsAvailable" | "labsMissing"] slots, and records a
 * measurement whose tool is missing as "not measured: <tool> not installed".
 * probeLabs itself is faked here: these tests are about what is reported for
 * a given probe, not about the probe.
 */

/** Every Python pack present, every lab on: a full Linux install. */
const linuxEverything: LabCapabilities = {
  python: "/usr/bin/python3",
  pythonVersion: "3.11.9",
  rdkit: "2024.03.5",
  openbabel: "3.1.1",
  vina: "1.2.5",
  sympy: "1.13.2",
  scipy: "1.14.1",
  numpy: "2.1.1",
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
  canDynamics: true,
};

/** Windows: everything installs except Vina, which has no Windows build. */
const windowsNoVina: LabCapabilities = {
  ...linuxEverything,
  python: "C:\\Python311\\python.exe",
  vina: undefined,
  vinaError: "No module named 'vina'",
  canDock: false,
  canAlphaFold: false,
  installHint: "Install the lab packs ...",
};

/** Linux with RDKit missing: cheminfo and docking both need it. */
const linuxNoRdkit: LabCapabilities = {
  ...linuxEverything,
  rdkit: undefined,
  rdkitError: "No module named 'rdkit'",
  canCheminfo: false,
  canDock: false,
  canAlphaFold: false,
  installHint: "Install the lab packs ...",
};

const reasonFor = (labs: ReturnType<typeof simLabLabsFromProbe>, lab: string) =>
  labs.labsMissing.find((m) => m.lab === lab)?.reason;

describe("simLabLabsFromProbe", () => {
  it("Windows with no Vina: docking is missing because Vina has no Windows build; the rest are available", () => {
    const labs = simLabLabsFromProbe(windowsNoVina, "win32");
    expect(labs.labsMissing.map((m) => m.lab)).toEqual(["docking"]);
    expect(reasonFor(labs, "docking")).toBe(DOCKING_NO_WINDOWS_BUILD);
    expect(DOCKING_NO_WINDOWS_BUILD).toMatch(/AutoDock Vina has no Windows build/);
    expect(DOCKING_NO_WINDOWS_BUILD).toMatch(/Linux.*macOS/);
    expect(labs.labsAvailable).toEqual(["cheminfo", "circuit", "physics", "math", "engineering"]);
  });

  it("Linux with everything: every probed lab is available and none is missing", () => {
    const labs = simLabLabsFromProbe(linuxEverything, "linux");
    expect(labs.labsAvailable).toEqual(["cheminfo", "docking", "circuit", "physics", "math", "engineering"]);
    expect(labs.labsMissing).toEqual([]);
  });

  it("RDKit missing: cheminfo and docking are missing, each with the probe's real reason", () => {
    const labs = simLabLabsFromProbe(linuxNoRdkit, "linux");
    expect(labs.labsMissing.map((m) => m.lab)).toEqual(["cheminfo", "docking"]);
    expect(reasonFor(labs, "cheminfo")).toBe("rdkit not installed (No module named 'rdkit')");
    expect(reasonFor(labs, "docking")).toBe("rdkit not installed (No module named 'rdkit')");
    // Not a Windows machine, so the Windows explanation must not be given.
    expect(reasonFor(labs, "docking")).not.toMatch(/Windows/);
    expect(labs.labsAvailable).toEqual(["circuit", "physics", "math", "engineering"]);
  });

  it("no lab runner or Python at all: every lab is missing, with the probe's own hint as the reason", () => {
    const hint = "Forge could not find its science tools (runner.py and the receptors folder).";
    const none: LabCapabilities = {
      python: "python3",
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
      installHint: hint,
    };
    const labs = simLabLabsFromProbe(none, "linux");
    expect(labs.labsAvailable).toEqual([]);
    expect(labs.labsMissing.map((m) => m.lab)).toEqual(["cheminfo", "docking", "circuit", "physics", "math", "engineering"]);
    for (const missing of labs.labsMissing) expect(missing.reason).toBe(hint);
  });
});

describe("probeSimLabLabs", () => {
  it("reuses the one probeLabs call it is given, passing the options through", async () => {
    const probe = jest.fn(async () => windowsNoVina);
    const labs = await probeSimLabLabs({ pythonPath: "C:\\Python311\\python.exe", platform: "win32" }, probe);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(probe).toHaveBeenCalledWith({ pythonPath: "C:\\Python311\\python.exe", signal: undefined, root: undefined });
    expect(reasonFor(labs, "docking")).toBe(DOCKING_NO_WINDOWS_BUILD);
  });
});

describe("measurementOrNotInstalled", () => {
  it("records a measurement from a missing tool as 'not measured: <tool> not installed', with no value", () => {
    const labs = simLabLabsFromProbe(windowsNoVina, "win32");
    const m = measurementOrNotInstalled(labs, { name: "binding affinity", tool: "docking", value: -7.1, unit: "kcal/mol" });
    expect(m).toEqual({ measured: false, name: "binding affinity", provenance: "not measured: docking not installed" });
    expect("value" in m).toBe(false);
  });

  it("RDKit missing: a cheminfo measurement is not measured", () => {
    const labs = simLabLabsFromProbe(linuxNoRdkit, "linux");
    const m = measurementOrNotInstalled(labs, { name: "logP", tool: "cheminfo", value: 2.3, unit: "1" });
    expect(m).toEqual({ measured: false, name: "logP", provenance: "not measured: cheminfo not installed" });
  });

  it("keeps a measurement from an available tool, naming the tool as its provenance", () => {
    const labs = simLabLabsFromProbe(linuxEverything, "linux");
    const m = measurementOrNotInstalled(labs, { name: "binding affinity", tool: "docking", value: -7.1, unit: "kcal/mol" });
    expect(m).toEqual({ measured: true, name: "binding affinity", value: -7.1, unit: "kcal/mol", provenance: "docking" });
  });
});
