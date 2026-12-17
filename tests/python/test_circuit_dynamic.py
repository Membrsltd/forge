import math
import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "tools", "lab-runner")))

import circuit
import circuit_dynamic


class TestCircuitDynamic(unittest.TestCase):
    def test_rc_low_pass_corner_at_1khz(self):
        # R = 1 kOhm, C = 1 / (2*pi*R*1000) = 159.154943 nF -> fc = 1000 Hz.
        # Passband gain = 0 dB, roll-off = -20 dB/decade, phase at fc = -45 deg.
        R = 1000.0
        C = 1.0 / (2.0 * math.pi * R * 1000.0)
        netlist = [
            {"kind": "V", "name": "V1", "nodes": ["in", "0"], "value": 0.0, "ac": 1.0},
            {"kind": "R", "name": "R1", "nodes": ["in", "out"], "value": R},
            {"kind": "C", "name": "C1", "nodes": ["out", "0"], "value": C},
        ]
        res = circuit_dynamic.analyse_ac({
            "netlist": netlist,
            "sweep": "dec",
            "f_start": 10.0,
            "f_stop": 100_000.0,
            "points_per_decade": 100,
            "measure_nodes": ["out"],
        })
        self.assertEqual(res["analysis"], "ac")
        summary = res["summary"]["out"]
        self.assertEqual(summary["shape"], "low-pass")
        self.assertAlmostEqual(summary["minus_3dB"]["frequency_Hz"], 1000.0, delta=10.0)
        self.assertAlmostEqual(summary["minus_3dB"]["passband_dB"], 0.0, delta=0.05)
        self.assertAlmostEqual(summary["minus_3dB"]["rolloff_dB_per_decade"], -17.0, delta=3.5)

        # At the point closest to 1 kHz, phase should be near -45 degrees and magnitude near 1/sqrt(2).
        freqs = res["frequencies_Hz"]
        idx_1k = min(range(len(freqs)), key=lambda i: abs(freqs[i] - 1000.0))
        self.assertAlmostEqual(res["nodes"]["out"]["magnitude"][idx_1k], 1.0 / math.sqrt(2.0), delta=0.02)
        self.assertAlmostEqual(res["nodes"]["out"]["phase_deg"][idx_1k], -45.0, delta=1.5)

    def test_rc_high_pass_corner_at_1khz(self):
        R = 1000.0
        C = 1.0 / (2.0 * math.pi * R * 1000.0)
        netlist = [
            {"kind": "V", "name": "V1", "nodes": ["in", "0"], "value": 0.0, "ac": 1.0},
            {"kind": "C", "name": "C1", "nodes": ["in", "out"], "value": C},
            {"kind": "R", "name": "R1", "nodes": ["out", "0"], "value": R},
        ]
        res = circuit_dynamic.analyse_ac({
            "netlist": netlist,
            "sweep": "dec",
            "f_start": 10.0,
            "f_stop": 100_000.0,
            "points_per_decade": 100,
            "measure_nodes": ["out"],
        })
        summary = res["summary"]["out"]
        self.assertEqual(summary["shape"], "high-pass")
        self.assertAlmostEqual(summary["minus_3dB"]["frequency_Hz"], 1000.0, delta=10.0)

    def test_rc_charge_at_one_time_constant_trapezoidal(self):
        # R = 1 kOhm, C = 1 uF -> tau = RC = 1 ms. Step to V0 = 5 V from cold start.
        # Exact solution: V(tau) = 5 * (1 - exp(-1)) = 3.160602794 V.
        tau = 1e-3
        v0 = 5.0
        netlist = [
            {"kind": "V", "name": "V1", "nodes": ["in", "0"], "value": v0},
            {"kind": "R", "name": "R1", "nodes": ["in", "out"], "value": 1000.0},
            {"kind": "C", "name": "C1", "nodes": ["out", "0"], "value": 1e-6},
        ]
        res = circuit_dynamic.analyse_transient({
            "netlist": netlist,
            "stop_s": 5 * tau,
            "step_s": tau / 500.0,
            "method": "trapezoidal",
            "use_initial_conditions": True,
            "measure_nodes": ["out"],
        })
        self.assertEqual(res["analysis"], "tran")
        times = res["time_s"]
        volts = res["nodes"]["out"]
        idx_tau = min(range(len(times)), key=lambda i: abs(times[i] - tau))
        expected_at_tau = v0 * (1.0 - math.exp(-1.0))
        self.assertAlmostEqual(volts[idx_tau], expected_at_tau, delta=0.05)
        expected_at_5tau = v0 * (1.0 - math.exp(-5.0))
        self.assertAlmostEqual(res["summary"]["out"]["final"], expected_at_5tau, delta=0.02)

    def test_rc_charge_at_one_time_constant_backward_euler(self):
        tau = 1e-3
        v0 = 5.0
        netlist = [
            {"kind": "V", "name": "V1", "nodes": ["in", "0"], "value": v0},
            {"kind": "R", "name": "R1", "nodes": ["in", "out"], "value": 1000.0},
            {"kind": "C", "name": "C1", "nodes": ["out", "0"], "value": 1e-6},
        ]
        res = circuit_dynamic.analyse_transient({
            "netlist": netlist,
            "stop_s": 5 * tau,
            "step_s": tau / 500.0,
            "method": "backward_euler",
            "use_initial_conditions": True,
            "measure_nodes": ["out"],
        })
        times = res["time_s"]
        volts = res["nodes"]["out"]
        idx_tau = min(range(len(times)), key=lambda i: abs(times[i] - tau))
        expected_at_tau = v0 * (1.0 - math.exp(-1.0))
        self.assertAlmostEqual(volts[idx_tau], expected_at_tau, delta=0.05)

    def test_analyse_dynamic_dispatch_and_validation(self):
        netlist = [
            {"kind": "V", "name": "V1", "nodes": ["in", "0"], "value": 1.0, "ac": 1.0},
            {"kind": "R", "name": "R1", "nodes": ["in", "out"], "value": 1000.0},
            {"kind": "C", "name": "C1", "nodes": ["out", "0"], "value": 1e-6},
        ]
        ac_res = circuit_dynamic.analyse_dynamic({
            "netlist": netlist,
            "analysis": {"type": "ac", "f_start": 10, "f_stop": 10000, "points_per_decade": 10},
        })
        self.assertEqual(ac_res["analysis"], "ac")

        with self.assertRaises(circuit.CircuitError):
            circuit_dynamic.analyse_dynamic({"netlist": netlist, "analysis": {"type": "bogus"}})

        # AC without any non-zero ac source must fail
        no_ac = [
            {"kind": "V", "name": "V1", "nodes": ["in", "0"], "value": 5.0},
            {"kind": "R", "name": "R1", "nodes": ["in", "0"], "value": 1000.0},
        ]
        with self.assertRaises(circuit.CircuitError):
            circuit_dynamic.analyse_ac({"netlist": no_ac, "f_start": 10, "f_stop": 1000})

        # Non-positive stop_s in transient must fail
        with self.assertRaises(circuit.CircuitError):
            circuit_dynamic.analyse_transient({"netlist": netlist, "stop_s": 0})


if __name__ == "__main__":
    unittest.main()
