"""Time-domain physical dynamics simulator for Forge.

Uses only Python's standard library, NumPy, and SciPy to integrate four
idealised lumped-parameter models over time:

  - motion              : 2D projectile/fall with quadratic aerodynamic drag
  - spring_mass_damper  : 1-DOF linear second-order mechanical oscillator
  - lumped_thermal      : single-node RC thermal network
  - battery_discharge   : constant-power discharge with linear OCV and series R

Every output is a computational prediction from an idealised model, not a
measured hardware test. Unreached stopping events return null figures rather
than extrapolating, and no default pass/fail limit is ever invented.
"""

from typing import Any, Callable, Dict, List, Optional, Tuple
import math

import numpy as np
from scipy.integrate import solve_ivp
from scipy.optimize import brentq


G_STANDARD = 9.80665  # Standard gravity (m/s^2)
MAX_DURATION_S = 1e6  # Hard upper cap on simulated time span (s)
MAX_MAGNITUDE = 1e12  # Hard upper cap on numeric parameter magnitudes
MAX_TEMP_C = 1e5  # Upper cap on temperature inputs (C)
ABSOLUTE_ZERO_C = -273.15
MAX_STEPS = 50_000  # Maximum integration steps allowed per run
MAX_RHS_EVALS = MAX_STEPS * 6  # RK45 uses 6 RHS evaluations per step
MAX_SERIES_POINTS = 200
MAX_OSCILLATION_CYCLES = 2_500

FIGURES_BY_KIND: Dict[str, Tuple[str, ...]] = {
    "motion": ("flight_time_s", "range_m", "max_height_m", "impact_speed_m_s"),
    "spring_mass_damper": (
        "peak_displacement_m",
        "final_displacement_m",
        "settling_time_s",
        "natural_frequency_hz",
        "damping_ratio",
    ),
    "lumped_thermal": ("peak_temperature_C", "final_temperature_C", "time_constant_s"),
    "battery_discharge": ("runtime_s", "energy_delivered_Wh", "final_voltage_V"),
}


class _ValidationError(ValueError):
    pass


class _StepLimitError(RuntimeError):
    pass


def _require_float(
    args: Dict[str, Any],
    name: str,
    *,
    positive: bool = False,
    non_negative: bool = False,
    min_val: Optional[float] = None,
    max_val: float = MAX_MAGNITUDE,
) -> float:
    if name not in args or args[name] is None:
        raise _ValidationError(f"Missing required parameter: {name}")
    raw = args[name]
    if isinstance(raw, bool) or not isinstance(raw, (int, float)):
        raise _ValidationError(f"{name} must be a finite number")
    value = float(raw)
    if not math.isfinite(value):
        raise _ValidationError(f"{name} must be finite")
    if positive and value <= 0.0:
        raise _ValidationError(f"{name} must be positive")
    if non_negative and value < 0.0:
        raise _ValidationError(f"{name} must be non-negative")
    if min_val is not None and value < min_val:
        raise _ValidationError(f"{name} must be >= {min_val}")
    if abs(value) > max_val:
        raise _ValidationError(f"{name} exceeds supported bound ({max_val:g})")
    return value


def _validate_limit(kind: str, raw_limit: Any) -> Optional[Dict[str, Any]]:
    if raw_limit is None:
        return None
    if not isinstance(raw_limit, dict):
        raise _ValidationError("limit must be an object with {figure, op, value}")
    figure = raw_limit.get("figure")
    if not isinstance(figure, str) or figure not in FIGURES_BY_KIND[kind]:
        allowed = ", ".join(FIGURES_BY_KIND[kind])
        raise _ValidationError(f"limit.figure {figure!r} is not valid for {kind} (expected one of: {allowed})")
    op = raw_limit.get("op")
    if op not in ("<=", ">="):
        raise _ValidationError("limit.op must be '<=' or '>='")
    value = _require_float(raw_limit, "value")
    return {"figure": figure, "op": op, "value": value}


