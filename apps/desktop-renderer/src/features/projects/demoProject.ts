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
