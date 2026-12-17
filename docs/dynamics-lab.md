# Dynamics Lab

Forge's dynamics lab (`tools/lab-runner/dynamics.py`, registered in `tools/lab-runner/runner.py` as `dynamics` with probe flag `can_dynamics`) simulates physical systems over time using NumPy and SciPy's adaptive ODE integrators (`scipy.integrate.solve_ivp`).

> **Computational predictions, not tested builds.** Every trajectory, scalar figure, and verdict produced by this lab is a numerical integration of an idealised lumped-parameter model. It is not a drop test, vibration bench measurement, thermal chamber run, or cell cycle test, and it must not be presented as experimental evidence of a physical build.

---

## Command contract

**Request:**

```json
{
  "command": "dynamics",
  "args": {
    "kind": "motion | spring_mass_damper | lumped_thermal | battery_discharge",
    "duration_s": 10,
    "limit": { "figure": "flight_time_s", "op": "<=", "value": 2.5 }
  }
}
```

- `limit` is optional. When omitted, Forge never supplies a default limit and returns `verdict: null` with a `verdict_reason`.
- `limit.op` must be `"<="` or `">="`, and `limit.figure` must be one of the named figures for the chosen `kind`.

**Reply:**

```json
{
  "kind": "motion",
  "figures": { "...": 0.0 },
  "series": { "t_s": [], "...": [] },
  "convergence_pct": 0.0,
  "verdict": "meets | fails | null",
  "verdict_reason": "...",
  "limit": { "figure": "...", "op": "<=", "value": 0.0 },
  "stopped_because": "...",
  "assumptions": ["..."]
}
```

- `series` is sampled onto at most **200** evenly spaced time points (`t_s` plus named channels).
- `convergence_pct` is computed by running each integration twice — first at standard tolerances (`rtol = 1e-6`, `atol = 1e-9`) and then at tighter tolerances (`rtol = 1e-9`, `atol = 1e-12`, half the `max_step`) — and reporting the largest relative difference (%) across all non-null figures and final state values. The tighter run's results are returned.
- **No extrapolation:** if a stopping or characteristic event (ground contact, 2% settling, or battery cutoff/depletion) is not reached within `duration_s`, the corresponding figure is returned as `null`, `stopped_because` states that the event was not reached, and any `limit` targeting that `null` figure yields `verdict: null` with a reason.

---

## Models and assumptions

### 1. `motion`

2D point-mass flight or drop under uniform gravity (`g = 9.80665 m/s^2`) and quadratic aerodynamic drag, terminating at ground contact (`y = 0`, downward crossing).

- **Inputs (SI):** `mass_kg` (`> 0`), `initial_height_m` (`>= 0`), `initial_speed_m_s` (`>= 0`), `launch_angle_deg` (`[-90, 90]`), `drag_coefficient` (`>= 0`), `area_m2` (`>= 0`), `fluid_density_kg_m3` (`>= 0`), `duration_s` (`> 0`).
- **Equations:**
  - `dx/dt = vx`, `dy/dt = vy`
  - `dvx/dt = -(0.5 * rho * C_d * A / m) * |v| * vx`
  - `dvy/dt = -g - (0.5 * rho * C_d * A / m) * |v| * vy`
- **Figures:** `flight_time_s`, `range_m`, `max_height_m`, `impact_speed_m_s`. If ground contact is not reached within `duration_s`, `flight_time_s`, `range_m`, and `impact_speed_m_s` are `null` (and `max_height_m` is `null` if still ascending).
- **Series channels:** `t_s`, `x_m`, `y_m`, `vx_m_s`, `vy_m_s`, `speed_m_s`.
- **Assumptions & limits:** flat ground at `y = 0`, constant `g`, constant `rho` and `C_d`, point mass with no wind, lift, spin, Reynolds-number transition, or buoyancy.

### 2. `spring_mass_damper`

1-DOF linear mechanical oscillator driven by a constant step force applied at `t = 0`.

- **Inputs (SI):** `mass_kg` (`> 0`), `stiffness_N_per_m` (`> 0`), `damping_N_s_per_m` (`>= 0`), `force_N`, `initial_displacement_m`, `duration_s` (`> 0`).
- **Equations:**
  - `m * x'' + c * x' + k * x = F`, with `x(0) = initial_displacement_m`, `x'(0) = 0`.
  - `natural_frequency_hz = sqrt(k / m) / (2 * pi)`, `damping_ratio = c / (2 * sqrt(k * m))`.
- **Figures:** `peak_displacement_m`, `final_displacement_m`, `settling_time_s`, `natural_frequency_hz`, `damping_ratio`.
- **Settling criterion:** 2% band around equilibrium `x_eq = F / k` relative to `|x(0) - x_eq|`, gated by the monotonically decreasing Lyapunov energy-equivalent envelope `sqrt((x - x_eq)^2 + (v / omega_n)^2)` at `t = duration_s` so an underdamped zero crossing is never mistaken for settling. Undamped systems (`c = 0`, `x(0) != x_eq`) or runs shorter than settling return `settling_time_s: null`.
- **Series channels:** `t_s`, `displacement_m`, `velocity_m_s`.
- **Assumptions & limits:** linear spring and viscous damper, rigid point mass, zero initial velocity, no friction/backlash/yield stops, capped at 2,500 natural cycles per run.