def _evaluate_verdict(
    figures: Dict[str, Optional[float]],
    limit: Optional[Dict[str, Any]],
    duration_s: float,
) -> Tuple[Optional[str], str]:
    if limit is None:
        return None, "No pass/fail limit was supplied; figures are reported without a verdict."
    figure_name = limit["figure"]
    actual = figures.get(figure_name)
    if actual is None:
        return (
            None,
            f"Limit target '{figure_name}' was not reached within {duration_s:g} s, so no verdict can be determined.",
        )
    op = limit["op"]
    threshold = limit["value"]
    passed = actual <= threshold if op == "<=" else actual >= threshold
    verdict = "meets" if passed else "fails"
    reason = f"{figure_name} = {actual:.6g} {verdict} limit {op} {threshold:.6g}."
    return verdict, reason


def _bounded_rhs(rhs: Callable[[float, np.ndarray], List[float]]) -> Callable[[float, np.ndarray], List[float]]:
    count = [0]

    def wrapped(t: float, y: np.ndarray) -> List[float]:
        count[0] += 1
        if count[0] > MAX_RHS_EVALS:
            raise _StepLimitError(f"Simulation exceeded maximum step budget ({MAX_STEPS} steps).")
        return rhs(t, y)

    return wrapped


def _compute_convergence_pct(
    base_figures: Dict[str, Optional[float]],
    tight_figures: Dict[str, Optional[float]],
    base_end: np.ndarray,
    tight_end: np.ndarray,
) -> float:
    max_pct = 0.0
    for key, v_tight in tight_figures.items():
        v_base = base_figures.get(key)
        if v_tight is None or v_base is None:
            continue
        diff = abs(v_tight - v_base)
        if diff <= 1e-12:
            continue
        pct = 100.0 * diff / max(abs(v_tight), 1e-12)
        if pct > max_pct:
            max_pct = pct
    for a, b in zip(base_end, tight_end):
        diff = abs(float(b) - float(a))
        if diff <= 1e-12:
            continue
        pct = 100.0 * diff / max(abs(float(b)), 1e-12)
        if pct > max_pct:
            max_pct = pct
    return round(float(max_pct), 6)


def _sample_times(t_end: float) -> np.ndarray:
    if t_end <= 0.0:
        return np.array([0.0], dtype=float)
    return np.linspace(0.0, t_end, MAX_SERIES_POINTS, dtype=float)


def _clean_float(value: float) -> float:
    if not math.isfinite(value):
        raise _StepLimitError("Integration produced a non-finite value.")
    return float(value)


# ---------------------------------------------------------------------- motion

