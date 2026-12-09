"""AC (frequency-domain) and transient (time-domain) circuit analysis.

Pure Python + numpy, so this needs nothing installed beyond what Forge already
requires. The point is that a person should not have to run
`sudo apt install ngspice` to find out whether their filter or regulator works —
asking for a terminal and a root password is exactly the friction that stops
people using a feature.

ngspice remains supported (see circuit_ngspice.py) and is still the better tool
when you need real semiconductor models: diodes, BJTs, MOSFETs, and the device
libraries that come with them. This module covers linear RLC networks with
independent sources and ideal op-amps, which is the overwhelming majority of
what gets proposed at the feasibility stage.

Two analyses:

  AC   Complex-valued MNA solved at each frequency. Capacitors become jwC,
       inductors 1/(jwL). Reports magnitude, dB and phase per node, plus the
       -3 dB corner and roll-off when a clear one exists.

  TRAN Backward Euler or trapezoidal integration with companion models. Starts
       from the DC operating point with sources evaluated at t=0 (what actually
       happens to a circuit that has been sitting powered), or from a zero state
       when use_initial_conditions is set.

Source waveforms for transient: dc, sine, pulse, step, pwl.
"""

from typing import Any, Dict, List, Optional, Tuple
import math

import numpy as np

from circuit import CircuitError, _validate_node, _validate_value


MAX_COMPONENTS = 80
MAX_UNKNOWNS = 150
MAX_STEPS = 200_000
MAX_AC_POINTS = 2_000


# --------------------------------------------------------------------------- topology

class Topology:
    """Node numbering and extra-unknown rows, shared by both analyses.

    Ground ("0" or "gnd") is the reference and gets no unknown. Voltage sources
    and op-amps each add one current unknown, as in standard MNA. Inductors add
    one in AC (they are a frequency-dependent admittance there, so they do not,
    but transient treats them as companion conductances) — see each builder.
    """

    def __init__(self, components: List[Dict[str, Any]]):
        if not isinstance(components, list) or not components:
            raise CircuitError("A circuit needs at least one component.")
        if len(components) > MAX_COMPONENTS:
            raise CircuitError(f"The circuit has too many components (limit {MAX_COMPONENTS}).")

        self.components = components
        self.nodes: Dict[str, int] = {"0": -1}
        for comp in components:
            for raw in comp.get("nodes") or []:
                node = _validate_node(raw)
                if node != "0" and node not in self.nodes:
                    self.nodes[node] = len(self.nodes) - 1
        self.n = len(self.nodes) - 1

        self.extra_rows: Dict[int, int] = {}
        for position, comp in enumerate(components):
            kind = str(comp.get("kind", "")).upper()
            if kind in ("V", "OA"):
                self.extra_rows[position] = self.n + len(self.extra_rows)

        self.size = self.n + len(self.extra_rows)
        if self.size == 0:
            raise CircuitError("The circuit has only ground; nothing to solve.")
        if self.size > MAX_UNKNOWNS:
            raise CircuitError(f"The circuit is too large for this solver (limit {MAX_UNKNOWNS} unknowns).")

    def idx(self, node: str) -> int:
        return self.nodes[node]

    def nodes_of(self, comp: Dict[str, Any], expected: int, name: str) -> List[str]:
        got = [_validate_node(node) for node in (comp.get("nodes") or [])]
        if len(got) != expected:
            raise CircuitError(f"{name}: {str(comp.get('kind','')).upper()} needs {expected} nodes, got {len(got)}.")
        return got

    def named(self, comp: Dict[str, Any]) -> str:
        return str(comp.get("name") or str(comp.get("kind", ""))).upper()[:20]

    def voltages(self, solution: np.ndarray) -> Dict[str, Any]:
        out: Dict[str, Any] = {}
        for name, index in self.nodes.items():
            if index >= 0:
                out[name] = solution[index]
        return out


def _stamp_admittance(A: np.ndarray, a: int, b: int, y: Any) -> None:
    """Two-terminal admittance between nodes a and b (either may be ground, -1)."""
    if a >= 0:
        A[a, a] += y
    if b >= 0:
        A[b, b] += y
    if a >= 0 and b >= 0:
        A[a, b] -= y
        A[b, a] -= y


