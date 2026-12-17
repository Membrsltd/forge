import math
import os
import sys
import unittest

LAB_RUNNER_DIR = os.path.abspath(
    os.path.join(os.path.dirname(__file__), "..", "..", "tools", "lab-runner")
)
if LAB_RUNNER_DIR not in sys.path:
    sys.path.insert(0, LAB_RUNNER_DIR)


G = 9.80665


class TestDynamicsLab(unittest.TestCase):
    def setUp(self):
        import dynamics
        import runner

        self.dynamics = dynamics
        self.runner = runner

    def test_probe_reports_can_dynamics(self):
        info = self.runner.probe()
        self.assertTrue(info.get("can_dynamics"))
        self.assertIn("dynamics", self.runner.COMMANDS)

    def test_motion_drag_free_fall_closed_form(self):
        h = 20.0
        res = self.dynamics.simulate_dynamics(
            {
                "kind": "motion",
                "mass_kg": 1.0,
                "initial_height_m": h,
                "initial_speed_m_s": 0.0,
                "launch_angle_deg": 0.0,
                "drag_coefficient": 0.0,
                "area_m2": 0.01,
                "fluid_density_kg_m3": 1.225,
                "duration_s": 10.0,
            }
        )
        self.assertNotIn("error", res)
        self.assertEqual(res["kind"], "motion")
        expected_t = math.sqrt(2.0 * h / G)
        expected_v = math.sqrt(2.0 * G * h)
        self.assertAlmostEqual(res["figures"]["flight_time_s"], expected_t, places=4)
        self.assertAlmostEqual(res["figures"]["impact_speed_m_s"], expected_v, places=3)
        self.assertAlmostEqual(res["figures"]["max_height_m"], h, places=4)
        self.assertAlmostEqual(res["figures"]["range_m"], 0.0, places=5)
        self.assertIsNone(res["verdict"])
        self.assertNotIn("limit", res)
        self.assertTrue(res.get("verdict_reason"))
        self.assertEqual(res["stopped_because"], "ground_contact")
        self.assertLessEqual(len(res["series"]["t_s"]), 200)
        self.assertLess(res["convergence_pct"], 0.05)
        self.assertTrue(len(res["assumptions"]) > 0)

    def test_motion_angled_projectile_drag_free(self):
        v0 = 20.0
        angle = 45.0
        rad = math.radians(angle)
        res = self.dynamics.simulate_dynamics(
            {
                "kind": "motion",
                "mass_kg": 2.0,
                "initial_height_m": 0.0,
                "initial_speed_m_s": v0,
                "launch_angle_deg": angle,
                "drag_coefficient": 0.0,
                "area_m2": 0.05,
                "fluid_density_kg_m3": 1.225,
                "duration_s": 10.0,
            }
        )
        self.assertNotIn("error", res)
        expected_t = 2.0 * v0 * math.sin(rad) / G
        expected_range = (v0**2) * math.sin(2.0 * rad) / G
        expected_max_h = (v0 * math.sin(rad)) ** 2 / (2.0 * G)
        self.assertAlmostEqual(res["figures"]["flight_time_s"], expected_t, places=3)
        self.assertAlmostEqual(res["figures"]["range_m"], expected_range, places=3)
        self.assertAlmostEqual(res["figures"]["max_height_m"], expected_max_h, places=3)
        self.assertAlmostEqual(res["figures"]["impact_speed_m_s"], v0, places=3)

    def test_motion_terminal_velocity(self):
        m = 1.0
        cd = 1.0
        area = 0.1
        rho = 1.225
        v_terminal = math.sqrt(2.0 * m * G / (rho * cd * area))
        res = self.dynamics.simulate_dynamics(
            {
                "kind": "motion",
                "mass_kg": m,
                "initial_height_m": 2000.0,
                "initial_speed_m_s": 0.0,
                "launch_angle_deg": 0.0,
                "drag_coefficient": cd,
                "area_m2": area,
                "fluid_density_kg_m3": rho,
                "duration_s": 300.0,
            }
        )
        self.assertNotIn("error", res)
        self.assertEqual(res["stopped_because"], "ground_contact")
        self.assertAlmostEqual(res["figures"]["impact_speed_m_s"], v_terminal, delta=v_terminal * 0.005)

    def test_spring_mass_damper_undamped_frequency(self):
        m = 1.0
        k = (2.0 * math.pi * 2.0) ** 2  # f_n = 2.0 Hz
        res = self.dynamics.simulate_dynamics(
            {
                "kind": "spring_mass_damper",
                "mass_kg": m,
                "stiffness_N_per_m": k,
                "damping_N_s_per_m": 0.0,
                "force_N": 0.0,
                "initial_displacement_m": 0.5,
                "duration_s": 1.0,  # exactly 2 full periods
            }
        )
        self.assertNotIn("error", res)
        self.assertAlmostEqual(res["figures"]["natural_frequency_hz"], 2.0, places=5)
        self.assertAlmostEqual(res["figures"]["damping_ratio"], 0.0, places=6)
        self.assertAlmostEqual(res["figures"]["final_displacement_m"], 0.5, places=3)
        self.assertAlmostEqual(res["figures"]["peak_displacement_m"], 0.5, places=3)
        self.assertIsNone(res["figures"]["settling_time_s"])
        self.assertIn("settling", res["stopped_because"].lower())

    def test_spring_mass_damper_damped_step_response(self):
        m = 1.0
        k = 100.0  # omega_n = 10 rad/s
        c = 4.0  # zeta = 0.2
        f = 100.0  # x_eq = 1.0 m
        zeta = c / (2.0 * math.sqrt(k * m))
        expected_peak = 1.0 + math.exp(-math.pi * zeta / math.sqrt(1.0 - zeta**2))
        res = self.dynamics.simulate_dynamics(
            {
                "kind": "spring_mass_damper",
                "mass_kg": m,
                "stiffness_N_per_m": k,
                "damping_N_s_per_m": c,
                "force_N": f,
                "initial_displacement_m": 0.0,
                "duration_s": 5.0,
                "limit": {"figure": "peak_displacement_m", "op": "<=", "value": 1.6},
            }
        )
        self.assertNotIn("error", res)
        self.assertAlmostEqual(res["figures"]["natural_frequency_hz"], 10.0 / (2.0 * math.pi), places=5)
        self.assertAlmostEqual(res["figures"]["damping_ratio"], 0.2, places=6)
        self.assertAlmostEqual(res["figures"]["peak_displacement_m"], expected_peak, places=3)
        self.assertAlmostEqual(res["figures"]["final_displacement_m"], 1.0, places=3)
        self.assertIsNotNone(res["figures"]["settling_time_s"])
        self.assertGreater(res["figures"]["settling_time_s"], 1.4)
        self.assertLess(res["figures"]["settling_time_s"], 2.4)
        self.assertEqual(res["verdict"], "meets")

    def test_lumped_thermal_one_time_constant(self):
        c_th = 100.0
        g_th = 2.0
        p = 50.0
        t_amb = 20.0
        t_init = 20.0
        tau = c_th / g_th  # 50 s
        t_ss = t_amb + p / g_th  # 45 C
        expected_at_tau = t_init + (t_ss - t_init) * (1.0 - math.exp(-1.0))

        res = self.dynamics.simulate_dynamics(
            {
                "kind": "lumped_thermal",
                "heat_capacity_J_per_K": c_th,
                "power_W": p,
                "conductance_W_per_K": g_th,
                "ambient_C": t_amb,
                "initial_C": t_init,
                "duration_s": tau,
                "limit": {"figure": "peak_temperature_C", "op": "<=", "value": 30.0},
            }
        )
        self.assertNotIn("error", res)
        self.assertAlmostEqual(res["figures"]["time_constant_s"], tau, places=6)
        self.assertAlmostEqual(res["figures"]["final_temperature_C"], expected_at_tau, places=4)
        self.assertAlmostEqual(res["figures"]["peak_temperature_C"], expected_at_tau, places=4)
        self.assertEqual(res["verdict"], "fails")
        self.assertLessEqual(len(res["series"]["t_s"]), 200)

    def test_battery_discharge_energy_and_cutoff(self):
        # Zero internal resistance with cutoff below V_oc(0) depletes to SoC = 0:
        # exact energy delivered equals capacity_Ah * nominal_voltage_V.
        res_ideal = self.dynamics.simulate_dynamics(
            {
                "kind": "battery_discharge",
                "capacity_Ah": 2.0,
                "nominal_voltage_V": 3.7,
                "internal_resistance_ohm": 0.0,
                "load_W": 7.4,
                "cutoff_voltage_V": 2.5,
                "duration_s": 5000.0,
            }
        )
        self.assertNotIn("error", res_ideal)
        self.assertAlmostEqual(res_ideal["figures"]["energy_delivered_Wh"], 7.4, places=3)
        self.assertAlmostEqual(res_ideal["figures"]["runtime_s"], 3600.0, places=1)
        self.assertIsNone(res_ideal["verdict"])

        # With internal resistance and higher cutoff, terminal voltage hits cutoff early.
        res_real = self.dynamics.simulate_dynamics(
            {
                "kind": "battery_discharge",
                "capacity_Ah": 2.0,
                "nominal_voltage_V": 3.7,
                "internal_resistance_ohm": 0.15,
                "load_W": 10.0,
                "cutoff_voltage_V": 3.2,
                "duration_s": 5000.0,
                "limit": {"figure": "runtime_s", "op": ">=", "value": 1000.0},
            }
        )
        self.assertNotIn("error", res_real)
        self.assertEqual(res_real["stopped_because"], "cutoff_voltage_reached")
        self.assertIsNotNone(res_real["figures"]["runtime_s"])
        self.assertAlmostEqual(res_real["figures"]["final_voltage_V"], 3.2, places=2)
        self.assertLess(res_real["figures"]["energy_delivered_Wh"], 7.4)
        self.assertIn(res_real["verdict"], ("meets", "fails"))
        self.assertTrue(len(res_real["assumptions"]) >= 3)

    def test_unreached_event_returns_null_and_no_verdict(self):
        # High drop with very short duration never lands.
        res = self.dynamics.simulate_dynamics(
            {
                "kind": "motion",
                "mass_kg": 1.0,
                "initial_height_m": 500.0,
                "initial_speed_m_s": 0.0,
                "launch_angle_deg": 0.0,
                "drag_coefficient": 0.0,
                "area_m2": 0.01,
                "fluid_density_kg_m3": 1.225,
                "duration_s": 1.0,
                "limit": {"figure": "flight_time_s", "op": "<=", "value": 5.0},
            }
        )
        self.assertNotIn("error", res)
        self.assertIsNone(res["figures"]["flight_time_s"])
        self.assertIsNone(res["figures"]["impact_speed_m_s"])
        self.assertIsNone(res["figures"]["range_m"])
        self.assertIsNone(res["verdict"])
        self.assertTrue(res.get("verdict_reason"))
        self.assertIn("not reached", res["stopped_because"].lower())

        # Battery discharge with very short duration never hits cutoff.
        res_batt = self.dynamics.simulate_dynamics(
            {
                "kind": "battery_discharge",
                "capacity_Ah": 5.0,
                "nominal_voltage_V": 12.0,
                "internal_resistance_ohm": 0.05,
                "load_W": 10.0,
                "cutoff_voltage_V": 10.5,
                "duration_s": 5.0,
                "limit": {"figure": "runtime_s", "op": ">=", "value": 3600.0},
            }
        )
        self.assertNotIn("error", res_batt)
        self.assertIsNone(res_batt["figures"]["runtime_s"])
        self.assertIsNone(res_batt["verdict"])
        self.assertTrue(res_batt.get("verdict_reason"))
        self.assertIn("not reached", res_batt["stopped_because"].lower())

    def test_invalid_inputs_return_error(self):
        bad_cases = [
            {"kind": "unknown_model", "duration_s": 10},
            {
                "kind": "motion",
                "mass_kg": 0,
                "initial_height_m": 10,
                "initial_speed_m_s": 0,
                "launch_angle_deg": 0,
                "drag_coefficient": 0,
                "area_m2": 0.01,
                "fluid_density_kg_m3": 1.225,
                "duration_s": 10,
            },
            {
                "kind": "motion",
                "mass_kg": float("nan"),
                "initial_height_m": 10,
                "initial_speed_m_s": 0,
                "launch_angle_deg": 0,
                "drag_coefficient": 0,
                "area_m2": 0.01,
                "fluid_density_kg_m3": 1.225,
                "duration_s": 10,
            },
            {
                "kind": "motion",
                "mass_kg": 1,
                "initial_height_m": 10,
                "initial_speed_m_s": 0,
                "launch_angle_deg": 0,
                "drag_coefficient": 0,
                "area_m2": 0.01,
                "fluid_density_kg_m3": 1.225,
                "duration_s": 1e12,
            },
            {
                "kind": "lumped_thermal",
                "heat_capacity_J_per_K": -10,
                "power_W": 5,
                "conductance_W_per_K": 1,
                "ambient_C": 20,
                "initial_C": 20,
                "duration_s": 10,
            },
            {
                "kind": "battery_discharge",
                "capacity_Ah": 2,
                "nominal_voltage_V": 3.7,
                "internal_resistance_ohm": 0.05,
                "load_W": 5,
                "cutoff_voltage_V": 4.5,  # >= nominal
                "duration_s": 100,
            },
            {
                "kind": "lumped_thermal",
                "heat_capacity_J_per_K": 100,
                "power_W": 50,
                "conductance_W_per_K": 2,
                "ambient_C": 20,
                "initial_C": 20,
                "duration_s": 50,
                "limit": {"figure": "nonexistent_figure", "op": "<=", "value": 10},
            },
            {
                "kind": "lumped_thermal",
                "heat_capacity_J_per_K": 100,
                "power_W": 50,
                "conductance_W_per_K": 2,
                "ambient_C": 20,
                "initial_C": 20,
                "duration_s": 50,
                "limit": {"figure": "peak_temperature_C", "op": "==", "value": 30},
            },
        ]
        for payload in bad_cases:
            res = self.dynamics.simulate_dynamics(payload)
            self.assertIn("error", res, f"Expected error for payload: {payload}")


if __name__ == "__main__":
    unittest.main()
