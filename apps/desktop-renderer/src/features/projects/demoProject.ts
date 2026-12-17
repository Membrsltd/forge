import { parseIdea } from "../idea-wizard/parseIdea";
import { DraftState } from "../idea-wizard/types";

export type DemoProject = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  draftUpdatedAt: string | null;
  lastRunAt: string | null;
};

export const demoDraft: DraftState = {
  title: "Solar-powered cold-chain monitor",
  summary:
    "A reusable sensor puck that tracks temperature excursions in medicine shipments and alerts small clinics before stock becomes unsafe.",
  description:
    "The puck combines a low-power temperature sensor, cellular or LoRa connectivity, a small solar-assisted battery, and a tamper-resistant enclosure. It records conditions throughout transport and storage, then sends alerts and a simple audit trail to clinic staff.",
  constraints:
    "Target hardware cost below GBP 45, five-year enclosure life, seven days of battery autonomy without sunlight, IP65 protection, and operation from -10 C to 55 C.",
  assumptions:
    "Clinics have intermittent mobile coverage, users need a low-training workflow, and early pilots can use off-the-shelf certified radio modules. Battery life and connectivity cost remain the largest unknowns.",
  targetUsers:
    "Independent clinics, vaccine programmes, rural pharmacies, and logistics teams moving temperature-sensitive medicines.",
  environment:
    "Delivery vehicles, small clinic refrigerators, humid tropical climates, intermittent power, vibration, dust, and unreliable network access.",
};

export const demoVariationReport: ForgeVariationReport = {
  candidateId: "demo-biz-1",
  candidateTitle: "Clinic subscription tier — £45/mo cold-chain monitoring",
  domain: "business",
  baseline: {
    ltv: 1800,
    ltvToCac: 4,
    paybackMonths: 12.5,
    verdict: "healthy",
  },
  outcomes: [
    {
      condition: {
        key: "cac-150",
        label: "acquisition cost +50%",
        kind: "supply",
        basis: "tests whether unit economics still clear the lab's threshold when clinic onboarding costs rise by half.",
      },
      measured: {
        ltv: 1800,
        ltvToCac: 2.67,
        paybackMonths: 18.75,
        verdict: "risky",
      },
      deltas: [
        {
          key: "ltvToCac",
          label: "lifetime value over acquisition cost",
          baseline: 4,
          varied: 2.67,
          changePct: -33.3,
          broke: true,
          standard:
            "the lab calls it healthy at 3x or better with payback inside 18 months, risky at 1.5x, underwater below that",
        },
        {
          key: "ltv",
          label: "lifetime value",
          baseline: 1800,
          varied: 1800,
          changePct: 0,
          broke: null,
          standard: "no pass/fail line of its own; it is the ratio to acquisition cost that carries the verdict",
        },
        {
          key: "paybackMonths",
          label: "payback period",
          baseline: 12.5,
          varied: 18.75,
          changePct: 50,
          broke: true,
          standard: "the lab requires payback inside 18 months for a healthy verdict",
        },
      ],
      verdict: "breaks",
    },
    {
      condition: {
        key: "churn-200",
        label: "monthly churn doubled",
        kind: "load",
        basis: "tests whether retention loss pushes the ratio below the lab's healthy band.",
      },
      measured: {
        ltv: 900,
        ltvToCac: 2,
        paybackMonths: 12.5,
        verdict: "risky",
      },
      deltas: [
        {
          key: "ltvToCac",
          label: "lifetime value over acquisition cost",
          baseline: 4,
          varied: 2,
          changePct: -50,
          broke: true,
          standard:
            "the lab calls it healthy at 3x or better with payback inside 18 months, risky at 1.5x, underwater below that",
        },
        {
          key: "ltv",
          label: "lifetime value",
          baseline: 1800,
          varied: 900,
          changePct: -50,
          broke: null,
          standard: "no pass/fail line of its own; it is the ratio to acquisition cost that carries the verdict",
        },
        {
          key: "paybackMonths",
          label: "payback period",
          baseline: 12.5,
          varied: 12.5,
          changePct: 0,
          broke: false,
          standard: "the lab requires payback inside 18 months for a healthy verdict",
        },
      ],
      verdict: "breaks",
    },
  ],
  notModelled: [
    {
      key: "churn-behaviour",
      label: "Clinic retention shifts under pricing or service changes",
      why: "Monthly churn is a fixed input to the unit-economics calculator; how clinics respond to price or support changes is not modelled.",
    },
  ],
  survived: [],
  broke: [
    {
      label: "lifetime value over acquisition cost",
      underConditions: ["acquisition cost +50%", "monthly churn doubled"],
    },
    {
      label: "payback period",
      underConditions: ["acquisition cost +50%"],
    },
  ],
};

