import { resolve } from "node:path";
import ts from "typescript";

/*
 * The stored hardening types, the ones the engine emits, and the ones the
 * renderer declares -- all three, against each other.
 *
 * The renderer half of Milestone 10 landed before the engine did, and the
 * mismatch that followed (`hardening` declared in global.d.ts, absent from
 * db.ts) was caught by renderer-contract.test.ts only because that guard
 * already existed for the explorer entry. Nothing compared the five
 * ForgeHardening* shapes themselves.
 *
 * This reads the real global.d.ts rather than a copied field list, so a field
 * renamed on one side cannot pass by agreeing with a list I typed.
 *
 * tsc alone does not cover this: analysis-agents.ts assigns the runtime report
 * into the stored one, which catches a renamed REQUIRED field, and nothing
 * else. A dropped optional (`intervalsOverlap?`, say) still compiles and
 * silently stops persisting a decision the engine made.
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
const HARDEN_TS = resolve(__dirname, "../labs/harden.ts");
const GLOBAL_D_TS = resolve(__dirname, "../../../desktop-renderer/src/global.d.ts");

const program = ts.createProgram([DB_TS, HARDEN_TS, GLOBAL_D_TS], COMPILER_OPTIONS);
const checker = program.getTypeChecker();

/** A type by name, whether it is declared as an alias or an interface. */
const declaredType = (filePath: string, name: string): ts.Type => {
  const source = program.getSourceFile(filePath);
  if (!source) throw new Error(`could not load ${filePath}`);
  let found: ts.Type | undefined;
  const visit = (node: ts.Node): void => {
    if (
      (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) &&
      node.name.text === name
    ) {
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

/**
 * The three names for one shape.
 *
 * `StressMix` appears in the middle column because the attempt and the kept
 * change reuse the corner and the sample rather than copying them -- the same
 * reuse the renderer's types make.
 */
const FAMILIES: [stored: string, runtime: string, renderer: string][] = [
  ["StoredHardeningNoLever", "HardeningNoLever", "ForgeHardeningNoLever"],
  ["StoredHardeningAttempt", "HardeningAttempt", "ForgeHardeningAttempt"],
  ["StoredHardeningKept", "HardeningKept", "ForgeHardeningKept"],
  ["StoredHardeningSubsystem", "HardeningSubsystem", "ForgeHardeningSubsystem"],
  ["StoredHardeningReport", "HardeningReport", "ForgeHardeningReport"],
];

/** Names in all three families are the same modulo their prefix. */
const normalise = (printed: string): string =>
  printed.replace(/\b(?:Stored|Forge)(Hardening|StressMix)/g, "$1");

describe("the hardening types agree across the three places they are declared", () => {
  it.each(FAMILIES)("%s, %s and %s name the same fields", (storedName, runtimeName, rendererName) => {
    const stored = membersOf(declaredType(DB_TS, storedName));
    const runtime = membersOf(declaredType(HARDEN_TS, runtimeName));
    const renderer = membersOf(declaredType(GLOBAL_D_TS, rendererName));

    // Names and optionality, so a dropped optional is caught.
    expect(Object.keys(stored).sort()).toEqual(Object.keys(runtime).sort());
    expect(Object.keys(renderer).sort()).toEqual(Object.keys(runtime).sort());

    // And the declared types themselves.
    for (const key of Object.keys(runtime)) {
      expect(`${storedName}.${key}: ${normalise(stored[key]!)}`).toBe(
        `${storedName}.${key}: ${normalise(runtime[key]!)}`
      );
      expect(`${rendererName}.${key}: ${normalise(renderer[key]!)}`).toBe(
        `${rendererName}.${key}: ${normalise(runtime[key]!)}`
      );
    }
  });

  it("agrees on the stop reasons, which the app turns into sentences", () => {
    /*
     * hardeningFormat.ts switches on this union with no default branch, so a
     * reason added on one side only would either not compile there or fall
     * through to undefined in the app.
     */
    const stored = membersOf(declaredType(DB_TS, "StoredHardeningReport"));
    const runtime = membersOf(declaredType(HARDEN_TS, "HardeningReport"));
    const renderer = membersOf(declaredType(GLOBAL_D_TS, "ForgeHardeningReport"));

    const reasons = (printed: string): string[] =>
      printed
        .split("|")
        .map((part) => part.trim().replace(/^"|"$/g, ""))
        .sort();

    expect(reasons(stored.stoppedBecause!)).toEqual(
      ["budget", "cancelled", "complete", "no-lever", "nothing-to-harden"].sort()
    );
    expect(reasons(runtime.stoppedBecause!)).toEqual(reasons(stored.stoppedBecause!));
    expect(reasons(renderer.stoppedBecause!)).toEqual(reasons(stored.stoppedBecause!));
  });

  it("carries hardening next to stressMix on both entries the app reads", () => {
    /*
     * Removing it from the explorer entry is caught by tsc, because
     * analysis-agents.ts assigns to it. Removing it from
     * SecondarySurvivalEntry is caught by neither tsc nor the suite, because
     * the spread `...(x ? { hardening: x } : {})` evades excess-property
     * checking -- the same hole the stress-mix contract test was written for.
     */
    for (const typeName of ["SecondarySurvivalEntry"]) {
      const members = membersOf(declaredType(DB_TS, typeName));
      expect(members["stressMix?"]).toBe("StoredStressMixReport");
      expect(members["hardening?"]).toBe("StoredHardeningReport");
    }

    const explorer = membersOf(declaredType(GLOBAL_D_TS, "ForgeExplorerReport"));
    expect(explorer["hardening?"]).toBe("ForgeHardeningReport");
    const secondary = membersOf(declaredType(GLOBAL_D_TS, "ForgeSecondarySurvival"));
    expect(secondary["hardening?"]).toBe("ForgeHardeningReport");
  });
});
