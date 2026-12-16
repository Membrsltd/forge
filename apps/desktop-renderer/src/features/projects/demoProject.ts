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
  variation: demoVariationReport,
  redesign: demoRedesignReport,
  redesignPath: demoRedesignPath,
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
  subsystems: ["beam"],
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
    },
  ],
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