export const demoRedesignReport: ForgeRedesignReport = {
  candidateId: "demo-biz-1",
  candidateTitle: "Clinic subscription tier — £45/mo cold-chain monitoring",
  domain: "business",
  attempted: true,
  attempts: [
    {
      lever: "higher-price",
      label: "10% higher price",
      variable: "unitEconomics.arpuPerMonth",
      from: 45,
      to: 49.5,
      breaksBefore: 2,
      breaksAfter: 2,
      fixed: [],
      regressed: [],
      verdict: "rejected",
      note: "Rejected: the same 2 conditions still break.",
    },
    {
      lever: "lower-acquisition-cost",
      label: "20% lower acquisition cost",
      variable: "unitEconomics.cac",
      from: 450,
      to: 360,
      breaksBefore: 2,
      breaksAfter: 1,
      fixed: ["payback period"],
      regressed: [],
      verdict: "kept",
    },
  ],
  kept: {
    lever: "lower-acquisition-cost",
    label: "20% lower acquisition cost",
    variable: "unitEconomics.cac",
    from: 450,
    to: 360,
    breaksBefore: 2,
    breaksAfter: 1,
    fixed: ["payback period"],
    regressed: [],
  },
};

export const demoRedesignPath: ForgeRedesignPath = {
  steps: [
    {
      lever: "lower-acquisition-cost",
      label: "20% lower acquisition cost",
      variable: "unitEconomics.cac",
      from: 450,
      to: 360,
      breaksBefore: 2,
      breaksAfter: 1,
      fixed: ["payback period"],
    },
    {
      lever: "lower-churn",
      label: "20% lower monthly churn",
      variable: "unitEconomics.churnPerMonth",
      from: 0.02,
      to: 0.016,
      breaksBefore: 1,
      breaksAfter: 0,
      fixed: ["lifetime value over acquisition cost"],
    },
  ],
  saved: true,
  stillBreaking: [],
  stoppedBecause: "survived-all",
};

export const demoMarginReport: ForgeMarginReport = {
  candidateId: "demo-biz-1",
  candidateTitle: "Clinic subscription tier — £45/mo cold-chain monitoring",
  attempted: true,
  margins: [
    {
      axis: "cac",
      label: "cost of acquiring a customer",
      subsystem: "unitEconomics",
      variable: "unitEconomics.cac",
      direction: "up",
      basis: "acquisition cost is the figure that moves most between a plan and a real channel.",
      nominalVerdict: "healthy",
      nominalValue: 360,
      flipFactor: 1.81,
      flipValue: 651.6,
      flipVerdict: "risky",
      headroomPct: 81,
      labCalls: 8,
    },
    {
      axis: "churn",
      label: "monthly churn",
      subsystem: "unitEconomics",
      variable: "unitEconomics.churnPerMonth",
      direction: "up",
      basis: "churn sets lifetime value, and early estimates of it are usually optimistic.",
      nominalVerdict: "healthy",
      nominalValue: 0.016,
      flipFactor: 2.09,
      flipValue: 0.03344,
      flipVerdict: "risky",
      headroomPct: 109,
      labCalls: 9,
    },
  ],
  combined: [
    {
      axes: ["cac", "churn"],
      label: "cost of acquiring a customer and monthly churn together",
      fractionOfEachMargin: 0.5,
      factors: [1.405, 1.545],
      verdict: "risky",
      failedTogether: true,
      note: 'Each is inside its own measured room at this point, and together they are not: the lab calls this "risky" (LTV/CAC 2.88x).',
    },
  ],
  stoppedBecause: "complete",
};

export const demoStressMixReport: ForgeStressMixReport = {
  candidateId: "demo-biz-1",
  candidateTitle: "Clinic subscription tier — £45/mo cold-chain monitoring",
  attempted: true,
  subsystems: [
    {
      subsystem: "unitEconomics",
      label: "Unit economics",
      nominalVerdict: "healthy",
      axes: [
        {
          axis: "cac",
          label: "cost of acquiring a customer",
          variable: "unitEconomics.cac",
          direction: "up",
          minFactor: 1,
          maxFactor: 1.5,
          worstFactor: 1.5,
          basis: "acquisition cost overrun up to +50% on clinic onboarding.",
        },
        {
          axis: "churn",
          label: "monthly churn",
          variable: "unitEconomics.churnPerMonth",
          direction: "up",
          minFactor: 1,
          maxFactor: 1.6,
          worstFactor: 1.6,
          basis: "retention loss up to +60% above baseline monthly churn.",
        },
      ],
      corner: {
        factors: { cac: 1.5, churn: 1.6 },
        verdict: "risky",
        held: false,
        note: "At +50% acquisition cost and +60% churn simultaneously, LTV/CAC drops to 2.60x (< 3.0x healthy line).",
      },
      sample: {
        seed: 20260901,
        trials: 64,
        held: 49,
        broke: 15,
        share: 0.765625,
        wilsonLow: 0.6487,
        wilsonHigh: 0.8525,
        label: "share of sampled combinations within these ranges",
      },
      labCalls: 65,
    },
  ],
  stoppedBecause: "complete",
};

