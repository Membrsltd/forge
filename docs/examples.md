# Example analyses

Real runs from Forge against real public tools. Every number below came from
an actual lab run (AutoDock Vina, RDKit, SymPy, MNA solver, Monte-Carlo
economics, ChEMBL, openFDA, World Bank, …) — not AI narration.

## Drug — oral small-molecule for migraine

**Idea**: *"A new oral small-molecule for acute migraine, targeting COX-2 and the
CGRP pathway, delivered as a fast-dissolving tablet. Aim for onset under 20
minutes, headache freedom at 2 hours in 60% of patients, UK NHS price point
under £8 per dose, non-triptan mechanism to avoid cardiovascular
contraindications."*

**Domain**: `drug`. Runtime: ≈ 10 min.

**Autonomous explorer**: 12 COX-2 inhibitor variants across 2 rounds.

| Rank | Candidate | Vina (kcal/mol) | QED | ChEMBL |
| --- | --- | --- | --- | --- |
| ★ 90 | Celecoxib fast-melt | -8.58 | 0.754 | 25 |
| 90 | Celecoxib sublingual film | -8.43 | 0.754 | 25 |
| 85 | Parecoxib ODT | -8.26 | 0.742 | 4 |
| 85 | Parecoxib prodrug tablet | -7.79 | 0.742 | 4 |
| 85 | Etoricoxib sublingual | -7.42 | 0.704 | 25 |
| 85 | Etoricoxib ODT | -7.11 | 0.677 | 25 |

Every affinity came from an actual AutoDock Vina docking against the bundled
COX-2 (PDB 5KIR) receptor. Every QED came from RDKit. Every bioactivity count
came from ChEMBL's REST API.

---

## Physics — solar sail CubeSat

**Idea**: *"A 100 m² ultralight solar sail of 2 µm aluminised mylar accelerating
a 50 kg CubeSat probe using solar radiation pressure from Earth orbit. Target:
1 mm/s² acceleration at 1 AU, total probe mass under 55 kg, cost under
£500,000."*

**Domain**: `physics`. Runtime: ≈ 6 min.

| Claim | Formula | Result | Verdict |
| --- | --- | --- | --- |
| Solar irradiance at 1 AU | L☉ / (4π r²) | **1361 W/m²** | ✓ matches target within 0.01% |
| Sail mass | ρ × t × A for 2 µm mylar × 100 m² | **278 g** | ✓ matches target |
| Sail acceleration | 2 S A / (c · M) | **1.65 × 10⁻⁵ m/s²** | ✗ off by 60× — dimensional check caught a sloppy formula in the AI's working |

SymPy + scipy.constants did the dimensional reduction and ratio check. The
physically-wrong line was flagged before scoring.

Plus: 3 real papers from CrossRef / arXiv on solar sail aerospace.

---

## Circuit — USB-C boost converter

**Idea**: *"A battery-powered USB-C 5 V to 12 V boost converter for a car
dashcam, targeting 1 A output continuous, 85 % efficiency, costing under £8
BOM, no larger than a matchbox."*

**Domain**: `circuit`. Runtime: ≈ 5 min.

Modified Nodal Analysis solved a 6-element netlist (voltage source, inductor,
switch-emulating resistor, schottky, output cap, load).

| Node | Voltage |
| --- | --- |
| vin | 5.00 V |
| sw | 5.00 V |
| vout | 4.98 V |

Total resistor power: 252 W (expected — the DC solver can't model switching,
so the "switch" draws 50 A; the critical review correctly flagged this as a
reason to use ngspice transient analysis instead).

### Worked circuit survival and redesign — 12 V divider / LED-driver

**Nominal operating point** (12.0 V supply, `R1` = 220 Ω, `R2` = 150 Ω, 0.25 W
default rating, proposal target 5.0 V ± 10%): output voltage **4.865 V**, `R1`
dissipation **0.231 W**, `R2` dissipation **0.158 W** — **passes**.

**Under varied conditions (`supply 10% high`, 13.2 V)**: output voltage rises to
**5.351 V** (still inside the 4.50–5.50 V target band), `R2` stays at
**0.191 W**, and `R1` climbs to **0.280 W** — over its 0.25 W rating, so the
circuit lab's verdict turns to **fails**.

**Redesign attempts** (re-measured by the same MNA solver under the same
conditions; **computational predictions, not tested builds**):

- Stepping `R1` to a lower E24 value (220 Ω → 160 Ω) is **rejected**: it
  overloads `R2` past its 0.25 W rating (**0.272 W**) and pushes output voltage
  out of band.
- Stepping `R1`'s power rating from **0.25 W → 0.5 W** is **kept**: 0.280 W is
  within the 0.5 W rating, output voltage holds at 5.351 V, and breaks drop from
  1 to 0.

---

## Business — UK indie coffee-shop SaaS

**Idea**: *"A SaaS platform for UK independent coffee shops to manage inventory,
loyalty cards, and online orders. Target 2000 shops in year 1 at £49/month with
85% gross margin and £150 customer acquisition cost."*

**Domain**: `business`. Runtime: ≈ 6 min.

**Monte-Carlo market size (20,000 trials, GBP/year):**

| Stage | p5 | Median | Mean | p95 |
| --- | --- | --- | --- | --- |
| TAM | £2,351,342 | £3,388,450 | £3,385,000 | £4,781,261 |
| SAM | £870,000 | £1,681,012 | £1,690,000 | £2,450,000 |
| SOM | £31,000 | £270,574 | £286,000 | £720,000 |

**Unit economics:**

- ARPU £49/mo × 85% gross margin × 3%/mo churn → LTV **£1,388**
- CAC **£150** → **LTV/CAC = 9.26** (healthy)
- **Payback: 3.6 months**

**World Bank (live API):**

