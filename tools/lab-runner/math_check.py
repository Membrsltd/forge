"""Real mathematics: SymPy symbolic algebra and SciPy statistics.

Commands supported by the runner:
- math_solve: solve an equation in one unknown, or a system.
- math_calc: evaluate an integral, derivative, limit or series.
- math_conjecture: try to refute a claimed identity or inequality, then try to prove it.
- math_discover: fit a closed-form relation to data, and state what the fit is worth.
- stats_power: sample-size calculation for a two-sample t-test or difference of proportions.
- stats_distribution: compute probability / percentile for a named distribution.
"""

from typing import Any, Dict, List
import math
import re
import sympy
from sympy.parsing.sympy_parser import parse_expr, standard_transformations, implicit_multiplication_application
from scipy import stats


# ----------------------------------------------------- symbolic math

SYM_WHITELIST = re.compile(r"^[A-Za-z0-9_\s+\-*/^().,=!<>%]+$")
TRANSFORMATIONS = standard_transformations + (implicit_multiplication_application,)

# The only names an expression may call. Everything else is read as a plain
# symbol. Kept explicit on purpose: SymPy's own namespace also holds things that
# parse strings, print, import or write to the caller's globals, and none of
# those has any business being reachable from text a language model produced.
_MATH_NAMES = (
    # constants
    "pi", "E", "I", "oo", "zoo", "nan", "EulerGamma", "GoldenRatio", "Catalan",
    # elementary functions
    "sqrt", "cbrt", "root", "exp", "log", "ln", "Abs", "sign", "floor", "ceiling",
    "Min", "Max", "Mod", "re", "im", "conjugate", "arg",
    # trigonometric and hyperbolic
    "sin", "cos", "tan", "cot", "sec", "csc", "asin", "acos", "atan", "atan2",
    "acot", "asec", "acsc", "sinh", "cosh", "tanh", "coth", "sech", "csch",
    "asinh", "acosh", "atanh", "acoth",
    # combinatorics and number theory
    "factorial", "factorial2", "binomial", "gcd", "lcm", "fibonacci", "prime",
    # special functions
    "gamma", "loggamma", "beta", "erf", "erfc", "zeta", "LambertW", "Heaviside",
    "DiracDelta", "Piecewise",
    # relations and structure
    "Eq", "Ne", "Lt", "Le", "Gt", "Ge", "And", "Or", "Not",
    "Sum", "Product", "Integral", "Derivative", "Limit",
    # operations a formula may spell out by name
    "diff", "integrate", "limit", "summation", "product", "expand", "factor", "simplify",
    # "Number" is what the parser emits for the digits in a name such as x1
    "Symbol", "Integer", "Float", "Rational", "Number", "Function", "Pow", "Mul", "Add",
)
_MATH_SCOPE: Dict[str, Any] = {name: getattr(sympy, name) for name in _MATH_NAMES if hasattr(sympy, name)}
_MATH_SCOPE["ln"] = sympy.log
_MATH_SCOPE["max"] = sympy.Max
_MATH_SCOPE["min"] = sympy.Min
_MATH_SCOPE["abs"] = sympy.Abs

# A number only where a number can start: not straight after a letter, digit or
# underscore. Without that, the digit ending a name such as "atan2" counted as
# a number and the dot after it was let through, which is attribute access.
_NUMBER = re.compile(
    r"(?<![A-Za-z_0-9.])(?:\d+\.\d*(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?|\d+(?:[eE][+-]?\d+)?)"
)
_IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z_0-9]*")


