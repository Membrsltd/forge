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
  /**
   * True when the idea itself gave this number. False means the app picked the
   * threshold, which is worth distinguishing: across five runs of one unchanged
   * idea, every stated target came back identical and every assumed one moved
   * — the case temperature by a factor of three.
   */
  targetStated?: boolean;
  /** The words from the idea this target was taken from, when it was. */
  source?: string;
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
/** A number from model output, ignoring thousands separators. Unlike helpers.num, NaN is passed through. */
const numIgnoringCommas = (value: unknown) => (typeof value === "number" ? value : Number(String(value ?? "").replace(/,/g, "")));

/** Cleans up a model written by the AI and throws a plain-English Error if it cannot be run. */
/**
 * Generous ceilings on model size. They exist to stop a runaway reply from
 * becoming a 100,000-trial run over hundreds of variables, not to trim an
 * honest model: the largest real model measured here had 10 inputs, 3 outputs
 * and 5 requirements.
 *
 * Exceeding one is an error, never a quiet trim. The requirement list is the
 * reason: it holds the targets the person actually asked for, and dropping one
 * silently raises the joint pass rate, so the idea comes out looking better
 * than it is. A false pass is far worse here than a visible failure, and the
 * caller retries with the problem fed back to the model.
 */
const MAX_INPUTS = 40;
const MAX_OUTPUTS = 30;
const MAX_REQUIREMENTS = 25;