export const demoHardeningReport: ForgeHardeningReport = {
  candidateId: "demo-biz-1",
  candidateTitle: "Clinic subscription tier — £45/mo cold-chain monitoring",
  attempted: true,
  subsystems: [
    {
      subsystem: "unitEconomics",
      label: "Unit economics",
      trigger: "Worst-case corner broke (verdict: risky; corner.held is false).",
      beforeCorner: {
        factors: { cac: 1.5, churn: 1.6 },
        verdict: "risky",
        held: false,
        note: "At +50% acquisition cost and +60% churn simultaneously, LTV/CAC drops to 2.60x (< 3.0x healthy line).",
      },
      beforeSample: {
        seed: 20260901,
        trials: 64,
        held: 49,
        broke: 15,
        share: 0.765625,
        wilsonLow: 0.6487,
        wilsonHigh: 0.8525,
        label: "share of sampled combinations within these ranges",
      },
      afterCorner: {
        factors: { cac: 1.5, churn: 1.6 },
        verdict: "healthy",
        held: true,
        note: "At +50% acquisition cost and +60% churn simultaneously, LTV/CAC rises to 3.18x (>= 3.0x healthy line).",
      },
      afterSample: {
        seed: 20260901,
        trials: 64,
        held: 62,
        broke: 2,
        share: 0.96875,
        wilsonLow: 0.893,
        wilsonHigh: 0.9914,
        label: "share of sampled combinations within these ranges",
      },
      attempts: [
        {
          lever: "trim-cac",
          label: "Reduce clinic onboarding CAC by 10%",
          variable: "unitEconomics.cac",
          from: 360,
          to: 324,
          corner: {
            factors: { cac: 1.5, churn: 1.6 },
            verdict: "risky",
            held: false,
            note: "Worst-case corner remains risky (LTV/CAC 2.89x < 3.0x).",
          },
          sample: {
            seed: 20260901,
            trials: 64,
            held: 53,
            broke: 11,
            share: 0.828125,
            wilsonLow: 0.7179,
            wilsonHigh: 0.9012,
            label: "share of sampled combinations within these ranges",
          },
          verdict: "rejected",
          reason:
            "Worst-case corner still breaks and 95% Wilson intervals overlap — not shown to help.",
          intervalsOverlap: true,
          labCalls: 65,
        },
        {
          lever: "raise-monthly-price",
          label: "Raise clinic subscription price from £45/mo to £55/mo",
          variable: "unitEconomics.pricePerMonth",
          from: 45,
          to: 55,
          corner: {
            factors: { cac: 1.5, churn: 1.6 },
            verdict: "healthy",
            held: true,
            note: "At +50% acquisition cost and +60% churn simultaneously, LTV/CAC rises to 3.18x (>= 3.0x healthy line).",
          },
          sample: {
            seed: 20260901,
            trials: 64,
            held: 62,
            broke: 2,
            share: 0.96875,
            wilsonLow: 0.893,
            wilsonHigh: 0.9914,
            label: "share of sampled combinations within these ranges",
          },
          verdict: "kept",
          reason:
            "Worst-case corner flipped from risky to healthy and 95% Wilson intervals separated (computational prediction, not a tested build).",
          intervalsOverlap: false,
          labCalls: 65,
        },
      ],
      kept: {
        lever: "raise-monthly-price",
        label: "Raise clinic subscription price from £45/mo to £55/mo",
        variable: "unitEconomics.pricePerMonth",
        from: 45,
        to: 55,
        corner: {
          factors: { cac: 1.5, churn: 1.6 },
          verdict: "healthy",
          held: true,
          note: "At +50% acquisition cost and +60% churn simultaneously, LTV/CAC rises to 3.18x (>= 3.0x healthy line).",
        },
        sample: {
          seed: 20260901,
          trials: 64,
          held: 62,
          broke: 2,
          share: 0.96875,
          wilsonLow: 0.893,
          wilsonHigh: 0.9914,
          label: "share of sampled combinations within these ranges",
        },
        reason:
          "Worst-case corner flipped from risky to healthy and 95% Wilson intervals separated (computational prediction, not a tested build).",
      },
      labCalls: 130,
    },
  ],
  stoppedBecause: "complete",
};

