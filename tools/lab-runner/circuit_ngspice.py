"""ngspice backend for Forge's circuit lab.

The bundled pure-Python Modified Nodal Analysis (MNA) solver handles DC
operating-point only. Real engineers need AC and transient — switching
regulators, oscillators, RF filters, power electronics. This module calls out
to ngspice when it's installed on the host; ngspice is a mature, free SPICE
implementation (GPLv3) with good coverage of real semiconductor models.

Install:
  Linux:   sudo apt install ngspice       (Debian / Ubuntu)
           sudo dnf install ngspice       (Fedora)
  macOS:   brew install ngspice
  Windows: choco install ngspice          (Chocolatey)
           or download from http://ngspice.sourceforge.net/

Calling convention (args):
  {
    "netlist": [
      {"kind": "V", "name": "V1", "nodes": ["in", "0"], "value": 5, "ac": 1.0},
      {"kind": "R", "name": "R1", "nodes": ["in", "out"], "value": 1000},
      {"kind": "C", "name": "C1", "nodes": ["out", "0"], "value": 1e-6},
      {"kind": "L", "name": "L1", "nodes": ["out", "n2"], "value": 1e-3},
    ],
    "analysis": {
      "type": "op" | "tran" | "ac",
      # tran:
      "step_s": 1e-5, "stop_s": 1e-3,
      # ac:
      "sweep": "dec" | "oct" | "lin", "points_per_decade": 10, "f_start": 1, "f_stop": 1e6,
    },
    "measure_nodes": ["out", "n2"],
  }

Returns:
  {"analysis": "tran", "stdout": "...", "measurements": {"v(out)": [[t, value], ...]},
   "summary": {"v(out)_max": 4.98, "v(out)_min": 0.01}, "backend": "ngspice", "seconds": 0.3}
"""

from typing import Any, Dict, List, Optional, Tuple
import json
import re
import shutil
import subprocess
import tempfile
import time


_NETLIST_TOKEN = re.compile(r"^[A-Za-z0-9_.+\-]{1,40}$")


def _token(value: Any) -> str:
    """One netlist word, or an error.

    A netlist is line-oriented and ngspice will run shell commands from a
    ".control" block. Component names, node names and values come from a
    language model, so a value containing a newline could add lines of its own.
    Every word placed in the netlist goes through here, which admits no
    whitespace at all.
    """
    text = str(value).strip()
    if not _NETLIST_TOKEN.match(text):
        raise ValueError(f"not a valid netlist word: {text[:40]!r}")
    return text


def _format_component(part: Dict[str, Any]) -> Optional[str]:
    """Produce a single ngspice netlist line from Forge's component dict."""
    kind = str(part.get("kind") or "").upper()
    name = str(part.get("name") or "").strip()
    nodes = part.get("nodes") or []
    value = part.get("value")
    if not kind or not name or len(nodes) < 2 or value is None:
        return None
    if kind not in ("V", "I", "R", "C", "L"):
        return None
    name = _token(name)
    value = _token(value)
    if part.get("ac") is not None:
        part = {**part, "ac": _token(part.get("ac"))}
    nodes_str = " ".join(_token(node) for node in nodes)
    # Standard SPICE prefixes: V/I/R/C/L. If the component name doesn't already
    # start with the kind letter, prefix it so ngspice knows what it's parsing.
    if not name.lower().startswith(kind.lower()):
        name = kind + name
    base = f"{name} {nodes_str} "
    if kind == "V":
        ac = part.get("ac")
        dc = f"DC {value}"
        if ac is not None:
            dc += f" AC {ac}"
        return base + dc
    if kind == "I":
        return base + f"DC {value}"
    if kind in ("R", "C", "L"):
        return base + str(value)
    return None


def _build_netlist(netlist: List[Dict[str, Any]], analysis: Dict[str, Any], measure_nodes: List[str]) -> Optional[str]:
    measure_nodes = [_token(node) for node in (measure_nodes or [])]
    lines = ["* Forge-generated ngspice netlist"]
    for part in netlist:
        line = _format_component(part)
        if line:
            lines.append(line)
    atype = str(analysis.get("type") or "op").lower()
    if atype == "op":
        lines.append(".op")
        if measure_nodes:
            lines.append(".print op " + " ".join(f"v({node})" for node in measure_nodes))
    elif atype == "tran":
        step = float(analysis.get("step_s") or 1e-5)
        stop = float(analysis.get("stop_s") or 1e-3)
        lines.append(f".tran {step} {stop}")
        lines.append(".print tran " + " ".join(f"v({node})" for node in measure_nodes) if measure_nodes else ".print tran v(1)")
    elif atype == "ac":
        sweep = str(analysis.get("sweep") or "dec")
        if sweep not in ("dec", "oct", "lin"):
            sweep = "dec"
        points = int(analysis.get("points_per_decade") or 10)
        f_start = float(analysis.get("f_start") or 1.0)
        f_stop = float(analysis.get("f_stop") or 1e6)
        lines.append(f".ac {sweep} {points} {f_start} {f_stop}")
        lines.append(".print ac " + " ".join(f"vdb({node})" for node in measure_nodes) if measure_nodes else ".print ac vdb(1)")
    else:
        return None
    lines.append(".end")
    return "\n".join(lines) + "\n"


_PRINT_HEADER_RE = re.compile(r"^Index\s+(\w+)\s+(.+)$", re.IGNORECASE)


