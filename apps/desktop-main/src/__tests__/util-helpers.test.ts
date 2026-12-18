/**
 * The shared helpers in labs/util.ts.
 *
 * Each used to be a local copy in one or more files (see ENGINEERING_NOTES.md,
 * "## Shared helpers and types"). Every expected value below was produced by
 * running the OLD copies, taken verbatim from 50ba280 (toNumber, clamp and
 * round1 from 23f9f92, where they were still local), on the same inputs, so
 * these tests pin that the consolidation changed nothing, including the odd
 * corners (num("") is 0, round2(1.005) is 1, a two-object reply does not parse).
 */
import {
  buildAttemptSignature,
  clamp,
  clampRounded,
  clampScore,
  delay,
  extractJsonObject,
  inferPrimitive,
  makeRandom,
  num,
  numIgnoringCommas,
  parseDimensions,
  parseJsonFromResponse,
  round1,
  round2,
  seedFromId,
  significantWords,
  tidy,
  toNumber,
} from "../labs/util.js";
import type { ParsedIdeaInput } from "../db.js";
import { seedFromId as stressMixSeedFromId, makeRandom as stressMixMakeRandom } from "../labs/stress-mix.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const idea = (fields: { title?: string; summary?: string; constraints?: string[] }) =>
  ({ title: "", summary: "", ...fields }) as unknown as ParsedIdeaInput;

describe("num (labs/margin, redesign, variation)", () => {
  it.each<[string, unknown, number | undefined]>([
    ["a number", 42, 42],
    ["a numeric string", "3.5", 3.5],
    ["an empty string", "", 0],
    ["a blank string", "  ", 0],
    /*
     * Not 0. The three copies disagreed here and this keeps the one that is
     * right: a lab returns null for a figure it did not reach (the dynamics
     * lab does, for an event that never happened), and Number(null) is 0, so
     * an unreached flight time or settling time would enter a report as a
     * measured zero and hold through every condition. margin.ts and
     * redesign.ts returned 0 for it; variation.ts did not, deliberately.
     */
    ["null", null, undefined],
    ["true", true, 1],
    ["an empty array", [], 0],
    ["a one-element array", [7], 7],
    ["hex", "0x10", 16],
    ["exponent", "1e3", 1000],
    ["undefined", undefined, undefined],
    ["NaN", NaN, undefined],
    ["Infinity", Infinity, undefined],
    ["a thousands separator", "1,000", undefined],
    ["words", "abc", undefined],
  ])("%s", (_label, input, expected) => {
    expect(num(input)).toBe(expected);
  });

  it("keeps -0 as -0, as the old copies did", () => {
    expect(num(-0)).toBe(-0);
  });
});

describe("tidy (labs/margin, redesign, stress-mix)", () => {
  it.each<[number, number]>([
    [0.1 + 0.2, 0.3],
    [0.10500000000000001, 0.105],
    [1.23456789, 1.234568],
    [-1.0000005, -1.000001],
    [1234567.1234567, 1234567.123457],
    [0, 0],
  ])("tidy(%p) is %p", (input, expected) => {
    expect(tidy(input)).toBe(expected);
  });

  it("passes NaN through", () => {
    expect(tidy(NaN)).toBeNaN();
  });
});

describe("round2 (labs/build-route, constraints)", () => {
  it.each<[number, number]>([
    [1.005, 1], // binary floating point: 1.005 * 100 is 100.49999…
    [2.675, 2.68],
    [1.234, 1.23],
    [-1.235, -1.24],
    [0, 0],
    [99.999, 100],
  ])("round2(%p) is %p", (input, expected) => {
    expect(round2(input)).toBe(expected);
  });

  it("passes NaN through", () => {
    expect(round2(NaN)).toBeNaN();
  });
});

describe("clampScore (labs/explorer, pipeline, simulation-manager clampConfidence)", () => {
  it.each<[number, number]>([
    [-5, 0],
    [0, 0],
    [49.5, 50],
    [50.4, 50],
    [100, 100],
    [100.4, 100],
    [100.6, 100],
    [250, 100],
    [-0.6, 0],
  ])("clampScore(%p) is %p", (input, expected) => {
    expect(clampScore(input)).toBe(expected);
  });

  it("rounds -0.4 to a zero", () => {
    expect(clampScore(-0.4)).toEqual(0);
  });

  it("passes NaN through rather than clamping it", () => {
    expect(clampScore(NaN)).toBeNaN();
  });
});