def _simulate_motion(args: Dict[str, Any], duration_s: float) -> Tuple[
    Dict[str, Optional[float]],
    Dict[str, List[float]],
    float,
    str,
    List[str],
]:
    mass_kg = _require_float(args, "mass_kg", positive=True)
    h0 = _require_float(args, "initial_height_m", non_negative=True)
    v0 = _require_float(args, "initial_speed_m_s", non_negative=True)
    angle_deg = _require_float(args, "launch_angle_deg", min_val=-90.0, max_val=90.0)
    cd = _require_float(args, "drag_coefficient", non_negative=True)
    area_m2 = _require_float(args, "area_m2", non_negative=True)
    rho = _require_float(args, "fluid_density_kg_m3", non_negative=True)

    rad = math.radians(angle_deg)
    vx0 = v0 * math.cos(rad)
    vy0 = v0 * math.sin(rad)
    k_drag = 0.5 * rho * cd * area_m2 / mass_kg

    assumptions = [
        f"Uniform downward gravity g = {G_STANDARD} m/s^2 over flat ground at y = 0 m.",
        "Point mass with quadratic aerodynamic drag F_d = 0.5 * rho * C_d * A * |v| * v (no wind, lift, or buoyancy).",
        "Constant fluid density and drag coefficient across the trajectory.",
        "Computational prediction from an idealised ODE model, not a tested physical drop or flight.",
    ]

    if h0 == 0.0 and vy0 <= 0.0:
        figures: Dict[str, Optional[float]] = {
            "flight_time_s": 0.0,
            "range_m": 0.0,
            "max_height_m": 0.0,
            "impact_speed_m_s": _clean_float(v0),
        }
        series = {
            "t_s": [0.0],
            "x_m": [0.0],
            "y_m": [0.0],
            "vx_m_s": [_clean_float(vx0)],
            "vy_m_s": [_clean_float(vy0)],
            "speed_m_s": [_clean_float(v0)],
        }
        return figures, series, 0.0, "ground_contact", assumptions

    def run_once(rtol: float, atol: float, max_step: float):
        def rhs(_t: float, state: np.ndarray) -> List[float]:
            vx = float(state[2])
            vy = float(state[3])
            speed = math.hypot(vx, vy)
            ax = -k_drag * speed * vx
            ay = -G_STANDARD - k_drag * speed * vy
            return [vx, vy, ax, ay]

        def ev_ground(_t: float, state: np.ndarray) -> float:
            return float(state[1])

        ev_ground.terminal = True  # type: ignore[attr-defined]
        ev_ground.direction = -1  # type: ignore[attr-defined]

        def ev_apex(_t: float, state: np.ndarray) -> float:
            return float(state[3])

        ev_apex.terminal = False  # type: ignore[attr-defined]
        ev_apex.direction = -1  # type: ignore[attr-defined]

        sol = solve_ivp(
            _bounded_rhs(rhs),
            (0.0, duration_s),
            [0.0, h0, vx0, vy0],
            method="RK45",
            events=[ev_ground, ev_apex],
            dense_output=True,
            rtol=rtol,
            atol=atol,
            max_step=max_step,
        )
        if not sol.success:
            raise _StepLimitError(f"Motion solver failed: {sol.message}")

        landed = len(sol.t_events[0]) > 0
        t_end = float(sol.t_events[0][0]) if landed else float(sol.t[-1])
        end_state = np.asarray(sol.y_events[0][0] if landed else sol.y[:, -1], dtype=float)
        t_grid = _sample_times(t_end)
        y_grid = sol.sol(t_grid)

        y_vals = np.asarray(y_grid[1], dtype=float)
        if landed and len(y_vals) > 0 and y_vals[-1] < 0.0 and abs(y_vals[-1]) < 1e-6:
            y_vals[-1] = 0.0

        candidate_heights = [h0, float(np.max(y_vals))]
        if len(sol.y_events[1]) > 0:
            candidate_heights.append(float(sol.y_events[1][0][1]))

        if landed:
            impact_speed = math.hypot(float(end_state[2]), float(end_state[3]))
            figs: Dict[str, Optional[float]] = {
                "flight_time_s": _clean_float(t_end),
                "range_m": _clean_float(float(end_state[0])),
                "max_height_m": _clean_float(max(candidate_heights)),
                "impact_speed_m_s": _clean_float(impact_speed),
            }
            stopped = "ground_contact"
        else:
            still_rising = float(end_state[3]) > 0.0
            figs = {
                "flight_time_s": None,
                "range_m": None,
                "max_height_m": None if still_rising else _clean_float(max(candidate_heights)),
                "impact_speed_m_s": None,
            }
            stopped = "duration_reached: ground contact was not reached within duration_s"

        vx_arr = np.asarray(y_grid[2], dtype=float)
        vy_arr = np.asarray(y_grid[3], dtype=float)
        speed_arr = np.hypot(vx_arr, vy_arr)
        series_out = {
            "t_s": [round(float(v), 6) for v in t_grid],
            "x_m": [round(float(v), 6) for v in y_grid[0]],
            "y_m": [round(float(v), 6) for v in y_vals],
            "vx_m_s": [round(float(v), 6) for v in vx_arr],
            "vy_m_s": [round(float(v), 6) for v in vy_arr],
            "speed_m_s": [round(float(v), 6) for v in speed_arr],
        }
        return figs, series_out, end_state, stopped

    base_step = max(duration_s / 50.0, 1e-6)
    base_figs, _, base_end, _ = run_once(1e-6, 1e-9, base_step)
    tight_figs, tight_series, tight_end, stopped = run_once(1e-9, 1e-12, base_step / 2.0)
    conv_pct = _compute_convergence_pct(base_figs, tight_figs, base_end, tight_end)
    return tight_figs, tight_series, conv_pct, stopped, assumptions


# ---------------------------------------------------------- spring_mass_damper

