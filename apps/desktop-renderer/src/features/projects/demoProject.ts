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
    ltvToCac: 5,
    paybackMonths: 10,
    verdict: "healthy",
  },
  outcomes: [
    {
      condition: {
        key: "cac-200",
        label: "acquisition cost doubled",
        kind: "supply",
        basis: "the case that finds where the lab's own verdict turns over.",
      },
      measured: {
        ltv: 1800,
        ltvToCac: 2.5,
        paybackMonths: 20,
        verdict: "risky",
      },
      deltas: [
        {
          key: "ltvToCac",
          label: "lifetime value over acquisition cost",
          baseline: 5,
          varied: 2.5,
          changePct: -50,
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
          baseline: 10,
          varied: 20,
          changePct: 100,
          broke: true,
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
      underConditions: ["acquisition cost doubled"],
    },
    {
      label: "payback period",
      underConditions: ["acquisition cost doubled"],
    },
  ],
};

export const demoRedesignReport: ForgeRedesignReport = {
  candidateId: "demo-biz-1",
  candidateTitle: "Clinic subscription tier — £45/mo cold-chain monitoring",
  domain: "business",
  originalBreaks: [
    {
      label: "lifetime value over acquisition cost",
      underConditions: ["acquisition cost doubled"],
    },
    {
      label: "payback period",
      underConditions: ["acquisition cost doubled"],
    },
  ],
  verdict: "repaired",
  bestAttemptKey: "raise-monthly-price",
  attempts: [
    {
      change: {
        key: "raise-monthly-price",
        label: "Raise monthly subscription price (ARPU)",
        parameter: "arpuPerMonth",
        from: 45,
        to: 55,
        unit: "GBP/mo",
        basis:
          "The inventor sets subscription pricing directly; a £10/mo step stays below competing cold-chain telemetry subscriptions (£60–£90/mo).",
      },
      verdict: "repaired",
      fixed: [
        "lifetime value over acquisition cost (under acquisition cost doubled)",
        "payback period (under acquisition cost doubled)",
      ],
      remaining: [],
      newlyBroken: [],
      costNote:
        "No direct unit-cost increase; at £55/mo and doubled CAC (£720), LTV rises to £2,200 (LTV/CAC 3.06x, payback 16.4 months). Higher pricing may reduce conversion or lift churn, which the unit-economics formula does not model.",
    },
    {
      change: {
        key: "improve-gross-margin",
        label: "Raise gross margin via annual telemetry bundle",
        parameter: "grossMarginPct",
        from: 80,
        to: 85,
        unit: "%",
        basis:
          "Moving clinics to annual SIM and cloud telemetry billing trims payment and hosting overhead by roughly 5 margin points.",
      },
      verdict: "unrepaired",
      fixed: [],
      remaining: [
        "lifetime value over acquisition cost (under acquisition cost doubled)",
        "payback period (under acquisition cost doubled)",
      ],
      newlyBroken: [],
      costNote:
        "Requires renegotiating cellular and cloud rates; LTV reaches £1,912.50, leaving LTV/CAC at 2.66x and payback at 18.8 months when CAC doubles (still risky by the lab's 3x / 18-month standard).",
    },
  ],
  notModelled: [
    {
      key: "churn-reduction",
      label: "Reducing monthly churn via onboarding or retention",
      why: "Monthly churn is a fixed input to the unit-economics calculator; this tool cannot model how product changes, clinic onboarding, or price increases alter retention.",
    },
    {
      key: "price-elasticity",
      label: "Conversion impact of higher pricing",
      why: "The unit-economics lab holds CAC and churn constant when ARPU changes; buyer price sensitivity is not modelled.",
    },
  ],
};

export const demoExplorerReport: ForgeExplorerReport = {
  rounds: 1,
  attempted: 1,
  message: "Demo business model sample showing survival and repair attempts when acquisition cost doubles.",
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
      outcomes: ["LTV £1,800", "CAC £360", "LTV/CAC 5.0x", "payback 10 months"],
    },
  ],
  variation: demoVariationReport,
  redesign: demoRedesignReport,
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
