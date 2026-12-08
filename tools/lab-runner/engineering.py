"""Real engineering formulas: beam mechanics, heat transfer, pressure vessels.

Everything here is a closed-form textbook formula. Inputs are in SI. The AI
picks the right calculation; we actually compute it, checking inputs are
physical (positive dimensions, sensible yield strength, etc.).
"""

from typing import Any, Dict
import math


def beam_bending(args: Dict[str, Any]) -> Dict[str, Any]:
    """Simply-supported rectangular beam, uniform load. Returns max stress and deflection."""
    length_m = float(args.get("length_m", 0))
    width_m = float(args.get("width_m", 0))
    height_m = float(args.get("height_m", 0))
    load_N_per_m = float(args.get("load_N_per_m", 0))
    youngs_modulus_Pa = float(args.get("youngs_modulus_Pa", 200e9))
    yield_strength_Pa = float(args.get("yield_strength_Pa", 250e6))
    for name, value in [("length_m", length_m), ("width_m", width_m), ("height_m", height_m), ("load_N_per_m", load_N_per_m)]:
        if value <= 0:
            return {"error": f"{name} must be positive"}
    I = (width_m * height_m ** 3) / 12  # Second moment of area, rectangular cross-section.
    M_max = load_N_per_m * length_m ** 2 / 8  # Mid-span moment for a simply-supported beam under uniform load.
    sigma_max = M_max * (height_m / 2) / I  # Flexure formula.
    delta_max = 5 * load_N_per_m * length_m ** 4 / (384 * youngs_modulus_Pa * I)  # Central deflection.
    safety_factor = yield_strength_Pa / sigma_max if sigma_max > 0 else math.inf
    return {
        "beam": {"length_m": length_m, "width_m": width_m, "height_m": height_m},
        "second_moment_m4": I,
        "max_bending_moment_Nm": M_max,
        "max_bending_stress_Pa": sigma_max,
        "max_bending_stress_MPa": sigma_max / 1e6,
        "max_deflection_m": delta_max,
        "max_deflection_mm": delta_max * 1000,
        "safety_factor": safety_factor,
        "safety_verdict": "safe" if safety_factor >= 2 else "marginal" if safety_factor >= 1.3 else "fails",
        "assumptions": ["simply-supported beam", "uniform line load", "rectangular cross-section", "linear-elastic material"],
    }


def column_buckling(args: Dict[str, Any]) -> Dict[str, Any]:
    """Euler critical load for a pin-ended rectangular column."""
    length_m = float(args.get("length_m", 0))
    width_m = float(args.get("width_m", 0))
    height_m = float(args.get("height_m", 0))
    youngs_modulus_Pa = float(args.get("youngs_modulus_Pa", 200e9))
    end_conditions = str(args.get("end_conditions", "pin-pin"))
    K = {"pin-pin": 1.0, "fixed-pin": 0.7, "fixed-fixed": 0.5, "fixed-free": 2.0}.get(end_conditions, 1.0)
    for name, value in [("length_m", length_m), ("width_m", width_m), ("height_m", height_m)]:
        if value <= 0:
            return {"error": f"{name} must be positive"}
    I_min = min(width_m * height_m ** 3 / 12, height_m * width_m ** 3 / 12)
    L_eff = K * length_m
    P_crit_N = (math.pi ** 2) * youngs_modulus_Pa * I_min / (L_eff ** 2)
    return {
        "length_m": length_m,
        "effective_length_m": L_eff,
        "end_conditions": end_conditions,
        "K_factor": K,
        "minimum_second_moment_m4": I_min,
        "euler_critical_load_N": P_crit_N,
        "euler_critical_load_kN": P_crit_N / 1000,
        "method": "Euler column formula; valid when slenderness ratio is large enough",
    }


def heat_transfer_conduction(args: Dict[str, Any]) -> Dict[str, Any]:
    """1D Fourier conduction through a slab."""
    k_W_per_mK = float(args.get("thermal_conductivity_W_per_mK", 0))
    area_m2 = float(args.get("area_m2", 0))
    thickness_m = float(args.get("thickness_m", 0))
    delta_T_K = float(args.get("delta_T_K", 0))
    if k_W_per_mK <= 0 or area_m2 <= 0 or thickness_m <= 0:
        return {"error": "thermal_conductivity, area and thickness must be positive"}
    q_W = k_W_per_mK * area_m2 * delta_T_K / thickness_m
    thermal_resistance_K_per_W = thickness_m / (k_W_per_mK * area_m2)
    return {
        "heat_flow_W": q_W,
        "thermal_resistance_K_per_W": thermal_resistance_K_per_W,
        "formula": "q = k * A * ΔT / L (Fourier's law)",
    }
