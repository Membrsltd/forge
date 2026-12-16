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

/** Every member, with its printed type and whether it is optional. */
const membersOf = (type: ts.Type): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const symbol of checker.getPropertiesOfType(type)) {
    const declaration = symbol.declarations?.[0];
    const propertyType = declaration
      ? checker.getTypeOfSymbolAtLocation(symbol, declaration)
      : checker.getDeclaredTypeOfSymbol(symbol);
    const optional = (symbol.flags & ts.SymbolFlags.Optional) !== 0;
    out[`${symbol.name}${optional ? "?" : ""}`] = checker
      .typeToString(propertyType)
      .replace(/\s*\|\s*undefined$/, "");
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
      expect(stored[key]!.replace(/StoredStressMix/g, "StressMix")).toBe(runtime[key]);
    }
  });

  it("still names every field the renderer contract declares", () => {
    /*
     * The field list from lily/swarm-063217d70-1's global.d.ts, written down
     * because this branch has no ForgeStressMixReport to read it from. A field
     * added here without being added there, or renamed on one side only, is
     * the drift the absent renderer types cannot catch.
     */
    const expected: Record<string, string[]> = {
      StoredStressMixAxisRange: ["axis", "label", "variable", "direction", "minFactor", "maxFactor", "worstFactor", "basis"],
      StoredStressMixCorner: ["factors", "verdict", "held", "note?", "error?"],
      StoredStressMixSample: ["seed", "trials", "held", "broke", "notRun?", "share", "wilsonLow", "wilsonHigh", "label"],
      StoredStressMixSubsystem: ["subsystem", "label", "nominalVerdict", "axes", "corner?", "sample?", "labCalls", "noLine?", "error?"],
      StoredStressMixReport: ["candidateId", "candidateTitle", "attempted", "subsystems", "stoppedBecause", "notReached?", "noAxes?", "error?"],
    };

    for (const [name, fields] of Object.entries(expected)) {
      expect(Object.keys(membersOf(declaredType(DB_TS, name))).sort()).toEqual([...fields].sort());
    }
  });
});
