import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import ts from "typescript";
import {
  ALL_FILES,
  COMPILER_OPTIONS,
  GLOBAL_DTS,
  createContractProgram,
  parsedSourceFileCount,
} from "./helpers/contract-program.js";
import { runMathChecks, type SpawnLike } from "./helpers/python-math.js";

/**
 * The setup behind the two slowest suites. Their time was not in production
 * code but in work the tests repeated (ENGINEERING_NOTES.md, "Slow test suites:
 * untrusted-input and renderer-contract"):
 *
 *  - untrusted-input.test.ts started a new Python for every formula it parsed,
 *    and each one imported SymPy and SciPy again (about 0.6 s apiece).
 *  - renderer-contract.test.ts built a new TypeScript program for each drift
 *    test, and each one parsed all 177 source files again, although only the
 *    overridden file differs.
 *
 * Work is counted (processes started, files parsed), not timed, so these tests
 * do not depend on the machine's speed.
 */

const LAB_RUNNER = resolve(__dirname, "..", "..", "..", "..", "tools", "lab-runner");

/** A Python that answers without running anything, counting how often it is started. */
const fakePython = (behaviour: "works" | "no-sympy" | "parser-broken" = "works") => {
  const calls: { command: string; input?: string }[] = [];
  const spawn: SpawnLike = (command, _args, options) => {
    calls.push({ command, input: options.input });
    if (behaviour === "parser-broken") {
      return options.input === undefined ? { status: 0, stdout: "" } : { status: 1, stdout: "" };
    }
    if (behaviour === "no-sympy") return { status: options.input === undefined ? 1 : 3, stdout: "" };
    if (options.input === undefined) return { status: 0, stdout: "" };
    const answer = (expression: string) => ({ ok: true, value: `parsed:${expression}`, pid: 42 });
    let batch: unknown;
    try {
      batch = JSON.parse(options.input);
    } catch {
      batch = undefined;
    }
    const out = Array.isArray(batch) ? batch.map((item) => answer(String(item))) : answer(options.input);
    return { status: 0, stdout: `${JSON.stringify(out)}\n` };
  };
  return { spawn, calls };
};

const EIGHT = ["x^2 - 5x + 6", "sqrt(2)*pi", "5!", "1/2 + 1/3", ".5x", "x1 + v0*t2", "open(x)", "x.real"];

describe("untrusted-input's formula checks (helpers/python-math.ts)", () => {
  it("starts one Python however many formulas it parses (1x and 8x)", () => {
    const one = fakePython();
    runMathChecks(LAB_RUNNER, EIGHT.slice(0, 1), one.spawn);
    const eight = fakePython();
    runMathChecks(LAB_RUNNER, EIGHT, eight.spawn);
    expect(one.calls).toHaveLength(1);
    expect(eight.calls).toHaveLength(one.calls.length);
  });

  it("gives each formula its own result", () => {
    const { spawn } = fakePython();
    const checks = runMathChecks(LAB_RUNNER, EIGHT, spawn)!;
    for (const expression of EIGHT) {
      expect(checks.result(expression)).toEqual({ ok: true, value: `parsed:${expression}`, pid: 42 });
    }
    expect(() => checks.result("not asked for")).toThrow(/Not among the expressions parsed up front/);
  });

  it("returns null, so the live tests skip, only when SymPy or SciPy is missing", () => {
    expect(runMathChecks(LAB_RUNNER, EIGHT, fakePython("no-sympy").spawn)).toBeNull();
  });

  it("falls through to the next interpreter when one is not installed", () => {
    const missing = "forge-no-such-python";
    const calls: string[] = [];
    const { spawn: works } = fakePython();
    // What spawnSync really returns for a command that does not exist.
    const spawn: SpawnLike = (command, args, options) => {
      calls.push(command);
      if (command === missing) {
        return { status: null, stdout: "", error: Object.assign(new Error(`spawnSync ${missing} ENOENT`), { code: "ENOENT" }) };
      }
      return works(command, args, options);
    };
    const saved = process.env.FORGE_PYTHON;
    process.env.FORGE_PYTHON = missing;
    try {
      const checks = runMathChecks(LAB_RUNNER, EIGHT, spawn);
      expect(checks?.python).toBe("python3");
      expect(calls).toEqual([missing, "python3"]);
    } finally {
      if (saved === undefined) delete process.env.FORGE_PYTHON;
      else process.env.FORGE_PYTHON = saved;
    }
  });

  it("moves on to the next interpreter when the first has no SymPy", () => {
    const withoutSympy = "forge-venv-without-sympy";
    const calls: string[] = [];
    const { spawn: works } = fakePython();
    const spawn: SpawnLike = (command, args, options) => {
      calls.push(command);
      // The batch exits with 3 when SymPy or SciPy cannot be imported.
      if (command === withoutSympy) return { status: 3, stdout: "" };
      return works(command, args, options);
    };
    const saved = process.env.FORGE_PYTHON;
    process.env.FORGE_PYTHON = withoutSympy;
    try {
      const checks = runMathChecks(LAB_RUNNER, EIGHT, spawn);
      expect(checks?.python).toBe("python3");
      expect(calls).toEqual([withoutSympy, "python3"]);
      expect(checks?.result(EIGHT[0]!)).toEqual({ ok: true, value: `parsed:${EIGHT[0]}`, pid: 42 });
    } finally {
      if (saved === undefined) delete process.env.FORGE_PYTHON;
      else process.env.FORGE_PYTHON = saved;
    }
  });

  it("fails loudly when Python returns a different number of results than formulas", () => {
    const { spawn: works } = fakePython();
    // One result short: without the count check, the last formula would get no
    // result and every later one would be read against the wrong formula.
    const short: SpawnLike = (command, args, options) => {
      const run = works(command, args, options);
      const results = JSON.parse(String(run.stdout)) as unknown[];
      return { status: 0, stdout: `${JSON.stringify(results.slice(0, -1))}\n` };
    };
    expect(() => runMathChecks(LAB_RUNNER, EIGHT, short)).toThrow(/returned 7 results for 8 expressions/);
  });

  it("returns null, so the live tests skip, for a real Python that has SymPy but not SciPy", () => {
    // A scipy package that cannot be imported, first on the path: the real
    // interpreter then has SymPy but no usable SciPy.
    const shadow = mkdtempSync(join(tmpdir(), "forge-no-scipy-"));
    try {
      mkdirSync(join(shadow, "scipy"));
      writeFileSync(join(shadow, "scipy", "__init__.py"), 'raise ImportError("scipy hidden for this test")\n');
      const withoutScipy: SpawnLike = (command, args, options) =>
        spawnSync(command, args, { ...options, env: { ...process.env, PYTHONPATH: shadow } });
      expect(runMathChecks(LAB_RUNNER, EIGHT, withoutScipy)).toBeNull();
    } finally {
      rmSync(shadow, { recursive: true, force: true });
    }
  });

  it("fails loudly, instead of skipping, when SymPy is there but the parser cannot run", () => {
    expect(() => runMathChecks(LAB_RUNNER, EIGHT, fakePython("parser-broken").spawn)).toThrow();
  });

  it("returns what a fresh Python per formula returned (the old way), apart from the process id", () => {
    // Verbatim the per-formula script untrusted-input.test.ts used to run.
    const oldParse = (python: string, expression: string) => {
      const script = [
        "import json, os, sys",
        `sys.path.insert(0, ${JSON.stringify(LAB_RUNNER)})`,
        "import math_check",
        "expression = sys.stdin.read()",
        "try:",
        "    value = math_check._parse_math(expression)",
        "    print(json.dumps({'ok': True, 'value': str(value), 'pid': os.getpid()}))",
        "except Exception as error:",
        "    print(json.dumps({'ok': False, 'error': str(error), 'pid': os.getpid()}))",
      ].join("\n");
      const run = spawnSync(python, ["-c", script], { input: expression, timeout: 60000 });
      return JSON.parse(run.stdout.toString().trim().split("\n").pop() ?? "{}");
    };
    const formulas = ["__import__(chr(111)+chr(115)).getpid()", "x1.diff", "x^2 - 5x + 6"];
    const checks = runMathChecks(LAB_RUNNER, formulas);
    if (!checks) {
      // No Python with SymPy here: then the old probe found none either.
      const probe = ["python3", "python"].some((p) => spawnSync(p, ["-c", "import sympy, scipy"]).status === 0);
      expect(probe).toBe(false);
      return;
    }
    for (const formula of formulas) {
      const { pid: _oldPid, ...old } = oldParse(checks.python, formula);
      const { pid: _newPid, ...now } = checks.result(formula);
      expect(now).toEqual(old);
    }
  });
});

