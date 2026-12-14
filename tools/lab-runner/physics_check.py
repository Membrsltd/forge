"""Real physics/engineering calculations using SymPy's unit system.

The AI writes a formula with named units; this file evaluates it to SI base
units, compares against a target, and reports whether the dimensions match and
whether the numerical result is within tolerance. Deterministic, using SymPy
+ scipy.constants.
"""

import ast
import operator
from typing import Any, Dict
import re
import math
import sympy
from sympy.physics import units as U
from sympy.physics.units import convert_to
from sympy.physics.units.systems.si import dimsys_SI
from sympy.physics.units.systems.si import SI
import scipy.constants as sc


# Allowlist of unit symbols.
UNIT_MAP: Dict[str, Any] = {
    # Length
    "m": U.meter, "km": U.kilo * U.meter, "cm": U.centi * U.meter, "mm": U.milli * U.meter,
    "um": U.micro * U.meter, "nm": U.nano * U.meter, "ft": U.foot, "in": U.inch, "mile": U.mile,
    # Mass
    "kg": U.kilogram, "g": U.gram, "mg": U.milli * U.gram, "ug": U.micro * U.gram, "ng": U.nano * U.gram,
    "ton": sympy.Rational(1000) * U.kilogram, "tonne": sympy.Rational(1000) * U.kilogram,
    # Time
    "s": U.second, "ms": U.milli * U.second, "us": U.micro * U.second, "ns": U.nano * U.second,
    "minute": U.minute, "hr": U.hour, "day": U.day, "year": U.year,
    # Current / charge
    "A": U.ampere, "mA": U.milli * U.ampere, "uA": U.micro * U.ampere, "Coul": U.coulomb,
    # Temperature
    "K": U.kelvin,
    # Amount
    "mol": U.mole, "mmol": U.milli * U.mole,
    # Force / pressure
    "N": U.newton, "Pa": U.pascal, "kPa": U.kilo * U.pascal, "MPa": U.mega * U.pascal,
    "GPa": U.giga * U.pascal, "bar": U.bar, "atm": U.atmosphere,
    # Energy
    "J": U.joule, "kJ": U.kilo * U.joule, "MJ": U.mega * U.joule,
    "cal": sympy.Rational("4.184") * U.joule, "kcal": sympy.Rational("4184") * U.joule,
    "eV": U.electronvolt, "kWh": U.kilo * U.watt * U.hour, "Wh": U.watt * U.hour,
    "BTU": sympy.Rational("1055.056") * U.joule,
    # Power
    "W": U.watt, "kW": U.kilo * U.watt, "MW": U.mega * U.watt, "GW": U.giga * U.watt,
    # Voltage
    "V_volts": U.volt, "mV": U.milli * U.volt, "kV": U.kilo * U.volt,
    # Frequency
    "Hz": U.hertz, "kHz": U.kilo * U.hertz, "MHz": U.mega * U.hertz, "GHz": U.giga * U.hertz,
    # Resistance / capacitance / inductance / magnetic
    "Ohm": U.ohm, "kOhm": U.kilo * U.ohm, "MOhm": U.mega * U.ohm,
    "Farad": U.farad, "uF": U.micro * U.farad, "nF": U.nano * U.farad, "pF": U.pico * U.farad,
    "Henry": U.henry, "mH": U.milli * U.henry, "uH": U.micro * U.henry,
    "Tesla": U.tesla, "Wb": U.weber,
    # Angle
    "rad": U.radian, "deg": U.degree,
    # Volume
    "L": U.liter, "mL": U.milli * U.liter, "uL": U.micro * U.liter,
    # Molarity
    "Molar": U.mole / U.liter, "mM": U.milli * U.mole / U.liter,
    "uM": U.micro * U.mole / U.liter, "nM": U.nano * U.mole / U.liter,
}

CONSTANTS: Dict[str, Any] = {
    # Each constant has a CONST_ prefix so it cannot clash with the user's own symbols.
    "CONST_c": sc.c * U.meter / U.second,
    "CONST_g": sympy.Rational("9.80665") * U.meter / U.second ** 2,
    "CONST_G": sc.G * U.meter ** 3 / U.kilogram / U.second ** 2,
    "CONST_h": sc.h * U.joule * U.second,
    "CONST_hbar": sc.hbar * U.joule * U.second,
    "CONST_kB": sc.k * U.joule / U.kelvin,
    "CONST_NA": sc.N_A / U.mole,
    "CONST_R": sc.R * U.joule / (U.mole * U.kelvin),
    "CONST_e": sc.e * U.coulomb,
    "CONST_epsilon0": sc.epsilon_0 * U.farad / U.meter,
    "CONST_mu0": sc.mu_0 * U.henry / U.meter,
    "CONST_me": sc.m_e * U.kilogram,
    "CONST_mp": sc.m_p * U.kilogram,
    "CONST_sigmaSB": sc.Stefan_Boltzmann * U.watt / U.meter ** 2 / U.kelvin ** 4,
    "CONST_F": sc.physical_constants["Faraday constant"][0] * U.coulomb / U.mole,
}