describe("extractJsonObject (labs/agent parseJson, build-route and explorer parseJsonLoose)", () => {
  it("parses a bare object", () => {
    expect(extractJsonObject('{"a":1}')).toEqual({ a: 1 });
  });

  it("finds the object inside prose", () => {
    expect(extractJsonObject('Sure! Here it is: {"a":1,"b":[2,3]} Hope that helps.')).toEqual({ a: 1, b: [2, 3] });
  });

  it("finds the object inside a fenced block", () => {
    expect(extractJsonObject('```json\n{"domain":"drug","data":{"x":1}}\n```')).toEqual({ domain: "drug", data: { x: 1 } });
  });

  it("keeps braces inside strings", () => {
    expect(extractJsonObject('{"a":"}{"}')).toEqual({ a: "}{" });
  });

  it.each<[string, string]>([
    ["empty", ""],
    ["no braces", "no json here"],
    ["a bare array", "[1,2,3]"],
    ["an unclosed object", '{"a":1'],
    ["a close brace before an open one", "} {"],
  ])("throws 'No JSON in reply' for %s", (_label, reply) => {
    expect(() => extractJsonObject(reply)).toThrow(new Error("No JSON in reply"));
  });

  it.each<[string, string]>([
    ["malformed JSON", '{"a":1,}'],
    ["two objects (first { to last } spans both)", '{"a":1} and {"b":2}'],
  ])("throws JSON.parse's SyntaxError for %s", (_label, reply) => {
    expect(() => extractJsonObject(reply)).toThrow(SyntaxError);
  });
});

describe("parseJsonFromResponse (analysis-agents, simulation-manager)", () => {
  it("parses a bare object", () => {
    expect(parseJsonFromResponse('{"a":1}')).toEqual({ a: 1 });
  });

  it("finds the object inside prose", () => {
    expect(parseJsonFromResponse('Sure! Here it is: {"a":1,"b":[2,3]} Hope that helps.')).toEqual({ a: 1, b: [2, 3] });
  });

  it("finds the object inside a fenced block", () => {
    expect(parseJsonFromResponse('```json\n{"domain":"drug","data":{"x":1}}\n```')).toEqual({ domain: "drug", data: { x: 1 } });
  });

  it("keeps braces inside strings", () => {
    expect(parseJsonFromResponse('{"a":"}{"}')).toEqual({ a: "}{" });
  });

  it("parses the whole reply when there is no object, so a bare array is accepted", () => {
    expect(parseJsonFromResponse("[1,2,3]")).toEqual([1, 2, 3]);
  });

  it.each<[string, string]>([
    ["empty", ""],
    ["no braces", "no json here"],
    ["malformed JSON", '{"a":1,}'],
    ["an unclosed object", '{"a":1'],
    ["a close brace before an open one", "} {"],
    ["two objects", '{"a":1} and {"b":2}'],
  ])("throws JSON.parse's SyntaxError, never 'No JSON in reply', for %s", (_label, reply) => {
    expect(() => parseJsonFromResponse(reply)).toThrow(SyntaxError);
  });
});

describe("delay (integrations/http, simulation-manager, research-browser sleep, research-challenge default sleep)", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("resolves with undefined only once the time has passed", async () => {
    jest.useFakeTimers();
    let settled = false;
    const done = delay(500).then((value) => {
      settled = true;
      return value;
    });
    await jest.advanceTimersByTimeAsync(499);
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    expect(settled).toBe(true);
    await expect(done).resolves.toBeUndefined();
  });

  it("resolves on the next timer tick for 0 ms", async () => {
    jest.useFakeTimers();
    let settled = false;
    void delay(0).then(() => {
      settled = true;
    });
    expect(settled).toBe(false);
    await jest.advanceTimersByTimeAsync(0);
    expect(settled).toBe(true);
  });
});

describe("buildAttemptSignature (db, simulation-manager)", () => {
  it.each<[string, string, string]>([
    ["a", "b", "78f0be89237d77f7a70e94e0ce7a43935e8931af91b392a1e1917a7c7a6c00a4"],
    ["beam", "fea", "04f66b40c5a35a3ff69ebbf21b34c6be9d0fa25178e7df38f99f7674406a9c87"],
    ["", "", "71546855d6279ef70d20909b292c42c2dcb02cd06bde01485da52d13e304ebf4"],
  ])("(%p, %p) hashes to the stored key", (label, approach, expected) => {
    expect(buildAttemptSignature(label, approach)).toBe(expected);
  });

  it("lower-cases and trims the joined string, but keeps inner spaces", () => {
    expect(buildAttemptSignature("  Beam  ", "FEA  ")).toBe(
      "e293ee34c0064c9abf158463ae16bb03dd90216310fc51e58f32020dd649a9c1"
    );
    expect(buildAttemptSignature("BEAM", "FEA")).toBe(buildAttemptSignature("beam", "fea"));
  });
});

