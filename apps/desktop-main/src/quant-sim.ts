// Numerical tests: a real, repeatable calculation of whether an idea can meet
// its own targets once real-world uncertainty is taken into account.
//
// The AI designs the model (which quantities matter, their realistic ranges,
// the formulas linking them, and the targets). This file then actually runs it:
// thousands of trials, each drawing every uncertain quantity from its range,
// and reports how often each target is met and which quantity is to blame when
// it is not. The numbers come from arithmetic, not from the AI's opinion.
//
// Formulas are evaluated by the small parser below. Nothing the AI writes is
// ever executed as code.

export type SimInput = {
  name: string;
  label: string;
  unit?: string;
  low: number;
  likely: number;
  high: number;
  /** Where the range comes from: a datasheet, a source found online, or an estimate. */
  basis?: string;
};

export type SimOutput = { name: string; label: string; unit?: string; formula: string };

export type SimRequirement = {
  label: string;
  output: string;
  op: ">=" | "<=";
  target: number;
  basis?: string;
};

export type SimModel = {
  title: string;
  inputs: SimInput[];
  outputs: SimOutput[];
  requirements: SimRequirement[];
};

export type SimRequirementResult = {
  label: string;
  output: string;
  op: ">=" | "<=";
  target: number;
  unit?: string;
  /** Share of trials that met the target, 0 to 100. */
  passRate: number;
  p5: number;
  median: number;
  p95: number;
  /** The uncertain quantity whose variation matters most for this target. */
  mainDriver?: { label: string; influence: number };
  /**
   * The most influential quantities in order, strongest first, so a near-tie is
   * visible instead of looking like one decisive cause. Reporting only the
   * winner made two inputs at 0.71 and 0.70 indistinguishable from one at 0.71
   * and the rest at nothing.
   *
   * These are absolute Pearson correlations against the output across all
   * trials. At the usual trial count the estimate itself is tight, so a gap
   * here is real; what varies between runs is the variable set, because the
   * model is written fresh by the language model each time.
   */
  drivers?: { label: string; influence: number }[];
};

export type SimResult = {
  title: string;
  trials: number;
  /** Share of trials in which every target was met at once, 0 to 100. */
  allPassRate: number;
  requirements: SimRequirementResult[];
  inputs: SimInput[];
  outputs: SimOutput[];
};

// ------------------------------------------------------------ formula parser

type Node =
  | { kind: "num"; value: number }
  | { kind: "var"; name: string }
  | { kind: "neg"; arg: Node }
  | { kind: "bin"; op: "+" | "-" | "*" | "/" | "^"; left: Node; right: Node }
  | { kind: "call"; fn: string; args: Node[] };

const FUNCTIONS: Record<string, { arity: [number, number]; run: (...args: number[]) => number }> = {
  min: { arity: [1, 8], run: Math.min },
  max: { arity: [1, 8], run: Math.max },
  sqrt: { arity: [1, 1], run: Math.sqrt },
  abs: { arity: [1, 1], run: Math.abs },
  exp: { arity: [1, 1], run: Math.exp },
  ln: { arity: [1, 1], run: Math.log },
  log10: { arity: [1, 1], run: Math.log10 },
  pow: { arity: [2, 2], run: Math.pow },
  sin: { arity: [1, 1], run: Math.sin },
  cos: { arity: [1, 1], run: Math.cos },
  tan: { arity: [1, 1], run: Math.tan },
  round: { arity: [1, 1], run: Math.round },
  floor: { arity: [1, 1], run: Math.floor },
  ceil: { arity: [1, 1], run: Math.ceil },
  clamp: { arity: [3, 3], run: (value, low, high) => Math.min(Math.max(value, low), high) },
};
const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E };

