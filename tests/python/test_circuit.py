import os
import sys
import unittest

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "tools", "lab-runner")))

import circuit


class TestCircuitDC(unittest.TestCase):
    def test_voltage_divider_voltages_current_and_power(self):
        # 12 V source across R1=2 kOhm and R2=1 kOhm in series:
        # I = 12 / 3000 = 4 mA
        # V(mid) = 12 * 1000 / 3000 = 4.0 V
        # P(R1) = I^2 * R1 = (0.004)^2 * 2000 = 0.032 W
        # P(R2) = I^2 * R2 = (0.004)^2 * 1000 = 0.016 W
        # Total resistor power = 0.048 W
        netlist = [
            {"kind": "V", "name": "V1", "nodes": ["in", "0"], "value": 12.0},
            {"kind": "R", "name": "R1", "nodes": ["in", "mid"], "value": 2000.0},
            {"kind": "R", "name": "R2", "nodes": ["mid", "0"], "value": 1000.0},
        ]
        res = circuit.solve_dc(netlist)
        self.assertAlmostEqual(res["node_voltages"]["in"], 12.0, places=6)
        self.assertAlmostEqual(res["node_voltages"]["mid"], 4.0, places=6)
        self.assertAlmostEqual(res["node_voltages"]["gnd"], 0.0, places=6)
        self.assertAlmostEqual(res["total_resistor_power_W"], 0.048, places=6)

        by_name = {el["name"]: el for el in res["elements"]}
        self.assertAlmostEqual(by_name["R1"]["v_drop"], 8.0, places=6)
        self.assertAlmostEqual(by_name["R1"]["current"], 0.004, places=9)
        self.assertAlmostEqual(by_name["R1"]["power"], 0.032, places=9)
        self.assertAlmostEqual(by_name["R2"]["v_drop"], 4.0, places=6)
        self.assertAlmostEqual(by_name["R2"]["current"], 0.004, places=9)
        self.assertAlmostEqual(by_name["R2"]["power"], 0.016, places=9)

    def test_gnd_alias_accepted_as_reference_node(self):
        # Module docstring states '"0" or "gnd" is the reference node'.
        # 10 V across R1=100 Ohm and R2=100 Ohm using "GND" as reference -> V(mid) = 5.0 V.
        netlist = [
            {"kind": "V", "name": "V1", "nodes": ["vin", "GND"], "value": 10.0},
            {"kind": "R", "name": "R1", "nodes": ["vin", "mid"], "value": 100.0},
            {"kind": "R", "name": "R2", "nodes": ["mid", "gnd"], "value": 100.0},
        ]
        res = circuit.solve_dc(netlist)
        self.assertAlmostEqual(res["node_voltages"]["vin"], 10.0, places=6)
        self.assertAlmostEqual(res["node_voltages"]["mid"], 5.0, places=6)
        self.assertAlmostEqual(res["node_voltages"]["gnd"], 0.0, places=6)
        self.assertAlmostEqual(res["total_resistor_power_W"], 0.5, places=6)

    def test_current_source_and_parallel_resistors(self):
        # 10 mA into parallel 1 kOhm and 1 kOhm (R_eq = 500 Ohm) -> V = 5.0 V, P = 0.05 W.
        netlist = [
            {"kind": "I", "name": "I1", "nodes": ["0", "out"], "value": 0.01},
            {"kind": "R", "name": "R1", "nodes": ["out", "0"], "value": 1000.0},
            {"kind": "R", "name": "R2", "nodes": ["out", "0"], "value": 1000.0},
        ]
        res = circuit.solve_dc(netlist)
        self.assertAlmostEqual(res["node_voltages"]["out"], 5.0, places=6)
        self.assertAlmostEqual(res["total_resistor_power_W"], 0.05, places=6)

    def test_capacitor_open_and_inductor_short_at_dc(self):
        # 5 V -> L1 (short) -> n1 -> R1 (1k) -> 0, with C1 (open) from n1 to n2 -> R2 (1k) -> 0
        # At DC: V(n1) = 5 V, V(n2) = 0 V.
        netlist = [
            {"kind": "V", "name": "V1", "nodes": ["in", "0"], "value": 5.0},
            {"kind": "L", "name": "L1", "nodes": ["in", "n1"], "value": 1e-3},
            {"kind": "R", "name": "R1", "nodes": ["n1", "0"], "value": 1000.0},
            {"kind": "C", "name": "C1", "nodes": ["n1", "n2"], "value": 1e-6},
            {"kind": "R", "name": "R2", "nodes": ["n2", "0"], "value": 1000.0},
        ]
        res = circuit.solve_dc(netlist)
        self.assertAlmostEqual(res["node_voltages"]["n1"], 5.0, places=4)
        self.assertAlmostEqual(res["node_voltages"]["n2"], 0.0, places=6)

    def test_ideal_opamp_inverting_amplifier(self):
        # Inverting amplifier: Vin = 1 V, Rin = 1 kOhm, Rf = 5 kOhm -> Vout = -5 V.
        netlist = [
            {"kind": "V", "name": "V1", "nodes": ["in", "0"], "value": 1.0},
            {"kind": "R", "name": "Rin", "nodes": ["in", "inv"], "value": 1000.0},
            {"kind": "R", "name": "Rf", "nodes": ["inv", "out"], "value": 5000.0},
            {"kind": "OA", "name": "U1", "nodes": ["0", "inv", "out"]},
        ]
        res = circuit.solve_dc(netlist)
        self.assertAlmostEqual(res["node_voltages"]["inv"], 0.0, places=6)
        self.assertAlmostEqual(res["node_voltages"]["out"], -5.0, places=6)

    def test_rejects_empty_and_non_list_netlist(self):
        with self.assertRaises(circuit.CircuitError):
            circuit.solve_dc([])
        with self.assertRaises(circuit.CircuitError):
            circuit.solve_dc("not-a-list")  # type: ignore[arg-type]

    def test_rejects_malformed_components_and_values(self):
        # Unknown kind
        with self.assertRaises(circuit.CircuitError):
            circuit.solve_dc([{"kind": "D", "name": "D1", "nodes": ["a", "0"], "value": 1}])
        # Wrong node count for resistor
        with self.assertRaises(circuit.CircuitError):
            circuit.solve_dc([{"kind": "R", "name": "R1", "nodes": ["a"], "value": 100}])
        # Non-positive resistance
        with self.assertRaises(circuit.CircuitError):
            circuit.solve_dc([
                {"kind": "V", "name": "V1", "nodes": ["a", "0"], "value": 5},
                {"kind": "R", "name": "R1", "nodes": ["a", "0"], "value": 0},
            ])
        # Non-finite value
        with self.assertRaises(circuit.CircuitError):
            circuit.solve_dc([
                {"kind": "V", "name": "V1", "nodes": ["a", "0"], "value": float("inf")},
                {"kind": "R", "name": "R1", "nodes": ["a", "0"], "value": 100},
            ])
        # Floating / singular circuit (two parallel voltage sources with different values)
        with self.assertRaises(circuit.CircuitError):
            circuit.solve_dc([
                {"kind": "V", "name": "V1", "nodes": ["a", "0"], "value": 5},
                {"kind": "V", "name": "V2", "nodes": ["a", "0"], "value": 10},
            ])

    def test_rejects_invalid_node_names(self):
        for bad_name in ["", "   ", "node-with-dash", "node with space", "a" * 17, "a$b"]:
            with self.subTest(bad_name=bad_name):
                with self.assertRaises(circuit.CircuitError):
                    circuit.solve_dc([
                        {"kind": "V", "name": "V1", "nodes": [bad_name, "0"], "value": 5},
                        {"kind": "R", "name": "R1", "nodes": [bad_name, "0"], "value": 100},
                    ])


if __name__ == "__main__":
    unittest.main()