describe("inferPrimitive: one test per shape keyword", () => {
  it.each<[string, string]>([
    ["cylinder", "cylinder"],
    ["tube", "cylinder"],
    ["pipe", "cylinder"],
    ["bottle", "cylinder"],
    ["rod", "cylinder"],
    ["column", "cylinder"],
    ["sphere", "sphere"],
    ["ball", "sphere"],
    ["dome", "sphere"],
    ["orb", "sphere"],
    ["bubble", "sphere"],
    ["panel", "plate"],
    ["plate", "plate"],
    ["sheet", "plate"],
    ["screen", "plate"],
    ["slab", "plate"],
  ])("%p alone is a %p", (keyword, expected) => {
    expect(inferPrimitive(idea({ title: keyword, summary: "", constraints: [] }))).toBe(expected);
  });
});

describe("inferPrimitive (cad-engine, pipeline, ipc)", () => {
  it.each<[string, ReturnType<typeof idea>, string]>([
    ["a tube in the title", idea({ title: "Steel tube", summary: "a thing", constraints: [] }), "cylinder"],
    ["a dome in the summary, constraints missing", idea({ title: "x", summary: "glass dome" }), "sphere"],
    ["a panel in the constraints", idea({ title: "x", summary: "y", constraints: ["solar panel"] }), "plate"],
    ["cylinder words win over sphere words", idea({ title: "ball in a pipe", summary: "", constraints: [] }), "cylinder"],
    ["upper case", idea({ title: "ROD", summary: "", constraints: [] }), "cylinder"],
    ["nothing recognised", idea({ title: "Widget", summary: "A gadget", constraints: [] }), "box"],
  ])("%s", (_label, input, expected) => {
    expect(inferPrimitive(input)).toBe(expected);
  });

  it("is a box when there is no parsed idea (the pipeline's case)", () => {
    expect(inferPrimitive(null)).toBe("box");
  });
});

describe("parseDimensions (cad-engine, pipeline, ipc)", () => {
  const fallback = { width: 100, height: 60, depth: 40, unit: "mm" };

  it.each<[string, ParsedIdeaInput | null, { width: number; height: number; depth: number; unit: string }]>([
    ["no parsed idea", null, fallback],
    ["no sizes", idea({ summary: "no sizes", constraints: [] }), fallback],
    ["an empty summary and no constraints", idea({ summary: "" }), fallback],
    ["one size: a cube", idea({ summary: "a 50 mm cube", constraints: [] }), { width: 50, height: 50, depth: 50, unit: "mm" }],
    ["two sizes: depth is their mean", idea({ summary: "30cm by 200mm", constraints: [] }), { width: 300, height: 200, depth: 250, unit: "mm" }],
    ["three sizes in m, cm and mm", idea({ summary: "1m x 2.5 cm x 7mm", constraints: [] }), { width: 500, height: 25, depth: 20, unit: "mm" }],
    ["out of range both ways: clamped to 20–500", idea({ summary: "5 m wide, 1 mm thick, 10 mm", constraints: [] }), { width: 500, height: 20, depth: 20, unit: "mm" }],
    ["sizes in the constraints", idea({ summary: "box", constraints: ["under 120 mm", "40mm deep"] }), { width: 120, height: 40, depth: 80, unit: "mm" }],
    ["a thousands separator: only the part after the comma is read", idea({ summary: "1,500 mm long", constraints: [] }), { width: 500, height: 500, depth: 500, unit: "mm" }],
    ["more than three sizes: the first three", idea({ summary: "10mm 20mm 30mm 40mm", constraints: [] }), { width: 20, height: 20, depth: 30, unit: "mm" }],
    ["a fractional size is rounded", idea({ summary: "45.5 mm", constraints: [] }), { width: 46, height: 46, depth: 46, unit: "mm" }],
  ])("%s", (_label, input, expected) => {
    expect(parseDimensions(input)).toEqual(expected);
  });

  it("reads unit letters in any case: a rod 40 CM long is a 400 mm cube", () => {
    expect(parseDimensions(idea({ summary: "a rod 40 CM long", constraints: [] }))).toEqual({ width: 400, height: 400, depth: 400, unit: "mm" });
    expect(parseDimensions(idea({ summary: "2 M x 30 CM", constraints: [] }))).toEqual({ width: 500, height: 300, depth: 400, unit: "mm" });
  });

  it("ignores a size that appears only in the title", () => {
    expect(parseDimensions(idea({ title: "Box 50mm", summary: "a storage box", constraints: [] }))).toEqual(fallback);
  });

  it("returns a fresh fallback each time", () => {
    const first = parseDimensions(null);
    first.width = 1;
    expect(parseDimensions(null)).toEqual(fallback);
  });
});

