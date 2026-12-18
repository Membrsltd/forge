import type { LabCapabilities } from "../labs/lab-runner.js";
import {
  DOCKING_NO_WINDOWS_BUILD,
  measurementOrNotInstalled,
  probeSimLabLabs,
  simLabLabsFromProbe,
  simLabStatusSlots,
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
  canNgspice: true,
  canBoltz2: true,
  canRfdiffusion: false,
  canDynamics: true,
  canMaterials: true,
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
    expect(labs.labsAvailable).toEqual(["cheminfo", "circuit", "physics", "math", "engineering", "stats", "market", "unitEconomics", "dynamics", "ngspice", "boltz2", "materials"]);
  });

  it("Linux with everything: every probed lab is available and none is missing", () => {
    const labs = simLabLabsFromProbe(linuxEverything, "linux");
    expect(labs.labsAvailable).toEqual(["cheminfo", "docking", "circuit", "physics", "math", "engineering", "stats", "market", "unitEconomics", "dynamics", "ngspice", "boltz2", "materials"]);
    expect(labs.labsMissing).toEqual([]);
  });

  it("RDKit missing: cheminfo and docking are missing, each with the probe's real reason", () => {
    const labs = simLabLabsFromProbe(linuxNoRdkit, "linux");
    expect(labs.labsMissing.map((m) => m.lab)).toEqual(["cheminfo", "docking"]);
    expect(reasonFor(labs, "cheminfo")).toBe("rdkit not installed (No module named 'rdkit')");
    expect(reasonFor(labs, "docking")).toBe("rdkit not installed (No module named 'rdkit')");
    // Not a Windows machine, so the Windows explanation must not be given.
    expect(reasonFor(labs, "docking")).not.toMatch(/Windows/);
    expect(labs.labsAvailable).toEqual(["circuit", "physics", "math", "engineering", "stats", "market", "unitEconomics", "dynamics", "ngspice", "boltz2", "materials"]);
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
      canMaterials: false,
      installHint: hint,
    };
    const labs = simLabLabsFromProbe(none, "linux");
    expect(labs.labsAvailable).toEqual([]);
    expect(labs.labsMissing.map((m) => m.lab)).toEqual(["cheminfo", "docking", "circuit", "physics", "math", "engineering", "stats", "market", "unitEconomics", "dynamics", "ngspice", "boltz2", "materials"]);
    for (const missing of labs.labsMissing) expect(missing.reason).toBe(hint);
  });
});

describe("the other probed labs: stats, business, dynamics, ngspice, Boltz-2, materials", () => {
  it("scipy missing: stats and dynamics are missing with the package as the reason; business still runs on numpy", () => {
    const noScipy: LabCapabilities = { ...linuxEverything, scipy: undefined, canStats: false, canDynamics: false, canPhysics: false };
    const labs = simLabLabsFromProbe(noScipy, "linux");
    expect(labs.labsMissing.map((m) => m.lab)).toEqual(["physics", "stats", "dynamics"]);
    expect(reasonFor(labs, "stats")).toBe("scipy not installed");
    expect(reasonFor(labs, "dynamics")).toBe("scipy not installed");
    expect(labs.labsAvailable).toEqual(expect.arrayContaining(["market", "unitEconomics"]));
  });

  it("numpy missing: the business lab's two tools (market, unitEconomics) are missing, and a market figure is not measured", () => {
    const noNumpy: LabCapabilities = { ...linuxEverything, numpy: undefined, canBusiness: false, canCircuit: false, canDynamics: false };
    const labs = simLabLabsFromProbe(noNumpy, "linux");
    expect(labs.labsMissing.map((m) => m.lab)).toEqual(["circuit", "market", "unitEconomics", "dynamics"]);
    expect(reasonFor(labs, "market")).toBe("numpy not installed");
    const m = measurementOrNotInstalled(labs, { name: "SAM", tool: "market", value: 1.2e9, unit: "USD" });
    expect(m).toEqual({ measured: false, name: "SAM", provenance: "not measured: market not installed" });
  });

  it("ngspice and Boltz-2 off: missing, and the reason says the probe gave no more detail than that", () => {
    const off: LabCapabilities = { ...linuxEverything, canNgspice: false, canBoltz2: false };
    const labs = simLabLabsFromProbe(off, "linux");
    expect(labs.labsMissing.map((m) => m.lab)).toEqual(["ngspice", "boltz2"]);
    expect(reasonFor(labs, "ngspice")).toBe("ngspice not installed (probeLabs reports only that its check failed, with no error text)");
    expect(reasonFor(labs, "boltz2")).toBe("boltz2 not installed (probeLabs reports only that its check failed, with no error text)");
  });

  it("materials comes from probeLabs' canMaterials: available, its bundled table named as the tool", () => {
    const labs = simLabLabsFromProbe(linuxEverything, "linux");
    expect(labs.labsAvailable).toContain("materials");
    expect(labs.labTools.find((t) => t.lab === "materials")?.tools).toEqual([
      { name: "materials table (bundled)", version: "version not reported" },
    ]);
  });

  it("materials off: missing, and a materials figure is not measured", () => {
    const off: LabCapabilities = { ...linuxEverything, canMaterials: false };
    const labs = simLabLabsFromProbe(off, "linux");
    expect(labs.labsMissing.map((m) => m.lab)).toEqual(["materials"]);
    expect(reasonFor(labs, "materials")).toBe("materials not installed (probeLabs reports only that its check failed, with no error text)");
    const m = measurementOrNotInstalled(labs, { name: "yield strength", tool: "materials", value: 250, unit: "MPa" });
    expect(m).toEqual({ measured: false, name: "yield strength", provenance: "not measured: materials not installed" });
  });
});