def _stamp_current(rhs: np.ndarray, a: int, b: int, value: Any) -> None:
    """Current `value` flowing through the element from node a to node b."""
    if a >= 0:
        rhs[a] -= value
    if b >= 0:
        rhs[b] += value


# --------------------------------------------------------------------------- AC

def _ac_solve_at(topology: Topology, omega: float) -> np.ndarray:
    A = np.zeros((topology.size, topology.size), dtype=complex)
    rhs = np.zeros(topology.size, dtype=complex)

    for position, comp in enumerate(topology.components):
        kind = str(comp.get("kind", "")).upper()
        name = topology.named(comp)

        if kind in ("R", "C", "L"):
            ns = topology.nodes_of(comp, 2, name)
            value = _validate_value(comp.get("value", 0), f"{name} value")
            if value <= 0:
                raise CircuitError(f"{name}: {kind} value must be positive.")
            if kind == "R":
                y: complex = complex(1.0 / value, 0.0)
            elif kind == "C":
                y = complex(0.0, omega * value)
            else:
                # 1/(jwL). At w=0 an inductor is a short; use a large real
                # admittance rather than dividing by zero.
                y = complex(1e12, 0.0) if omega == 0 else 1.0 / complex(0.0, omega * value)
            _stamp_admittance(A, topology.idx(ns[0]), topology.idx(ns[1]), y)

        elif kind == "I":
            ns = topology.nodes_of(comp, 2, name)
            # In AC analysis only the ac amplitude matters; the dc bias does not
            # appear in the small-signal response.
            amplitude = _validate_value(comp.get("ac", 0.0) or 0.0, f"{name} ac")
            phase_deg = _validate_value(comp.get("phase", 0.0) or 0.0, f"{name} phase")
            phasor = amplitude * complex(math.cos(math.radians(phase_deg)), math.sin(math.radians(phase_deg)))
            _stamp_current(rhs, topology.idx(ns[0]), topology.idx(ns[1]), phasor)

        elif kind == "V":
            ns = topology.nodes_of(comp, 2, name)
            row = topology.extra_rows[position]
            amplitude = _validate_value(comp.get("ac", 0.0) or 0.0, f"{name} ac")
            phase_deg = _validate_value(comp.get("phase", 0.0) or 0.0, f"{name} phase")
            a, b = topology.idx(ns[0]), topology.idx(ns[1])
            if a >= 0:
                A[a, row] += 1
                A[row, a] += 1
            if b >= 0:
                A[b, row] -= 1
                A[row, b] -= 1
            rhs[row] = amplitude * complex(math.cos(math.radians(phase_deg)), math.sin(math.radians(phase_deg)))

        elif kind == "OA":
            ns = topology.nodes_of(comp, 3, name)
            row = topology.extra_rows[position]
            plus, minus, out = topology.idx(ns[0]), topology.idx(ns[1]), topology.idx(ns[2])
            if plus >= 0:
                A[row, plus] += 1
            if minus >= 0:
                A[row, minus] -= 1
            if out >= 0:
                A[out, row] += 1

        else:
            raise CircuitError(f"Unknown component kind: {kind!r}")

    try:
        return np.linalg.solve(A, rhs)
    except np.linalg.LinAlgError as error:
        raise CircuitError(f"The circuit has no unique solution at {omega / (2 * math.pi):.4g} Hz: {error}")


def _sweep_frequencies(sweep: str, f_start: float, f_stop: float, points: int) -> np.ndarray:
    if f_start <= 0 or f_stop <= 0:
        raise CircuitError("AC sweep frequencies must be greater than zero.")
    if f_stop < f_start:
        raise CircuitError("f_stop must be at least f_start.")
    sweep = (sweep or "dec").lower()
    if sweep == "lin":
        count = max(2, min(int(points), MAX_AC_POINTS))
        return np.linspace(f_start, f_stop, count)
    per_unit = max(1, int(points))
    if sweep == "oct":
        units = math.log2(f_stop / f_start) if f_stop > f_start else 0
    else:
        units = math.log10(f_stop / f_start) if f_stop > f_start else 0
    count = max(2, min(int(per_unit * max(units, 1e-9)) + 1, MAX_AC_POINTS))
    return np.logspace(math.log10(f_start), math.log10(f_stop), count)