describe("toNumber (integrations/simulationExternal)", () => {
  it.each<[string, unknown, number]>([
    ["a number", 72, 72],
    ["a negative fraction", -3.5, -3.5],
    ["zero, not the fallback", 0, 0],
    /*
     * Read, not refused. QA-066 is the requirement and has its own test in
     * integrations-http.test.ts: the simulation engine sends its numbers as
     * text, and refusing them scored a real reply as zero. Text that is not a
     * number still falls back, which the next two rows cover.
     */
    ["a numeric string", "72", 72],
    ["a blank string", "   ", 7],
    ["words", "abc", 7],
    ["null", null, 7],
    ["undefined", undefined, 7],
    ["NaN", NaN, 7],
    ["Infinity", Infinity, 7],
    ["true", true, 7],
    ["an object", {}, 7],
  ])("%s", (_label, input, expected) => {
    expect(toNumber(input, 7)).toBe(expected);
  });
});

describe("clamp (scoring)", () => {
  it.each<[number, number]>([
    [50, 50],
    [-10, 0],
    [150, 100],
    [100.5, 100],
    [0, 0],
  ])("clamp(%p) with the default 0–100 is %p, unrounded", (input, expected) => {
    expect(clamp(input)).toBe(expected);
  });

  it.each<[number, number, number, number]>([
    [0.5, 0, 1, 0.5],
    [1.5, 0, 1, 1],
    [-0.2, 0, 1, 0],
    [5, 10, 20, 10],
  ])("clamp(%p, %p, %p) is %p", (value, low, high, expected) => {
    expect(clamp(value, low, high)).toBe(expected);
  });

  it("passes NaN through", () => {
    expect(clamp(NaN)).toBeNaN();
  });
});

describe("round1 (scoring)", () => {
  it.each<[number, number]>([
    [0.05, 0.1],
    [0.15, 0.2],
    [0.25, 0.3],
    [1.25, 1.3],
    [2.35, 2.4],
    [-1.25, -1.2], // Math.round rounds halves up, towards +infinity
    [-1.35, -1.3],
    [12.345, 12.3],
    [0, 0],
    [33.333333, 33.3],
    [9.99, 10],
  ])("round1(%p) is %p", (input, expected) => {
    expect(round1(input)).toBe(expected);
  });
});

describe("numIgnoringCommas (quant-sim)", () => {
  it.each<[string, unknown, number]>([
    ["a number", 1500, 1500],
    ["a thousands separator", "1,500", 1500],
    ["several separators", "2,000,000", 2000000],
    ["a decimal string", "12.5", 12.5],
    ["separators and decimals", "1,234.56", 1234.56],
    ["a negative with a separator", "-4,000", -4000],
    ["a negative number", -3, -3],
    ["an empty string", "", 0],
    ["a blank string", "  ", 0],
    ["null", null, 0],
    ["undefined", undefined, 0],
    ["Infinity, passed through", Infinity, Infinity],
  ])("%s", (_label, input, expected) => {
    expect(numIgnoringCommas(input)).toBe(expected);
  });

  it.each<[string, unknown]>([
    ["words", "abc"],
    ["a currency sign", "£1,000"],
    ["NaN", NaN],
    ["true (stringified, unlike num)", true],
  ])("passes NaN through for %s, unlike num", (_label, input) => {
    expect(numIgnoringCommas(input)).toBeNaN();
  });
});

