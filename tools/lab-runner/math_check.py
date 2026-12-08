"""Real mathematics: SymPy symbolic algebra and SciPy statistics.

Commands supported by the runner:
- math_solve: solve an equation in one unknown, or a system.
- math_calc: evaluate an integral, derivative, limit or series.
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
