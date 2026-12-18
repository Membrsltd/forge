import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import {
  PREDICTED_NEVER_MADE,
  type SimLabAttempt,
  type SimLabMeasurement,
  type SimLabTarget,
} from "../simlab/types.js";
import {
  SimLabHonestyError,
  findUnbackedClaims,
  labelInventedCompound,
  scoreMeasurements,
  validateAttempt,
  validateMeasurement,
} from "../labs/simlab-honesty.js";

/*
 * The Simulator Lab's honesty rules, enforced in code rather than left to the
 * model: an unmeasured value is never scored, a number never travels without
 * the tool or database that produced it, an invented compound is always
 * labelled "predicted, never made", and nothing in the lab's sources claims
 * the work was checked outside the computer or found something on its own.
 */

const errorOf = (fn: () => unknown): SimLabHonestyError => {
  try {
    fn();
  } catch (error) {
    if (error instanceof SimLabHonestyError) return error;
    throw error;
  }
  throw new Error("expected a SimLabHonestyError, but nothing was thrown");
};

const affinity: SimLabMeasurement = { measured: true, name: "binding affinity", value: -7.4, unit: "kcal/mol", provenance: "docking" };
const logP: SimLabMeasurement = { measured: true, name: "logP", value: 2.1, unit: "1", provenance: "cheminfo" };
const notDocked: SimLabMeasurement = { measured: false, name: "binding affinity", provenance: "not measured: docking not installed" };

const affinityTarget: SimLabTarget = { id: "t-affinity", metric: "binding affinity", comparator: "<=", value: -7, unit: "kcal/mol", seededFrom: "weak binding" };
const logPTarget: SimLabTarget = { id: "t-logp", metric: "logP", comparator: "<=", value: 3, unit: "1", seededFrom: "poor solubility" };

const attempt = (overrides: Partial<SimLabAttempt> = {}): SimLabAttempt => ({
  id: "a1",
  jobId: "j1",
  index: 1,
  round: 1,
  change: "swap the methyl for a fluorine",
  why: "a fluorine should strengthen the hydrogen bond to the pocket",
  tools: ["docking", "cheminfo"],
  measurements: [affinity, logP],
  decision: "keep",
  reason: "binding affinity improved and logP stayed under the target",
  cell: { blocker: "weak binding", mechanism: "halogen swap", costBand: "low" },
  startedAt: "2026-12-18T10:00:00.000Z",
  finishedAt: "2026-12-18T10:01:00.000Z",
  ...overrides,
});

// ---------------------------------------------------------------------------
// (1) The scorer refuses an unmeasured entry
// ---------------------------------------------------------------------------

describe("scoreMeasurements", () => {
  it("scores measured values against their targets", () => {
    expect(scoreMeasurements([affinity, logP], [affinityTarget, logPTarget])).toEqual([
      { targetId: "t-affinity", distance: 0, unit: "kcal/mol", met: true },
      { targetId: "t-logp", distance: 0, unit: "1", met: true },
    ]);
    const weak: SimLabMeasurement = { ...affinity, value: -6.2 } as SimLabMeasurement;
    const [d] = scoreMeasurements([weak], [affinityTarget]);
    expect(d.met).toBe(false);
    expect(d.distance).toBeCloseTo(0.8, 10);
  });

  it("REFUSES an unmeasured entry with a clear error, never scoring it as zero", () => {
    const error = errorOf(() => scoreMeasurements([notDocked], [affinityTarget]));
    expect(error.code).toBe("unmeasured-in-score");
    expect(error.message).toContain('"binding affinity"');
    expect(error.message).toContain("not measured: docking not installed");
    expect(error.message).toMatch(/never scored as zero/);
  });

  it("refuses an unmeasured entry even when no target asks for it, rather than silently dropping it", () => {
    const unrelated: SimLabMeasurement = { measured: false, name: "melting point", provenance: "not measured: materials not installed" };
    const error = errorOf(() => scoreMeasurements([logP, unrelated], [logPTarget]));
    expect(error.code).toBe("unmeasured-in-score");
    expect(error.message).toContain('"melting point"');
  });

  it("refuses a target with no measurement at all instead of scoring it zero", () => {
    const error = errorOf(() => scoreMeasurements([logP], [affinityTarget, logPTarget]));
    expect(error.code).toBe("missing-measurement");
    expect(error.message).toContain("t-affinity");
  });

  it("refuses to compare a measurement against a target in a different unit", () => {
    const kj: SimLabMeasurement = { ...affinity, unit: "kJ/mol" } as SimLabMeasurement;
    expect(errorOf(() => scoreMeasurements([kj], [affinityTarget])).code).toBe("unit-mismatch");
  });

  it("validates what it is given: a value with no provenance is refused before scoring", () => {
    const unsourced = { measured: true, name: "logP", value: 2.1, unit: "1" } as unknown as SimLabMeasurement;
    expect(errorOf(() => scoreMeasurements([unsourced], [logPTarget])).code).toBe("no-provenance");
  });
});

// ---------------------------------------------------------------------------
// (2) A value must name the tool or database that produced it
// ---------------------------------------------------------------------------

