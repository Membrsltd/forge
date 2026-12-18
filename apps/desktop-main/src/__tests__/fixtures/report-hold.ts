/**
 * A stored analysis report, trimmed to the parts a Simulator Lab run is seeded
 * from: the verdict, the numerical model and its diagnosis, the prior art, and
 * the build route with the money cap it was judged against.
 *
 * Shaped as the pipeline stores it, and typed as ReportPayload rather than
 * cast, so a change to the report's own shape breaks this fixture instead of
 * passing silently. Trimmed from apps/desktop-renderer/test/fixtures/result.ts
 * — the same solar vaccine cooler, a Hold verdict with one blocking target —
 * rather than imported, so a main-process test does not reach across the app
 * boundary.
 *
 * One figure is deliberately NOT copied from that fixture. It records the
 * shortfall as 11, the difference between a 72-hour target and a 61-hour best
 * case; quant-sim.ts reports shortBy as a multiple ("how many times short; 1
 * means exactly on target"), so the figure for those numbers is 72 / 61 = 1.18.
 * The renderer fixture is stale against that contract and the correct multiple
 * is used here.
 */
import type { ReportPayload } from "../../db.js";

export const holdReportFixture: ReportPayload = {
  reportVersion: 1,
  generatedAt: "2026-12-18T10:00:00.000Z",
  summary: "Solar-assisted vaccine cooler for last-mile clinics",
  decision: {
    verdict: "Hold",
    confidence: 54,
    rationale: "The hold time is reachable, but not at the stated box size.",
    nextSteps: ["Re-run with a larger vacuum panel area"],
  },
  scorecard: {
    overall: 56,
    technicalPlausibility: 62,
    noveltyRisk: 48,
    complexity: 58,
    costRealism: 44,
    assumptionImpact: 51,
  },
  numericalTests: {
    title: "Vaccine cooler hold time",
    trials: 20000,
    allPassRate: 7,
    requirements: [
      {
        label: "Hold time at 2-8 C",
        op: ">=",
        target: 72,
        unit: "h",
        targetStated: true,
        source: "must hold 2-8 C for 72 hours without mains power",
        passRate: 7,
        p5: 54,
        median: 61,
        p95: 68,
      },
      {
        label: "Unit cost",
        op: "<=",
        target: 150,
        unit: "USD",
        targetStated: true,
        source: "under $150 a unit at 1,000 units",
        passRate: 21,
        p5: 142,
        median: 160,
        p95: 184,
      },
    ],
    inputs: [
      { name: "panel_area", label: "Vacuum panel area", unit: "m2", low: 0.3, likely: 0.42, high: 0.55 },
      { name: "ambient", label: "Ambient temperature", unit: "C", low: 28, likely: 34, high: 41 },
    ],
    outputs: [{ name: "hold_h", label: "Hold time", unit: "h", formula: "m * c * dT / q" }],
    diagnosis: {
      kind: "over_constrained",
      allPassBase: 7,
      allPassCeiling: 19,
      // shortBy is a multiple: target / bestCase for a ">=" target, and
      // bestCase / target for a "<=" one. 1 is exactly on target.
      blocking: [
        { label: "Hold time at 2-8 C", target: 72, op: ">=", bestCase: 61, shortBy: 1.18 },
        { label: "Unit cost", target: 150, op: "<=", bestCase: 160, shortBy: 1.07 },
      ],
      verdict: "The design holds for 61 hours; 72 needs more panel area, which breaks the cost target.",
    },
  },
  novelty: {
    noveltyScore: 44,
    ftoStatus: "caution",
    differentiators: ["Solar top-up during the day"],
    conflictsFound: [
      {
        title: "Solar direct-drive vaccine refrigerator",
        overlapLevel: "medium",
        note: "Powered, much larger.",
      },
      {
        title: "Passive vaccine carrier with phase-change liner",
        overlapLevel: "high",
        note: "Same thermal approach, no solar.",
      },
    ],
    rationale: "The passive carrier covers the thermal approach closely.",
  },
  labResults: {
    compounds: [],
    ran: {
      bioactivity: false,
      trials: false,
      targets: false,
      cheminfo: false,
      docking: false,
      circuit: false,
      physics: true,
      fda: false,
      protein: false,
      papers: true,
      market: false,
      unitEconomics: false,
      secEdgar: false,
      github: false,
      worldBank: false,
      math: true,
      engineering: true,
      europePmc: false,
      explorer: true,
      materials: true,
    },
    explorer: {
      rounds: 3,
      attempted: 24,
      message: "Explored 24 candidates over 3 rounds; the vacuum panel box ranked first.",
      topCandidateId: "c-vacuum-panel",
      candidates: [],
      buildRoute: {
        candidateId: "c-vacuum-panel",
        candidateTitle: "Vacuum panel box with solar top-up",
        prediction: true,
        steps: [],
        measured: [{ key: "hold_h", label: "Hold time", value: "61 h" }],
        unmeasured: ["Panel ageing over two years"],
        verdict: "blocked",
        blockingConstraint: "money: Step 3 estimated cost ($2,600) exceeds stated budget ($2,000)",
        constraints: {
          money: { status: "stated", maxAmount: 2000, currency: "USD", maxUsd: 2000, sources: ["Budget: $2,000 total"] },
          time: { status: "unstated" },
          equipment: { status: "unstated" },
          skills: { status: "unstated" },
          jurisdiction: { status: "unstated" },
          other: [],
          stated: ["money"],
          unstated: ["time", "equipment", "skills", "jurisdiction"],
        },
        totalEstimatedCostUsd: 3500,
      },
    },
  },
  assumptions: ["Clinics have four hours of direct sun a day"],
  risks: ["Panel ageing is unmeasured"],
  evidence: {
    count: 1,
    highlights: [
      {
        id: "s1",
        title: "WHO PQS performance specification E004",
        snippet: "Cold box and vaccine carrier requirements.",
        url: "https://example.org/pqs",
        score: 0.82,
      },
    ],
  },
  prototypePlan: ["Build one box at the stated panel area and measure the hold time"],
};