describe("renderer-contract's programs (helpers/contract-program.ts)", () => {
  const driftedGlobal = readFileSync(GLOBAL_DTS, "utf8").replace(
    /interface ForgeVariationReport \{/,
    "interface ForgeVariationReport {\n  survivesAll: boolean;"
  );

  const propertiesOf = (program: ts.Program, interfaceName: string): string[] => {
    const checker = program.getTypeChecker();
    let found: string[] | null = null;
    const visit = (node: ts.Node): void => {
      if (ts.isInterfaceDeclaration(node) && node.name.text === interfaceName) {
        found = checker
          .getTypeAtLocation(node)
          .getProperties()
          .map((symbol) => `${symbol.name}${symbol.flags & ts.SymbolFlags.Optional ? "?" : ""}:${checker.typeToString(checker.getTypeOfSymbol(symbol))}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(program.getSourceFile(GLOBAL_DTS)!);
    if (!found) throw new Error(`${interfaceName} not found`);
    return found;
  };

  it("after the first program, parses only the overridden file for each further one (1x and 8x)", () => {
    createContractProgram();
    const beforeOne = parsedSourceFileCount();
    createContractProgram({ [GLOBAL_DTS]: driftedGlobal });
    const forOne = parsedSourceFileCount() - beforeOne;

    const beforeEight = parsedSourceFileCount();
    for (let i = 0; i < 8; i += 1) createContractProgram({ [GLOBAL_DTS]: driftedGlobal });
    const forEight = parsedSourceFileCount() - beforeEight;

    expect(forOne).toBe(1);
    expect(forEight).toBe(8 * forOne);
  });

  it("answers exactly as a program parsed from scratch does", () => {
    createContractProgram();
    const shared = createContractProgram().program;
    const fresh = ts.createProgram(ALL_FILES, COMPILER_OPTIONS);
    for (const name of ["ForgeVariationReport", "ForgeMarginReport", "ForgeExplorerReport", "ForgeRedesignReport"]) {
      expect(propertiesOf(shared, name)).toEqual(propertiesOf(fresh, name));
    }
  });

  it("sees an override in its own program and never in a later one", () => {
    const drifted = createContractProgram({ [GLOBAL_DTS]: driftedGlobal }).program;
    expect(propertiesOf(drifted, "ForgeVariationReport")).toContain("survivesAll:boolean");
    const clean = createContractProgram().program;
    expect(propertiesOf(clean, "ForgeVariationReport").some((p) => p.startsWith("survivesAll"))).toBe(false);
  });
});