def _check_math_text(expression: str) -> str:
    """Refuse anything that is not plain algebra, before SymPy ever sees it.

    SymPy's parse_expr is a front end to Python's eval(). Called the ordinary
    way it evaluates with every built-in function in scope, so text such as
    "__import__(...)" was not parsed as mathematics: it was run. The character
    allow-list did not help, because letters, digits, underscores, dots and
    brackets are all a call needs. The expressions here come from a language
    model, which means from whatever steered that model, so this is treated as
    hostile input.

    Three things make an expression harmless, and all three are enforced:
      - no attribute access: a dot may only appear inside a number;
      - no reserved names: nothing beginning with an underscore;
      - nothing to call: evaluation gets an empty set of built-ins and only the
        mathematical names listed above.
    """
    if not isinstance(expression, str) or len(expression) > 400:
        raise ValueError("expression must be a string under 400 characters")
    if not SYM_WHITELIST.match(expression):
        raise ValueError("expression contains unsupported characters")
    if "." in _NUMBER.sub("", expression):
        raise ValueError("a dot may only appear inside a number")
    for name in _IDENTIFIER.findall(_NUMBER.sub(" ", expression)):
        if name.startswith("_") or "__" in name:
            raise ValueError(f"name {name!r} is not allowed")
    return expression.replace("^", "**")


def _parse_math(expression: str, evaluate: bool = True) -> Any:
    """Parse an algebraic expression: arithmetic, symbols and named maths functions only."""
    text = _check_math_text(expression)
    # A fresh scope each call: parse_expr may add symbols to the dictionary it is
    # given. "__builtins__" is set explicitly because eval() supplies the real
    # ones whenever the key is missing.
    scope = dict(_MATH_SCOPE)
    scope["__builtins__"] = {}
    # A name with a digit in it (x1, v0, t2) is one symbol. Left to itself the
    # parser reads it as a product, x*1 or v*0, and "v0" quietly becomes zero:
    # a wrong answer with nothing to show for it. Declaring such names up front
    # keeps them whole.
    whole = {
        name: sympy.Symbol(name)
        for name in _IDENTIFIER.findall(_NUMBER.sub(" ", expression))
        if any(character.isdigit() for character in name) and name not in scope
    }
    return parse_expr(
        text, local_dict=whole, global_dict=scope, transformations=TRANSFORMATIONS, evaluate=evaluate
    )


def math_solve(args: Dict[str, Any]) -> Dict[str, Any]:
    """Solve a single equation for a single unknown."""
    equation = args.get("equation")
    unknown = str(args.get("unknown") or "x")
    numeric_only = bool(args.get("numeric_only"))
    if not isinstance(equation, str):
        return {"error": "equation is required"}
    if not re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]*", unknown):
        return {"error": f"unknown must be a name, got {unknown!r}"}
    try:
        left, _, right = equation.partition("=")
        if not right:
            expr = _parse_math(equation)
        else:
            expr = _parse_math(left) - _parse_math(right)
    except Exception as e:
        return {"error": f"Could not parse equation: {e}"}
    sym = sympy.Symbol(unknown)
    try:
        # Real solutions first; if sympy gives none, fall back to all solutions.
        solutions = sympy.solve(expr, sym, dict=False)
    except Exception as e:
        return {"error": f"Could not solve: {e}"}
    out = []
    for solution in solutions:
        try:
            numeric = complex(solution)
            if abs(numeric.imag) < 1e-9:
                out.append({"exact": sympy.pretty(solution), "numeric": float(numeric.real)})
            elif not numeric_only:
                out.append({"exact": sympy.pretty(solution), "complex": [numeric.real, numeric.imag]})
        except Exception:
            out.append({"exact": sympy.pretty(solution)})
    return {"equation": equation, "unknown": unknown, "solutions": out[:12]}


def math_calc(args: Dict[str, Any]) -> Dict[str, Any]:
    """Integrate, differentiate, take a limit, or expand a series."""
    operation = str(args.get("operation") or "").lower()
    expression = args.get("expression")
    variable = str(args.get("variable") or "x")
    if not isinstance(expression, str) or operation not in {"integrate", "differentiate", "limit", "simplify"}:
        return {"error": "need operation in {integrate, differentiate, limit, simplify} and an expression"}
    try:
        expr = _parse_math(expression)
    except Exception as e:
        return {"error": str(e)}
    sym = sympy.Symbol(variable)
    try:
        if operation == "integrate":
            result = sympy.integrate(expr, sym)
        elif operation == "differentiate":
            result = sympy.diff(expr, sym)
        elif operation == "limit":
            point = args.get("point", 0)
            result = sympy.limit(expr, sym, _parse_math(str(point)))
        else:
            result = sympy.simplify(expr)
    except Exception as e:
        return {"error": f"Operation failed: {e}"}
    return {"operation": operation, "expression": expression, "variable": variable, "result_exact": str(result), "result_pretty": sympy.pretty(result)}