export const parseFormula = (source: string): Node => {
  if (typeof source !== "string" || source.length === 0 || source.length > 400) {
    throw new Error("A formula is missing or too long.");
  }
  const tokens = source.match(/\s*(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+|[A-Za-z_][A-Za-z0-9_]*|\*\*|[-+*/^(),])/gy);
  const joined = (tokens ?? []).join("");
  if (!tokens || joined.replace(/\s+/g, "") !== source.replace(/\s+/g, "")) {
    throw new Error(`The formula "${source.slice(0, 60)}" contains something that is not arithmetic.`);
  }
  const list = tokens.map((token) => token.trim()).map((token) => (token === "**" ? "^" : token));
  let position = 0;
  const peek = () => list[position];
  const take = () => list[position++];

  const primary = (): Node => {
    const token = take();
    if (token === undefined) throw new Error("A formula ends unexpectedly.");
    if (token === "(") {
      const inner = sum();
      if (take() !== ")") throw new Error("A formula has an unclosed bracket.");
      return inner;
    }
    if (token === "-") return { kind: "neg", arg: power() };
    if (token === "+") return power();
    if (/^[\d.]/.test(token)) return { kind: "num", value: Number(token) };
    if (/^[A-Za-z_]/.test(token)) {
      if (peek() === "(") {
        take();
        const fn = token.toLowerCase();
        const spec = FUNCTIONS[fn];
        if (!spec) throw new Error(`"${token}" is not a function this calculator knows.`);
        const args: Node[] = [];
        if (peek() !== ")") {
          args.push(sum());
          while (peek() === ",") {
            take();
            args.push(sum());
          }
        }
        if (take() !== ")") throw new Error("A formula has an unclosed bracket.");
        if (args.length < spec.arity[0] || args.length > spec.arity[1]) {
          throw new Error(`"${token}" was given the wrong number of values.`);
        }
        return { kind: "call", fn, args };
      }
      return { kind: "var", name: token };
    }
    throw new Error(`Unexpected "${token}" in a formula.`);
  };
  const power = (): Node => {
    const base = primary();
    if (peek() === "^") {
      take();
      return { kind: "bin", op: "^", left: base, right: power() };
    }
    return base;
  };
  const product = (): Node => {
    let left = power();
    while (peek() === "*" || peek() === "/") {
      const op = take() as "*" | "/";
      left = { kind: "bin", op, left, right: power() };
    }
    return left;
  };
  const sum = (): Node => {
    let left = product();
    while (peek() === "+" || peek() === "-") {
      const op = take() as "+" | "-";
      left = { kind: "bin", op, left, right: product() };
    }
    return left;
  };
  const tree = sum();
  if (position !== list.length) throw new Error(`Unexpected "${peek()}" in a formula.`);
  return tree;
};

const variablesOf = (node: Node, into: Set<string> = new Set()): Set<string> => {
  if (node.kind === "var") into.add(node.name);
  else if (node.kind === "neg") variablesOf(node.arg, into);
  else if (node.kind === "bin") {
    variablesOf(node.left, into);
    variablesOf(node.right, into);
  } else if (node.kind === "call") node.args.forEach((arg) => variablesOf(arg, into));
  return into;
};

const evaluate = (node: Node, scope: Record<string, number>): number => {
  switch (node.kind) {
    case "num":
      return node.value;
    case "var":
      return node.name in scope ? scope[node.name] : CONSTANTS[node.name.toLowerCase()];
    case "neg":
      return -evaluate(node.arg, scope);
    case "call":
      return FUNCTIONS[node.fn].run(...node.args.map((arg) => evaluate(arg, scope)));
    case "bin": {
      const left = evaluate(node.left, scope);
      const right = evaluate(node.right, scope);
      if (node.op === "+") return left + right;
      if (node.op === "-") return left - right;
      if (node.op === "*") return left * right;
      if (node.op === "/") return left / right;
      return Math.pow(left, right);
    }
  }
};

// ------------------------------------------------------------- model checks

const NAME = /^[A-Za-z_][A-Za-z0-9_]{0,39}$/;
const text = (value: unknown, limit: number) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, limit);
const num = (value: unknown) => (typeof value === "number" ? value : Number(String(value ?? "").replace(/,/g, "")));

/** Cleans up a model written by the AI and throws a plain-English Error if it cannot be run. */
export const normaliseModel = (raw: unknown): SimModel => {
  const source = (raw ?? {}) as Record<string, unknown>;
  const list = (value: unknown) => (Array.isArray(value) ? (value as Record<string, unknown>[]) : []);
  const taken = new Set<string>(Object.keys(CONSTANTS).concat(Object.keys(FUNCTIONS)));

  const inputs: SimInput[] = [];
  for (const item of list(source.inputs).slice(0, 14)) {
    const name = text(item.name, 40);
    const values = [num(item.low), num(item.likely), num(item.high)];
    if (!NAME.test(name) || taken.has(name.toLowerCase()) || values.some((value) => !Number.isFinite(value))) continue;
    const [low, , high] = [...values].sort((a, b) => a - b);
    const likely = Math.min(Math.max(values[1], low), high);
    taken.add(name.toLowerCase());
    inputs.push({ name, label: text(item.label, 90) || name, unit: text(item.unit, 20) || undefined, low, likely, high, basis: text(item.basis, 200) || undefined });
  }

  const outputs: SimOutput[] = [];
  const known = new Set(inputs.map((input) => input.name));
  for (const item of list(source.outputs).slice(0, 10)) {
    const name = text(item.name, 40);
    const formula = text(item.formula, 400);
    if (!NAME.test(name) || taken.has(name.toLowerCase())) continue;
    const tree = parseFormula(formula);
    for (const variable of variablesOf(tree)) {
      if (!known.has(variable) && !(variable.toLowerCase() in CONSTANTS)) {
        throw new Error(`The formula for "${name}" uses "${variable}", which the model never defines.`);
      }
    }
    taken.add(name.toLowerCase());
    known.add(name);
    outputs.push({ name, label: text(item.label, 90) || name, unit: text(item.unit, 20) || undefined, formula });
  }

  const requirements: SimRequirement[] = [];
  for (const item of list(source.requirements).slice(0, 8)) {
    const output = text(item.output, 40);
    const op = text(item.op, 2) === "<=" || text(item.op, 2) === "<" ? "<=" : ">=";
    const target = num(item.target);
    if (!known.has(output) || !Number.isFinite(target)) continue;
    requirements.push({ label: text(item.label, 120) || output, output, op, target, basis: text(item.basis, 200) || undefined });
  }

  if (inputs.length === 0 || outputs.length === 0 || requirements.length === 0) {
    throw new Error("The model needs at least one uncertain quantity, one formula and one target.");
  }
  return { title: text(source.title, 120) || "Numerical test", inputs, outputs, requirements };
};