def _corner_frequency(freqs: np.ndarray, db: np.ndarray) -> Optional[Dict[str, float]]:
    """First -3 dB crossing relative to the passband, with the local roll-off.

    The passband reference is the maximum response in the sweep, which is right
    for low-pass, high-pass and band-pass shapes alike.
    """
    if len(freqs) < 3:
        return None
    peak = float(np.max(db))
    target = peak - 3.0
    for index in range(1, len(db)):
        previous, current = db[index - 1], db[index]
        if (previous > target >= current) or (previous < target <= current):
            # Log-frequency interpolation: the response is a straight line in
            # log f, so interpolating there rather than linearly matters.
            span = current - previous
            fraction = 0.0 if span == 0 else (target - previous) / span
            log_f = math.log10(freqs[index - 1]) + fraction * (math.log10(freqs[index]) - math.log10(freqs[index - 1]))
            corner = 10 ** log_f
            # Roll-off measured a decade past the corner where the sweep allows.
            slope = None
            later = np.where(freqs >= corner * 10)[0]
            if len(later):
                end = later[0]
                decades = math.log10(freqs[end] / corner)
                if decades > 0:
                    slope = (db[end] - target) / decades
            result = {"frequency_Hz": round(corner, 6), "passband_dB": round(peak, 4)}
            if slope is not None:
                result["rolloff_dB_per_decade"] = round(slope, 2)
            return result
    return None


def analyse_ac(args: Dict[str, Any]) -> Dict[str, Any]:
    components = args.get("netlist") or args.get("components") or []
    topology = Topology(components)

    if not any(float(comp.get("ac") or 0) for comp in components if str(comp.get("kind", "")).upper() in ("V", "I")):
        raise CircuitError("AC analysis needs a source with a non-zero 'ac' amplitude, e.g. {\"kind\":\"V\",...,\"ac\":1.0}.")

    sweep = str(args.get("sweep") or "dec")
    f_start = _validate_value(args.get("f_start", 1.0), "f_start")
    f_stop = _validate_value(args.get("f_stop", 1e6), "f_stop")
    points = int(args.get("points_per_decade") or args.get("points") or 20)
    freqs = _sweep_frequencies(sweep, f_start, f_stop, points)

    requested = [_validate_node(node) for node in (args.get("measure_nodes") or [])]
    measured = [node for node in requested if node in topology.nodes and node != "0"]
    if requested and not measured:
        raise CircuitError(f"None of the requested nodes exist in this circuit: {requested}")
    if not measured:
        measured = [node for node in topology.nodes if node != "0"]

    series: Dict[str, Dict[str, List[float]]] = {
        node: {"magnitude": [], "dB": [], "phase_deg": []} for node in measured
    }
    for frequency in freqs:
        solution = _ac_solve_at(topology, 2 * math.pi * float(frequency))
        voltages = topology.voltages(solution)
        for node in measured:
            phasor = complex(voltages.get(node, 0))
            magnitude = abs(phasor)
            series[node]["magnitude"].append(round(magnitude, 9))
            # Guard the log: an exactly-zero node (a virtual ground, say) is
            # legitimate and must not become -inf or a crash.
            series[node]["dB"].append(round(20 * math.log10(magnitude), 4) if magnitude > 1e-18 else -360.0)
            series[node]["phase_deg"].append(round(math.degrees(math.atan2(phasor.imag, phasor.real)), 4))

    summary: Dict[str, Any] = {}
    for node in measured:
        db = np.array(series[node]["dB"])
        entry: Dict[str, Any] = {
            "max_dB": round(float(np.max(db)), 4),
            "min_dB": round(float(np.min(db)), 4),
            "dB_at_f_start": series[node]["dB"][0],
            "dB_at_f_stop": series[node]["dB"][-1],
        }
        corner = _corner_frequency(freqs, db)
        if corner:
            entry["minus_3dB"] = corner
            entry["shape"] = (
                "low-pass" if series[node]["dB"][0] > series[node]["dB"][-1] + 3
                else "high-pass" if series[node]["dB"][-1] > series[node]["dB"][0] + 3
                else "band-pass or flat"
            )
        summary[node] = entry

    return {
        "analysis": "ac",
        "backend": "forge-mna",
        "sweep": sweep,
        "frequencies_Hz": [round(float(f), 6) for f in freqs],
        "points": len(freqs),
        "nodes": series,
        "summary": summary,
    }


