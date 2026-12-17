import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "tools", "lab-runner")))

import physics_check


class TestPhysicsCheck(unittest.TestCase):
    def test_matching_dimensions_force_times_distance_equals_energy(self):
        # 10 N * 2 m = 20 J
        res = physics_check.check({"formula": "10 * N * 2 * m", "target": "20 * J"})
        self.assertNotIn("error", res)
        self.assertTrue(res["dimensions_match"])
        self.assertTrue(res["within_tolerance"])
        self.assertAlmostEqual(res["ratio_actual_over_target"], 1.0, places=6)
        self.assertAlmostEqual(res["si_magnitude"], 20.0, places=6)

    def test_matching_dimensions_force_over_area_equals_pressure(self):
        # 100 N / (2 m^2) = 50 Pa
        res = physics_check.check({"formula": "100 * N / (2 * m**2)", "target": "50 * Pa"})
        self.assertNotIn("error", res)
        self.assertTrue(res["dimensions_match"])
        self.assertTrue(res["within_tolerance"])
        self.assertAlmostEqual(res["ratio_actual_over_target"], 1.0, places=6)

    def test_kinetic_energy_with_substitutions(self):
        # 0.5 * (2 kg) * (3 m/s)^2 = 9 J
        res = physics_check.check({
            "formula": "0.5 * mass * vel**2",
            "substitutions": {"mass": "2 * kg", "vel": "3 * m / s"},
            "target": "9 * J",
        })
        self.assertNotIn("error", res)
        self.assertTrue(res["dimensions_match"])
        self.assertTrue(res["within_tolerance"])
        self.assertAlmostEqual(res["ratio_actual_over_target"], 1.0, places=6)

    def test_mismatching_dimensions_rejected(self):
        # Velocity (m/s) vs acceleration (m/s^2)
        res = physics_check.check({"formula": "10 * m / s", "target": "10 * m / s**2"})
        self.assertNotIn("error", res)
        self.assertFalse(res["dimensions_match"])
        self.assertFalse(res["within_tolerance"])
        self.assertIsNone(res["ratio_actual_over_target"])

        # Mass (kg) vs force (N)
        res2 = physics_check.check({"formula": "5 * kg", "target": "5 * N"})
        self.assertFalse(res2["dimensions_match"])
        self.assertFalse(res2["within_tolerance"])

    def test_tolerance_boundary_in_and_out(self):
        # 4% above target with 5% tolerance -> within_tolerance True
        inside = physics_check.check({"formula": "10.4 * J", "target": "10 * J", "tolerance_pct": 5})
        self.assertTrue(inside["dimensions_match"])
        self.assertTrue(inside["within_tolerance"])
        self.assertAlmostEqual(inside["ratio_actual_over_target"], 1.04, places=6)

        # 10% above target with 5% tolerance -> within_tolerance False
        outside = physics_check.check({"formula": "11.0 * J", "target": "10 * J", "tolerance_pct": 5})
        self.assertTrue(outside["dimensions_match"])
        self.assertFalse(outside["within_tolerance"])
        self.assertAlmostEqual(outside["ratio_actual_over_target"], 1.1, places=6)

    def test_refuses_hostile_import_expressions(self):
        for expr in [
            "__import__('os').system('echo pwned')",
            "__import__('sys')",
            "eval('1 + 1')",
            "open('/etc/passwd')",
        ]:
            with self.subTest(expr=expr):
                res = physics_check.check({"formula": expr})
                self.assertIn("error", res)

    def test_refuses_attribute_access_and_dunder_names(self):
        for expr in [
            "sqrt.__builtins__",
            "(1).__class__.__mro__",
            "m.__class__",
            "__builtins__",
            "__name__",
            "sqrt.__globals__",
        ]:
            with self.subTest(expr=expr):
                res = physics_check.check({"formula": expr})
                self.assertIn("error", res)

    def test_refuses_hostile_substitutions_targets_and_huge_exponents(self):
        # Dunder substitution name
        res = physics_check.check({"formula": "1 * m", "substitutions": {"__init__": "1 * m"}})
        self.assertIn("error", res)

        # Overriding allowed function name
        res = physics_check.check({"formula": "sqrt(4) * m", "substitutions": {"sqrt": "1 * m"}})
        self.assertIn("error", res)

        # Hostile substitution value
        res = physics_check.check({"formula": "x", "substitutions": {"x": "__import__('os')"}})
        self.assertIn("error", res)

        # Hostile target
        res = physics_check.check({"formula": "1 * m", "target": "sqrt.__builtins__"})
        self.assertIn("target_error", res)

        # Excessive exponent
        res = physics_check.check({"formula": "2 ** 1000 * m"})
        self.assertIn("error", res)


if __name__ == "__main__":
    unittest.main()
