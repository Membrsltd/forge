import { resolve } from "node:path";
import ts from "typescript";

/*
 * The stored stress-mix types against the ones the module actually emits.
 *
 * renderer-contract.test.ts guards the variation, redesign and redesign-path
 * type families by comparing the renderer's declarations with the main
 * process's. The stress-mix family is not in it, because this branch's
 * global.d.ts carries no ForgeStressMixReport to compare against -- so nothing
 * checked these types at all.
 *
 * tsc catches a renamed field, because analysis-agents.ts assigns the runtime
 * report straight into the stored one. It does not catch a dropped OPTIONAL
 * field: removing `notRun?` from the stored sample still compiles, still
 * passes every other test, and silently stops persisting a count the module
 * measures. That is the drift this pins.
 */

const COMPILER_OPTIONS: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  strict: true,
  skipLibCheck: true,
  noEmit: true,
};

const DB_TS = resolve(__dirname, "../db.ts");
const STRESS_MIX_TS = resolve(__dirname, "../labs/stress-mix.ts");

const program = ts.createProgram([DB_TS, STRESS_MIX_TS], COMPILER_OPTIONS);
const checker = program.getTypeChecker();

const declaredType = (filePath: string, name: string): ts.Type => {
  const source = program.getSourceFile(filePath);
  if (!source) throw new Error(`could not load ${filePath}`);
  let found: ts.Type | undefined;
  const visit = (node: ts.Node): void => {
    if (ts.isTypeAliasDeclaration(node) && node.name.text === name) {
      found = checker.getTypeAtLocation(node.name);
    }
    if (!found) ts.forEachChild(node, visit);
  };
  ts.forEachChild(source, visit);
  if (!found) throw new Error(`type ${name} not declared in ${filePath}`);
  return found;
};

/**
 * A printed type with its top-level union members in sorted order. TypeScript
 * prints a union's members in the order the checker first created them, which
 * depends on what else was resolved on the same program first, so the same
 * type can print as `"complete" | "budget"` or `"budget" | "complete"` (QA-001
 * in QA_FINDINGS.md). Only the order changes: every member is kept, and only
 * separators outside brackets, braces, parentheses and angle brackets split.
 */
const sortUnion = (printed: string): string => {
  const members: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < printed.length; i += 1) {
    const ch = printed[i];
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if ("([{<".includes(ch)) depth += 1;
    else if (")]}".includes(ch) || (ch === ">" && printed[i - 1] !== "=")) depth -= 1;
    else if (ch === "|" && depth === 0) {
      members.push(printed.slice(start, i).trim());
      start = i + 1;
    }
  }
  members.push(printed.slice(start).trim());
  return members.sort().join(" | ");
};

/** Every member, with its printed type (union order normalised) and whether it is optional. */
const membersOf = (type: ts.Type): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const symbol of checker.getPropertiesOfType(type)) {
    const declaration = symbol.declarations?.[0];
    const propertyType = declaration
      ? checker.getTypeOfSymbolAtLocation(symbol, declaration)
      : checker.getDeclaredTypeOfSymbol(symbol);
    const optional = (symbol.flags & ts.SymbolFlags.Optional) !== 0;
    out[`${symbol.name}${optional ? "?" : ""}`] = sortUnion(
      checker.typeToString(propertyType).replace(/\s*\|\s*undefined$/, "")
    );
  }
  return out;
};

/** The five types the renderer contract names, stored name to runtime name. */
const PAIRS: [stored: string, runtime: string][] = [
  ["StoredStressMixAxisRange", "StressMixAxisRange"],
  ["StoredStressMixCorner", "StressMixCorner"],
  ["StoredStressMixSample", "StressMixSample"],
  ["StoredStressMixSubsystem", "StressMixSubsystem"],
  ["StoredStressMixReport", "StressMixReport"],
];

describe("the stored stress-mix types match what the module emits", () => {
  it.each(PAIRS)("%s mirrors %s field for field", (storedName, runtimeName) => {
    const stored = membersOf(declaredType(DB_TS, storedName));
    const runtime = membersOf(declaredType(STRESS_MIX_TS, runtimeName));

    // Names and optionality, so a dropped `notRun?` is caught.
    expect(Object.keys(stored).sort()).toEqual(Object.keys(runtime).sort());

    // And the types themselves, allowing the sub-type names to differ by the
    // Stored prefix, which is the only difference the two families may have.
    for (const key of Object.keys(stored)) {
      expect(sortUnion(stored[key]!.replace(/StoredStressMix/g, "StressMix"))).toBe(runtime[key]);
    }
  });

  it("still names every field the renderer contract declares", () => {
    /*
     * The field list from lily/swarm-063217d70-1's global.d.ts, written down
     * because this branch has no ForgeStressMixReport to read it from. A field
     * added here without being added there, or renamed on one side only, is
     * the drift the absent renderer types cannot catch.
     */
    const expected: Record<string, Record<string, string>> = {
      StoredStressMixAxisRange: {
        axis: "string", label: "string", variable: "string", direction: '"up" | "down"',
        minFactor: "number", maxFactor: "number", worstFactor: "number", basis: "string",
      },
      StoredStressMixCorner: {
        factors: "Record<string, number>", verdict: "string", held: "boolean",
        "note?": "string", "error?": "string",
      },
      StoredStressMixSample: {
        seed: "number", trials: "number", held: "number", broke: "number", "notRun?": "number",
        share: "number", wilsonLow: "number", wilsonHigh: "number", label: "string",
      },
      StoredStressMixSubsystem: {
        subsystem: "string", label: "string", nominalVerdict: "string",
        axes: "StoredStressMixAxisRange[]", "corner?": "StoredStressMixCorner",
        "sample?": "StoredStressMixSample", labCalls: "number", "noLine?": "string", "error?": "string",
      },
      StoredStressMixReport: {
        candidateId: "string", candidateTitle: "string", attempted: "boolean",
        subsystems: "StoredStressMixSubsystem[]",
        stoppedBecause: '"complete" | "budget" | "cancelled" | "no-axes"',
        "notReached?": "string[]", "noAxes?": "{ domain: string; why: string; }", "error?": "string",
      },
    };

    for (const [name, fields] of Object.entries(expected)) {
      const actual = membersOf(declaredType(DB_TS, name));
      expect(Object.keys(actual).sort()).toEqual(Object.keys(fields).sort());
      /*
       * And the declared TYPES, so a field changed identically on both the
       * stored and the runtime side -- which drifts from the renderer contract
       * while the two stay consistent with each other -- is caught here.
       */
      for (const [field, type] of Object.entries(fields)) {
        expect(`${name}.${field}: ${actual[field]}`).toBe(`${name}.${field}: ${sortUnion(type)}`);
      }
    }
  });

  it("carries stressMix next to margin on both entries the renderer contract names", () => {
    /*
     * Removing it from the explorer entry is caught by tsc; removing it from
     * SecondarySurvivalEntry is caught by neither tsc nor the suite, because
     * the spread `...(x ? { stressMix: x } : {})` evades excess-property
     * checking. So it is checked structurally here.
     */
    for (const name of ["SecondarySurvivalEntry"]) {
      const members = membersOf(declaredType(DB_TS, name));
      expect(members["margin?"]).toBe("StoredMarginReport");
      expect(members["stressMix?"]).toBe("StoredStressMixReport");
    }
  });
});