def _simulate_spring_mass_damper(args: Dict[str, Any], duration_s: float) -> Tuple[
    Dict[str, Optional[float]],
    Dict[str, List[float]],
    float,
    str,
    List[str],
]:
    m = _require_float(args, "mass_kg", positive=True)
    k = _require_float(args, "stiffness_N_per_m", positive=True)
    c = _require_float(args, "damping_N_s_per_m", non_negative=True)
    force_N = _require_float(args, "force_N")
    x0 = _require_float(args, "initial_displacement_m")

    omega_n = math.sqrt(k / m)
    f_n = omega_n / (2.0 * math.pi)
    zeta = c / (2.0 * math.sqrt(k * m))
    x_eq = force_N / k

    cycles = f_n * duration_s
    if cycles > MAX_OSCILLATION_CYCLES:
        raise _ValidationError(
            f"Requested {cycles:.0f} natural oscillation cycles exceeds the step cap ({MAX_OSCILLATION_CYCLES} cycles)."
        )

    assumptions = [
        "1-DOF linear spring-mass-damper: m * x'' + c * x' + k * x = F (constant step force for t >= 0).",
        "Initial velocity is zero (v(0) = 0 m/s); constant linear stiffness and viscous damping.",
        "Settling time uses a 2% band around equilibrium x_eq = F / k, verified by Lyapunov energy envelope so zero crossings are never mistaken for settling.",
        "Computational prediction from an idealised ODE model, not a tested mechanical assembly.",
    ]

    period = 1.0 / f_n
    base_step = min(duration_s / 50.0, period / 20.0)
    if duration_s / max(base_step, 1e-12) > MAX_STEPS:
        raise _ValidationError(f"Simulation requires more than {MAX_STEPS} steps.")

    def run_once(rtol: float, atol: float, max_step: float):
        def rhs(_t: float, state: np.ndarray) -> List[float]:
            x = float(state[0])
            v = float(state[1])
            acc = (force_N - c * v - k * x) / m
            return [v, acc]

        def ev_turn(_t: float, state: np.ndarray) -> float:
            return float(state[1])

        ev_turn.terminal = False  # type: ignore[attr-defined]
        ev_turn.direction = 0  # type: ignore[attr-defined]

        sol = solve_ivp(
            _bounded_rhs(rhs),
            (0.0, duration_s),
            [x0, 0.0],
            method="RK45",
            events=[ev_turn],
            dense_output=True,
            rtol=rtol,
            atol=atol,
            max_step=max_step,
        )
        if not sol.success:
            raise _StepLimitError(f"Spring-mass-damper solver failed: {sol.message}")

        end_state = np.asarray(sol.y[:, -1], dtype=float)
        x_end = float(end_state[0])
        v_end = float(end_state[1])

        t_grid = _sample_times(duration_s)
        y_grid = sol.sol(t_grid)

        candidates = [x0, x_end] + [float(v) for v in y_grid[0]]
        if len(sol.y_events[0]) > 0:
            candidates.extend(float(row[0]) for row in sol.y_events[0])
        # Peak displacement: extremum with largest magnitude (positive wins exact ties).
        peak = max(candidates, key=lambda val: (abs(val), val))

        delta0 = abs(x0 - x_eq)
        settling_time: Optional[float]
        if delta0 <= 1e-12:
            settling_time = 0.0
            stopped = "duration_reached"
        elif c == 0.0:
            settling_time = None
            stopped = "duration_reached: settling was not reached within duration_s (undamped oscillator)"
        else:
            band = 0.02 * delta0
            # Energy-equivalent amplitude monotonically decreases because dE/dt = -c*v^2 <= 0.
            env_end = math.hypot(x_end - x_eq, v_end / omega_n)
            if env_end > band:
                settling_time = None
                stopped = "duration_reached: settling was not reached within duration_s"
            else:
                n_fine = min(max(2000, int(cycles * 80)), 20_000)
                t_fine = np.linspace(0.0, duration_s, n_fine, dtype=float)
                err_fine = np.abs(sol.sol(t_fine)[0] - x_eq)
                outside = np.where(err_fine > band)[0]
                if len(outside) == 0:
                    settling_time = 0.0
                else:
                    last_out = int(outside[-1])
                    if last_out >= n_fine - 1:
                        settling_time = None
                        stopped = "duration_reached: settling was not reached within duration_s"
                    else:
                        t_lo = float(t_fine[last_out])
                        t_hi = float(t_fine[last_out + 1])
                        try:
                            settling_time = float(
                                brentq(lambda tau: abs(float(sol.sol(tau)[0]) - x_eq) - band, t_lo, t_hi)
                            )
                        except ValueError:
                            settling_time = t_hi
                        stopped = "duration_reached"
                if settling_time is not None:
                    stopped = "duration_reached"

        figs: Dict[str, Optional[float]] = {
            "peak_displacement_m": _clean_float(peak),
            "final_displacement_m": _clean_float(x_end),
            "settling_time_s": None if settling_time is None else _clean_float(settling_time),
            "natural_frequency_hz": _clean_float(f_n),
            "damping_ratio": _clean_float(zeta),
        }
        series_out = {
            "t_s": [round(float(v), 6) for v in t_grid],
            "displacement_m": [round(float(v), 6) for v in y_grid[0]],
            "velocity_m_s": [round(float(v), 6) for v in y_grid[1]],
        }
        return figs, series_out, end_state, stopped

    base_figs, _, base_end, _ = run_once(1e-6, 1e-9, base_step)
    tight_figs, tight_series, tight_end, stopped = run_once(1e-9, 1e-12, base_step / 2.0)
    conv_pct = _compute_convergence_pct(base_figs, tight_figs, base_end, tight_end)
    return tight_figs, tight_series, conv_pct, stopped, assumptions


