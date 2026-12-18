# Python Lab Unit Tests

Standard-library `unittest` suite for the pure-Python and NumPy/SciPy/SymPy lab modules in `tools/lab-runner/`. Tests live under `tests/python/` (not `tools/lab-runner/`) so `electron-builder` does not ship them in the desktop bundle.

## Running the tests

Install the pinned dependencies (Python 3.12 recommended):

```bash
python3 -m pip install -r tests/python/requirements.txt
```

Run the full suite from the repository root:

```bash
python3 -m unittest discover -s tests/python -p 'test_*.py'
```

## Covered modules

- `engineering.py` — beam bending, Euler column buckling, 1D Fourier conduction, and input validation.
- `circuit.py` — DC Modified Nodal Analysis, resistor power, op-amps, and netlist/node validation.
- `circuit_dynamic.py` — AC frequency sweep (-3 dB corner) and transient RC charging.
- `business_calc.py` — unit economics (LTV/CAC, payback, verdicts) and seeded Monte Carlo TAM/SAM/SOM.
- `math_check.py` — symbolic equation solving, calculus, conjecture proving/refutation, power analysis, and distributions.
- `physics_check.py` — dimensional analysis, unit conversion, tolerance checks, and rejection of hostile expressions.
- `materials.py` — curated material lookup, aliases, partial matches, and mocked Wikidata fallback (no network calls).

## What stays untested here

These tests intentionally do not cover labs that depend on external native toolchains, network services, or GPU hardware:

- **Molecular docking** (AutoDock Vina, receptor preparation, AlphaFold downloads)
- **RDKit** chemistry calculations
- **ngspice** external SPICE simulator (`circuit_ngspice.py`)
- **GPU labs** (Boltz-2, RFdiffusion, and GPU detection/execution)