# The names the AI writes in a formula → the key in CONSTANTS.
CONSTANT_ALIASES = {
    "c_light": "CONST_c", "c": "CONST_c",
    "g_earth": "CONST_g",
    "G_grav": "CONST_G",
    "h_planck": "CONST_h",
    "hbar": "CONST_hbar",
    "k_B": "CONST_kB",
    "N_A": "CONST_NA",
    "R_gas": "CONST_R",
    "q_e": "CONST_e",
    "epsilon_0": "CONST_epsilon0",
    "mu_0": "CONST_mu0",
    "m_e": "CONST_me",
    "m_p": "CONST_mp",
    "sigma_SB": "CONST_sigmaSB",
    "F_faraday": "CONST_F",
}

ALLOWED_FUNCS = {"sqrt": sympy.sqrt, "exp": sympy.exp, "log": sympy.log, "sin": sympy.sin, "cos": sympy.cos, "tan": sympy.tan, "pi": sympy.pi}


_BINARY_OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.Pow: operator.pow,
}
_UNARY_OPS = {ast.UAdd: operator.pos, ast.USub: operator.neg}


def _walk(node: ast.AST, scope: Dict[str, Any]) -> Any:
    """Compute one node of a formula. Anything not listed here is refused."""
    if isinstance(node, ast.Constant):
        if isinstance(node.value, bool) or not isinstance(node.value, (int, float)):
            raise ValueError("only numbers are allowed as literals")
        return node.value
    if isinstance(node, ast.Name):
        if node.id not in scope:
            raise ValueError(f"Unknown symbol {node.id!r}. Known units: {', '.join(sorted(UNIT_MAP))}.")
        value = scope[node.id]
        if callable(value) and node.id in ALLOWED_FUNCS:
            raise ValueError(f"{node.id} needs an argument, as in {node.id}(x)")
        return value
    if isinstance(node, ast.BinOp) and type(node.op) in _BINARY_OPS:
        left, right = _walk(node.left, scope), _walk(node.right, scope)
        if isinstance(node.op, ast.Pow) and isinstance(right, (int, float)) and abs(right) > 200:
            raise ValueError("exponent is too large")
        return _BINARY_OPS[type(node.op)](left, right)
    if isinstance(node, ast.UnaryOp) and type(node.op) in _UNARY_OPS:
        return _UNARY_OPS[type(node.op)](_walk(node.operand, scope))
    if isinstance(node, ast.Call):
        # Only a bare, named maths function: never a method, never something
        # reached through another value.
        if not isinstance(node.func, ast.Name) or node.keywords:
            raise ValueError("only plain function calls such as sqrt(x) are allowed")
        function = ALLOWED_FUNCS.get(node.func.id)
        if not callable(function):
            raise ValueError(f"{node.func.id!r} is not a function that can be called here")
        return function(*[_walk(argument, scope) for argument in node.args])
    raise ValueError("unsupported syntax in formula")


def _eval_expression(expression: str, extra_symbols: Dict[str, Any] = None) -> Any:
    """Compute a formula with units, constants, symbols and maths functions.

    The formula comes from a language model, so it is read as data. It is parsed
    into a syntax tree and each node is computed here; Python's eval() is not
    involved. An earlier version did call eval() with an empty set of built-ins
    after checking the names, and that was not enough: a dot was accepted, and
    any function carries a reference to the real built-ins, so
    "sqrt.__builtins__" led straight back to everything the empty set was meant
    to withhold. A tree walk that has no case for attribute access cannot be
    talked into performing one.
    """
    if not isinstance(expression, str) or len(expression) > 500:
        raise ValueError("expression must be a string, under 500 chars")
    extra_symbols = extra_symbols or {}
    # Order matters: constants are replaced first (so c_light wins over c as a unit if the AI wrote c_light).
    scope: Dict[str, Any] = dict(ALLOWED_FUNCS)
    scope.update(extra_symbols)
    # After user substitutions and constants, unit names are plugged in.
    for alias, key in CONSTANT_ALIASES.items():
        scope.setdefault(alias, CONSTANTS[key])
    for name, unit in UNIT_MAP.items():
        scope.setdefault(name, unit)
    try:
        tree = ast.parse(expression.replace("^", "**").strip(), mode="eval")
    except SyntaxError:
        raise ValueError(f"Unexpected characters in expression: {expression!r}")
    return _walk(tree.body, scope)


def _to_si(quantity: Any) -> Any:
    try:
        return convert_to(quantity, [U.meter, U.kilogram, U.second, U.ampere, U.kelvin, U.mole, U.candela]).simplify()
    except Exception:
        return quantity