export const demoBuildRoute: ForgeBuildRoute = {
  candidateId: "demo-biz-1",
  candidateTitle: "Clinic subscription tier — £45/mo cold-chain monitoring",
  prediction: false,
  designChanges: [
    {
      stage: "repair",
      subsystem: "unitEconomics",
      label: "20% lower acquisition cost",
      variable: "unitEconomics.cac",
      from: 450,
      to: 360,
      why: "Fixed payback period under acquisition cost +50%.",
    },
    {
      stage: "repair",
      subsystem: "unitEconomics",
      label: "20% lower monthly churn",
      variable: "unitEconomics.churnPerMonth",
      from: 0.02,
      to: 0.016,
      why: "Fixed lifetime value over acquisition cost under monthly churn doubled.",
    },
    {
      stage: "hardening",
      subsystem: "unitEconomics",
      label: "Raise clinic subscription price from £45/mo to £55/mo",
      variable: "unitEconomics.pricePerMonth",
      from: 45,
      to: 55,
      why: "Worst-case corner flipped from risky to healthy and 95% Wilson intervals separated.",
    },
  ],
  designNote:
    "Plan the pilot around the repaired and hardened tier (£55/mo subscription, £360 target CAC, 1.6% monthly churn ceiling) rather than the original £45/mo baseline.",
  knownBreaks: [
    "Clinic retention shifts under pricing or service changes were not modelled by the unit-economics lab.",
  ],
  verdict: "walkable-with-gaps",
  constraintGaps: ["Pilot sales budget and field staffing constraints were not stated."],
  totalEstimatedCostUsd: 2400,
  totalEstimatedTimeDays: 35,
  measured: [
    { key: "ltvToCac", label: "lifetime value over customer acquisition cost", value: "4" },
    { key: "paybackMonths", label: "payback period", value: "12.5 months" },
  ],
  steps: [
    {
      order: 1,
      action:
        "Assemble 10 pilot sensor pucks with certified LoRa/cellular modules and validate 7-day dark autonomy in a thermal chamber (-10 C to 55 C).",
      successCriterion: "All 10 units log temperature excursions for 168 hours without solar input across -10 C to 55 C.",
      grounding: [],
      assumptions: ["Off-the-shelf certified radio modules keep per-unit BOM under GBP 45 at pilot volume."],
      costEstimate: { usd: 1100, note: "10 pilot enclosures, sensors, and chamber time" },
      timeEstimate: { days: 14 },
    },
    {
      order: 2,
      action:
        "Onboard 5 rural clinics onto the £55/mo subscription tier using a self-guided setup kit to hold acquisition cost at or below £360 per clinic.",
      successCriterion: "At least 4 of 5 clinics go live within £360 acquisition cost each.",
      grounding: [
        { key: "ltvToCac", label: "lifetime value over customer acquisition cost", value: "4" },
        { key: "paybackMonths", label: "payback period", value: "12.5 months" },
      ],
      assumptions: ["Clinics accept £55/mo pricing without lengthening the sales cycle."],
      costEstimate: { usd: 850, note: "onboarding kits and clinic support" },
      timeEstimate: { days: 14 },
    },
    {
      order: 3,
      action:
        "Track alert delivery reliability and clinic retention over the first billing cycle to verify churn stays inside the 1.6%/mo target.",
      successCriterion: "Zero missed excursion alerts and 100% renewal into month 2 across pilot clinics.",
      grounding: [
        { key: "ltvToCac", label: "lifetime value over customer acquisition cost", value: "4" },
      ],
      assumptions: ["Intermittent mobile coverage does not trigger false-alarm fatigue."],
      costEstimate: { usd: 450, note: "cellular/LoRa backhaul and telemetry hosting" },
      timeEstimate: { days: 7 },
    },
  ],
  unmeasured: [
    "Clinic price elasticity between £45/mo and £55/mo",
    "Long-term IP65 gasket durability over five years in humid tropical climates",
  ],
};

export const demoExplorerReport: ForgeExplorerReport = {
  rounds: 1,
  attempted: 1,
  message: "Demo business model sample showing survival, single-lever repair, and a two-step path to survival.",
  topCandidateId: "demo-biz-1",
  candidates: [
    {
      id: "demo-biz-1",
      round: 1,
      origin: "proposed",
      title: "Clinic subscription tier — £45/mo cold-chain monitoring",
      rationale: "Recurring per-puck telemetry subscription sized for rural pharmacies and clinics.",
      domain: "business",
      score: 78,
      outcomes: ["LTV £1,800", "CAC £450", "LTV/CAC 4.0x", "payback 12.5 months"],
    },
  ],
  buildRoute: demoBuildRoute,
  variation: demoVariationReport,
  redesign: demoRedesignReport,
  redesignPath: demoRedesignPath,
  margin: demoMarginReport,
  stressMix: demoStressMixReport,
  hardening: demoHardeningReport,
};

