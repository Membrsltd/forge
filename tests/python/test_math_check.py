import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "tools", "lab-runner")))

import math_check


class TestMathCheck(unittest.TestCase):
    def test_math_solve_quadratic_real_roots(self):
        # (x - 2)(x - 3) = x^2 - 5x + 6 = 0 -> roots 2 and 3
        res = math_check.math_solve({"equation": "x^2 - 5*x + 6 = 0", "unknown": "x"})
        self.assertNotIn("error", res)
        roots = sorted(sol["numeric"] for sol in res["solutions"])
        self.assertEqual(len(roots), 2)
        self.assertAlmostEqual(roots[0], 2.0, places=9)
        self.assertAlmostEqual(roots[1], 3.0, places=9)

    def test_math_solve_complex_roots_and_numeric_only_filter(self):
        res = math_check.math_solve({"equation": "x^2 + 1 = 0", "unknown": "x"})
        self.assertEqual(len(res["solutions"]), 2)
        imags = sorted(sol["complex"][1] for sol in res["solutions"])
        self.assertAlmostEqual(imags[0], -1.0, places=9)
        self.assertAlmostEqual(imags[1], 1.0, places=9)

        real_only = math_check.math_solve({"equation": "x^2 + 1 = 0", "unknown": "x", "numeric_only": True})
        self.assertEqual(real_only["solutions"], [])

    def test_math_solve_rejects_hostile_input(self):
        res = math_check.math_solve({"equation": "__import__('os').system('id')", "unknown": "x"})
        self.assertIn("error", res)

    def test_math_calc_differentiate_integrate_limit(self):
        diff = math_check.math_calc({"operation": "differentiate", "expression": "x^3 + 2*x", "variable": "x"})
        self.assertEqual(diff["result_exact"], "3*x**2 + 2")

        integ = math_check.math_calc({"operation": "integrate", "expression": "3*x^2", "variable": "x"})
        self.assertEqual(integ["result_exact"], "x**3")

        lim = math_check.math_calc({"operation": "limit", "expression": "sin(x)/x", "variable": "x", "point": 0})
        self.assertEqual(lim["result_exact"], "1")

    def test_math_conjecture_proves_true_identity_and_inequality(self):
        identity = math_check.math_conjecture({"claim": "sin(x)**2 + cos(x)**2 = 1", "samples": 200})
        self.assertEqual(identity["verdict"], "proved")

        inequality = math_check.math_conjecture({"claim": "x**2 >= 0", "samples": 200})
        self.assertEqual(inequality["verdict"], "proved")

    def test_math_conjecture_refutes_false_claim_with_valid_counterexample(self):
        # x^2 > x is false for x in [0, 1].
        res = math_check.math_conjecture({
            "claim": "x**2 > x",
            "variables": {"x": [-2, 2]},
            "samples": 500,
        })
        self.assertEqual(res["verdict"], "refuted")
        cx = res["counterexample"]["x"]
        self.assertLessEqual(cx ** 2, cx)

    def test_math_conjecture_reports_excluded_point_on_cancellation(self):
        res = math_check.math_conjecture({"claim": "(x**2 - 1)/(x - 1) = x + 1", "samples": 200})
        self.assertEqual(res["verdict"], "proved")
        self.assertIn("x = 1", res.get("undefinedAt", []))

    def test_stats_power_known_sample_sizes(self):
        # Two-sample t-test (z-approx): d=0.5, alpha=0.05 (z=1.959964), power=0.80 (z=0.841621)
        # n = ceil(2 * ((1.959964 + 0.841621) / 0.5)^2) = ceil(62.791) = 63 per arm, 126 total.
        t_res = math_check.stats_power({"kind": "t_test", "effect_size": 0.5, "alpha": 0.05, "power": 0.8})
        self.assertEqual(t_res["sample_size_per_arm"], 63)
        self.assertEqual(t_res["total_sample_size"], 126)

        # Two-sample proportion (Fleiss): p1=0.2, p2=0.3, alpha=0.05, power=0.8
        # n = ceil(((1.959964*sqrt(0.375) + 0.841621*sqrt(0.37)) / 0.1)^2) = ceil(293.15) = 294 per arm.
        p_res = math_check.stats_power({"kind": "proportion", "p1": 0.2, "p2": 0.3, "alpha": 0.05, "power": 0.8})
        self.assertEqual(p_res["sample_size_per_arm"], 294)
        self.assertEqual(p_res["total_sample_size"], 588)

    def test_stats_power_rejects_invalid_parameters(self):
        self.assertIn("error", math_check.stats_power({"kind": "t_test", "effect_size": 0}))
        self.assertIn("error", math_check.stats_power({"kind": "proportion", "p1": 0.5, "p2": 0.5}))
        self.assertIn("error", math_check.stats_power({"kind": "unknown"}))

    def test_stats_distribution_normal(self):
        res = math_check.stats_distribution({
            "kind": "normal",
            "params": {"mean": 10.0, "sd": 2.0},
            "p_less_than": 10.0,
            "p_greater_than": 10.0,
        })
        self.assertAlmostEqual(res["mean"], 10.0, places=9)
        self.assertAlmostEqual(res["sd"], 2.0, places=9)
        self.assertAlmostEqual(res["median"], 10.0, places=9)
        self.assertAlmostEqual(res["p_less_than"]["probability"], 0.5, places=9)
        self.assertAlmostEqual(res["p_greater_than"]["probability"], 0.5, places=9)


if __name__ == "__main__":
    unittest.main()