# --------------------------------------------------------------------------- waveforms

def _source_value(comp: Dict[str, Any], t: float) -> float:
    """Instantaneous value of a source at time t.

    Shapes: dc (default), sine, pulse, step, pwl. Unrecognised shapes are an
    error rather than a silent zero — a typo in a waveform name should not
    quietly produce a flat line that looks like a real result.
    """
    wave = comp.get("wave")
    dc = _validate_value(comp.get("value", 0.0) or 0.0, "source value")
    if not wave:
        return dc
    if not isinstance(wave, dict):
        raise CircuitError("A source 'wave' must be an object, e.g. {\"type\":\"sine\",\"amplitude\":1,\"freq\":1000}.")

    shape = str(wave.get("type") or "dc").lower()
    if shape == "dc":
        return _validate_value(wave.get("value", dc), "wave value")

    if shape == "sine":
        amplitude = _validate_value(wave.get("amplitude", 1.0), "sine amplitude")
        freq = _validate_value(wave.get("freq", 1000.0), "sine freq")
        offset = _validate_value(wave.get("offset", 0.0) or 0.0, "sine offset")
        phase = _validate_value(wave.get("phase", 0.0) or 0.0, "sine phase")
        delay = _validate_value(wave.get("delay", 0.0) or 0.0, "sine delay")
        if t < delay:
            return offset
        return offset + amplitude * math.sin(2 * math.pi * freq * (t - delay) + math.radians(phase))

    if shape == "step":
        low = _validate_value(wave.get("low", 0.0) or 0.0, "step low")
        high = _validate_value(wave.get("high", dc if dc else 1.0), "step high")
        at = _validate_value(wave.get("at", 0.0) or 0.0, "step at")
        return high if t >= at else low

    if shape == "pulse":
        low = _validate_value(wave.get("low", 0.0) or 0.0, "pulse low")
        high = _validate_value(wave.get("high", dc if dc else 1.0), "pulse high")
        delay = _validate_value(wave.get("delay", 0.0) or 0.0, "pulse delay")
        width = _validate_value(wave.get("width", 1e-3), "pulse width")
        period = _validate_value(wave.get("period", 2e-3), "pulse period")
        rise = _validate_value(wave.get("rise", 0.0) or 0.0, "pulse rise")
        fall = _validate_value(wave.get("fall", 0.0) or 0.0, "pulse fall")
        if width <= 0 or period <= 0:
            raise CircuitError("pulse width and period must be positive.")
        if t < delay:
            return low
        phase_t = (t - delay) % period
        if phase_t < rise and rise > 0:
            return low + (high - low) * (phase_t / rise)
        if phase_t < rise + width:
            return high
        if phase_t < rise + width + fall and fall > 0:
            return high - (high - low) * ((phase_t - rise - width) / fall)
        return low

    if shape == "pwl":
        pairs = wave.get("points") or []
        if not isinstance(pairs, list) or len(pairs) < 2:
            raise CircuitError("pwl needs at least two [time, value] points.")
        times = [_validate_value(pair[0], "pwl time") for pair in pairs]
        values = [_validate_value(pair[1], "pwl value") for pair in pairs]
        if any(times[i + 1] <= times[i] for i in range(len(times) - 1)):
            raise CircuitError("pwl times must increase.")
        if t <= times[0]:
            return values[0]
        if t >= times[-1]:
            return values[-1]
        for i in range(len(times) - 1):
            if times[i] <= t <= times[i + 1]:
                span = times[i + 1] - times[i]
                fraction = 0.0 if span == 0 else (t - times[i]) / span
                return values[i] + fraction * (values[i + 1] - values[i])
        return values[-1]

    raise CircuitError(f"Unknown source waveform {shape!r}. Use dc, sine, pulse, step or pwl.")


# --------------------------------------------------------------------------- transient