### 3. `lumped_thermal`

Single-node RC lumped-capacitance thermal model heated by constant power and cooled to a fixed ambient through a constant thermal conductance.

- **Inputs (SI):** `heat_capacity_J_per_K` (`> 0`), `power_W` (`>= 0`), `conductance_W_per_K` (`> 0`), `ambient_C` (`>= -273.15`), `initial_C` (`>= -273.15`), `duration_s` (`> 0`).
- **Equations:**
  - `C * dT/dt = P - G * (T - T_ambient)`, with `time_constant_s = C / G`.
  - Switches automatically from `RK45` to implicit `Radau` when `duration_s / tau > 500` so stiff spans remain accurate and bounded.
- **Figures:** `peak_temperature_C`, `final_temperature_C`, `time_constant_s`.
- **Series channels:** `t_s`, `temperature_C`.
- **Assumptions & limits:** spatially uniform body temperature (Biot number `<< 0.1`), constant `P`, `C`, and `G`, fixed ambient, no `T^4` radiation nonlinearity, convection-coefficient variation, or phase change.

### 4. `battery_discharge`

Constant-power discharge of a lumped battery cell or pack with linear open-circuit voltage and constant series internal resistance.

- **Inputs (SI):** `capacity_Ah` (`> 0`), `nominal_voltage_V` (`> 0`), `internal_resistance_ohm` (`>= 0`), `load_W` (`> 0`), `cutoff_voltage_V` (`> 0` and `< nominal_voltage_V`), `duration_s` (`> 0`).
- **Model equations:**
  - Linear open-circuit voltage: `V_oc(SoC) = V_nominal * (0.85 + 0.30 * SoC)` starting at `SoC(0) = 1.0` (mean OCV over `[0, 1]` equals `V_nominal`).
  - Constant-power terminal balance `P = (V_oc - I * R) * I`, solved for the physical lower-current root `I = (V_oc - sqrt(V_oc^2 - 4 * R * P)) / (2 * R)` and `V_terminal = V_oc - I * R` (or `I = P / V_oc` when `R = 0`).
  - Charge balance: `d(SoC)/dt = -I / (capacity_Ah * 3600)`.
  - Stops at the earliest of: terminal voltage reaching `cutoff_voltage_V` (`cutoff_voltage_reached`), `SoC` reaching `0` (`soc_depleted`), or `V_oc^2 - 4 * R * P` reaching `0` (`voltage_collapse`).
- **Figures:** `runtime_s` (`null` if no stopping event is reached within `duration_s`), `energy_delivered_Wh` (delivered over the simulated interval, never extrapolated), `final_voltage_V`.
- **Series channels:** `t_s`, `soc`, `voltage_V`, `current_A`.
- **Simplifications (also returned in `assumptions[]`):**
  - Linear OCV curve ignores flat chemistry plateaus (e.g. LFP) and steep end-of-discharge knees.
  - Constant ohmic resistance ignores RC polarization dynamics and dependence on SoC, temperature, and C-rate.
  - 100% power-stage efficiency; no Peukert capacity derating, self-discharge, self-heating, or aging.

---

## Input bounds and safety caps

All non-finite (`NaN`, `Inf`), non-numeric, boolean, non-positive (where positivity is required), or unbounded inputs are rejected with `{"error": "..."}`:

- `duration_s`: `0 < duration_s <= 1e6` seconds
- Numeric parameter magnitudes: `|value| <= 1e12` (temperatures in `[-273.15, 1e5]` °C)
- Integration budget: capped at `50,000` steps (`300,000` RHS evaluations) per run, and `2,500` natural cycles for `spring_mass_damper`
- Output series length: capped at `200` points per channel

---

## Explorer integration

- `apps/desktop-main/src/labs/lab-runner.ts` exposes `runDynamics` through `runOneShot` and optional `canDynamics` on `LabCapabilities`.
- `apps/desktop-main/src/labs/explorer.ts` includes an optional `dynamics` block in the `physics` and `engineering` candidate schemas. Candidates without a `dynamics` block behave identically to before.
- When supplied, flat scalar fields (`dynamicsKind`, `dynamicsVerdict`, `dynamicsLimit`, and `dyn_<figure>`) are written to `realNumbers`; the time series is not stored in `realNumbers`.
- Candidate scores are adjusted only when `verdict` is `"meets"` or `"fails"` (never when `verdict` is `null`), and a plain-words outcome line is added.
- `apps/desktop-main/src/labs/candidate-coverage.ts` counts dynamics only when the candidate requested it, so completeness numbers for non-dynamics candidates do not move.
