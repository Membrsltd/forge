"""Real circuit simulation using Modified Nodal Analysis.

The AI writes a small netlist (list of components); this file actually solves
the circuit and returns node voltages and element currents. Pure Python +
numpy, deterministic, no external process.

Supports: resistors (R), capacitors (C, short at DC), inductors (L, short at DC),
voltage sources (V), current sources (I), ideal op-amps (OA).

Node names are strings; "0" or "gnd" is the reference node.
"""

from typing import Any, Dict, List, Tuple
import numpy as np

NODE_RE = r"[A-Za-z0-9_]{1,16}"


class CircuitError(Exception):
    pass


def _validate_node(name: Any) -> str:
    text = str(name or "").strip()
    if not text or len(text) > 16:
        raise CircuitError(f"Node name {name!r} is missing or too long.")
    for ch in text:
        if not (ch.isalnum() or ch == "_"):
            raise CircuitError(f"Node name {name!r} has an unsupported character.")
    lowered = text.lower()
    return "0" if lowered in ("0", "gnd") else lowered


def _validate_value(value: Any, name: str) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise CircuitError(f"{name} must be a number, got {value!r}.")
    if not np.isfinite(number):
        raise CircuitError(f"{name} is not finite.")
    return number


def solve_dc(components: List[Dict[str, Any]]) -> Dict[str, Any]:
    """Modified Nodal Analysis at DC. Capacitors are opens, inductors are shorts.

    Each component is {"kind": "R"|"V"|"I"|"C"|"L"|"OA", "name": str, "nodes": [..],
    "value": number}. "OA" is an ideal op-amp with nodes [in+, in-, out];
    the solver forces V(in+)=V(in-) and takes the output current unknown.
    """
    if not isinstance(components, list) or not components:
        raise CircuitError("A circuit needs at least one component.")
    if len(components) > 80:
        raise CircuitError("The circuit has too many components (limit 80).")

    # Collect nodes (ground is forced to 0), extra unknowns for voltage sources and op-amps.
    nodes: Dict[str, int] = {"0": -1}  # "0" is the implicit ground
    for comp in components:
        for raw_node in comp.get("nodes") or []:
            node = _validate_node(raw_node)
            if node != "0" and node not in nodes:
                nodes[node] = len(nodes) - 1  # -1 accounts for the ground slot
    n = len(nodes) - 1  # non-ground nodes

    # Extra unknowns: one current per V source and per op-amp output.
    extras: List[Tuple[int, Dict[str, Any]]] = []
    for comp in components:
        kind = str(comp.get("kind", "")).upper()
        if kind in ("V", "OA"):
            extras.append((n + len(extras), comp))

    size = n + len(extras)
    if size == 0:
        raise CircuitError("The circuit has only ground; nothing to solve.")
    if size > 150:
        raise CircuitError("The circuit is too large for this solver (limit 150 unknowns).")

    A = np.zeros((size, size))
    b = np.zeros(size)

    def idx(node_name: str) -> int:
        return nodes[node_name]

    for comp in components:
        kind = str(comp.get("kind", "")).upper()
        name = str(comp.get("name", kind))[:20]
        ns = [_validate_node(node) for node in (comp.get("nodes") or [])]
        if kind in ("R", "C", "L"):
            if len(ns) != 2:
                raise CircuitError(f"{name}: {kind} needs 2 nodes.")
            value = _validate_value(comp.get("value", 0), f"{name} value")
            if kind == "R":
                if value <= 0:
                    raise CircuitError(f"{name}: resistance must be positive.")
                g = 1.0 / value
            elif kind == "C":
                continue  # Capacitor is an open at DC.
            else:
                g = 1e12  # Inductor: near-short at DC (approximation).
            a, b_node = idx(ns[0]), idx(ns[1])
            if a >= 0:
                A[a, a] += g
            if b_node >= 0:
                A[b_node, b_node] += g
            if a >= 0 and b_node >= 0:
                A[a, b_node] -= g
                A[b_node, a] -= g
        elif kind == "I":
            if len(ns) != 2:
                raise CircuitError(f"{name}: I needs 2 nodes (from, to).")
            value = _validate_value(comp.get("value", 0), f"{name} value")
            a, b_node = idx(ns[0]), idx(ns[1])
            # Positive current flows from node[0] (out) to node[1] (in).
            if a >= 0:
                b[a] -= value
            if b_node >= 0:
                b[b_node] += value
        elif kind == "V":
            if len(ns) != 2:
                raise CircuitError(f"{name}: V needs 2 nodes (+, -).")
            value = _validate_value(comp.get("value", 0), f"{name} value")
            row = next(row for row, c in extras if c is comp)
            a, b_node = idx(ns[0]), idx(ns[1])
            if a >= 0:
                A[a, row] += 1
                A[row, a] += 1
            if b_node >= 0:
                A[b_node, row] -= 1
                A[row, b_node] -= 1
            b[row] = value
        elif kind == "OA":
            if len(ns) != 3:
                raise CircuitError(f"{name}: OA needs 3 nodes (+in, -in, out).")
            row = next(row for row, c in extras if c is comp)
            plus, minus, out = idx(ns[0]), idx(ns[1]), idx(ns[2])
            # Constraint: V(plus) - V(minus) = 0.
            if plus >= 0:
                A[row, plus] += 1
            if minus >= 0:
                A[row, minus] -= 1
            # The op-amp sources current into its output, modelled with the extra variable.
            if out >= 0:
                A[out, row] += 1
        else:
            raise CircuitError(f"Unknown component kind: {kind!r}")

    try:
        solution = np.linalg.solve(A, b)
    except np.linalg.LinAlgError as e:
        raise CircuitError(f"The circuit is singular (no unique DC solution): {e}")

    node_voltages = {"gnd": 0.0}
    for name_, i in nodes.items():
        if i >= 0:
            node_voltages[name_] = float(solution[i])

    # Element results
    elements: List[Dict[str, Any]] = []
    for comp in components:
        kind = str(comp.get("kind", "")).upper()
        name = str(comp.get("name", kind))[:20]
        ns = [_validate_node(node) for node in (comp.get("nodes") or [])]
        v_pairs = [node_voltages.get(node, 0.0) for node in ns[:2]]
        entry: Dict[str, Any] = {"name": name, "kind": kind, "nodes": ns}
        if kind == "R":
            v_drop = v_pairs[0] - v_pairs[1]
            current = v_drop / float(comp["value"])
            entry.update({"v_drop": round(v_drop, 6), "current": round(current, 9), "power": round(v_drop * current, 9)})
        elif kind in ("V", "OA"):
            row = next(row for row, c in extras if c is comp)
            entry["current"] = round(float(solution[row]), 9)
            if kind == "V":
                entry["v_drop"] = round(v_pairs[0] - v_pairs[1], 6)
        elif kind == "I":
            entry.update({"v_drop": round(v_pairs[0] - v_pairs[1], 6), "current": float(comp["value"])})
        elements.append(entry)

    total_power = sum(abs(entry.get("power") or 0) for entry in elements if entry["kind"] == "R")
    return {
        "node_voltages": {k: round(v, 6) for k, v in node_voltages.items()},
        "elements": elements,
        "total_resistor_power_W": round(total_power, 9),
        "size": size,
    }
