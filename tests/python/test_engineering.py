import math
import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "tools", "lab-runner")))

import engineering


class TestEngineering(unittest.TestCase):
    def test_beam_bending_stress_deflection_and_safety_factor(self):
        # Simply-supported rectangular beam: L=2 m, b=0.05 m, h=0.1 m, w=1000 N/m,
        # E=200 GPa, sigma_y=250 MPa.
        # I = b*h^3/12 = 0.05 * 0.001 / 12 = 1/240000 m^4
        # M_max = w*L^2/8 = 1000 * 4 / 8 = 500 N*m
        # sigma_max = M_max * (h/2) / I = 500 * 0.05 / (1/240000) = 6e6 Pa (6 MPa)
        # delta_max = 5 * w * L^4 / (384 * E * I) = 80000 / 320e6 = 0.00025 m (0.25 mm)
        # safety_factor = 250e6 / 6e6 = 41.6666667 -> "safe"
        res = engineering.beam_bending({
            "length_m": 2.0,
            "width_m": 0.05,
            "height_m": 0.1,
            "load_N_per_m": 1000.0,
            "youngs_modulus_Pa": 200e9,
            "yield_strength_Pa": 250e6,
        })
        self.assertNotIn("error", res)
        self.assertAlmostEqual(res["second_moment_m4"], 1.0 / 240000.0, places=12)
        self.assertAlmostEqual(res["max_bending_moment_Nm"], 500.0, places=9)
        self.assertAlmostEqual(res["max_bending_stress_Pa"], 6e6, places=6)
        self.assertAlmostEqual(res["max_bending_stress_MPa"], 6.0, places=9)
        self.assertAlmostEqual(res["max_deflection_m"], 0.00025, places=12)
        self.assertAlmostEqual(res["max_deflection_mm"], 0.25, places=9)
        self.assertAlmostEqual(res["safety_factor"], 250.0 / 6.0, places=6)
        self.assertEqual(res["safety_verdict"], "safe")

    def test_beam_bending_verdict_boundaries_at_1_3_and_2(self):
        # Base beam has sigma_max = 6 MPa.
        base = {
            "length_m": 2.0,
            "width_m": 0.05,
            "height_m": 0.1,
            "load_N_per_m": 1000.0,
            "youngs_modulus_Pa": 200e9,
        }
        cases = [
            (12.0e6, 2.0, "safe"),       # SF == 2.0 -> safe
            (11.94e6, 1.99, "marginal"), # SF < 2.0 and >= 1.3 -> marginal
            (7.8e6, 1.3, "marginal"),    # SF == 1.3 -> marginal
            (7.74e6, 1.29, "fails"),     # SF < 1.3 -> fails
        ]
        for yield_pa, expected_sf, expected_verdict in cases:
            with self.subTest(yield_pa=yield_pa, expected_verdict=expected_verdict):
                res = engineering.beam_bending({**base, "yield_strength_Pa": yield_pa})
                self.assertAlmostEqual(res["safety_factor"], expected_sf, places=6)
                self.assertEqual(res["safety_verdict"], expected_verdict)

    def test_column_buckling_euler_load_for_each_end_condition(self):
        # L=2 m, b=0.04 m, h=0.08 m, E=200 GPa
        # I_min = 0.08 * 0.04^3 / 12 = 5.12e-6 / 12 m^4
        # P_crit = pi^2 * E * I_min / (K * L)^2
        L, b, h, E = 2.0, 0.04, 0.08, 200e9
        I_min = h * (b ** 3) / 12.0
        for condition, expected_K in [
            ("pin-pin", 1.0),
            ("fixed-pin", 0.7),
            ("fixed-fixed", 0.5),
            ("fixed-free", 2.0),
        ]:
            with self.subTest(end_conditions=condition):
                res = engineering.column_buckling({
                    "length_m": L,
                    "width_m": b,
                    "height_m": h,
                    "youngs_modulus_Pa": E,
                    "end_conditions": condition,
                })
                expected_P = (math.pi ** 2) * E * I_min / ((expected_K * L) ** 2)
                self.assertAlmostEqual(res["K_factor"], expected_K, places=9)
                self.assertAlmostEqual(res["effective_length_m"], expected_K * L, places=9)
                self.assertAlmostEqual(res["minimum_second_moment_m4"], I_min, places=14)
                self.assertAlmostEqual(res["euler_critical_load_N"], expected_P, places=3)
                self.assertAlmostEqual(res["euler_critical_load_kN"], expected_P / 1000.0, places=6)

    def test_heat_transfer_conduction_fouriers_law(self):
        # k=50 W/(m*K), A=2 m^2, L=0.1 m, dT=25 K
        # q = k*A*dT/L = 25000 W; R_th = L/(k*A) = 0.001 K/W
        res = engineering.heat_transfer_conduction({
            "thermal_conductivity_W_per_mK": 50.0,
            "area_m2": 2.0,
            "thickness_m": 0.1,
            "delta_T_K": 25.0,
        })
        self.assertNotIn("error", res)
        self.assertAlmostEqual(res["heat_flow_W"], 25000.0, places=9)
        self.assertAlmostEqual(res["thermal_resistance_K_per_W"], 0.001, places=12)

    def test_beam_bending_rejects_non_positive_inputs(self):
        valid = {"length_m": 1.0, "width_m": 0.1, "height_m": 0.1, "load_N_per_m": 100.0}
        for field in ("length_m", "width_m", "height_m", "load_N_per_m"):
            for bad in (0, -1.0):
                with self.subTest(field=field, bad=bad):
                    res = engineering.beam_bending({**valid, field: bad})
                    self.assertIn("error", res)

    def test_column_buckling_rejects_non_positive_dimensions(self):
        valid = {"length_m": 2.0, "width_m": 0.05, "height_m": 0.05}
        for field in ("length_m", "width_m", "height_m"):
            with self.subTest(field=field):
                res = engineering.column_buckling({**valid, field: 0.0})
                self.assertIn("error", res)

    def test_conduction_rejects_non_positive_parameters(self):
        valid = {
            "thermal_conductivity_W_per_mK": 10.0,
            "area_m2": 1.0,
            "thickness_m": 0.05,
            "delta_T_K": 20.0,
        }
        for field in ("thermal_conductivity_W_per_mK", "area_m2", "thickness_m"):
            with self.subTest(field=field):
                res = engineering.heat_transfer_conduction({**valid, field: -0.5})
                self.assertIn("error", res)


if __name__ == "__main__":
    unittest.main()
