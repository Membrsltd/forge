import { resolve } from "node:path";
import ts from "typescript";

/*
 * QA-001 (see QA_FINDINGS.md). TypeScript prints a union's members in the order
 * the checker first created them, so the same declared type can print as
 *   "complete" | "budget" | "cancelled" | "no-axes"
 * on a fresh program, and as
 *   "budget" | "cancelled" | "complete" | "no-axes"
 * once SecondarySurvivalEntry has been resolved on that program. A contract
 * check that compares printed union text against a fixed string therefore
 * passes or fails depending on which test touched the shared program first;
 * stress-mix-contract.test.ts does exactly that, and fails under --randomize.
 *
 * These tests pin the stored stress-mix contract in a form that does not depend
 * on lookup order: union members are compared as a set. Each test builds its
 * own programs, so this file is order-independent itself.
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

const STORED_TYPES = [
  "StoredStressMixAxisRange",
  "StoredStressMixCorner",
  "StoredStressMixSample",
  "StoredStressMixSubsystem",
  "StoredStressMixReport",
];

/** A fresh program, with some types resolved first to set the checker's history. */
const openProgram = (resolveFirst: string[]) => {
  const program = ts.createProgram([DB_TS, STRESS_MIX_TS], COMPILER_OPTIONS);
  const checker = program.getTypeChecker();

  const declaredType = (name: string): ts.Type => {
    let found: ts.Type | undefined;
    const visit = (node: ts.Node): void => {
      if (ts.isTypeAliasDeclaration(node) && node.name.text === name) {
        found = checker.getTypeAtLocation(node.name);
      }
      if (!found) ts.forEachChild(node, visit);
    };
    ts.forEachChild(program.getSourceFile(DB_TS)!, visit);
    if (!found) throw new Error(`type ${name} not declared in db.ts`);
    return found;
  };

  /** Printed exactly as stress-mix-contract.test.ts prints it. */
  const printed = (type: ts.Type) =>
    checker.typeToString(type).replace(/\s*\|\s*undefined$/, "");

  /** Union members sorted, `undefined` (from optionality) dropped. */
  const normalised = (type: ts.Type) =>
    type.isUnion()
      ? type.types
          .filter((member) => (member.flags & ts.TypeFlags.Undefined) === 0)
          .map((member) => checker.typeToString(member))
          .sort()
          .join(" | ")
      : checker.typeToString(type);

  const fields = (name: string, show: (type: ts.Type) => string) => {
    const out: Record<string, string> = {};
    for (const symbol of checker.getPropertiesOfType(declaredType(name))) {
      const type = checker.getTypeOfSymbolAtLocation(symbol, symbol.declarations![0]);
      out[symbol.name] = show(type);
    }
    return out;
  };

  for (const name of resolveFirst) fields(name, printed);
  return { fields, printed, normalised };
};

describe("contract checks on union types do not depend on lookup order (QA-001)", () => {
  it("gives stoppedBecause the renderer contract's four members whichever type was looked up first", () => {
    const expected = '"budget" | "cancelled" | "complete" | "no-axes"';
    for (const resolveFirst of [[], ["SecondarySurvivalEntry"], ["StoredStressMixSubsystem"]]) {
      const { fields, normalised } = openProgram(resolveFirst);
      expect(fields("StoredStressMixReport", normalised).stoppedBecause).toBe(expected);
    }
  });

  it("reads every stored stress-mix field the same way on a fresh program and after SecondarySurvivalEntry", () => {
    const fresh = openProgram([]);
    const warmed = openProgram(["SecondarySurvivalEntry"]);
    for (const name of STORED_TYPES) {
      expect(warmed.fields(name, warmed.normalised)).toEqual(fresh.fields(name, fresh.normalised));
    }
  });
});