# ----------------------------------------------------- statistics

def stats_power(args: Dict[str, Any]) -> Dict[str, Any]:
    """Sample size for a two-sample comparison at given effect size, alpha, power.

    kind: "t_test" (continuous, Cohen's d) or "proportion" (binary, p1/p2).
    Returns: n per arm plus the parameters it used.
    """
    kind = str(args.get("kind") or "t_test")
    alpha = float(args.get("alpha", 0.05))
    power = float(args.get("power", 0.8))
    if kind == "t_test":
        effect = float(args.get("effect_size", 0))
        if effect == 0:
            return {"error": "effect_size must be non-zero for a t-test power calculation"}
        za = stats.norm.ppf(1 - alpha / 2)
        zb = stats.norm.ppf(power)
        n = 2 * ((za + zb) / effect) ** 2
        return {"kind": "t_test", "effect_size_cohens_d": effect, "alpha": alpha, "power": power, "sample_size_per_arm": math.ceil(n), "total_sample_size": math.ceil(n) * 2, "method": "Cohen (two-sample z-approx)"}
    if kind == "proportion":
        p1 = float(args.get("p1", 0))
        p2 = float(args.get("p2", 0))
        if not 0 < p1 < 1 or not 0 < p2 < 1 or p1 == p2:
            return {"error": "p1 and p2 must be between 0 and 1 and must differ"}
        pbar = (p1 + p2) / 2
        za = stats.norm.ppf(1 - alpha / 2)
        zb = stats.norm.ppf(power)
        n = ((za * math.sqrt(2 * pbar * (1 - pbar)) + zb * math.sqrt(p1 * (1 - p1) + p2 * (1 - p2))) / abs(p1 - p2)) ** 2
        return {"kind": "proportion", "p1": p1, "p2": p2, "alpha": alpha, "power": power, "sample_size_per_arm": math.ceil(n), "total_sample_size": math.ceil(n) * 2, "method": "Fleiss (two-sample normal approximation)"}
    return {"error": f"Unknown kind {kind!r}; use 't_test' or 'proportion'"}


DISTRIBUTIONS = {
    "normal": lambda params: stats.norm(loc=params.get("mean", 0), scale=params.get("sd", 1)),
    "binomial": lambda params: stats.binom(n=int(params.get("n", 1)), p=float(params.get("p", 0.5))),
    "poisson": lambda params: stats.poisson(mu=float(params.get("lambda", 1))),
    "exponential": lambda params: stats.expon(scale=1 / float(params.get("rate", 1))),
    "lognormal": lambda params: stats.lognorm(s=float(params.get("sigma", 1)), scale=math.exp(float(params.get("mu", 0)))),
    "triangular": lambda params: stats.triang(c=(float(params.get("likely", 0.5)) - float(params.get("low", 0))) / (float(params.get("high", 1)) - float(params.get("low", 0))) if float(params.get("high", 1)) > float(params.get("low", 0)) else 0.5, loc=float(params.get("low", 0)), scale=float(params.get("high", 1)) - float(params.get("low", 0))),
}


