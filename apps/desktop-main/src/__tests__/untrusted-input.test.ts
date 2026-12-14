import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Three places where text from outside reached something that executes or
 * authorises, found by a review on the day the source was published.
 *
 *  1. Formulas from the language model went to SymPy's parse_expr, which is a
 *     front end to eval(). "__import__(chr(111)+chr(115)).getpid()" was not
 *     parsed, it was run.
 *  2. The web adapter decided whether a request needed a session by looking at
 *     the raw URL, while the router matched the decoded one, so "/%61pi/ipc/x"
 *     reached every handler unauthenticated.
 *  3. The web adapter gave its session cookie to anything that asked.
 *
 * The first is exercised for real when a Python with SymPy is available, and
 * by reading the source otherwise, so the guard cannot be removed unnoticed on
 * a machine without the scientific stack.
 */
const root = resolve(__dirname, "..", "..", "..", "..");
const labRunner = resolve(root, "tools", "lab-runner");
const read = (...parts: string[]) => readFileSync(resolve(root, ...parts), "utf8");

const pythonWithSympy = (): string | null => {
  const candidates = [process.env.FORGE_PYTHON, "python3", "python"].filter(
    (value): value is string => Boolean(value)
  );
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ["-c", "import sympy, scipy"], { timeout: 30000 });
    if (probe.status === 0) return candidate;
  }
  return null;
};

const parse = (python: string, expression: string) => {
  const script = [
    "import json, os, sys",
    `sys.path.insert(0, ${JSON.stringify(labRunner)})`,
    "import math_check",
    "expression = sys.stdin.read()",
    "try:",
    "    value = math_check._parse_math(expression)",
    "    print(json.dumps({'ok': True, 'value': str(value), 'pid': os.getpid()}))",
    "except Exception as error:",
    "    print(json.dumps({'ok': False, 'error': str(error), 'pid': os.getpid()}))",
  ].join("\n");
  const run = spawnSync(python, ["-c", script], { input: expression, timeout: 60000 });
  return JSON.parse(run.stdout.toString().trim().split("\n").pop() ?? "{}") as {
    ok: boolean;
    value?: string;
    error?: string;
    pid: number;
  };
};

describe("formulas from the model are data, not code", () => {
  const python = pythonWithSympy();
  const live = python ? it : it.skip;

  live("does not run a call disguised as a formula", () => {
    // Harmless by construction: the payload only asks for the process id, which
    // is enough to tell "evaluated by Python" from "read as algebra".
    const result = parse(python!, "__import__(chr(111)+chr(115)).getpid()");
    expect(result.ok).toBe(false);
    expect(String(result.value ?? "")).not.toContain(String(result.pid));
  });

  live("reads the names of Python built-ins as ordinary symbols", () => {
    for (const text of ["open(x)", "eval(x)", "exec(x)", "print(x)", "chr(111)"]) {
      const result = parse(python!, text);
      // Either refused or turned into a product of letters; never a call.
      if (result.ok) expect(result.value).toMatch(/^[\d\sa-z*]+$/);
    }
  });

  live("refuses attribute access and reserved names", () => {
    for (const text of ["x.real", "(1).real", "_x + 1", "x__class__"]) {
      expect(parse(python!, text).ok).toBe(false);
    }
  });

  live("still does the mathematics it is for", () => {
    expect(parse(python!, "x^2 - 5x + 6").value).toBe("x**2 - 5*x + 6");
    expect(parse(python!, "sqrt(2)*pi").value).toBe("sqrt(2)*pi");
    expect(parse(python!, "5!").value).toBe("120");
    expect(parse(python!, "1/2 + 1/3").value).toBe("5/6");
    expect(parse(python!, ".5x").value).toBe("0.5*x");
  });

  it("keeps the guard in the source wherever the tests run", () => {
    const text = read("tools", "lab-runner", "math_check.py");
    // Evaluation gets no built-ins and an explicit scope.
    expect(text).toMatch(/scope\["__builtins__"\] = \{\}/);
    expect(text).toMatch(/parse_expr\(text, global_dict=scope/);
    // And there is exactly one way into the parser.
    expect(text.match(/parse_expr\(/g)).toHaveLength(1);
  });

  it("admits no whitespace into a circuit netlist word", () => {
    const text = read("tools", "lab-runner", "circuit_ngspice.py");
    expect(text).toMatch(/_NETLIST_TOKEN = re\.compile\(r"\^\[A-Za-z0-9_\.\+\\-\]\{1,40\}\$"\)/);
    expect(text).toMatch(/measure_nodes = \[_token\(node\)/);
  });
});

describe("the web adapter decides who is asking from what it matched", () => {
  const server = read("apps", "web", "src", "server.ts");

  it("classifies a request by its matched route, not its raw URL", () => {
    expect(server).toMatch(/const route = request\.routeOptions\?\.url \?\? ""/);
    // The old test was a prefix check on the undecoded string.
    expect(server).not.toMatch(/requestPath\.startsWith\("\/api\/"\)/);
    expect(server).toMatch(/encoded route path refused/);
  });

  it("does not give a session to a caller without the launch key or a cookie", () => {
    expect(server).toMatch(/if \(!launched && !hasValidSession\(request\)\)/);
    expect(server).toMatch(/crypto\.randomBytes\(24\)/);
  });

  it("keeps the launch key out of the log", () => {
    // Printed for the person at the terminal; never passed to the logger.
    expect(server).not.toMatch(/fastify\.log\.[a-z]+\([^)]*launchKey/);
  });
});