describe("parseJsonFromResponse as ipc.ts's blueprint reply reader", () => {
  // ipc.ts read the blueprint reply as JSON.parse(extractJsonBlock(response) ?? response),
  // inside a try whose catch returns null. This is that reader, verbatim, as the reference.
  const oldIpcRead = (response: string) => {
    const extractJsonBlock = (text: string) => {
      const start = text.indexOf("{");
      const end = text.lastIndexOf("}");
      if (start === -1 || end === -1 || end <= start) {
        return null;
      }
      return text.slice(start, end + 1);
    };
    return JSON.parse(extractJsonBlock(response) ?? response);
  };
  const blueprint = {
    title: "Desk lamp",
    dimensions: { width: 120, height: 300, depth: 120, unit: "mm" },
    primitive: "cylinder",
    callouts: ["M6 base screw"],
    notes: ["Keep the stem hollow"],
  };
  const json = JSON.stringify(blueprint);

  it.each<[string, string]>([
    ["bare JSON", json],
    ["fenced JSON", "```json\n" + json + "\n```"],
    ["prose around JSON", "Here is the blueprint you asked for:\n" + json + "\nLet me know if you need changes."],
  ])("reads %s to the blueprint, as the old reader did", (_label, reply) => {
    expect(parseJsonFromResponse(reply)).toEqual(blueprint);
    expect(parseJsonFromResponse(reply)).toEqual(oldIpcRead(reply));
  });

  it.each<[string, string]>([
    ["a refusal", "Sorry, I can't produce a blueprint for that."],
    ["an empty reply", ""],
    ["truncated JSON", '{"title": "Desk lamp", "dimensions": {"width": 120'],
    ["a closing brace before an opening one", "} oops {"],
  ])("throws a SyntaxError for %s, as the old reader did, so the caller's catch still returns null", (_label, reply) => {
    expect(() => parseJsonFromResponse(reply)).toThrow(SyntaxError);
    expect(() => oldIpcRead(reply)).toThrow(SyntaxError);
  });

  it("is what ipc.ts's blueprint reader calls; the local extractJsonBlock copy is gone", () => {
    const source = readFileSync(join(__dirname, "..", "ipc.ts"), "utf8");
    expect(source).not.toMatch(/extractJsonBlock/);
    expect(source).toMatch(/const parsedJson = parseJsonFromResponse<\{/);
  });
});

describe("significantWords (research.ts words, research-parse.ts queryWords)", () => {
  // Pinned to what both old copies returned; they agreed on every input.
  it.each<[string, string[]]>([
    ["Solar-powered water purifier for rural clinics", ["solar", "powered", "water", "purifier", "rural", "clinics"]],
    ["A low-cost COX-2 inhibitor (celecoxib analogue) for arthritis", ["cost", "inhibitor", "celecoxib", "analogue", "arthritis"]],
    ["Graphene supercapacitor: 3x energy density, 10,000 cycles", ["graphene", "supercapacitor", "energy", "density", "cycles"]],
    ["  Lithium–ion battery recycling via hydrometallurgy  ", ["lithium", "battery", "recycling", "hydrometallurgy"]],
    ["UAV drone delivery 2024 version2 plan", ["drone", "delivery", "2024", "version2", "plan"]],
    ["the and for with", ["with"]],
    ["", []],
  ])("%p", (input, expected) => {
    expect(significantWords(input)).toEqual(expected);
  });
});

describe("the bench seeds its fakes with stress-mix's seedFromId", () => {
  // The values the bench's own hashString gave; seedFromId is the same FNV-1a hash.
  it.each<[string, number]>([
    ["r1c1", 3657815940],
    ["x1", 274927234],
    ["beam-steel-01", 2438542880],
    ["", 2166136261],
    ["Candidate A: celecoxib sulfone analogue", 1896363807],
    ["CC(=O)Oc1ccccc1C(=O)O", 1425559358],
  ])("seedFromId(%p) is %p, as the bench's hash was", (id, expected) => {
    expect(seedFromId(id)).toBe(expected);
  });

  it("is what __bench__/fixtures.ts imports; its own hashString copy is gone", () => {
    const source = readFileSync(join(__dirname, "..", "__bench__", "fixtures.ts"), "utf8");
    expect(source).not.toMatch(/const hashString\b/);
    expect(source).toMatch(/import \{[^}]*\bseedFromId\b[^}]*\} from "\.\.\/labs\/stress-mix\.js";/);
  });
});