export const demoWholeDeviceVariationReport: ForgeVariationReport = {
  candidateId: "demo-hybrid-1",
  candidateTitle: "2.4 m aluminium sensor mast + 12 V telemetry divider (computational prediction, not a tested build)",
  domain: "engineering",
  baseline: {
    safetyFactor: 1.56,
    stressMPa: 154,
    deflectionMm: 4.8,
    safetyVerdict: "marginal",
  },
  subsystems: [{ key: "beam", label: "beam bending", measured: 2 }],
  outcomes: [
    {
      subsystem: "beam",
      condition: {
        key: "load-125",
        label: "25% over the stated load",
        kind: "load",
        basis: "routine wind-gust load margin on the mast bracket.",
      },
      measured: {
        safetyFactor: 1.25,
        stressMPa: 192.5,
        deflectionMm: 6.0,
        safetyVerdict: "fails",
      },
      deltas: [
        {
          key: "safetyFactor",
          label: "safety factor",
          baseline: 1.56,
          varied: 1.25,
          changePct: -19.9,
          broke: true,
          standard: "the engineering lab calls a safety factor under 1.3 failing",
        },
        {
          key: "deflectionMm",
          label: "maximum deflection",
          baseline: 4.8,
          varied: 6.0,
          changePct: 25,
          broke: null,
          standard: "no pass/fail line of its own; carries degradation check",
        },
      ],
      verdict: "breaks",
      note: "Computational prediction from the beam bending lab, not a tested build.",
    },
    {
      subsystem: "beam",
      condition: {
        key: "tolerance-thin",
        label: "5% under on section height",
        kind: "tolerance",
        basis: "ordinary extrusion tolerance on the mast cross-section.",
      },
      measured: {
        safetyFactor: 1.41,
        stressMPa: 170.6,
        deflectionMm: 5.6,
        safetyVerdict: "marginal",
      },
      deltas: [
        {
          key: "safetyFactor",
          label: "safety factor",
          baseline: 1.56,
          varied: 1.41,
          changePct: -9.6,
          broke: false,
          standard: "the engineering lab calls a safety factor under 1.3 failing",
        },
      ],
      verdict: "holds",
    },
  ],
  notModelled: [
    {
      key: "temperature",
      label: "temperature",
      why: "the materials table carries one modulus and yield strength at room temperature with no temperature coefficient.",
    },
  ],
  survived: [],
  broke: [
    {
      label: "safety factor",
      underConditions: ["25% over the stated load"],
      subsystem: "beam",
    },
  ],
  untested: [
    {
      subsystem: "circuit",
      why: "The candidate proposal supplied beam dimensions, while the 12 V telemetry divider netlist was not included in the stressed inputs.",
    },
  ],
};

export const demoWholeDeviceRedesignReport: ForgeRedesignReport = {
  candidateId: "demo-hybrid-1",
  candidateTitle: "2.4 m aluminium sensor mast + 12 V telemetry divider (computational prediction, not a tested build)",
  domain: "engineering",
  attempted: true,
  attempts: [
    {
      lever: "wider-section",
      label: "15% wider beam section",
      variable: "beam.width_m",
      from: 0.04,
      to: 0.046,
      breaksBefore: 1,
      breaksAfter: 1,
      fixed: [],
      regressed: [],
      verdict: "rejected",
      note: "Rejected: safety factor at 25% overload reaches 1.44 (still marginal vs nominal); height enters squared and clears more margin.",
    },
    {
      lever: "deeper-section",
      label: "15% deeper beam section",
      variable: "beam.height_m",
      from: 0.06,
      to: 0.069,
      breaksBefore: 1,
      breaksAfter: 0,
      fixed: ["safety factor"],
      regressed: [],
      verdict: "kept",
      note: "Computational prediction from the beam bending lab, not a tested build; circuit subsystem remains untested.",
    },
  ],
  kept: {
    lever: "deeper-section",
    label: "15% deeper beam section",
    variable: "beam.height_m",
    from: 0.06,
    to: 0.069,
    breaksBefore: 1,
    breaksAfter: 0,
    fixed: ["safety factor"],
    regressed: [],
  },
};

export const demoWholeDeviceMarginReport: ForgeMarginReport = {
  candidateId: "demo-hybrid-1",
  candidateTitle: "2.4 m aluminium sensor mast + 12 V telemetry divider (computational prediction, not a tested build)",
  attempted: true,
  margins: [
    {
      axis: "beam-load",
      label: "load on the beam",
      subsystem: "beam",
      variable: "beam.load_N_per_m",
      direction: "up",
      basis: "the distributed load is what the beam is sized for, and the one number most likely to be underestimated.",
      nominalVerdict: "safe",
      nominalValue: 180,
      flipFactor: 1.37,
      flipValue: 246.6,
      flipVerdict: "marginal",
      headroomPct: 37,
      labCalls: 9,
    },
    {
      axis: "column-load",
      label: "axial load on the column",
      subsystem: "column",
      variable: "column.axial_load_kN",
      direction: "up",
      basis: "the stated axial load is what the Euler critical load has to beat.",
      nominalVerdict: "stands",
      nominalValue: 12,
      searchedTo: 3,
      labCalls: 9,
    },
    {
      axis: "heat-delta",
      label: "temperature difference across the wall",
      subsystem: "conduction",
      variable: "conduction.delta_T_K",
      direction: "up",
      basis: "Fourier's law takes the temperature difference directly, so this is a real input rather than a proxy.",
      nominalVerdict: "unknown",
      nominalValue: 35,
      labCalls: 0,
      noLine: "The heat lab reports a heat flow and is told no limit to judge it against, so there is no verdict to flip.",
    },
  ],
  combined: [],
  stoppedBecause: "complete",
};