# -------------------------------------------------------------- lumped_thermal

def _simulate_lumped_thermal(args: Dict[str, Any], duration_s: float) -> Tuple[
    Dict[str, Optional[float]],
    Dict[str, List[float]],
    float,
    str,
    List[str],
]:
    c_th = _require_float(args, "heat_capacity_J_per_K", positive=True)
    power_W = _require_float(args, "power_W", non_negative=True)
    g_th = _require_float(args, "conductance_W_per_K", positive=True)
    ambient_C = _require_float(args, "ambient_C", min_val=ABSOLUTE_ZERO_C, max_val=MAX_TEMP_C)
    initial_C = _require_float(args, "initial_C", min_val=ABSOLUTE_ZERO_C, max_val=MAX_TEMP_C)

    tau = c_th / g_th
    assumptions = [
        "Single-node lumped capacitance model: C * dT/dt = P - G * (T - T_ambient) (assumes Biot number << 0.1).",
        "Constant heat input power, constant thermal conductance to fixed ambient, no radiative nonlinearity or phase change.",
        "Computational prediction from an idealised ODE model, not a tested thermal measurement.",
    ]

    method = "Radau" if (duration_s / tau) > 500.0 else "RK45"
    base_step = min(duration_s / 50.0, max(tau / 20.0, duration_s / 5_000.0))

    def run_once(rtol: float, atol: float, max_step: float):
        def rhs(_t: float, state: np.ndarray) -> List[float]:
            temp = float(state[0])
            return [(power_W - g_th * (temp - ambient_C)) / c_th]

        sol = solve_ivp(
            _bounded_rhs(rhs),
            (0.0, duration_s),
            [initial_C],
            method=method,
            dense_output=True,
            rtol=rtol,
            atol=atol,
            max_step=max_step,
        )
        if not sol.success:
            raise _StepLimitError(f"Thermal solver failed: {sol.message}")

        end_state = np.asarray(sol.y[:, -1], dtype=float)
        t_grid = _sample_times(duration_s)
        temp_grid = np.asarray(sol.sol(t_grid)[0], dtype=float)
        final_temp = float(end_state[0])
        peak_temp = max(initial_C, final_temp, float(np.max(temp_grid)))

        figs: Dict[str, Optional[float]] = {
            "peak_temperature_C": _clean_float(peak_temp),
            "final_temperature_C": _clean_float(final_temp),
            "time_constant_s": _clean_float(tau),
        }
        series_out = {
            "t_s": [round(float(v), 6) for v in t_grid],
            "temperature_C": [round(float(v), 6) for v in temp_grid],
        }
        return figs, series_out, end_state, "duration_reached"

    base_figs, _, base_end, _ = run_once(1e-6, 1e-9, base_step)
    tight_figs, tight_series, tight_end, stopped = run_once(1e-9, 1e-12, base_step / 2.0)
    conv_pct = _compute_convergence_pct(base_figs, tight_figs, base_end, tight_end)
    return tight_figs, tight_series, conv_pct, stopped, assumptions


# ----------------------------------------------------------- battery_discharge