describe("labTools: the tool and version behind each lab", () => {
  const toolsFor = (labs: ReturnType<typeof simLabLabsFromProbe>, lab: string) =>
    labs.labTools.find((t) => t.lab === lab)?.tools;

  it("Linux with everything: each lab names its packages with the versions the probe reported", () => {
    const labs = simLabLabsFromProbe(linuxEverything, "linux");
    expect(labs.labTools.map((t) => t.lab)).toEqual([...labs.labsAvailable]);
    expect(toolsFor(labs, "cheminfo")).toEqual([{ name: "rdkit", version: "2024.03.5" }]);
    expect(toolsFor(labs, "docking")).toEqual([
      { name: "rdkit", version: "2024.03.5" },
      { name: "openbabel", version: "3.1.1" },
      { name: "vina", version: "1.2.5" },
    ]);
    expect(toolsFor(labs, "stats")).toEqual([{ name: "scipy", version: "1.14.1" }]);
    expect(toolsFor(labs, "market")).toEqual([{ name: "numpy", version: "2.1.1" }]);
    expect(toolsFor(labs, "dynamics")).toEqual([
      { name: "numpy", version: "2.1.1" },
      { name: "scipy", version: "1.14.1" },
    ]);
    expect(toolsFor(labs, "engineering")).toEqual([{ name: "python", version: "3.11.9" }]);
    // probeLabs gives no version for these two, so none is made up.
    expect(toolsFor(labs, "ngspice")).toEqual([{ name: "ngspice", version: "version not reported" }]);
    expect(toolsFor(labs, "boltz2")).toEqual([{ name: "boltz2", version: "version not reported" }]);
  });

  it("Windows with no Vina: docking lists vina as not installed beside the versions it does have", () => {
    const labs = simLabLabsFromProbe(windowsNoVina, "win32");
    expect(toolsFor(labs, "docking")).toEqual([
      { name: "rdkit", version: "2024.03.5" },
      { name: "openbabel", version: "3.1.1" },
      { name: "vina", version: "not installed" },
    ]);
  });

  it("RDKit missing: cheminfo lists rdkit as not installed", () => {
    const labs = simLabLabsFromProbe(linuxNoRdkit, "linux");
    expect(toolsFor(labs, "cheminfo")).toEqual([{ name: "rdkit", version: "not installed" }]);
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

/*
 * Member A tightened SimLabStatus so labsAvailable and labsMissing hold
 * SimLabTool, which has no name for four labs probeLabs answers for. The full
 * report keeps all thirteen; simLabStatusSlots narrows to what A's status
 * takes, and says which it had to leave out rather than dropping them quietly.
 */
describe("the report fills A's status slots without losing a probed lab", () => {
  it("keeps all thirteen probed labs in the full report", () => {
    const labs = simLabLabsFromProbe(linuxEverything, "linux");
    expect([...labs.labsAvailable, ...labs.labsMissing.map((m) => m.lab)].sort()).toEqual([
      "boltz2",
      "cheminfo",
      "circuit",
      "docking",
      "dynamics",
      "engineering",
      "market",
      "materials",
      "math",
      "ngspice",
      "physics",
      "stats",
      "unitEconomics",
    ]);
  });

  it("narrows to A's slots, naming the four labs SimLabTool cannot hold", () => {
    const labs = simLabLabsFromProbe(linuxEverything, "linux");
    const slots = simLabStatusSlots(labs);
    expect(slots.labsAvailable).not.toContain("stats");
    expect(slots.labsAvailable).toContain("cheminfo");
    expect(slots.labsAvailable).toContain("docking");
    expect(slots.notInStatus.sort()).toEqual(["boltz2", "dynamics", "ngspice", "stats"]);
  });

  it("carries a missing lab's real reason through into A's slots", () => {
    const labs = simLabLabsFromProbe(windowsNoVina, "win32");
    const slots = simLabStatusSlots(labs);
    const docking = slots.labsMissing.find((m) => m.lab === "docking");
    expect(docking?.reason).toBe(DOCKING_NO_WINDOWS_BUILD);
  });
});