export const demoWholeDeviceStressMixReport: ForgeStressMixReport = {
  candidateId: "demo-hybrid-1",
  candidateTitle: "2.4 m aluminium sensor mast + 12 V telemetry divider (computational prediction, not a tested build)",
  attempted: true,
  subsystems: [
    {
      subsystem: "beam",
      label: "Structure (beam)",
      nominalVerdict: "safe",
      axes: [
        {
          axis: "beam-load",
          label: "load on the beam",
          variable: "beam.load_N_per_m",
          direction: "up",
          minFactor: 1,
          maxFactor: 1.3,
          worstFactor: 1.3,
          basis: "wind-gust distributed load up to +30% over nominal.",
        },
      ],
      corner: {
        factors: { "beam-load": 1.3 },
        verdict: "safe",
        held: true,
        note: "After the deeper-section repair, 1.3x distributed load stays inside the safe band.",
      },
      sample: {
        seed: 20260902,
        trials: 40,
        held: 38,
        broke: 2,
        share: 0.95,
        wilsonLow: 0.835,
        wilsonHigh: 0.9862,
        label: "share of sampled combinations within these ranges",
      },
      labCalls: 41,
    },
    {
      subsystem: "conduction",
      label: "Thermal (heat conduction)",
      nominalVerdict: "unknown",
      axes: [],
      labCalls: 0,
      noLine: "The heat lab reports a heat flow and is told no limit to judge it against, so there is no verdict to flip.",
    },
  ],
  stoppedBecause: "complete",
};

export const demoWholeDeviceExplorerReport: ForgeExplorerReport = {
  rounds: 1,
  attempted: 2,
  message: "Two-subsystem demo candidate: structure repaired under load; circuit subsystem named as untested.",
  topCandidateId: "demo-hybrid-1",
  candidates: [
    {
      id: "demo-hybrid-1",
      round: 1,
      origin: "proposed",
      title: "2.4 m aluminium sensor mast + 12 V telemetry divider",
      rationale: "Combines a 6061-T6 extruded mast with a 12 V-to-5 V telemetry divider for remote cold-chain relays.",
      domain: "engineering",
      score: 82,
      outcomes: ["beam safety factor 1.56", "circuit nominal 4.86 V"],
    },
  ],
  variation: demoWholeDeviceVariationReport,
  redesign: demoWholeDeviceRedesignReport,
  margin: demoWholeDeviceMarginReport,
  stressMix: demoWholeDeviceStressMixReport,
  secondary: [
    {
      domain: "circuit",
      attempted: 1,
      topCandidateId: "demo-hybrid-circuit-1",
      candidates: [
        {
          id: "demo-hybrid-circuit-1",
          round: 1,
          origin: "proposed",
          title: "12 V-to-5 V telemetry divider",
          rationale: "Resistive sense divider feeding the telemetry ADC.",
          domain: "circuit",
          score: 76,
          outcomes: ["vout 4.86 V", "R1 0.23 W"],
        },
      ],
    },
  ],
  secondarySurvival: [
    {
      domain: "circuit",
      candidateId: "demo-hybrid-circuit-1",
      candidateTitle: "12 V-to-5 V telemetry divider",
      /*
       * Shaped the way the analysis path really records this: a candidate with
       * nothing to vary gets a variation carrying `untested`, not a `skipped`
       * string. `skippedForTime` means the budget ran out, which is a
       * different thing and is not what happened here.
       */
      variation: {
        candidateId: "demo-hybrid-circuit-1",
        candidateTitle: "12 V-to-5 V telemetry divider",
        baseline: {},
        outcomes: [],
        notModelled: [],
        survived: [],
        broke: [],
        untested: [{ subsystem: "circuit", why: "no netlist inputs were supplied to vary" }],
      },
      margin: {
        candidateId: "demo-hybrid-circuit-1",
        candidateTitle: "12 V-to-5 V telemetry divider",
        attempted: false,
        margins: [],
        combined: [],
        stoppedBecause: "no-axes",
        noAxes: { domain: "circuit", why: "No netlist was recorded for this candidate." },
      },
      stressMix: {
        candidateId: "demo-hybrid-circuit-1",
        candidateTitle: "12 V-to-5 V telemetry divider",
        attempted: false,
        subsystems: [],
        stoppedBecause: "no-axes",
        noAxes: { domain: "circuit", why: "No netlist was recorded for this candidate." },
      },
    },
  ],
};