def _simulate_battery_discharge(args: Dict[str, Any], duration_s: float) -> Tuple[
    Dict[str, Optional[float]],
    Dict[str, List[float]],
    float,
    str,
    List[str],
]:
    capacity_Ah = _require_float(args, "capacity_Ah", positive=True)
    v_nom = _require_float(args, "nominal_voltage_V", positive=True)
    r_int = _require_float(args, "internal_resistance_ohm", non_negative=True)
    load_W = _require_float(args, "load_W", positive=True)
    v_cutoff = _require_float(args, "cutoff_voltage_V", positive=True)
    if v_cutoff >= v_nom:
        raise _ValidationError("cutoff_voltage_V must be strictly less than nominal_voltage_V")

    q_coulombs = capacity_Ah * 3600.0

    assumptions = [
        "Linear open-circuit voltage model V_oc(SoC) = V_nominal * (0.85 + 0.30 * SoC) starting from 100% SoC (ignores non-linear end-of-discharge knee and chemistry plateau).",
        "Constant ohmic series internal resistance (no polarization RC recovery, no temperature/SoC/C-rate dependence).",
        "Constant-power load P = V_terminal * I with 100% converter efficiency; current rises as terminal voltage falls.",
        "No Peukert capacity derating, self-discharge, thermal coupling, or cycle aging.",
        "Computational prediction from a simplified lumped battery model, not a tested cell discharge.",
    ]

    def v_oc(soc: float) -> float:
        return v_nom * (0.85 + 0.30 * soc)

    def disc_at(soc: float) -> float:
        voc = v_oc(soc)
        return voc * voc - 4.0 * r_int * load_W

    def v_term_and_current(soc: float) -> Tuple[float, float]:
        voc = v_oc(soc)
        if r_int == 0.0:
            return voc, load_W / voc
        d = max(0.0, voc * voc - 4.0 * r_int * load_W)
        root = math.sqrt(d)
        current = (voc - root) / (2.0 * r_int)
        v_term = 0.5 * (voc + root)
        return v_term, current

    # Check t = 0 feasibility before integrating.
    if r_int > 0.0 and disc_at(1.0) < 0.0:
        figures: Dict[str, Optional[float]] = {
            "runtime_s": 0.0,
            "energy_delivered_Wh": 0.0,
            "final_voltage_V": 0.0,
        }
        series = {"t_s": [0.0], "soc": [1.0], "voltage_V": [0.0], "current_A": [0.0]}
        return figures, series, 0.0, "voltage_collapse", assumptions

    v_term0, i0 = v_term_and_current(1.0)
    if v_term0 <= v_cutoff:
        figures = {
            "runtime_s": 0.0,
            "energy_delivered_Wh": 0.0,
            "final_voltage_V": _clean_float(v_term0),
        }
        series = {
            "t_s": [0.0],
            "soc": [1.0],
            "voltage_V": [round(v_term0, 6)],
            "current_A": [round(i0, 6)],
        }
        return figures, series, 0.0, "cutoff_voltage_reached", assumptions

    def run_once(rtol: float, atol: float, max_step: float):
        def rhs(_t: float, state: np.ndarray) -> List[float]:
            soc_safe = max(0.0, float(state[0]))
            _, current = v_term_and_current(soc_safe)
            return [-current / q_coulombs]

        def ev_cutoff(_t: float, state: np.ndarray) -> float:
            soc = float(state[0])
            voc = v_oc(soc)
            if r_int == 0.0:
                return voc - v_cutoff
            d = voc * voc - 4.0 * r_int * load_W
            if d < 0.0:
                return 0.5 * voc - v_cutoff
            return 0.5 * (voc + math.sqrt(d)) - v_cutoff

        ev_cutoff.terminal = True  # type: ignore[attr-defined]
        ev_cutoff.direction = -1  # type: ignore[attr-defined]

        def ev_empty(_t: float, state: np.ndarray) -> float:
            return float(state[0])

        ev_empty.terminal = True  # type: ignore[attr-defined]
        ev_empty.direction = -1  # type: ignore[attr-defined]

        events: List[Any] = [ev_cutoff, ev_empty]
        if r_int > 0.0:
            def ev_collapse(_t: float, state: np.ndarray) -> float:
                return disc_at(float(state[0]))

            ev_collapse.terminal = True  # type: ignore[attr-defined]
            ev_collapse.direction = -1  # type: ignore[attr-defined]
            events.append(ev_collapse)

        sol = solve_ivp(
            _bounded_rhs(rhs),
            (0.0, duration_s),
            [1.0],
            method="RK45",
            events=events,
            dense_output=True,
            rtol=rtol,
            atol=atol,
            max_step=max_step,
        )
        if not sol.success:
            raise _StepLimitError(f"Battery discharge solver failed: {sol.message}")

        triggered: List[Tuple[float, str, float]] = []
        event_names = ["cutoff_voltage_reached", "soc_depleted", "voltage_collapse"]
        for idx, ev_times in enumerate(sol.t_events):
            if len(ev_times) > 0:
                triggered.append((float(ev_times[0]), event_names[idx], float(sol.y_events[idx][0][0])))

        if triggered:
            triggered.sort(key=lambda item: item[0])
            t_end, stopped, soc_end = triggered[0]
            soc_end = max(0.0, soc_end)
            runtime_s: Optional[float] = _clean_float(t_end)
        else:
            t_end = float(sol.t[-1])
            soc_end = max(0.0, float(sol.y[0, -1]))
            runtime_s = None
            stopped = "duration_reached: cutoff voltage was not reached within duration_s"

        v_end, _ = v_term_and_current(soc_end)
        energy_Wh = load_W * t_end / 3600.0
        end_state = np.array([soc_end, v_end], dtype=float)

        t_grid = _sample_times(t_end)
        soc_grid = np.clip(np.asarray(sol.sol(t_grid)[0], dtype=float), 0.0, 1.0)
        voltages: List[float] = []
        currents: List[float] = []
        for s in soc_grid:
            vt, curr = v_term_and_current(float(s))
            voltages.append(round(vt, 6))
            currents.append(round(curr, 6))

        figs: Dict[str, Optional[float]] = {
            "runtime_s": runtime_s,
            "energy_delivered_Wh": _clean_float(energy_Wh),
            "final_voltage_V": _clean_float(v_end),
        }
        series_out = {
            "t_s": [round(float(v), 6) for v in t_grid],
            "soc": [round(float(v), 6) for v in soc_grid],
            "voltage_V": voltages,
            "current_A": currents,
        }
        return figs, series_out, end_state, stopped

    base_step = max(duration_s / 50.0, 1e-6)
    base_figs, _, base_end, _ = run_once(1e-6, 1e-9, base_step)
    tight_figs, tight_series, tight_end, stopped = run_once(1e-9, 1e-12, base_step / 2.0)
    conv_pct = _compute_convergence_pct(base_figs, tight_figs, base_end, tight_end)
    return tight_figs, tight_series, conv_pct, stopped, assumptions


