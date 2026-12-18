import { spawnSync } from "node:child_process";

/**
 * Runs tools/lab-runner/math_check.py's parser on formulas, for
 * untrusted-input.test.ts.
 */

export type MathResult = {
  ok: boolean;
  value?: string;
  error?: string;
  pid: number;
};

/** The part of spawnSync these helpers use; a test can pass a counting fake. */
export type SpawnLike = (
  command: string,
  args: string[],
  options: { input?: string; timeout: number }
) => { status: number | null; stdout: Buffer | string; stderr?: Buffer | string; error?: NodeJS.ErrnoException };

export type MathChecks = {
  /** The interpreter that has SymPy and SciPy. */
  python: string;
  /** The parse result for one of the expressions given up front. */
  result: (expression: string) => MathResult;
};

const candidates = (): string[] =>
  [process.env.FORGE_PYTHON, "python3", "python"].filter((value): value is string => Boolean(value));

/** The exit code the batch uses for "SymPy or SciPy cannot be imported here". */
const NO_SYMPY = 3;

/**
 * One Python parses every expression. Starting Python and importing SymPy,
 * SciPy and math_check takes about 0.6 s, and a parse well under a millisecond,
 * so a process per expression spent nearly all of the suite's time on imports.
 *
 * Each expression is parsed exactly as the per-expression script did: the same
 * call, str() of the value or of the error, in a try of its own.
 */
const batchScript = (labRunner: string): string =>
  [
    "import json, os, sys",
    "try:",
    "    import sympy, scipy",
    "except Exception:",
    `    sys.exit(${NO_SYMPY})`,
    `sys.path.insert(0, ${JSON.stringify(labRunner)})`,
    "import math_check",
    "results = []",
    "for expression in json.loads(sys.stdin.read()):",
    "    try:",
    "        value = math_check._parse_math(expression)",
    "        results.append({'ok': True, 'value': str(value), 'pid': os.getpid()})",
    "    except Exception as error:",
    "        results.append({'ok': False, 'error': str(error), 'pid': os.getpid()})",
    "print(json.dumps(results))",
  ].join("\n");

/**
 * Parses every expression with math_check._parse_math, or returns null when no
 * Python with SymPy and SciPy is available (the live tests then skip).
 *
 * Only "SymPy or SciPy missing" and "no such interpreter" move on to the next
 * candidate. Any other failure throws, so a broken parser fails the suite
 * instead of quietly skipping it.
 */
export const runMathChecks = (
  labRunner: string,
  expressions: string[],
  spawn: SpawnLike = spawnSync
): MathChecks | null => {
  const unique = [...new Set(expressions)];
  for (const python of candidates()) {
    const run = spawn(python, ["-c", batchScript(labRunner)], { input: JSON.stringify(unique), timeout: 120000 });
    if (run.status === NO_SYMPY) continue;
    if (run.status === null && run.error?.code === "ENOENT") continue;
    if (run.status !== 0) {
      throw new Error(`${python} could not run math_check (status ${run.status}): ${String(run.stderr ?? "").trim()}`);
    }
    const parsed = JSON.parse(run.stdout.toString().trim().split("\n").pop() ?? "[]") as MathResult[];
    if (!Array.isArray(parsed) || parsed.length !== unique.length) {
      throw new Error(`${python} returned ${Array.isArray(parsed) ? parsed.length : "no"} results for ${unique.length} expressions`);
    }
    const results = new Map(unique.map((expression, index) => [expression, parsed[index]!]));
    return {
      python,
      result: (expression) => {
        const found = results.get(expression);
        if (!found) throw new Error(`Not among the expressions parsed up front: ${JSON.stringify(expression)}`);
        return found;
      },
    };
  }
  return null;
};