export const demoCircuitVariationReport: ForgeVariationReport = {
  candidateId: "demo-circuit-1",
  candidateTitle: "12 V LED-driver & 5 V sense divider (computational prediction, not a tested build)",
  domain: "circuit",
  baseline: {
    vout: 4.865,
    r1PowerW: 0.231,
    r2PowerW: 0.158,
    verdict: "passes",
  },
  outcomes: [
    {
      condition: {
        key: "supply-110",
        label: "supply 10% high",
        kind: "supply",
        basis: "tests whether output voltage stays in the 4.50–5.50 V target band and both 0.25 W resistors stay within rating at 13.2 V.",
      },
      measured: {
        vout: 5.351,
        r1PowerW: 0.28,
        r2PowerW: 0.191,
        verdict: "fails",
      },
      deltas: [
        {
          key: "vout",
          label: "output voltage",
          baseline: 4.865,
          varied: 5.351,
          changePct: 10,
          broke: false,
          standard: "proposal target band is 5.0 V ± 10% (4.50 V to 5.50 V)",
        },
        {
          key: "r1PowerW",
          label: "R1 power dissipation",
          baseline: 0.231,
          varied: 0.28,
          changePct: 21.2,
          broke: true,
          standard: "R1 dissipation must stay at or below its 0.25 W power rating",
        },
        {
          key: "r2PowerW",
          label: "R2 power dissipation",
          baseline: 0.158,
          varied: 0.191,
          changePct: 20.9,
          broke: false,
          standard: "R2 dissipation must stay at or below its 0.25 W power rating",
        },
      ],
      verdict: "breaks",
      note: "Computational prediction from the MNA solver, not a tested build.",
    },
  ],
  notModelled: [
    {
      key: "thermal-rise",
      label: "Resistor self-heating and ambient temperature derating",
      why: "The DC MNA solver has no thermal model; power ratings are checked against static dissipation only.",
    },
  ],
  survived: ["output voltage", "R2 power dissipation"],
  broke: [
    {
      label: "R1 power dissipation",
      underConditions: ["supply 10% high"],
    },
  ],
};

export const demoCircuitRedesignReport: ForgeRedesignReport = {
  candidateId: "demo-circuit-1",
  candidateTitle: "12 V LED-driver & 5 V sense divider (computational prediction, not a tested build)",
  domain: "circuit",
  attempted: true,
  attempts: [
    {
      lever: "e24-resistor-step",
      label: "Step R1 to lower E24 value (220 Ω → 160 Ω)",
      variable: "circuit.resistors.R1.ohms",
      from: 220,
      to: 160,
      breaksBefore: 1,
      breaksAfter: 2,
      fixed: [],
      regressed: ["R2 power dissipation", "output voltage"],
      verdict: "rejected",
      note: "Rejected: computational prediction shows stepping R1 to 160 Ω overloads R2 past its 0.25 W rating (0.272 W) and pushes output voltage out of band.",
    },
    {
      lever: "power-rating-step",
      label: "Step R1 power rating (0.25 W → 0.5 W)",
      variable: "circuit.resistors.R1.powerRatingW",
      from: 0.25,
      to: 0.5,
      breaksBefore: 1,
      breaksAfter: 0,
      fixed: ["R1 power dissipation"],
      regressed: [],
      verdict: "kept",
      note: "Kept as a computational prediction, not a tested build: 0.5 W rating absorbs 0.280 W under supply 10% high while output voltage holds at 5.351 V.",
    },
  ],
  kept: {
    lever: "power-rating-step",
    label: "Step R1 power rating (0.25 W → 0.5 W)",
    variable: "circuit.resistors.R1.powerRatingW",
    from: 0.25,
    to: 0.5,
    breaksBefore: 1,
    breaksAfter: 0,
    fixed: ["R1 power dissipation"],
    regressed: [],
  },
};

export const demoCircuitRedesignPath: ForgeRedesignPath = {
  candidateId: "demo-circuit-1",
  candidateTitle: "12 V LED-driver & 5 V sense divider (computational prediction, not a tested build)",
  attempted: true,
  steps: [
    {
      order: 1,
      lever: "power-rating-step",
      label: "Step R1 power rating (0.25 W → 0.5 W)",
      variable: "circuit.resistors.R1.powerRatingW",
      from: 0.25,
      to: 0.5,
      breaksBefore: 1,
      breaksAfter: 0,
      fixed: ["R1 power dissipation"],
    },
  ],
  breaksAtStart: 1,
  breaksAtEnd: 0,
  saved: true,
  stillBreaking: [],
  stoppedBecause: "survived-all",
};