# ------------------------------------------------------------------ entrypoint

_RUNNERS = {
    "motion": _simulate_motion,
    "spring_mass_damper": _simulate_spring_mass_damper,
    "lumped_thermal": _simulate_lumped_thermal,
    "battery_discharge": _simulate_battery_discharge,
}


def simulate_dynamics(args: Dict[str, Any]) -> Dict[str, Any]:
    if not isinstance(args, dict):
        return {"error": "dynamics args must be a JSON object"}
    kind = args.get("kind")
    if not isinstance(kind, str) or kind not in _RUNNERS:
        allowed = ", ".join(sorted(_RUNNERS))
        return {"error": f"Unknown dynamics kind {kind!r}. Expected one of: {allowed}"}
    try:
        duration_s = _require_float(args, "duration_s", positive=True, max_val=MAX_DURATION_S)
        limit = _validate_limit(kind, args.get("limit"))
        figures, series, convergence_pct, stopped_because, assumptions = _RUNNERS[kind](args, duration_s)
    except (_ValidationError, _StepLimitError) as exc:
        return {"error": str(exc)}

    verdict, verdict_reason = _evaluate_verdict(figures, limit, duration_s)
    reply: Dict[str, Any] = {
        "kind": kind,
        "figures": figures,
        "series": series,
        "convergence_pct": convergence_pct,
        "verdict": verdict,
        "verdict_reason": verdict_reason,
        "stopped_because": stopped_because,
        "assumptions": assumptions,
    }
    if limit is not None:
        reply["limit"] = limit
    return reply