export const normaliseModel = (raw: unknown): SimModel => {
  const source = (raw ?? {}) as Record<string, unknown>;
  const list = (value: unknown) => (Array.isArray(value) ? (value as Record<string, unknown>[]) : []);
  const tooMany = (what: string, got: number, cap: number) => {
    throw new Error(
      `The model lists ${got} ${what}, over the limit of ${cap}. Nothing was trimmed, because dropping part of a model ` +
        `silently changes the answer. Return a model with at most ${cap} ${what}.`
    );
  };
  if (list(source.inputs).length > MAX_INPUTS) tooMany("uncertain quantities", list(source.inputs).length, MAX_INPUTS);
  if (list(source.outputs).length > MAX_OUTPUTS) tooMany("formulas", list(source.outputs).length, MAX_OUTPUTS);
  if (list(source.requirements).length > MAX_REQUIREMENTS) {
    tooMany("targets", list(source.requirements).length, MAX_REQUIREMENTS);
  }
  const taken = new Set<string>(Object.keys(CONSTANTS).concat(Object.keys(FUNCTIONS)));

  const inputs: SimInput[] = [];
  for (const item of list(source.inputs)) {
    const name = text(item.name, 40);
    const values = [numIgnoringCommas(item.low), numIgnoringCommas(item.likely), numIgnoringCommas(item.high)];
    if (!NAME.test(name) || taken.has(name.toLowerCase()) || values.some((value) => !Number.isFinite(value))) continue;
    const [low, , high] = [...values].sort((a, b) => a - b);
    const likely = Math.min(Math.max(values[1], low), high);
    taken.add(name.toLowerCase());
    inputs.push({ name, label: text(item.label, 90) || name, unit: text(item.unit, 20) || undefined, low, likely, high, basis: text(item.basis, 200) || undefined });
  }

  const outputs: SimOutput[] = [];
  const known = new Set(inputs.map((input) => input.name));
  for (const item of list(source.outputs)) {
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
  for (const item of list(source.requirements)) {
    const output = text(item.output, 40);
    const op = text(item.op, 2) === "<=" || text(item.op, 2) === "<" ? "<=" : ">=";
    const target = numIgnoringCommas(item.target);
    // Not skipped. A dropped target is one fewer thing the idea has to meet,
    // so the joint pass rate rises and the report flatters the idea. Raising it
    // sends the model back to fix its own reference.
    if (!known.has(output)) {
      throw new Error(
        `The target "${text(item.label, 120) || output}" refers to "${output}", which the model never produces. ` +
          `It was not dropped, because leaving a target out makes the idea look better than it is.`
      );
    }
    if (!Number.isFinite(target)) {
      throw new Error(
        `The target "${text(item.label, 120) || output}" has no usable number to compare against ` +
          `(got ${JSON.stringify(item.target)}).`
      );
    }
    /**
     * A target whose label contradicts its comparison.
     *
     * One live run produced "RF leakage below FDA limit >= 0" and "Retail
     * price under £300 >= 0". Both read as upper bounds and both were written
     * as lower bounds of zero, which every sensible value meets, so they sat
     * in the report passing in 100% of trials and pulling the averages up
     * while testing nothing.
     *
     * My first attempt rejected every ">= 0" target, and a test caught that
     * straight away: for y = sqrt(x) with x from -1 to 1, "y >= 0" is a real
     * requirement that fails about half the time, because negative x gives no
     * real root. The flaw was never the zero. It was the label saying "below"
     * while the comparison said "at least".
     *
     * So only the contradiction is rejected, and the negated phrasings are
     * excluded first, since "no less than" contains "less than" and means the
     * opposite. Rejected rather than quietly flipped, because guessing which
     * of the two the model meant would be inventing the target.
     */
    const label = (text(item.label, 120) || output).toLowerCase();
    const meansAtLeast = /\bno less than\b|\bat least\b|\bnot below\b|\bno lower\b|\bno fewer\b|\bminimum\b/.test(label);
    const meansAtMost = /\bbelow\b|\bunder\b|\bless than\b|\bno more than\b|\bat most\b|\bnot exceed\b|\bwithin\b|\bmaximum\b/.test(label);
    if (op === ">=" && meansAtMost && !meansAtLeast) {
      throw new Error(
        `The target "${text(item.label, 120) || output}" reads as an upper bound but is written as ` +
          `${output} >= ${target}. One of the two is wrong, and as written it passes in almost every trial ` +
          `while testing nothing. Give the comparison the label implies.`
      );
    }
    requirements.push({
      label: text(item.label, 120) || output,
      output,
      op,
      target,
      basis: text(item.basis, 200) || undefined,
      // False means the app chose this threshold rather than the idea stating
      // it, which is the one thing that varies between runs of one idea.
      targetStated: item.targetStated === true,
      source: text(item.source, 200) || undefined,
    });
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
      // Carried through to the report, because which thresholds the app chose
      // is what a reader needs in order to correct them.
      targetStated: requirement.targetStated,
      source: requirement.source,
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

/**
 * How far a run is from satisfying its requirements, as a total shortfall.
 *
 * Needed because comparing joint pass rates alone cannot choose a direction
 * when both ends of a range give the same rate — which is the normal case for
 * an over-constrained design, where every rate is zero. A tie there used to
 * fall through to `atHigh >= atLow` and pick the high end, so for a "stay
 * under budget" requirement it reported the most expensive case as the
 * design's best: a target of <= 5 came back with a best case of 90 when the
 * design can reach 10. The retargeting advice built on that would have told
 * someone to relax a target by eighteen times more than necessary.
 *
 * Lower is better. Zero means every requirement is met.
 */
const shortfallOf = (result: SimResult): number =>
  result.requirements.reduce((total, requirement) => {
    const value = requirement.median;
    if (!Number.isFinite(value)) return total + Number.MAX_SAFE_INTEGER;
    const miss = requirement.op === "<=" ? value - requirement.target : requirement.target - value;
    // Scale by the target so requirements in different units are comparable;
    // a target of zero has no scale, so use the raw miss.
    const scale = Math.abs(requirement.target) || 1;
    return total + Math.max(0, miss) / scale;
  }, 0);

/**
 * Which end of an input's range helps, measured rather than assumed.
 *
 * Prefers the end with the higher joint pass rate. When those are equal it
 * prefers the end that leaves the requirements least far from being met, so
 * the answer stays meaningful for a design that currently meets nothing.
 */
const favourableEnd = (
  model: SimModel,
  index: number,
  trials: number,
  seed: number
): { value: number; rate: number } => {
  const input = model.inputs[index];
  const pinnedAt = (value: number): SimModel => ({
    ...model,
    inputs: model.inputs.map((other, at) =>
      at === index ? { ...other, low: value, likely: value, high: value } : other
    ),
  });
  const low = runSimulation(pinnedAt(input.low), { trials, seed });
  const high = runSimulation(pinnedAt(input.high), { trials, seed });
  if (high.allPassRate !== low.allPassRate) {
    return high.allPassRate > low.allPassRate
      ? { value: input.high, rate: high.allPassRate }
      : { value: input.low, rate: low.allPassRate };
  }
  return shortfallOf(high) <= shortfallOf(low)
    ? { value: input.high, rate: high.allPassRate }
    : { value: input.low, rate: low.allPassRate };
};

/**
 * What would have to change for the idea to work, found by re-running the
 * model rather than by asking the model.
 *
 * For each uncertain input this pins the input to each end of the range the
 * model itself stated, re-runs the whole simulation on the same seed, and
 * reports the joint pass rate that results. Whichever end helps is kept; which
 * end that is depends on the formula, so it is measured rather than assumed.
 *
 * The counterfactual never leaves the stated range, so it cannot propose a
 * value the analysis already considered implausible. It answers a narrow,
 * honest question: if this one quantity landed at the good end of what you
 * already believe is achievable, would the design meet its targets?
 *
 * This exists because six consecutive real analyses returned No-go and none
 * of them said what would have to be true instead. A verdict with no path is
 * not much use to someone trying to build something.
 */
export type SimLever = {
  input: string;
  label: string;
  unit?: string;
  /** The input's own likely value, and the end of its range that helps. */
  likely: number;
  movedTo: number;
  /** Joint pass rate before and after, as a percentage of trials. */
  allPassBefore: number;
  allPassAfter: number;
  /** Percentage points gained. */
  gain: number;
};

export const findLevers = (
  model: SimModel,
  options?: { trials?: number; seed?: number }
): SimLever[] => {
  const trials = options?.trials ?? 20_000;
  const seed = options?.seed ?? 20_240_601;
  const before = runSimulation(model, { trials, seed }).allPassRate;

  const levers: SimLever[] = [];
  model.inputs.forEach((input, index) => {
    // Pinning means collapsing the triangular range onto one value, so the
    // input stops varying and every other input keeps its own distribution.
    const helpful = favourableEnd(model, index, trials, seed);
    levers.push({
      input: input.name,
      label: input.label,
      unit: input.unit,
      likely: input.likely,
      movedTo: helpful.value,
      allPassBefore: before,
      allPassAfter: helpful.rate,
      gain: Math.round((helpful.rate - before) * 10) / 10,
    });
  });

  return levers.sort((left, right) => right.gain - left.gain);
};

/**
 * The best the design can do under its own assumptions.
 *
 * Pins every input at once to the end of its stated range that helps, then
 * re-runs. If the joint pass rate is still low with everything going right,
 * the design cannot meet its targets even in its own best case, and no amount
 * of engineering within these assumptions will change that. If it is high, the
 * targets are reachable and the question becomes which quantities to chase —
 * which is what findLevers answers.
 *
 * This is the strongest honest claim the simulation can make, and it is the
 * one a person actually wants: not a score, but whether the thing is possible
 * and what it would take.
 *
 * The favourable end is found per input by trying both, because which end
 * helps depends on the formula.
 */
export type SimCeiling = {
  allPassBase: number;
  allPassCeiling: number;
  /** Per-requirement pass rates in the all-favourable case. */
  requirements: { label: string; passRate: number; target: number; op: ">=" | "<="; median: number }[];
  /** True when even the best case misses the targets. */
  unreachable: boolean;
};

export const findCeiling = (
  model: SimModel,
  options?: { trials?: number; seed?: number; reachableAtPct?: number }
): SimCeiling => {
  const trials = options?.trials ?? 20_000;
  const seed = options?.seed ?? 20_240_601;
  // POLICY: "reachable" is taken as a joint pass rate of 50% or better in the
  // all-favourable case. It is a stated judgment, not a measurement: below a
  // coin flip even when everything goes right, the targets are not realistic.
  const reachableAt = options?.reachableAtPct ?? 50;
  const base = runSimulation(model, { trials, seed }).allPassRate;

  const best = model.inputs.map((_input, index) => favourableEnd(model, index, trials, seed).value);

  const allFavourable: SimModel = {
    ...model,
    inputs: model.inputs.map((input, index) => ({ ...input, low: best[index], likely: best[index], high: best[index] })),
  };
  const ceiling = runSimulation(allFavourable, { trials, seed });

  return {
    allPassBase: base,
    allPassCeiling: ceiling.allPassRate,
    requirements: ceiling.requirements.map((requirement) => ({
      label: requirement.label,
      passRate: requirement.passRate,
      target: requirement.target,
      op: requirement.op,
      median: requirement.median,
    })),
    unreachable: ceiling.allPassRate < reachableAt,
  };
};

/**
 * What kind of problem this is.
 *
 * Three outcomes, told apart by measurement rather than by judgment, because
 * they call for completely different responses and the old single score could
 * not distinguish them. Five real analyses scored 25, 26, 32, 34 and 43 and
 * all returned No-go, though two were impossible, one was already a shipping
 * product, and two were ordinary engineering problems.
 *
 *   reachable       the targets are met in the favourable case, so this is an
 *                   engineering problem; findLevers says which quantities pay
 *   over_constrained  every requirement is individually satisfiable in the
 *                   favourable case but some cannot hold together, and the
 *                   shortfall is small enough that moving the requirement is
 *                   realistic. The design works; the spec was too tight. A
 *                   real flat-pack shelter run came back here: it can stay at
 *                   +11 C, survive 130 km/h and erect in 7 minutes, but it
 *                   weighs 34 kg against a 25 kg target and costs GBP 580
 *                   against GBP 400. Relax those two and it exists.
 *   mechanism_fails the best case misses a target by orders of magnitude, so
 *                   no relaxation of the others rescues it. A reusable lead
 *                   test strip came back here: best-case limit of detection
 *                   56,000 ug/L against a 10 ug/L target, short by 5,600x.
 *                   That is a dead mechanism, not a tight budget.
 *
 * The boundary between the last two is the ratio of best-case result to
 * target. POLICY: 10x. Within an order of magnitude, engineering and
 * negotiation can plausibly close a gap; beyond it, on a core function, they
 * cannot. The figure is a stated judgment, and the ratios themselves are
 * reported so a reader can draw the line elsewhere.
 */
export type SimDiagnosis = {
  kind: "reachable" | "over_constrained" | "mechanism_fails";
  /**
   * The targets that would have to move, and to what.
   *
   * When a design is over-constrained no single input helps — the joint pass
   * rate is zero before and after, so findLevers correctly returns nothing and
   * the report showed no path at all. But there is a path, and it is the one
   * thing the person most needs: the specification. A real shelter run came
   * back over-constrained with an empty lever list, while in fact relaxing
   * three numbers would have made it buildable.
   *
   * These are measured, not negotiated: each is what the design actually
   * achieves in its most favourable case, so meeting it needs no further
   * engineering. They are the cost of the idea as designed.
   */
  retarget?: { label: string; from: number; op: ">=" | "<="; to: number }[];
  allPassBase: number;
  allPassCeiling: number;
  /** Requirements that fail even in the favourable case, worst shortfall first. */
  blocking: {
    label: string;
    target: number;
    op: ">=" | "<=";
    bestCase: number;
    /** How many times short the best case is. 1 means exactly on target. */
    shortBy: number;
  }[];
  /** Plain-language statement of what the numbers mean. */
  verdict: string;
};

export const diagnose = (
  model: SimModel,
  options?: { trials?: number; seed?: number; reachableAtPct?: number; ordersOfMagnitude?: number }
): SimDiagnosis => {
  const ceiling = findCeiling(model, options);
  const limit = options?.ordersOfMagnitude ?? 10;

  const blocking = ceiling.requirements
    .filter((requirement) => requirement.passRate < 99.9)
    .map((requirement) => {
      // How far short, as a multiple. A multiple only means anything when
      // both numbers sit on the same side of zero and the target is not zero;
      // otherwise reporting one would invent a reassuring figure. A best case
      // that has the wrong sign is not "a few times short", it has missed
      // qualitatively, so it is reported as Infinity and read as a mechanism
      // failure below.
      const target = requirement.target;
      const best = requirement.median;
      let ratio: number;
      if (!Number.isFinite(best) || target === 0) {
        ratio = Number.NaN;
      } else if (requirement.op === "<=") {
        // Needs to be small. Wrong sign cannot happen in the failing
        // direction here: a negative best case against a positive target
        // would have passed.
        ratio = target > 0 && best > 0 ? best / target : Number.NaN;
      } else {
        // Needs to be large. A best case at or below zero against a positive
        // target never gets there by scaling.
        ratio = target > 0 ? (best > 0 ? target / best : Number.POSITIVE_INFINITY) : Number.NaN;
      }
      return {
        label: requirement.label,
        target: requirement.target,
        op: requirement.op,
        bestCase: requirement.median,
        shortBy: Number.isFinite(ratio) ? Math.round(ratio * 100) / 100 : ratio,
      };
    })
    .sort((left, right) => {
      const score = (value: number) => (Number.isFinite(value) ? value : value === Number.POSITIVE_INFINITY ? Number.MAX_VALUE : -1);
      return score(right.shortBy) - score(left.shortBy);
    });

  if (!ceiling.unreachable) {
    return {
      kind: "reachable",
      allPassBase: ceiling.allPassBase,
      allPassCeiling: ceiling.allPassCeiling,
      blocking,
      verdict:
        `The targets are reachable: ${ceiling.allPassCeiling}% of trials meet every requirement when each uncertain quantity ` +
        `lands at the favourable end of its own stated range, against ${ceiling.allPassBase}% as things stand. This is an ` +
        `engineering problem rather than an impossibility.`,
    };
  }

  // Infinity counts: a best case on the wrong side of zero is the clearest
  // mechanism failure there is.
  const worst = blocking.find((entry) => entry.shortBy > limit);
  if (worst) {
    return {
      kind: "mechanism_fails",
      allPassBase: ceiling.allPassBase,
      allPassCeiling: ceiling.allPassCeiling,
      blocking,
      verdict:
        `"${worst.label}" ${Number.isFinite(worst.shortBy) ? `misses its target by about ${worst.shortBy}x` : `never reaches its target at all (best case ${worst.bestCase} against ${worst.op} ${worst.target})`} even in the most favourable case, which is beyond ` +
        `the ${limit}x treated here as the limit of what engineering or renegotiation can close. Relaxing the other ` +
        `requirements does not rescue it; the mechanism itself does not reach the target.`,
    };
  }

  return {
    kind: "over_constrained",
    allPassBase: ceiling.allPassBase,
    allPassCeiling: ceiling.allPassCeiling,
    blocking,
    // What the targets would have to become. The best case is already achieved
    // by the design, so these need no further engineering to meet.
    retarget: blocking
      .filter((entry) => Number.isFinite(entry.bestCase))
      .map((entry) => ({ label: entry.label, from: entry.target, op: entry.op, to: entry.bestCase })),
    verdict:
      `Each requirement can be met on its own, but not all together: ${blocking.map((entry) => `"${entry.label}" reaches ` +
      `${entry.bestCase} against a target of ${entry.op} ${entry.target}`).join("; ")}. The design works; the specification ` +
      `is tighter than the design can be. Moving these targets is the realistic route.`,
  };
};