// ---------------------------------------------------------------- the trials

// A small seeded generator, so the same model always gives the same answer.
const seeded = (seed: number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
};

// Low / most likely / high as a triangular spread: simple, and honest about how little is usually known.
const triangular = (random: () => number, low: number, likely: number, high: number) => {
  if (high === low) return low;
  const u = random();
  const cut = (likely - low) / (high - low);
  return u < cut
    ? low + Math.sqrt(u * (high - low) * (likely - low))
    : high - Math.sqrt((1 - u) * (high - low) * (high - likely));
};

const percentile = (sorted: Float64Array, share: number) => sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))];

const correlation = (a: Float64Array, b: Float64Array) => {
  const n = a.length;
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i += 1) {
    sumA += a[i];
    sumB += b[i];
  }
  const meanA = sumA / n;
  const meanB = sumB / n;
  let top = 0;
  let squareA = 0;
  let squareB = 0;
  for (let i = 0; i < n; i += 1) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    top += da * db;
    squareA += da * da;
    squareB += db * db;
  }
  const bottom = Math.sqrt(squareA * squareB);
  return bottom === 0 ? 0 : top / bottom;
};

export const runSimulation = (model: SimModel, options?: { trials?: number; seed?: number }): SimResult => {
  const trials = Math.min(Math.max(options?.trials ?? 20_000, 100), 100_000);
  const random = seeded(options?.seed ?? 20_240_601);
  const trees = model.outputs.map((output) => parseFormula(output.formula));

  const inputColumns = model.inputs.map(() => new Float64Array(trials));
  const outputColumns = model.outputs.map(() => new Float64Array(trials));
  const passes = model.requirements.map(() => 0);
  let allPass = 0;

  const meets = (requirement: SimRequirement, value: number) =>
    Number.isFinite(value) && (requirement.op === ">=" ? value >= requirement.target : value <= requirement.target);

  for (let trial = 0; trial < trials; trial += 1) {
    const scope: Record<string, number> = {};
    model.inputs.forEach((input, index) => {
      const value = triangular(random, input.low, input.likely, input.high);
      scope[input.name] = value;
      inputColumns[index][trial] = value;
    });
    model.outputs.forEach((output, index) => {
      const value = evaluate(trees[index], scope);
      scope[output.name] = value;
      outputColumns[index][trial] = value;
    });
    let every = true;
    model.requirements.forEach((requirement, index) => {
      if (meets(requirement, scope[requirement.output])) passes[index] += 1;
      else every = false;
    });
    if (every) allPass += 1;
  }

  const requirements: SimRequirementResult[] = model.requirements.map((requirement, index) => {
    const outputIndex = model.outputs.findIndex((output) => output.name === requirement.output);
    const inputIndex = model.inputs.findIndex((input) => input.name === requirement.output);
    const column = outputIndex >= 0 ? outputColumns[outputIndex] : inputColumns[inputIndex];
    const finite = Float64Array.from(column).filter((value) => Number.isFinite(value)).sort();
    // Rank every input rather than keeping only the leader, so the report can
    // show a near-tie as a near-tie.
    const ranked = model.inputs
      .map((input, at) => ({
        label: input.label,
        influence: Math.round(Math.abs(correlation(inputColumns[at], column)) * 100) / 100,
      }))
      .filter((entry) => Number.isFinite(entry.influence) && entry.influence > 0.05)
      .sort((left, right) => right.influence - left.influence);
    const drivers = ranked.slice(0, 3);
    const mainDriver: SimRequirementResult["mainDriver"] = ranked[0];
    const round = (value: number) => (Number.isFinite(value) ? Number(value.toPrecision(4)) : NaN);
    return {
      label: requirement.label,
      output: requirement.output,
      op: requirement.op,
      target: requirement.target,
      drivers,
      unit: outputIndex >= 0 ? model.outputs[outputIndex].unit : model.inputs[inputIndex]?.unit,
      passRate: Math.round((passes[index] / trials) * 1000) / 10,
      p5: round(finite.length ? percentile(finite, 0.05) : NaN),
      median: round(finite.length ? percentile(finite, 0.5) : NaN),
      p95: round(finite.length ? percentile(finite, 0.95) : NaN),
      mainDriver,
    };
  });

  return {
    title: model.title,
    trials,
    allPassRate: Math.round((allPass / trials) * 1000) / 10,
    requirements,
    inputs: model.inputs,
    outputs: model.outputs,
  };
};