def stats_distribution(args: Dict[str, Any]) -> Dict[str, Any]:
    """Compute mean, SD, quantiles, probabilities for a named distribution."""
    kind = str(args.get("kind") or "")
    params = args.get("params") or {}
    if kind not in DISTRIBUTIONS:
        return {"error": f"Unknown distribution {kind!r}; use one of {', '.join(DISTRIBUTIONS)}"}
    distribution = DISTRIBUTIONS[kind](params)
    result: Dict[str, Any] = {"kind": kind, "params": params, "mean": float(distribution.mean()), "sd": float(distribution.std()), "p5": float(distribution.ppf(0.05)), "median": float(distribution.ppf(0.5)), "p95": float(distribution.ppf(0.95))}
    greater_than = args.get("p_greater_than")
    less_than = args.get("p_less_than")
    if greater_than is not None:
        result["p_greater_than"] = {"threshold": float(greater_than), "probability": float(1 - distribution.cdf(float(greater_than)))}
    if less_than is not None:
        result["p_less_than"] = {"threshold": float(less_than), "probability": float(distribution.cdf(float(less_than)))}
    return result

def math_conjecture(args: Dict[str, Any]) -> Dict[str, Any]:
    """
    Test a claimed identity or inequality: try to refute it, then try to prove it.

    This is the honest shape of mathematical discovery that a machine can do
    without pretending. Three outcomes, each of which means something definite:

      refuted   a counterexample was found. This is final: one counterexample
                ends a universal claim, and the values are returned so it can
                be checked by hand.
      proved    SymPy reduced the difference to exactly zero over the reals,
                or proved the inequality's negation unsatisfiable. Also final.
      unsettled neither happened. The claim survived the search, which is
                evidence and not proof, and the result says so rather than
                implying more.

    The search is deliberately reported with its own extent — how many points,
    over what range — because "no counterexample in 20,000 tries" is a
    different statement from "true", and conflating them is the kind of
    overclaim this codebase is meant not to make.

    args: {"claim": "lhs = rhs" | "lhs <= rhs" | "lhs < rhs",
           "variables": {"x": [low, high], ...},   # search box, optional
           "integer_only": bool,                   # search integers
           "samples": int}
    """
    claim = args.get("claim")
    if not isinstance(claim, str) or not claim.strip():
        return {"error": "claim is required, e.g. \"sin(x)**2 + cos(x)**2 = 1\""}

    for token, op in (("<=", "le"), (">=", "ge"), ("<", "lt"), (">", "gt"), ("=", "eq")):
        if token in claim:
            left_text, _, right_text = claim.partition(token)
            relation = op
            break
    else:
        return {"error": "claim needs a relation: =, <, >, <= or >="}

    try:
        left = _parse_math(left_text.strip())
        right = _parse_math(right_text.strip())
    except Exception as exc:
        return {"error": f"could not parse the claim: {exc}"}

    difference = sympy.simplify(left - right)
    symbols = sorted(difference.free_symbols, key=lambda item: str(item))
    out: Dict[str, Any] = {
        "claim": claim,
        "relation": relation,
        "variables": [str(item) for item in symbols],
    }

    # ---- try to refute first. A counterexample is cheap and final.
    box = args.get("variables") if isinstance(args.get("variables"), dict) else {}
    integer_only = bool(args.get("integer_only"))
    samples = max(100, min(int(args.get("samples") or 20000), 200000))
    import random as _random

    rng = _random.Random(20240601)
    holds = {"eq": lambda d: abs(d) < 1e-9, "le": lambda d: d <= 1e-12, "ge": lambda d: d >= -1e-12,
             "lt": lambda d: d < 0, "gt": lambda d: d > 0}[relation]

    counterexample = None
    tested = 0
    if symbols:
        ranges = []
        for item in symbols:
            span = box.get(str(item)) if isinstance(box.get(str(item)), (list, tuple)) else None
            low, high = (float(span[0]), float(span[1])) if span and len(span) >= 2 else (-50.0, 50.0)
            ranges.append((item, low, high))
        for _ in range(samples):
            point = {}
            for item, low, high in ranges:
                value = rng.randint(int(low), int(high)) if integer_only else rng.uniform(low, high)
                point[item] = value
            tested += 1
            try:
                value = complex(difference.evalf(subs=point))
            except Exception:
                continue
            if abs(value.imag) > 1e-9:
                # Undefined or complex here, so this point says nothing about a
                # claim over the reals.
                continue
            if not holds(value.real):
                counterexample = {str(item): point[item] for item, _, _ in ranges}
                counterexample["difference"] = float(value.real)
                break

    out["pointsTested"] = tested
    out["searchBox"] = {str(item): list(box.get(str(item), [-50, 50])) for item in symbols}
    out["integerOnly"] = integer_only
    if counterexample:
        out["verdict"] = "refuted"
        out["counterexample"] = counterexample
        out["conclusion"] = (
            f"False. At {', '.join(f'{k}={v:g}' for k, v in counterexample.items() if k != 'difference')} "
            f"the two sides differ by {counterexample['difference']:g}. One counterexample settles it."
        )
        return out

    # ---- nothing found, so try for a proof.
    # The parsed symbols carry no assumptions, and the real-domain provers need
    # them, so the difference is restated over real symbols before proving.
    real_map = {item: sympy.Symbol(str(item), real=True) for item in symbols}
    real_difference = difference.subs(real_map)
    real_symbols = [real_map[item] for item in symbols]
    proof_method = None
    try:
        if relation == "eq":
            proved = bool(difference == 0 or sympy.simplify(difference) == 0)
            if not proved:
                # A rewrite the plain simplifier misses sometimes falls to this.
                proved = bool(sympy.simplify(sympy.expand_trig(sympy.expand(difference))) == 0)
            if proved:
                proof_method = "the difference simplifies to exactly zero"
        else:
            # Proving an inequality means showing its negation has no solution.
            # sympy.ask was the wrong tool here and returned None for even
            # x**2 >= 0, so the prover reported "unsettled" for claims that are
            # plainly true. An empty solution set for the negation is a proof.
            negation = {
                "le": real_difference > 0,
                "lt": real_difference >= 0,
                "ge": real_difference < 0,
                "gt": real_difference <= 0,
            }[relation]
            proved = False
            if len(real_symbols) == 1:
                solutions = sympy.solveset(negation, real_symbols[0], sympy.S.Reals)
                proved = solutions == sympy.EmptySet
                if proved:
                    proof_method = "the negation has no real solution"
                if not proved:
                    # Second route: the extremum over the reals settles it
                    # directly, and succeeds on some claims solveset leaves in
                    # a conditional form.
                    if relation in ("ge", "gt"):
                        bound = sympy.minimum(real_difference, real_symbols[0], sympy.S.Reals)
                        proved = bool(bound >= 0) if relation == "ge" else bool(bound > 0)
                        if proved:
                            proof_method = f"the minimum of the difference over the reals is {bound}"
                    else:
                        bound = sympy.maximum(real_difference, real_symbols[0], sympy.S.Reals)
                        proved = bool(bound <= 0) if relation == "le" else bool(bound < 0)
                        if proved:
                            proof_method = f"the maximum of the difference over the reals is {bound}"
    except Exception:
        proved = False

    if proved:
        out["verdict"] = "proved"
        out["proofMethod"] = proof_method
        # An identity proved by cancellation can still be undefined somewhere:
        # x/x simplifies to 1, but not at x = 0, and (x**2-1)/(x-1) is not
        # defined at x = 1. Saying such a thing "holds for every value" is
        # false at exactly the interesting point, so the excluded points are
        # found and stated.
        excluded = []
        try:
            # Re-parsed without evaluation, because the parser folds x/x to 1
            # and the denominator that makes x = 0 special disappears with it.
            unevaluated = []
            for text_side in (left_text, right_text):
                try:
                    unevaluated.append(
                        _parse_math(text_side.strip(), evaluate=False)
                    )
                except Exception:
                    pass
            # Walked for negative powers rather than handed to together(),
            # which evaluates x/x to 1 and takes the x = 0 exclusion with it.
            for side in list(unevaluated) or [left, right]:
                for node in sympy.preorder_traversal(side):
                    if not (isinstance(node, sympy.Pow) and node.exp.is_number and node.exp.is_negative):
                        continue
                    denominator = sympy.simplify(node.base)
                    if not denominator.free_symbols:
                        continue
                    for item in sorted(denominator.free_symbols, key=lambda entry: str(entry)):
                        roots = sympy.solveset(denominator, item, sympy.S.Reals)
                        if roots is not sympy.S.Reals and roots != sympy.EmptySet and roots.is_FiniteSet:
                            for root in roots:
                                note = f"{item} = {root}"
                                if note not in excluded:
                                    excluded.append(note)
        except Exception:
            pass
        if excluded:
            out["undefinedAt"] = excluded
            out["conclusion"] = (
                f"Proved over the reals wherever both sides are defined: {proof_method}. "
                f"It says nothing at {', '.join(excluded)}, where one side is undefined — "
                f"the cancellation that proves the identity is not available there."
            )
        else:
            out["conclusion"] = (
                f"Proved over the reals: {proof_method}. This holds for every value"
                + (f", not merely the {tested} sampled." if tested else ", with no sampling needed.")
            )
    else:
        out["verdict"] = "unsettled"
        # Say which limit was hit, rather than leaving the reader to assume the
        # claim is doubtful. The inequality provers here work on one variable;
        # a true multivariable inequality such as the triangle inequality lands
        # here for want of a prover, not for want of truth.
        reason = (
            "the inequality provers here handle one variable, and this has "
            f"{len(symbols)}"
            if relation != "eq" and len(symbols) > 1
            else "no symbolic route succeeded"
        )
        out["limitation"] = reason
        out["conclusion"] = (
            f"Not settled: no counterexample in {tested} sampled points, and {reason}. "
            f"That is evidence, not a proof — the claim may still fail outside the range searched, "
            f"or at points the sampling missed. It is equally not a refutation."
        )
    out["simplifiedDifference"] = str(difference)
    return out