describe("makeRandom (stress-mix, quant-sim seeded, the bench)", () => {
  // Pinned to stress-mix's makeRandom and quant-sim's seeded, which gave identical sequences.
  it.each<[number, number[]]>([
    [20240601, [0.35344086796976626, 0.02818377036601305, 0.6889668190851808, 0.20964636001735926, 0.43234548973850906]],
    [1, [0.6270739405881613, 0.002735721180215478, 0.5274470399599522, 0.9810509674716741, 0.9683778982143849]],
    [42, [0.6011037519201636, 0.44829055899754167, 0.8524657934904099, 0.6697340414393693, 0.17481389874592423]],
    [0, [0.26642920868471265, 0.0003297457005828619, 0.2232720274478197, 0.1462021479383111, 0.46732782293111086]],
  ])("seed %p gives the same first five draws", (seed, expected) => {
    const random = makeRandom(seed);
    expect(Array.from({ length: 5 }, () => random())).toEqual(expected);
  });

  it("is the function stress-mix still exports", () => {
    expect(stressMixMakeRandom).toBe(makeRandom);
  });

  it("is what quant-sim.ts uses; its local seeded copy is gone", () => {
    const source = readFileSync(join(__dirname, "..", "quant-sim.ts"), "utf8");
    expect(source).not.toMatch(/const seeded\b/);
    expect(source).toMatch(/import \{[^}]*\bmakeRandom\b[^}]*\} from "\.\/labs\/util\.js";/);
  });
});

describe("seedFromId (stress-mix)", () => {
  it.each<[string, number]>([
    ["drug:celecoxib", 2417394141],
    ["beam-01", 672017130],
    ["r2c3", 158819155],
  ])("seedFromId(%p) is %p", (id, expected) => {
    expect(seedFromId(id)).toBe(expected);
  });

  it("is the function stress-mix still exports", () => {
    expect(stressMixSeedFromId).toBe(seedFromId);
  });
});

describe("clampRounded (analysis-agents clampInt, ipc clampNumber)", () => {
  // analysis-agents.ts clampInt(value, low, high) is clampRounded(value, low, high, 0).
  it.each<[unknown, number]>([
    [-12, -12],
    [3, 3],
    [4.5, 5],
    [-4.5, -4], // Math.round rounds halves up
    [7, 5],
    ["2", 2],
    ["-30", -30],
    ["abc", 0],
    ["", 0],
    [null, 0],
    [undefined, 0],
    [-31, -30],
    [5.6, 5],
  ])("as clampInt: %p in [-30, 5] is %p", (value, expected) => {
    expect(clampRounded(value, -30, 5, 0)).toBe(expected);
  });

  // ipc.ts clampNumber(value, min, max, fallback) is clampRounded itself.
  it.each<[unknown, number]>([
    [45, 45],
    [45.5, 46],
    [1, 5],
    [500, 240],
    ["120", 120],
    ["abc", 60],
    ["", 5], // Number("") is 0, which is finite, so it clamps to the minimum
    [null, 5],
    [undefined, 60],
    [89.4, 89],
  ])("as clampNumber: %p in [5, 240], fallback 60, is %p", (value, expected) => {
    expect(clampRounded(value, 5, 240, 60)).toBe(expected);
  });

  it("is what clampInt and clampNumber call", () => {
    const agents = readFileSync(join(__dirname, "..", "analysis-agents.ts"), "utf8");
    const ipc = readFileSync(join(__dirname, "..", "ipc.ts"), "utf8");
    expect(agents).toMatch(/const clampInt = \(value: unknown, low: number, high: number\) =>\s*clampRounded\(value, low, high, 0\);/);
    expect(ipc).toMatch(/const clampNumber = \(value: unknown, min: number, max: number, fallback: number\) =>\s*clampRounded\(value, min, max, fallback\);/);
  });

  // Why ipc.ts clampBlueprintNumber was NOT merged: a verbatim copy agrees with
  // clampRounded on finite numbers, but not on every value a model reply can carry.
  describe("ipc.ts clampBlueprintNumber stays local", () => {
    const clampBlueprintNumber = (value: number, min: number, max: number) =>
      Math.max(min, Math.min(max, Math.round(value)));

    it.each<number>([120, 119.5, 5, 1200, 20, 800, 0, -3])("agrees on the finite number %p", (value) => {
      expect(clampBlueprintNumber(value, 20, 800)).toBe(clampRounded(value, 20, 800, 100));
    });

    it("differs on a non-numeric dimension: NaN where clampRounded gives its fallback", () => {
      expect(clampBlueprintNumber("120mm" as unknown as number, 20, 800)).toBeNaN();
      expect(clampRounded("120mm", 20, 800, 100)).toBe(100);
    });

    it("differs on Infinity: the bound where clampRounded gives its fallback", () => {
      expect(clampBlueprintNumber(Infinity, 20, 800)).toBe(800);
      expect(clampRounded(Infinity, 20, 800, 100)).toBe(100);
    });
  });
});