export const demoCircuitMarginReport: ForgeMarginReport = {
  candidateId: "demo-circuit-1",
  candidateTitle: "12 V LED-driver & 5 V sense divider (computational prediction, not a tested build)",
  attempted: true,
  margins: [
    {
      axis: "supply",
      label: "supply voltage",
      subsystem: "circuit",
      variable: "netlist (every source)",
      direction: "up",
      basis: "a mains-derived or battery rail is not held at its nominal value.",
      nominalVerdict: "within requirement",
      flipFactor: 1.13,
      flipVerdict: "out of window",
      headroomPct: 13,
      labCalls: 8,
    },
    {
      axis: "resistor-tolerance",
      label: "resistor values",
      subsystem: "circuit",
      variable: "netlist (every resistor)",
      direction: "up",
      basis: "ordinary carbon-film and thick-film parts sit anywhere inside their tolerance band.",
      nominalVerdict: "within requirement",
      searchedTo: 3,
      labCalls: 9,
    },
  ],
  combined: [],
  stoppedBecause: "complete",
};

export const demoCircuitStressMixReport: ForgeStressMixReport = {
  candidateId: "demo-circuit-1",
  candidateTitle: "12 V LED-driver & 5 V sense divider (computational prediction, not a tested build)",
  attempted: true,
  subsystems: [
    {
      subsystem: "circuit",
      label: "Circuit",
      nominalVerdict: "within requirement",
      axes: [
        {
          axis: "supply",
          label: "supply voltage",
          variable: "netlist (every source)",
          direction: "up",
          minFactor: 0.95,
          maxFactor: 1.1,
          worstFactor: 1.1,
          basis: "nominal 12 V rail variation within ±5% to +10%.",
        },
        {
          axis: "resistor-tolerance",
          label: "resistor values",
          variable: "netlist (every resistor)",
          direction: "up",
          minFactor: 0.95,
          maxFactor: 1.05,
          worstFactor: 1.05,
          basis: "5% resistor tolerance band across divider elements.",
        },
      ],
      corner: {
        factors: { supply: 1.1, "resistor-tolerance": 1.05 },
        verdict: "within requirement",
        held: true,
        note: "With R1 rated at 0.5 W, simultaneous +10% supply and +5% resistor tolerance hold inside 4.50–5.50 V.",
      },
      sample: {
        seed: 20260903,
        trials: 50,
        held: 46,
        broke: 4,
        share: 0.92,
        wilsonLow: 0.8116,
        wilsonHigh: 0.9685,
        label: "share of sampled combinations within these ranges",
      },
      labCalls: 51,
    },
  ],
  stoppedBecause: "complete",
};

export const demoCircuitExplorerReport: ForgeExplorerReport = {
  rounds: 1,
  attempted: 1,
  message:
    "Demo circuit sample (computational predictions, not tested builds) showing resistor power-rating failure under supply 10% high, an E24 rejection, and a kept 0.5 W power-rating step.",
  topCandidateId: "demo-circuit-1",
  candidates: [
    {
      id: "demo-circuit-1",
      round: 1,
      origin: "proposed",
      title: "12 V LED-driver & 5 V sense divider",
      rationale:
        "Series-shunt divider (R1 220 Ω, R2 150 Ω, 0.25 W default) targeting 5.0 V ± 10%. Figures are computational predictions from the MNA solver, not tested builds.",
      domain: "circuit",
      score: 76,
      outcomes: ["Vout 4.865 V (nominal)", "R1 0.231 W / 0.25 W", "R2 0.158 W / 0.25 W"],
    },
  ],
  variation: demoCircuitVariationReport,
  redesign: demoCircuitRedesignReport,
  redesignPath: demoCircuitRedesignPath,
  margin: demoCircuitMarginReport,
  stressMix: demoCircuitStressMixReport,
};

export const createDemoProject = async (): Promise<DemoProject> => {
  const api = window.forge;
  if (!api?.createProject || !api.saveDraft) {
    throw new Error("Project tools are unavailable.");
  }

  const created = await api.createProject("Solar cold-chain monitor demo");

  try {
    await api.saveDraft(created.id, demoDraft);
    if (api.saveParsedIdea) {
      await api.saveParsedIdea(created.id, parseIdea(demoDraft));
    }

    if (api.listProjects) {
      const projects = await api.listProjects();
      const refreshed = projects.find((project) => project.id === created.id);
      if (refreshed) {
        return refreshed;
      }
    }

    return {
      ...created,
      draftUpdatedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    await api.deleteProject?.(created.id).catch(() => undefined);
    throw error;
  }
};
