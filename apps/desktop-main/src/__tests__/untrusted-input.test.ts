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
 * The first is exercised for real against a Python with SymPy and SciPy,
 * which these tests now require, and by reading the source as well, so the
 * guard cannot be removed unnoticed.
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
  // These ran only when a Python with SymPy and SciPy was found, and were
  // skipped (not failed) otherwise. They now always run, and the first test
  // says what is missing, so the guard is never checked by reading alone.
  it("finds a Python with SymPy and SciPy to run them against", () => {
    expect(python).not.toBeNull();
  });


  it("does not run a call disguised as a formula", () => {
    // Harmless by construction: the payload only asks for the process id, which
    // is enough to tell "evaluated by Python" from "read as algebra".
    const result = parse(python!, "__import__(chr(111)+chr(115)).getpid()");
    expect(result.ok).toBe(false);
    expect(String(result.value ?? "")).not.toContain(String(result.pid));
  });

  it("reads the names of Python built-ins as ordinary symbols", () => {
    for (const text of ["open(x)", "eval(x)", "exec(x)", "print(x)", "chr(111)"]) {
      const result = parse(python!, text);
      // Either refused or turned into a product of letters; never a call.
      if (result.ok) expect(result.value).toMatch(/^[\d\sa-z*]+$/);
    }
  });

  it("refuses attribute access and reserved names", () => {
    for (const text of ["x.real", "(1).real", "_x + 1", "x__class__"]) {
      expect(parse(python!, text).ok).toBe(false);
    }
  });

  it("still does the mathematics it is for", () => {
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
    expect(text).toMatch(/global_dict=scope/);
    // And there is exactly one way into the parser.
    expect(text.match(/parse_expr\(/g)).toHaveLength(1);
  });

  it("does not run the escape through a function's own attributes (physics)", () => {
    // The physics evaluator once called eval() with empty built-ins, which a
    // function's __builtins__ attribute walks straight back out of.
    const script = [
      "import json, os, sys",
      `sys.path.insert(0, ${JSON.stringify(labRunner)})`,
      "import physics_check",
      "attack = {'formula': '().__class__(sqrt.__builtins__.values()).__getitem__(6)(cos.__name__.__getitem__(1)+cos.__name__.__getitem__(2)).getpid()',",
      "  'substitutions': {'__class__': '1', '__builtins__': '1', 'values': '1', '__getitem__': '1', '__name__': '1', 'getpid': '1'}}",
      "plain = physics_check.check({'formula': 'sqrt.__builtins__'})",
      "real = physics_check.check({'formula': 'm*g*h', 'substitutions': {'m': '2*kg', 'g': '9.81*m/s**2', 'h': '10*m'}})",
      "print(json.dumps({'attack': physics_check.check(attack), 'plain': plain, 'real': real.get('si_magnitude'), 'pid': os.getpid()}))",
    ].join("\n");
    const run = spawnSync(python!, ["-c", script], { timeout: 60000 });
    const out = JSON.parse(run.stdout.toString().trim().split("\n").pop() ?? "{}");
    expect(out.attack.error).toBeDefined();
    expect(JSON.stringify(out.attack)).not.toContain(String(out.pid));
    expect(out.plain.error).toBeDefined();
    // And it still computes: 2 kg lifted 10 m is 196.2 J.
    expect(out.real).toBeCloseTo(196.2, 3);
  });

  it("refuses a dot after a name that ends in a digit", () => {
    for (const text of ["atan2.diff", "factorial2.expand", "x1.diff"]) {
      expect(parse(python!, text).ok).toBe(false);
    }
  });

  it("keeps a symbol with a digit in it whole", () => {
    // Read as a product, "v0" is v times zero and silently vanishes.
    expect(parse(python!, "x1 + v0*t2").value).toBe("t2*v0 + x1");
  });

  it("computes physics formulas without eval", () => {
    const text = read("tools", "lab-runner", "physics_check.py");
    expect(text).not.toMatch(/\beval\(rebuilt/);
    expect(text).toMatch(/ast\.parse\(/);
    expect(text).toMatch(/unsupported syntax in formula/);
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