def _dimensions_agree(dim: Any, target_dim: Any) -> Any:
    """
    Whether two dimensions are the same physical dimension.

    This used to subtract the two *names* after sympify:

        sympy.simplify(sympy.sympify("Dimension(force*length)")
                       - sympy.sympify("Dimension(energy)")) == 0

    which treats "force", "length" and "energy" as unrelated symbols and so
    reports False for force x length against energy, though both reduce to
    mass x length^2 / time^2. Any check whose formula names its dimension
    differently from its target was failed on wording alone: force x length vs
    energy, force/area vs pressure, energy/time vs power. In a real run that
    produced a "dimension mismatch" on a formula that was right, and the
    review stage concluded the physics checks were broken.

    Comparing the SI base-unit dependencies instead compares the physics.
    """
    try:
        return dimsys_SI.get_dimensional_dependencies(dim) == dimsys_SI.get_dimensional_dependencies(target_dim)
    except Exception:
        # Fall back to comparing the rendered names: equal strings are still
        # the same dimension, so this only loses the cross-naming cases.
        try:
            return str(dim) == str(target_dim)
        except Exception:
            return None


def _dimensions(quantity: Any) -> Any:
    try:
        return SI._collect_factor_and_dimension(quantity)[1]
    except Exception:
        return None


def _magnitude_ratio(formula_quantity: Any, target_quantity: Any) -> float:
    """Dimensionless magnitude = formula / target reduced to a float. Returns NaN if it cannot be collapsed."""
    try:
        si_bases = [U.meter, U.kilogram, U.second, U.ampere, U.kelvin, U.mole, U.candela]
        f = convert_to(formula_quantity, si_bases)
        t = convert_to(target_quantity, si_bases)
        ratio = sympy.nsimplify(sympy.simplify(f / t), rational=False)
        return float(ratio)
    except Exception:
        return float("nan")


def check(args: Dict[str, Any]) -> Dict[str, Any]:
    formula = args.get("formula")
    subs = args.get("substitutions") or {}
    target = args.get("target")
    tolerance_pct = float(args.get("tolerance_pct") or 5)

    if not isinstance(formula, str) or not formula.strip():
        return {"error": "formula is required"}
    # Each substitution is a user symbol with a quantity (e.g. {"h": "10 * m"}).
    sub_quantities: Dict[str, Any] = {}
    for name, value in subs.items():
        # A plain symbol name: no leading underscore, and never one that would
        # replace a built-in maths function with a value the model chose.
        if not re.fullmatch(r"[A-Za-z][A-Za-z_0-9]*", str(name)) or "__" in str(name) or str(name) in ALLOWED_FUNCS:
            return {"error": f"substitution name {name!r} is invalid"}
        try:
            sub_quantities[str(name)] = _eval_expression(str(value))
        except Exception as e:
            return {"error": f"substitution {name}={value!r} is invalid: {e}"}

    try:
        formula_quantity = _eval_expression(formula, extra_symbols=sub_quantities)
    except Exception as e:
        return {"error": f"Could not parse formula: {e}"}

    result: Dict[str, Any] = {"formula": formula}
    si_value = _to_si(formula_quantity)
    result["si_value"] = str(si_value)
    # str() of a SymPy quantity can come back as an unevaluated fraction, e.g.
    # "kilogram*meter**2/(25*second**2)" for 10 N over 4 mm. That is 0.04 J, but
    # nobody reading a report can see that. Split out a plain number and a unit
    # so the report can show "0.04 J".
    try:
        magnitude = sympy.N(
            si_value.subs({u: 1 for u in si_value.atoms(U.Quantity)})
            if hasattr(si_value, "atoms") else si_value
        )
        if magnitude.is_number:
            result["si_magnitude"] = float(magnitude)
    except Exception:
        pass
    try:
        unit_part = sympy.simplify(si_value / magnitude) if result.get("si_magnitude") else None
        if unit_part is not None and unit_part != 1:
            text = str(unit_part)
            # simplify leaves a leading coefficient of 1.0 on the unit part.
            result["si_unit"] = text[4:] if text.startswith("1.0*") else text
    except Exception:
        pass
    dim = _dimensions(formula_quantity)
    result["dimensions"] = str(dim) if dim is not None else None
    # Say outright that there was nothing to compare against, rather than
    # leaving the comparison fields absent for a reader to misread as a failure.
    result["target_provided"] = target is not None

    if target is not None:
        try:
            target_quantity = _eval_expression(str(target))
        except Exception as e:
            result["target_error"] = str(e)
            return result
        result["target_si"] = str(_to_si(target_quantity))
        target_dim = _dimensions(target_quantity)
        result["target_dimensions"] = str(target_dim) if target_dim is not None else None
        dims_match = None
        if dim is not None and target_dim is not None:
            dims_match = _dimensions_agree(dim, target_dim)
        result["dimensions_match"] = dims_match
        ratio = _magnitude_ratio(formula_quantity, target_quantity)
        if math.isnan(ratio):
            result["ratio_actual_over_target"] = None
            result["within_tolerance"] = False
        else:
            result["ratio_actual_over_target"] = round(ratio, 6)
            result["within_tolerance"] = abs(ratio - 1) * 100 <= tolerance_pct
    return result