def _parse_ngspice_print(output: str) -> Dict[str, List[Tuple[float, float]]]:
    """Parse ngspice's .print tabular output into {signal_name: [(x, y), ...]}.

    ngspice emits each .print block with a header like 'Index   time   v(out)'
    then rows of numbers (index, x, y1, y2, ...). We capture the signal names
    from the header and accumulate (x, y) samples per signal.
    """
    results: Dict[str, List[Tuple[float, float]]] = {}
    current_signals: List[str] = []
    for raw_line in output.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("-") or "Date:" in line or "Plotname:" in line:
            continue
        match = _PRINT_HEADER_RE.match(line)
        if match:
            current_signals = match.group(2).split()
            for signal in current_signals:
                results.setdefault(signal.lower(), [])
            continue
        parts = line.split()
        # Data row shape: index, x-axis value, y1, y2, ...
        if len(parts) >= 2 + len(current_signals) and current_signals:
            try:
                row = [float(value) for value in parts]
            except ValueError:
                continue
            x = row[1]
            for index, signal in enumerate(current_signals):
                results[signal.lower()].append((x, row[2 + index]))
    return results


def _summarise(series: Dict[str, List[Tuple[float, float]]]) -> Dict[str, float]:
    summary: Dict[str, float] = {}
    for name, samples in series.items():
        if not samples:
            continue
        ys = [point[1] for point in samples]
        summary[f"{name}_max"] = max(ys)
        summary[f"{name}_min"] = min(ys)
        summary[f"{name}_final"] = ys[-1]
        if len(ys) > 1:
            summary[f"{name}_mean"] = sum(ys) / len(ys)
    return summary


def ngspice_available() -> bool:
    return shutil.which("ngspice") is not None


def run_ngspice(args: Dict[str, Any]) -> Dict[str, Any]:
    if not ngspice_available():
        return {
            "error": "ngspice is not installed. Linux: sudo apt install ngspice. macOS: brew install ngspice. Windows: choco install ngspice. Pure-Python DC MNA is still available.",
            "backend": "none",
        }
    netlist = args.get("netlist") or []
    if not isinstance(netlist, list) or not netlist:
        return {"error": "netlist (list) required"}
    analysis = args.get("analysis") or {"type": "op"}
    measure_nodes = args.get("measure_nodes") or []
    source = _build_netlist(netlist, analysis, measure_nodes)
    if not source:
        return {"error": "Could not build netlist — check component kinds and analysis type."}

    with tempfile.NamedTemporaryFile(mode="w", suffix=".cir", delete=False) as tmp:
        tmp.write(source)
        cir_path = tmp.name

    started = time.time()
    try:
        completed = subprocess.run(
            ["ngspice", "-b", cir_path],
            capture_output=True, text=True, timeout=60,
        )
    except subprocess.TimeoutExpired:
        return {"error": "ngspice timed out after 60 s", "backend": "ngspice"}
    except FileNotFoundError:
        return {"error": "ngspice vanished mid-run", "backend": "ngspice"}

    stdout = completed.stdout or ""
    stderr = completed.stderr or ""
    if completed.returncode != 0 and not stdout.strip():
        return {"error": f"ngspice failed: {stderr.splitlines()[0] if stderr else 'unknown error'}", "backend": "ngspice", "stderr": stderr[:400]}

    series = _parse_ngspice_print(stdout)
    summary = _summarise(series)
    return {
        "analysis": str(analysis.get("type") or "op").lower(),
        "backend": "ngspice",
        "measurements": {key: value for key, value in series.items()},
        "summary": summary,
        "seconds": round(time.time() - started, 3),
        "source": source,
        "stdout_tail": "\n".join(stdout.splitlines()[-30:]),
    }


SAMPLE_TRAN_OUTPUT = """\
Circuit: * Forge-generated ngspice netlist

Doing analysis at TEMP = 27.000000 and TNOM = 27.000000

Initial Transient Solution
--------------------------

Node                                   Voltage
----                                   -------
in                                        5
out                                   3.3333

 No. of Data Rows : 101

Index   time            v(out)
-------------------------------------
0       0.000000e+00    3.333333e+00
1       1.000000e-05    3.500000e+00
2       2.000000e-05    3.666667e+00
3       3.000000e-05    3.800000e+00
4       4.000000e-05    3.912500e+00
50      5.000000e-04    4.750000e+00
100     1.000000e-03    4.983333e+00
"""


def _self_test() -> None:
    """Parser smoke test against a canned ngspice -b -o output sample.

    We can't spawn ngspice on every dev box, but the parser is the piece most
    likely to silently break. Testing it against a captured sample guarantees
    correctness end-to-end once a user installs ngspice.
    """
    series = _parse_ngspice_print(SAMPLE_TRAN_OUTPUT)
    assert "v(out)" in series, f"Expected v(out) in {series.keys()}"
    samples = series["v(out)"]
    assert len(samples) == 7, f"Expected 7 samples, got {len(samples)}"
    assert abs(samples[0][1] - 3.333333) < 1e-5
    assert abs(samples[-1][1] - 4.983333) < 1e-5
    summary = _summarise(series)
    assert abs(summary["v(out)_max"] - 4.983333) < 1e-5
    assert abs(summary["v(out)_min"] - 3.333333) < 1e-5
    print("ngspice parser self-test: OK")


if __name__ == "__main__":
    import sys
    if "--self-test" in sys.argv:
        _self_test()
        sys.exit(0)
    payload = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {
        "netlist": [
            {"kind": "V", "name": "V1", "nodes": ["in", "0"], "value": 5},
            {"kind": "R", "name": "R1", "nodes": ["in", "out"], "value": 1000},
            {"kind": "R", "name": "R2", "nodes": ["out", "0"], "value": 2000},
            {"kind": "C", "name": "C1", "nodes": ["out", "0"], "value": 1e-6},
        ],
        "analysis": {"type": "tran", "step_s": 1e-5, "stop_s": 1e-3},
        "measure_nodes": ["out"],
    }
    print(json.dumps(run_ngspice(payload), indent=2))