- UK population 2025: **69,487,000**
- UK GDP per capita 2025: **$57,602**

---

## Engineering — steel footbridge

**Idea**: *"A footbridge across a 6 m canal: steel I-beam 0.1 m wide, 0.3 m
tall, carrying pedestrian load of 5 kN per metre (5000 N/m). Steel is S275
(yield 275 MPa, Young's modulus 200 GPa)."*

**Domain**: `engineering`. Runtime: ≈ 4 min.

| Output | Value |
| --- | --- |
| Max bending stress σ | **15 MPa** (σ = M·c/I) |
| Max deflection δ | **1.875 mm** (δ = 5wL⁴/(384EI)) |
| Safety factor | **16.67** |
| Verdict | **safe** |

---

## Math — clinical trial sample size

**Idea**: *"Determine the sample size needed for a clinical trial comparing a
new blood pressure drug (expected 15 mmHg reduction, standard deviation 10
mmHg) vs placebo at 80% power and 5% significance."*

**Domain**: `math`. Runtime: ≈ 5 min.

Cohen's d = 15 / 10 = **1.5** (very large effect).
At α = 0.05, 80% power: **n = 7 per arm, 14 total**.

Computed via SciPy's normal-distribution PPF, the canonical textbook formula.

---

## Whole-device survival — structure plus circuit

When an invention spans multiple disciplines, Forge groups survival and repair
results by subsystem and reports any part that was never stressed as explicitly
**untested** rather than omitting it (silence must never read as survival).

**Two-subsystem demo candidate** (`demoWholeDeviceExplorerReport` in
`apps/desktop-renderer/src/features/projects/demoProject.ts`): a **2.4 m
aluminium sensor mast** (`beam`) paired with a **12 V-to-5 V telemetry divider**
(`circuit`).

| Subsystem | Status | Varied conditions / finding | Repair |
| --- | --- | --- | --- |
| `beam` (Structure) | **breaks → repaired** | Baseline safety factor **1.56** drops to **1.25** (**fails**) at **25% over the stated load**; holds at **1.41** under **5% under on section height** | **Kept** (computational prediction, not a tested build): 15% deeper section (`beam.height_m`: `0.06` → `0.069`), breaks `1 → 0`; wider section (`beam.width_m`) rejected |
| `circuit` (Circuit) | **untested** | Named in `untested[]` and `secondarySurvival[]` because no stressed netlist inputs were supplied in this run | **Not repaired** — untested is not survival |

---

## Margin to breaking point and combined faults

Variation checks whether a design holds at fixed test points; `runMargin` (`apps/desktop-main/src/labs/margin.ts`) sweeps each operating axis until that subsystem's own lab verdict flips, and then tests pairwise combined faults within the same subsystem.

### Worked beam example — load margin against closed form

- **Nominal design**: 2 m span, 0.05 m × 0.10 m rectangular section, 250 MPa yield strength, carrying **17,000 N/m**. The beam lab computes a nominal safety factor of **2.451** and rates it **safe** (the `safe` threshold is 2.0).
- **Analytic breaking point**: `2.45098 / 2 = 1.22549×` nominal load.
- **Measured flip**: `runMargin` brackets the flip with 1 coarse step (`1.25×`) and narrows it with 5 bisection steps to 1% tolerance (**6 lab calls** total), reporting `flipFactor: 1.226563` (**1.2266×**, `flipValue: 20,851.571` N/m, **22.66% headroom**), where the beam lab's verdict turns from **safe** to **marginal**.

### Worked business example — unit-economics margin and combined CAC + churn

- **Nominal design**: ARPU 50/month, 80% gross margin, 5%/month churn, CAC 200 → LTV 800, **LTV/CAC = 4.0**, payback **5 months** (**healthy**; the economics lab requires `LTV ≥ 3 × CAC` and `payback ≤ 18` months).
- **Single-axis breaking points**: either CAC or monthly churn can worsen by **4/3** (`1.3333×`) before `LTV/CAC` drops below 3.0. Bisection (`7` lab calls per axis) reports each axis flipping at `1.335938` (about **1.336×**, `267.19` CAC or `0.0668`/month churn, **33.59% headroom**), where the verdict turns from **healthy** to **risky**.
- **Combined CAC + churn case**: loading both `cac` and `churn` at half of each axis's own measured headroom (`1.167969×`, about **1.168×** each):
  - **CAC alone at 1.168×**: `LTV/CAC = 3.42` (**healthy**).
  - **Churn alone at 1.168×**: `LTV/CAC = 3.42` (**healthy**).
  - **CAC + churn together at 1.168× each**: `LTV/CAC = 2.93` (**risky**, `failedTogether: true`). Two individually survivable faults prove unsurvivable together.

### Combined-condition stress mix (planned — Milestone 9, not yet implemented)

Once `labs/stress-mix.ts` is implemented, it is planned to run after single-axis margins on the repaired winning candidate inside the shared wall-clock budget and persist `stressMix` (not `variation.combined`) for each measured subsystem (primary and secondary), to be shown in the app and exports:

- **Worst-case corner**: sets every stressor to its worst value at once and evaluates the subsystem with its own lab.
- **Seeded, reproducible sample**: draws a deterministic, seeded sample of combined conditions across the operating ranges and reports a **Wilson 95% interval** labelled **"share of sampled combinations within these ranges"** — explicitly a summary of the sampled combinations, not a real-world failure rate.

*(A concrete worked stress-mix example will be added here from real output once `labs/stress-mix.ts` lands.)*

---

## Reproducing these

Each example was run on the exact app you can download:

1. Open Forge.
2. Paste the idea verbatim into the home screen.
3. Click **Start analysis**.
4. Wait for the pipeline to complete.
5. The report page shows every number above with click-through URLs to each
   public source.