def _tran_solve_step(
    topology: Topology,
    t: float,
    h: Optional[float],
    method: str,
    state: Dict[int, Dict[str, float]],
) -> Tuple[np.ndarray, Dict[int, Dict[str, float]]]:
    """One timestep. h=None means the DC operating point used as t=0 state."""
    A = np.zeros((topology.size, topology.size))
    rhs = np.zeros(topology.size)
    trapezoidal = method == "trapezoidal"

    for position, comp in enumerate(topology.components):
        kind = str(comp.get("kind", "")).upper()
        name = topology.named(comp)

        if kind in ("R", "C", "L"):
            ns = topology.nodes_of(comp, 2, name)
            value = _validate_value(comp.get("value", 0), f"{name} value")
            if value <= 0:
                raise CircuitError(f"{name}: {kind} value must be positive.")
            a, b = topology.idx(ns[0]), topology.idx(ns[1])
            previous = state.get(position, {"v": 0.0, "i": 0.0})

            if kind == "R":
                _stamp_admittance(A, a, b, 1.0 / value)
            elif kind == "C":
                if h is None:
                    continue  # open circuit at DC
                if trapezoidal:
                    g = 2.0 * value / h
                    i_eq = -(g * previous["v"] + previous["i"])
                else:
                    g = value / h
                    i_eq = -(g * previous["v"])
                _stamp_admittance(A, a, b, g)
                _stamp_current(rhs, a, b, i_eq)
            else:  # L
                if h is None:
                    _stamp_admittance(A, a, b, 1e12)  # short at DC
                    continue
                if trapezoidal:
                    g = h / (2.0 * value)
                    i_eq = previous["i"] + g * previous["v"]
                else:
                    g = h / value
                    i_eq = previous["i"]
                _stamp_admittance(A, a, b, g)
                _stamp_current(rhs, a, b, i_eq)

        elif kind == "I":
            ns = topology.nodes_of(comp, 2, name)
            _stamp_current(rhs, topology.idx(ns[0]), topology.idx(ns[1]), _source_value(comp, t))

        elif kind == "V":
            ns = topology.nodes_of(comp, 2, name)
            row = topology.extra_rows[position]
            a, b = topology.idx(ns[0]), topology.idx(ns[1])
            if a >= 0:
                A[a, row] += 1
                A[row, a] += 1
            if b >= 0:
                A[b, row] -= 1
                A[row, b] -= 1
            rhs[row] = _source_value(comp, t)

        elif kind == "OA":
            ns = topology.nodes_of(comp, 3, name)
            row = topology.extra_rows[position]
            plus, minus, out = topology.idx(ns[0]), topology.idx(ns[1]), topology.idx(ns[2])
            if plus >= 0:
                A[row, plus] += 1
            if minus >= 0:
                A[row, minus] -= 1
            if out >= 0:
                A[out, row] += 1

        else:
            raise CircuitError(f"Unknown component kind: {kind!r}")

    try:
        solution = np.linalg.solve(A, rhs)
    except np.linalg.LinAlgError as error:
        raise CircuitError(f"The circuit has no unique solution at t={t:.6g}s: {error}")

    # Update reactive-element history from this solution.
    new_state: Dict[int, Dict[str, float]] = {}
    for position, comp in enumerate(topology.components):
        kind = str(comp.get("kind", "")).upper()
        if kind not in ("C", "L"):
            continue
        ns = topology.nodes_of(comp, 2, topology.named(comp))
        a, b = topology.idx(ns[0]), topology.idx(ns[1])
        v_a = float(solution[a]) if a >= 0 else 0.0
        v_b = float(solution[b]) if b >= 0 else 0.0
        v_now = v_a - v_b
        value = float(comp.get("value"))
        previous = state.get(position, {"v": 0.0, "i": 0.0})
        if kind == "C":
            if h is None:
                i_now = 0.0
            elif trapezoidal:
                g = 2.0 * value / h
                i_now = g * v_now - (g * previous["v"] + previous["i"])
            else:
                i_now = (value / h) * (v_now - previous["v"])
        else:
            if h is None:
                i_now = previous["i"]
            elif trapezoidal:
                g = h / (2.0 * value)
                i_now = g * v_now + previous["i"] + g * previous["v"]
            else:
                i_now = previous["i"] + (h / value) * v_now
        new_state[position] = {"v": v_now, "i": i_now}

    return solution, new_state