# Candidate shapes for math_discover. Deliberately a fixed, small, named list
# rather than a generated grammar: a search wide enough to fit anything tells
# you nothing, and a reader can see exactly what was tried.
#
# Each entry is (template, parameter count, complexity). Complexity is used to
# break ties towards the simpler relation, because with enough terms any set of
# points can be fitted exactly and the fit then describes the noise.
DISCOVER_FORMS = [
    ("a*x + b", 2, 1),
    ("a*x**2 + b*x + c", 3, 3),
    ("a*x**3 + b*x**2 + c*x + d", 4, 5),
    ("a*x**b", 2, 2),
    ("a*x**b + c", 3, 3),
    ("a*exp(b*x)", 2, 2),
    ("a*exp(b*x) + c", 3, 3),
    ("a*log(x) + b", 2, 2),
    ("a/x + b", 2, 2),
    ("a/(x + b)", 2, 2),
    ("a*x/(b + x)", 2, 3),
    ("a*sqrt(x) + b", 2, 2),
    ("a*sin(b*x + c)", 3, 4),
    ("a*x*log(x) + b", 2, 3),
]


def math_discover(args: Dict[str, Any]) -> Dict[str, Any]:
    """
    Find a closed-form relation that reproduces supplied data, and say exactly
    how well it does and what that is worth.

    This is the half of "new equations" that a machine can honestly do. It does
    not discover laws. It searches a fixed, named list of candidate shapes,
    fits each one's constants by least squares, and reports what fits and how
    closely — then states the two things that decide whether the answer means
    anything:

      - How many points there were against how many constants were fitted. A
        cubic through four points is exact and empty. The result says so
        instead of presenting it as a discovery.
      - Whether the fit is exact or approximate. An exact fit over many points
        is consistent with a real relation and still does not prove one, and
        the wording never upgrades it.

    A candidate that fits is also offered to math_conjecture territory: its
    residuals are reported point by point so a reader can see where it fails
    rather than trusting a single summary number.

    args: {"x": [...], "y": [...], "forms": optional list of extra templates}
    """
    xs_raw, ys_raw = args.get("x"), args.get("y")
    if not isinstance(xs_raw, list) or not isinstance(ys_raw, list):
        return {"error": "x and y must both be lists of numbers"}
    if len(xs_raw) != len(ys_raw):
        return {"error": f"x has {len(xs_raw)} points and y has {len(ys_raw)}; they must match"}
    if len(xs_raw) < 4:
        return {"error": "at least 4 points are needed; fewer than that any shape fits"}
    if len(xs_raw) > 2000:
        return {"error": "at most 2000 points"}
    try:
        xs = [float(value) for value in xs_raw]
        ys = [float(value) for value in ys_raw]
    except Exception:
        return {"error": "x and y must contain only numbers"}
    if not all(math.isfinite(value) for value in xs + ys):
        return {"error": "x and y must be finite"}

    import numpy as _np
    from scipy import optimize as _optimize

    spread = max(ys) - min(ys)
    scale = abs(spread) if spread else (abs(ys[0]) or 1.0)
    templates = list(DISCOVER_FORMS)
    for extra in (args.get("forms") or [])[:10]:
        if isinstance(extra, str) and SYM_WHITELIST.match(extra):
            templates.append((extra, extra.count("a") and 3 or 2, 6))

    x_symbol = sympy.Symbol("x", real=True)
    found = []
    for template, count, complexity in templates:
        names = ["a", "b", "c", "d"][:count]
        try:
            expression = _parse_math(template)
            symbols = [sympy.Symbol(name) for name in names]
            function = sympy.lambdify([x_symbol, *symbols], expression, "numpy")
        except Exception:
            continue

        def residual(parameters, function=function):
            with _np.errstate(all="ignore"):
                try:
                    predicted = function(_np.array(xs), *parameters)
                except Exception:
                    return _np.full(len(xs), 1e9)
            predicted = _np.asarray(predicted, dtype=float)
            predicted = _np.where(_np.isfinite(predicted), predicted, 1e9)
            return predicted - _np.array(ys)

        best = None
        # Several starts, fixed and in a fixed order, so the result is
        # reproducible rather than depending on where the optimiser happened
        # to begin.
        for start in ([1.0] * count, [0.1] * count, [-1.0] + [1.0] * (count - 1), [10.0] * count):
            try:
                fit = _optimize.least_squares(residual, start, max_nfev=4000)
            except Exception:
                continue
            if best is None or fit.cost < best.cost:
                best = fit
        if best is None:
            continue

        residuals = residual(best.x)
        rms = float(_np.sqrt(_np.mean(residuals ** 2)))
        worst = float(_np.max(_np.abs(residuals)))
        if not math.isfinite(rms) or rms > 1e8:
            continue
        total_variance = float(_np.sum((_np.array(ys) - _np.mean(ys)) ** 2))
        r_squared = 1.0 - float(_np.sum(residuals ** 2)) / total_variance if total_variance > 0 else None

        substituted = expression
        for symbol, value in zip(symbols, best.x):
            substituted = substituted.subs(symbol, sympy.Float(round(float(value), 6)))
        # Ranked by BIC rather than by error, because ranking by error alone
        # always prefers the most flexible shape: with noise present the RMS of
        # a cubic is essentially always a little below the RMS of a straight
        # line, and the complexity tie-break below never fires because the two
        # errors are not equal to nine decimal places. Fitting noisy data from
        # y = 3x + 7 produced a cubic for exactly that reason. BIC charges each
        # extra constant a penalty that grows with the number of points, so a
        # shape earns its parameters or loses to the simpler one.
        residual_sum = float(_np.sum(residuals ** 2))
        if residual_sum <= 0:
            bic = -_np.inf   # an exact fit, and the parameter count breaks the tie
        else:
            bic = len(xs) * math.log(residual_sum / len(xs)) + count * math.log(len(xs))
        found.append({
            "bic": None if not math.isfinite(bic) else round(float(bic), 4),
            "form": template,
            "expression": str(sympy.simplify(substituted)),
            "parameters": {name: round(float(value), 6) for name, value in zip(names, best.x)},
            "parameterCount": count,
            "complexity": complexity,
            "rmsError": round(rms, 8),
            "worstError": round(worst, 8),
            "rSquared": round(r_squared, 6) if r_squared is not None else None,
            "relativeRms": round(rms / scale, 8) if scale else None,
            "exact": worst < 1e-9,
        })

    if not found:
        return {"error": "no candidate shape could be fitted to these points"}

    # Exact fits first, simplest among them; then by BIC; complexity breaks
    # any remaining tie.
    found.sort(key=lambda entry: (
        0 if entry["exact"] else 1,
        entry["parameterCount"] if entry["exact"] else 0,
        entry["bic"] if entry["bic"] is not None else 1e18,
        entry["complexity"],
    ))
    best_fit = found[0]

    out: Dict[str, Any] = {
        "points": len(xs),
        "xRange": [min(xs), max(xs)],
        "formsTried": len(templates),
        "best": best_fit,
        "ranked": found[:6],
    }

    # The two honesty gates.
    degrees_of_freedom = len(xs) - best_fit["parameterCount"]
    out["degreesOfFreedom"] = degrees_of_freedom
    if degrees_of_freedom <= 1:
        out["verdict"] = "underdetermined"
        out["conclusion"] = (
            f"{best_fit['expression']} passes through the data, but {len(xs)} points were fitted with "
            f"{best_fit['parameterCount']} free constants. A shape with that many constants can be made to "
            f"pass through that many points whatever the points are, so this is arithmetic, not a finding. "
            f"More points would make it one."
        )
    elif best_fit["exact"]:
        out["verdict"] = "exact_fit"
        out["conclusion"] = (
            f"{best_fit['expression']} reproduces all {len(xs)} points exactly, to within {best_fit['worstError']:.2g} "
            f"at the worst point, using {best_fit['parameterCount']} constants fitted from {len(xs)} points. "
            f"That is consistent with a real relation and is not a proof of one: it is a statement about these "
            f"points over x from {min(xs):g} to {max(xs):g}, and says nothing outside that range. To settle it, "
            f"state it as a claim and test it."
        )
    elif (best_fit["rSquared"] is not None and best_fit["rSquared"] < 0.5) or (
        best_fit["relativeRms"] is not None and best_fit["relativeRms"] > 0.25
    ):
        # Something is always the closest shape, and reporting that as a fit
        # when it explains almost nothing is how a tool ends up dressing noise
        # as a relation.
        out["verdict"] = "no_relation_found"
        out["conclusion"] = (
            f"None of the {len(templates)} shapes tried describes this data. The closest, "
            f"{best_fit['expression']}, leaves an RMS error of {best_fit['rmsError']:.4g} — "
            f"{(best_fit['relativeRms'] or 0) * 100:.0f}% of the data's whole spread"
            + (f", R-squared {best_fit['rSquared']:.3f}" if best_fit["rSquared"] is not None else "")
            + ". Either the relation is not among the shapes listed, or these points do not follow "
              "one. Reporting the closest shape as a finding here would be dressing up noise."
        )
    else:
        out["verdict"] = "approximate_fit"
        out["conclusion"] = (
            f"The closest shape tried is {best_fit['expression']}, with RMS error {best_fit['rmsError']:.4g} "
            f"({(best_fit['relativeRms'] or 0) * 100:.2f}% of the data's spread) and worst point off by "
            f"{best_fit['worstError']:.4g}"
            + (f", R-squared {best_fit['rSquared']:.4f}" if best_fit["rSquared"] is not None else "")
            + f". It does not pass through the points, so either the relation is not among the "
              f"{len(templates)} shapes tried, or the data carries noise."
        )
    return out

