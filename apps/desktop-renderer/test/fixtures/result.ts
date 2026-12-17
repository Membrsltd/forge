// A realistic saved result for the result page, shaped like what the analysis
// pipeline stores: a Hold verdict, a critical review with standing
// objections, 20,000 numerical trials with one assumed target, and an
// explorer run with refinements, a crossover and a stress test. The explorer's
// stress-test and repair records are the app's own recorded demo shapes.
import {
  demoRedesignPath,
  demoRedesignReport,
  demoVariationReport,
} from "../../src/features/projects/demoProject";
import type { ResultReport } from "../../src/features/projects/ProjectResult";

export const longText = {
  overall:
    "The cooler holds 2–8 °C for about 50 hours in the modelled heat, short of the 72 hours the idea asks for. The insulation and the phase-change pack are both standard parts, so the gap is a sizing problem rather than an unknown.",
  technicalPlausibility:
    "Phase-change cold packs, vacuum-insulated panels and small solar chargers are all sold today and have been combined in field vaccine carriers before.",
  noveltyRisk:
    "Solar-assisted vaccine carriers exist; the difference here is the per-puck telemetry and the price point aimed at rural pharmacies.",
  complexity:
    "Three subsystems have to work together: the thermal mass, the charging circuit and the logger, and each has its own failure mode in the field.",
  costRealism:
    "The bill of materials comes to about £210 at 1,000 units against a £150 target, mostly because of the vacuum panels.",
  assumptionImpact:
    "If the ambient temperature runs 5 °C hotter than assumed, the hold time falls by roughly a fifth, which would take it well below the target.",
  technical:
    "Every part of this design exists and has shipped in related products. The open question is whether a box small enough to carry holds enough phase-change material to reach 72 hours, and the numerical tests say it does not at the current size.",
  novelty:
    "Several WHO-prequalified passive carriers reach 2–8 °C for 48 hours or more without power. The combination of a solar top-up with a per-vial temperature log is less common, but at least one pilot has tried it.",
  conclusion:
    "The idea is buildable with known parts, but the hold-time target is not met at the stated size and cost. Settle the size or the target before any prototype money is spent.",
  ruling:
    "Upheld. The model's best case reaches 61 hours, so 72 hours needs either a larger box or a lower ambient assumption.",
  risk: "Vacuum panels lose most of their insulation if punctured, and a field carrier will be dropped.",
  candidateRationale:
    "A thicker phase-change shell trades 1.2 kg of weight for roughly 14 more hours of hold time, which closes most of the gap on its own.",
};