def analyse_transient(args: Dict[str, Any]) -> Dict[str, Any]:
    components = args.get("netlist") or args.get("components") or []
    topology = Topology(components)

    stop = _validate_value(args.get("stop_s", 1e-3), "stop_s")
    if stop <= 0:
        raise CircuitError("stop_s must be greater than zero.")
    step = _validate_value(args.get("step_s", stop / 200.0), "step_s")
    if step <= 0:
        raise CircuitError("step_s must be greater than zero.")
    steps = int(math.ceil(stop / step))
    if steps > MAX_STEPS:
        raise CircuitError(
            f"That is {steps} timesteps (limit {MAX_STEPS}). Increase step_s or reduce stop_s."
        )
    method = str(args.get("method") or "backward_euler").lower()
    if method not in ("backward_euler", "trapezoidal"):
        raise CircuitError("method must be backward_euler or trapezoidal.")

    requested = [_validate_node(node) for node in (args.get("measure_nodes") or [])]
    measured = [node for node in requested if node in topology.nodes and node != "0"]
    if requested and not measured:
        raise CircuitError(f"None of the requested nodes exist in this circuit: {requested}")
    if not measured:
        measured = [node for node in topology.nodes if node != "0"]

    # Initial state. Two genuinely different starting points:
    #
    #   default  The DC operating point, sources at t=0 — what has actually
    #            happened to a circuit that has been sitting powered up.
    #   UIC      A cold start: every capacitor discharged, every inductor
    #            carrying no current. This is what you want for a step response.
    #
    # Under UIC the t=0 row must NOT be a DC solve: at DC a capacitor is an open
    # circuit, so an RC low-pass would report its output already at the supply
    # rail and the charging curve would be missing entirely. Instead the first
    # row is the first integration step taken from the cold state, which starts
    # the trace at ~0 as the physics requires.
    cold_start = bool(args.get("use_initial_conditions"))
    state: Dict[int, Dict[str, float]] = {}
    if not cold_start:
        _, state = _tran_solve_step(topology, 0.0, None, method, {})

    times: List[float] = []
    traces: Dict[str, List[float]] = {node: [] for node in measured}
    for index in range(steps + 1):
        t = min(index * step, stop)
        if index == 0 and not cold_start:
            solution, state = _tran_solve_step(topology, 0.0, None, method, state)
        else:
            solution, state = _tran_solve_step(topology, t, step, method, state)
        times.append(round(t, 12))
        voltages = topology.voltages(solution)
        for node in measured:
            traces[node].append(round(float(voltages.get(node, 0.0)), 9))

    summary: Dict[str, Any] = {}
    for node in measured:
        values = np.array(traces[node])
        peak_to_peak = float(np.max(values) - np.min(values))
        entry: Dict[str, Any] = {
            "max": round(float(np.max(values)), 9),
            "min": round(float(np.min(values)), 9),
            "final": round(float(values[-1]), 9),
            "mean": round(float(np.mean(values)), 9),
            "peak_to_peak": round(peak_to_peak, 9),
        }
        # Settling: when it last enters and stays within 2% of the final value.
        final = float(values[-1])
        tolerance = max(abs(final) * 0.02, 1e-9)
        settle_index = None
        for i in range(len(values) - 1, -1, -1):
            if abs(values[i] - final) > tolerance:
                settle_index = i + 1
                break
        if settle_index is not None and settle_index < len(times):
            entry["settling_time_s"] = times[settle_index]
        elif settle_index is None:
            entry["settling_time_s"] = 0.0
        summary[node] = entry

    return {
        "analysis": "tran",
        "backend": "forge-mna",
        "method": method,
        "step_s": step,
        "stop_s": stop,
        "points": len(times),
        "time_s": times,
        "nodes": traces,
        "summary": summary,
    }


def analyse_dynamic(args: Dict[str, Any]) -> Dict[str, Any]:
    """Dispatch on analysis type so callers have one entry point."""
    analysis = args.get("analysis") if isinstance(args.get("analysis"), dict) else args
    kind = str((analysis or {}).get("type") or args.get("type") or "tran").lower()
    merged = {**args, **(analysis if isinstance(analysis, dict) else {})}
    merged["netlist"] = args.get("netlist") or args.get("components") or []
    merged["measure_nodes"] = args.get("measure_nodes") or merged.get("measure_nodes") or []
    if kind == "ac":
        return analyse_ac(merged)
    if kind in ("tran", "transient"):
        return analyse_transient(merged)
    raise CircuitError(f"analysis type must be 'ac' or 'tran', got {kind!r}.")
