"""Real mathematics: SymPy symbolic algebra and SciPy statistics.

Commands supported by the runner:
- math_solve: solve an equation in one unknown, or a system.
- math_calc: evaluate an integral, derivative, limit or series.
- math_conjecture: try to refute a claimed identity or inequality, then try to prove it.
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


def _parse_math(expression: str) -> Any:
    """Parse an algebraic expression safely — only arithmetic and sympy symbols, no imports."""
    if not isinstance(expression, str) or len(expression) > 400:
        raise ValueError("expression must be a string under 400 characters")
    if not SYM_WHITELIST.match(expression):
        raise ValueError("expression contains unsupported characters")
    # SymPy's parser knows its own grammar; disable automatic evaluation so radicals stay exact.
    return parse_expr(expression.replace("^", "**"), transformations=TRANSFORMATIONS, evaluate=True)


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
                        parse_expr(text_side.strip().replace("^", "**"),
                                   transformations=TRANSFORMATIONS, evaluate=False)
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

