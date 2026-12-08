"""Real business and market-size arithmetic.

- monte_carlo_tam: top-down TAM/SAM/SOM with uncertainty ranges, returns distribution.
- unit_economics: CAC / LTV / payback / gross margin from unit inputs.
- Monte Carlo done with the same triangular sampler used by the numerical-tests
  engine so answers are comparable.
"""

from typing import Any, Dict
import math
import numpy as np


def _triangular(rng: np.random.Generator, low: float, likely: float, high: float, size: int) -> np.ndarray:
    low, high = (low, high) if high >= low else (high, low)
    likely = max(low, min(high, likely))
    if high == low:
        return np.full(size, low)
    return rng.triangular(low, likely, high, size)


def monte_carlo_tam(args: Dict[str, Any]) -> Dict[str, Any]:
    """TAM = population × addressable share × annual_spend_per_user; SAM/SOM apply further shares.

    Each input is {"low": x, "likely": y, "high": z}; result is a distribution over revenue
    at each stage, with p5/median/p95 so the user can see the real spread.
    """
    seed = int(args.get("seed", 20240601))
    trials = int(args.get("trials", 20000))
    trials = max(100, min(trials, 100000))
    rng = np.random.default_rng(seed)

    def column(key: str, default_low: float, default_likely: float, default_high: float) -> np.ndarray:
        raw = args.get(key) or {}
        low = float(raw.get("low", default_low))
        likely = float(raw.get("likely", default_likely))
        high = float(raw.get("high", default_high))
        return _triangular(rng, low, likely, high, trials)

    population = column("population", 1_000_000, 10_000_000, 50_000_000)
    addressable_share = column("addressable_share", 0.01, 0.05, 0.15)
    spend_per_user = column("spend_per_user_per_year", 10, 50, 200)
    sam_share = column("sam_share", 0.05, 0.2, 0.4)
    som_share = column("som_share", 0.001, 0.01, 0.05)

    tam = population * addressable_share * spend_per_user
    sam = tam * sam_share
    som = sam * som_share

    def summarise(samples: np.ndarray) -> Dict[str, float]:
        return {
            "p5": round(float(np.percentile(samples, 5)), 0),
            "median": round(float(np.percentile(samples, 50)), 0),
            "p95": round(float(np.percentile(samples, 95)), 0),
            "mean": round(float(samples.mean()), 0),
        }

    return {
        "trials": trials,
        "currency": str(args.get("currency") or "GBP"),
        "tam": summarise(tam),
        "sam": summarise(sam),
        "som": summarise(som),
    }


def unit_economics(args: Dict[str, Any]) -> Dict[str, Any]:
    """Compute LTV, payback months, LTV/CAC, gross margin.

    Expects: arpu_per_month, gross_margin_pct (0-100), churn_per_month (0-1), cac.
    """
    arpu = float(args.get("arpu_per_month", 0))
    gm = float(args.get("gross_margin_pct", 70)) / 100
    churn = float(args.get("churn_per_month", 0.03))
    cac = float(args.get("cac", 0))
    if arpu <= 0 or churn <= 0 or churn > 1 or gm <= 0 or gm > 1 or cac < 0:
        return {"error": "arpu, gross_margin_pct, churn_per_month must be positive with gm<=100 and churn<=1; cac must be >=0"}
    monthly_contribution = arpu * gm
    lifetime_months = 1 / churn
    ltv = monthly_contribution * lifetime_months
    payback_months = cac / monthly_contribution if monthly_contribution > 0 else math.inf
    verdict = "healthy" if ltv >= 3 * cac and payback_months <= 18 else ("risky" if ltv >= 1.5 * cac else "underwater")
    return {
        "arpu_per_month": arpu,
        "gross_margin_pct": round(gm * 100, 1),
        "churn_per_month": churn,
        "cac": cac,
        "monthly_contribution_margin": round(monthly_contribution, 2),
        "expected_lifetime_months": round(lifetime_months, 1),
        "ltv": round(ltv, 2),
        "ltv_to_cac": round(ltv / cac if cac > 0 else math.inf, 2) if cac > 0 else None,
        "payback_months": round(payback_months, 1),
        "verdict": verdict,
    }
