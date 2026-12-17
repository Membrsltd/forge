import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "tools", "lab-runner")))

import business_calc


class TestBusinessCalc(unittest.TestCase):
    def test_unit_economics_ltv_cac_payback_healthy(self):
        # ARPU = 100, GM = 80% -> monthly contribution = 80
        # churn = 0.04/month -> lifetime = 25 months -> LTV = 2000
        # CAC = 400 -> LTV/CAC = 5.0, payback = 400 / 80 = 5.0 months -> "healthy"
        res = business_calc.unit_economics({
            "arpu_per_month": 100.0,
            "gross_margin_pct": 80.0,
            "churn_per_month": 0.04,
            "cac": 400.0,
        })
        self.assertNotIn("error", res)
        self.assertEqual(res["monthly_contribution_margin"], 80.0)
        self.assertEqual(res["expected_lifetime_months"], 25.0)
        self.assertEqual(res["ltv"], 2000.0)
        self.assertEqual(res["ltv_to_cac"], 5.0)
        self.assertEqual(res["payback_months"], 5.0)
        self.assertEqual(res["verdict"], "healthy")

    def test_unit_economics_verdict_thresholds(self):
        # ARPU=100, GM=50% -> monthly_contribution=50, churn=0.05 -> lifetime=20, LTV=1000.
        base = {"arpu_per_month": 100.0, "gross_margin_pct": 50.0, "churn_per_month": 0.05}
        # CAC = 500 -> LTV/CAC = 2.0 (>= 1.5, < 3.0) -> "risky"
        risky = business_calc.unit_economics({**base, "cac": 500.0})
        self.assertEqual(risky["ltv_to_cac"], 2.0)
        self.assertEqual(risky["payback_months"], 10.0)
        self.assertEqual(risky["verdict"], "risky")

        # CAC = 800 -> LTV/CAC = 1.25 (< 1.5) -> "underwater"
        underwater = business_calc.unit_economics({**base, "cac": 800.0})
        self.assertEqual(underwater["ltv_to_cac"], 1.25)
        self.assertEqual(underwater["verdict"], "underwater")

        # High LTV/CAC (>= 3) but payback > 18 months -> "risky"
        # ARPU=100, GM=50% -> monthly=50, churn=0.01 -> LTV=5000, CAC=1000 -> LTV/CAC=5, payback=20 > 18
        slow_payback = business_calc.unit_economics({
            "arpu_per_month": 100.0,
            "gross_margin_pct": 50.0,
            "churn_per_month": 0.01,
            "cac": 1000.0,
        })
        self.assertEqual(slow_payback["ltv_to_cac"], 5.0)
        self.assertEqual(slow_payback["payback_months"], 20.0)
        self.assertEqual(slow_payback["verdict"], "risky")

    def test_unit_economics_zero_cac_and_invalid_inputs(self):
        zero_cac = business_calc.unit_economics({
            "arpu_per_month": 50.0,
            "gross_margin_pct": 80.0,
            "churn_per_month": 0.05,
            "cac": 0.0,
        })
        self.assertIsNone(zero_cac["ltv_to_cac"])
        self.assertEqual(zero_cac["payback_months"], 0.0)
        self.assertEqual(zero_cac["verdict"], "healthy")

        bad_cases = [
            {"arpu_per_month": 0, "gross_margin_pct": 70, "churn_per_month": 0.05, "cac": 100},
            {"arpu_per_month": 50, "gross_margin_pct": 0, "churn_per_month": 0.05, "cac": 100},
            {"arpu_per_month": 50, "gross_margin_pct": 105, "churn_per_month": 0.05, "cac": 100},
            {"arpu_per_month": 50, "gross_margin_pct": 70, "churn_per_month": 0, "cac": 100},
            {"arpu_per_month": 50, "gross_margin_pct": 70, "churn_per_month": 1.2, "cac": 100},
            {"arpu_per_month": 50, "gross_margin_pct": 70, "churn_per_month": 0.05, "cac": -10},
        ]
        for payload in bad_cases:
            with self.subTest(payload=payload):
                self.assertIn("error", business_calc.unit_economics(payload))

    def test_monte_carlo_tam_reproducible_for_same_seed(self):
        params = {
            "seed": 42,
            "trials": 2000,
            "currency": "USD",
            "population": {"low": 1_000_000, "likely": 2_000_000, "high": 5_000_000},
            "addressable_share": {"low": 0.05, "likely": 0.1, "high": 0.2},
            "spend_per_user_per_year": {"low": 20, "likely": 50, "high": 100},
            "sam_share": {"low": 0.1, "likely": 0.25, "high": 0.5},
            "som_share": {"low": 0.01, "likely": 0.05, "high": 0.1},
        }
        first = business_calc.monte_carlo_tam(params)
        second = business_calc.monte_carlo_tam(params)
        different = business_calc.monte_carlo_tam({**params, "seed": 99})
        self.assertEqual(first, second)
        self.assertNotEqual(first["tam"], different["tam"])
        self.assertEqual(first["currency"], "USD")
        self.assertEqual(first["trials"], 2000)

    def test_monte_carlo_tam_ordered_percentiles_and_funnel_monotonicity(self):
        res = business_calc.monte_carlo_tam({"seed": 12345, "trials": 5000})
        for stage in ("tam", "sam", "som"):
            stats = res[stage]
            self.assertLessEqual(stats["p5"], stats["median"])
            self.assertLessEqual(stats["median"], stats["p95"])
            self.assertGreater(stats["p5"], 0)
        # Since sam_share and som_share are in (0, 1), SOM <= SAM <= TAM at every summary quantile.
        for metric in ("p5", "median", "p95", "mean"):
            self.assertLessEqual(res["som"][metric], res["sam"][metric])
            self.assertLessEqual(res["sam"][metric], res["tam"][metric])

    def test_monte_carlo_tam_degenerate_ranges_match_exact_product(self):
        # When low == likely == high for every input, every sample is exact:
        # TAM = 1_000_000 * 0.1 * 50 = 5_000_000
        # SAM = 5_000_000 * 0.2 = 1_000_000
        # SOM = 1_000_000 * 0.1 = 100_000
        res = business_calc.monte_carlo_tam({
            "seed": 1,
            "trials": 500,
            "population": {"low": 1_000_000, "likely": 1_000_000, "high": 1_000_000},
            "addressable_share": {"low": 0.1, "likely": 0.1, "high": 0.1},
            "spend_per_user_per_year": {"low": 50, "likely": 50, "high": 50},
            "sam_share": {"low": 0.2, "likely": 0.2, "high": 0.2},
            "som_share": {"low": 0.1, "likely": 0.1, "high": 0.1},
        })
        for metric in ("p5", "median", "p95", "mean"):
            self.assertEqual(res["tam"][metric], 5_000_000.0)
            self.assertEqual(res["sam"][metric], 1_000_000.0)
            self.assertEqual(res["som"][metric], 100_000.0)


if __name__ == "__main__":
    unittest.main()