const payload = {
  generatedAt: "2026-12-10T14:32:00.000Z",
  summary: "A solar-assisted vaccine cooler that holds 2–8 °C for 72 hours.",
  analysisMode: "ai" as const,
  decision: {
    verdict: "Hold",
    confidence: 0.62,
    rationale: longText.overall,
    note: "Two of the five objections in the critical review still stand.",
    nextSteps: [
      "Re-run the thermal model with a 30% larger phase-change pack",
      "Get a quote for vacuum panels at 1,000 units",
      "Log a week of real ambient temperatures at one clinic",
    ],
  },
  scorecard: {
    overall: 61,
    technicalPlausibility: 72,
    noveltyRisk: 58,
    complexity: 49,
    costRealism: 44,
    assumptionImpact: 63,
    rationale: {
      overall: longText.overall,
      technicalPlausibility: longText.technicalPlausibility,
      noveltyRisk: longText.noveltyRisk,
      complexity: longText.complexity,
      costRealism: longText.costRealism,
      assumptionImpact: longText.assumptionImpact,
    },
  },
  computedScore: {
    buildability: {
      value: 48,
      components: [
        { label: "Targets met in the trials", points: 14, outOf: 40, basis: "34% of 20,000 trials met every target" },
        { label: "Parts available today", points: 34, outOf: 40, basis: "Every listed part has a supplier" },
        { label: "Best case reaches every target", points: 0, outOf: 20, basis: "Best case falls short on hold time", policy: true },
      ],
    },
    originality: {
      value: null,
      components: [],
      unmeasured: "No patent or product database was searched, so originality was not measured.",
    },
    confidence: {
      value: 55,
      components: [{ label: "Checks that produced a number", points: 55, outOf: 100, basis: "11 of 20 applicable checks" }],
    },
  },
  technical: {
    feasibilityScore: 70,
    trlLevel: 4,
    keySubproblems: [
      "Sizing the phase-change pack for 72 hours at 43 °C",
      "Keeping the logger powered when the panel is shaded",
      "Sealing the lid without a thermal bridge",
    ],
    engineeringRisks: ["Condensation inside the logger"],
    rationale: longText.technical,
  },
  novelty: {
    noveltyScore: 58,
    ftoStatus: "caution" as const,
    differentiators: ["Per-vial temperature log", "Solar top-up of the cold pack", "Priced for rural pharmacies"],
    conflictsFound: [
      { title: "Passive vaccine carrier with phase-change liner", overlapLevel: "high" as const, note: "Same thermal approach, no solar." },
      { title: "Solar direct-drive vaccine refrigerator", overlapLevel: "medium" as const, note: "Powered, much larger." },
    ],
    rationale: longText.novelty,
  },
  assumptions: [
    "Ambient temperature peaks at 43 °C",
    "The box is opened at most six times a day",
    "Vacuum panels keep their rated conductivity for two years",
  ],
  risks: [
    longText.risk,
    "Phase-change material that freezes below 0 °C would damage freeze-sensitive vaccines.",
    "Pharmacies may not pay a subscription for the logger.",
  ],
  evidence: {
    count: 6,
    highlights: [
      { id: "s1", title: "WHO PQS performance specification E004", snippet: "Cold box and vaccine carrier requirements.", url: "https://example.org/pqs", score: 0.82 },
      { id: "s2", title: "Phase-change materials for vaccine cold chain", snippet: "A review of PCM options at 2–8 °C.", url: "https://example.org/pcm", score: 0.77 },
    ],
  },
  prototypePlan: ["Build a thermal mock-up", "Instrument it with three loggers"],
  numericalTests: {
    title: "Hold time and cost",
    trials: 20000,
    allPassRate: 34.2,
    requirements: [
      { label: "Hold time at 2–8 °C", op: ">=", target: 72, unit: "h", passRate: 38.5, p5: 41, median: 50, p95: 61, targetStated: true, mainDriver: { label: "Phase-change mass" } },
      { label: "Bill of materials", op: "<=", target: 150, unit: "£", passRate: 12.1, p5: 168, median: 210, p95: 246, targetStated: true },
      { label: "Weight when full", op: "<=", target: 8, unit: "kg", passRate: 91.4, p5: 5.9, median: 6.8, p95: 8.3, targetStated: false, source: "light enough to carry on a motorbike" },
    ],
    inputs: [
      { name: "pcm_mass", label: "Phase-change mass", unit: "kg", low: 2.5, likely: 3.2, high: 4, basis: "Typical 10-litre carriers" },
      { name: "u_value", label: "Panel conductivity", unit: "W/m²K", low: 0.004, likely: 0.006, high: 0.009, basis: "Supplier data sheets" },
    ],
    outputs: [
      { name: "hold_h", label: "Hold time", unit: "h", formula: "pcm_mass * latent_heat / (u_value * area * delta_t) / 3600" },
    ],
    diagnosis: {
      kind: "over_constrained" as const,
      allPassBase: 34.2,
      allPassCeiling: 71.8,
      blocking: [{ label: "Hold time at 2–8 °C", target: 72, op: ">=", bestCase: 61, shortBy: 11 }],
      retarget: [{ label: "Hold time at 2–8 °C", from: 72, op: ">=", to: 60 }],
      verdict: "The design works at a 60-hour hold time; 72 hours needs a bigger box.",
    },
    levers: [
      { label: "Phase-change mass", unit: "kg", likely: 3.2, movedTo: 4, allPassBefore: 34.2, allPassAfter: 52.6, gain: 18.4 },
    ],
  },
  labResults: {
    domain: "engineering",
    ran: { engineering: true, physics: true, explorer: true, papers: true },
    compounds: [],
    engineeringChecks: [
      { title: "Heat leak through the walls", kind: "conduction", verdict: "marginal", outputs: { heat_leak_w: 3.1 }, formula: "q = U * A * dT" },
    ],
    explorer: {
      rounds: 2,
      attempted: 4,
      message: "Explored four ways to reach the hold time.",
      topCandidateId: "c-thick",
      candidates: [
        {
          id: "c-thick", round: 2, origin: "refined", parentId: "c-base", title: "Thicker phase-change shell",
          rationale: longText.candidateRationale, domain: "engineering", score: 71,
          outcomes: ["hold 63 h", "weight 7.9 kg"],
          tested: { measured: [{ label: "hold time" }, { label: "weight" }], missing: ["drop test", "cost at volume"], notApplicable: [], completeness: 0.5, depth: "partial" },
        },
        {
          id: "c-mix", round: 2, origin: "crossover", parentIds: ["c-base", "c-vip"], inherited: ["the shell", "the panels"],
          title: "Shell plus vacuum panels", rationale: "Combines the two best ideas so far.", domain: "engineering", score: 66,
          outcomes: ["hold 58 h"], novel: true,
          tested: { measured: [{ label: "hold time" }], missing: ["weight", "drop test", "cost at volume"], notApplicable: ["field trial"], completeness: 0.25, depth: "thin" },
        },
        {
          id: "c-base", round: 1, origin: "proposed", title: "Standard 10-litre carrier with solar lid",
          rationale: "The baseline the idea describes.", domain: "engineering", score: 52, outcomes: ["hold 50 h"],
        },
        {
          id: "c-vip", round: 1, origin: "proposed", title: "Vacuum-insulated panels throughout",
          rationale: "Cuts the heat leak by about half at a higher cost.", domain: "engineering", score: 49,
          outcomes: ["hold 55 h", "cost £246"], failures: ["Cost model timed out once"],
        },
      ],
      variation: demoVariationReport,
      redesign: demoRedesignReport,
      redesignPath: demoRedesignPath,
    },
    papers: [
      { source: "crossref", title: "Passive cooling for vaccine transport", authors: ["A. Okafor", "L. Brandt"], year: 2023, venue: "Vaccine", citationCount: 41, url: "https://example.org/paper1" },
    ],
    skipped: ["Market sizing: the idea names no price."],
  },
  criticalReview: {
    reviewers: ["A thermal engineer", "A cold-chain logistician"],
    objections: [
      { claim: "72 hours is not reached at this size", severity: "serious" as const, ruling: longText.ruling, stands: true },
      { claim: "Freezing risk for freeze-sensitive vaccines", severity: "fatal" as const, ruling: "Upheld until the PCM melt point is confirmed above 2 °C.", stands: true },
      { claim: "Solar input is too small to matter", severity: "minor" as const, ruling: "Answered: it tops up the logger, not the cold pack.", stands: false },
    ],
    adjustments: { overall: -4 },
    conclusion: longText.conclusion,
    decisiveTests: [
      "Run a 72-hour hold test at 43 °C with the larger pack",
      "Confirm the PCM melt point with the supplier's data sheet",
    ],
  },
};

export const project = {
  id: "p-cooler",
  name: "Solar vaccine cooler",
  createdAt: "2026-12-10T14:00:00.000Z",
  updatedAt: "2026-12-10T14:32:00.000Z",
  draftUpdatedAt: null,
  lastRunAt: "2026-12-10T14:32:00.000Z",
};

export const report: ResultReport = {
  id: "r-1",
  projectId: project.id,
  jobId: "job-1",
  createdAt: payload.generatedAt,
  payload,
};

export const explorer = payload.labResults.explorer as ForgeExplorerReport;