describe("validateMeasurement", () => {
  it("accepts a value from a lab tool, a value from a database, and an unmeasured entry", () => {
    expect(validateMeasurement(affinity)).toEqual(affinity);
    const trials = { measured: true, name: "phase 3 trials", value: 4, unit: "1", provenance: "trials" };
    expect(validateMeasurement(trials)).toEqual(trials);
    expect(validateMeasurement(notDocked)).toEqual(notDocked);
  });

  it.each([
    ["missing", { measured: true, name: "logP", value: 2.1, unit: "1" }],
    ["empty", { measured: true, name: "logP", value: 2.1, unit: "1", provenance: "" }],
    ["blank", { measured: true, name: "logP", value: 2.1, unit: "1", provenance: "   " }],
    ["not a tool or database", { measured: true, name: "logP", value: 2.1, unit: "1", provenance: "computed" }],
    ["a model", { measured: true, name: "logP", value: 2.1, unit: "1", provenance: "gpt estimate" }],
    ["a not-measured reason", { measured: true, name: "logP", value: 2.1, unit: "1", provenance: "not measured: lab down" }],
    ["no flag at all", { name: "logP", value: 2.1, unit: "1" }],
  ])("rejects a value whose provenance is %s", (_label, input) => {
    const error = errorOf(() => validateMeasurement(input));
    expect(error.code).toBe("no-provenance");
    expect(error.message).toMatch(/has a value but no provenance naming the tool or database/);
  });

  it("rejects an unmeasured entry that carries a value", () => {
    const fabricated = { measured: false, name: "logP", value: 2.1, provenance: "not measured: cheminfo not installed" };
    expect(errorOf(() => validateMeasurement(fabricated)).code).toBe("invalid-measurement");
  });

  it("rejects an unmeasured entry whose reason is not 'not measured: <reason>'", () => {
    expect(errorOf(() => validateMeasurement({ measured: false, name: "logP", provenance: "unknown" })).code).toBe("invalid-measurement");
    expect(errorOf(() => validateMeasurement({ measured: false, name: "logP", provenance: "not measured: " })).code).toBe("invalid-measurement");
  });
});

// ---------------------------------------------------------------------------
// (3) Every number in an attempt carries provenance
// (4) Invented compounds are labelled "predicted, never made"
// ---------------------------------------------------------------------------

describe("validateAttempt", () => {
  it("accepts an attempt whose only numbers are its counters and sourced measurements", () => {
    const ok = attempt({ inventedCompounds: [labelInventedCompound({ name: "fluoro-analogue", smiles: "FC1=CC=CC=C1" })] });
    expect(validateAttempt(ok)).toEqual(ok);
  });

  it("rejects a number anywhere else in the attempt, naming where it is", () => {
    const smuggled = { ...attempt(), predictedYield: 87 };
    const error = errorOf(() => validateAttempt(smuggled));
    expect(error.code).toBe("unsourced-number");
    expect(error.message).toContain("predictedYield");
  });

  it("rejects a number hidden in a nested field", () => {
    const nested = attempt({ cell: { blocker: "weak binding", mechanism: "halogen swap", costBand: "low", score: 0.9 } as never });
    const error = errorOf(() => validateAttempt(nested));
    expect(error.code).toBe("unsourced-number");
    expect(error.message).toContain("cell.score");
  });

  it("rejects an attempt carrying a measurement with a value and no provenance", () => {
    const bad = attempt({ measurements: [affinity, { measured: true, name: "logP", value: 2.1, unit: "1" } as never] });
    const error = errorOf(() => validateAttempt(bad));
    expect(error.code).toBe("no-provenance");
    expect(error.message).toContain("measurements[1]");
  });

  it("rejects an invented compound that is not labelled 'predicted, never made'", () => {
    const unlabelled = attempt({ inventedCompounds: [{ name: "fluoro-analogue", label: "known compound" } as never] });
    const error = errorOf(() => validateAttempt(unlabelled));
    expect(error.code).toBe("unlabelled-invention");
    expect(error.message).toContain("predicted, never made");
  });
});

describe("labelInventedCompound", () => {
  it("keeps the existing 'predicted, never made' label, word for word", () => {
    expect(PREDICTED_NEVER_MADE).toBe("predicted, never made");
    expect(labelInventedCompound({ name: "fluoro-analogue" })).toEqual({ name: "fluoro-analogue", label: "predicted, never made" });
  });
});

// ---------------------------------------------------------------------------
// (5) No module or copy claims real-world validation or autonomous discovery
// ---------------------------------------------------------------------------

describe("findUnbackedClaims", () => {
  it.each([
    "Autonomously discovered a new inhibitor.",
    "The lab made an autonomous discovery.",
    "This candidate was discovered autonomously overnight.",
    "Results are validated in the real world.",
    "A real-world validated design.",
    "Real-world validation: passed",
    "experimentally validated binding",
    "clinically validated target",
    "lab-validated formulation",
    "proven in the lab",
  ])("flags %j", (text) => {
    expect(findUnbackedClaims(text)).toHaveLength(1);
  });

  it.each([
    "This does not claim real-world validation.",
    "Nothing here is experimentally validated; every figure is a prediction.",
    "Autonomous exploration tried 12 approaches across 3 rounds.",
    "Real-world simulations (drug): cheminfo, docking.",
    "SMILES (validated by RDKit)",
    "runMathDiscover",
  ])("does not flag %j", (text) => {
    expect(findUnbackedClaims(text)).toEqual([]);
  });

  it("finds no such claim anywhere in the labs or simlab sources", () => {
    const src = resolve(__dirname, "..");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(entry)) files.push(path);
      }
    };
    walk(join(src, "labs"));
    walk(join(src, "simlab"));
    expect(files.length).toBeGreaterThan(10);
    const found = files.flatMap((file) =>
      findUnbackedClaims(readFileSync(file, "utf8")).map((c) => `${relative(src, file)}:${c.line}: ${c.text}`)
    );
    expect(found).toEqual([]);
  });
});
