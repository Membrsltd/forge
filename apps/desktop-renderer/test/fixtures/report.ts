// A realistic saved full report, shaped like what the analysis pipeline stores
// for the report viewer: the same solar vaccine cooler as fixtures/result.ts,
// with a Hold verdict, a scenario run, an executive brief and a build roadmap.
import type { ReportViewerReport } from "../../src/features/report/ReportViewer";

/** Text that belongs in the report but not on its first screen. */
export const reportLongText = {
  summary:
    "A solar-assisted vaccine cooler that holds 2–8 °C for clinics without reliable power, with a per-vial temperature log sold as a subscription.",
  rationaleTail:
    "Every part exists today, but the hold time falls short of 72 hours at the stated size, and the price is about £60 over target.",
  verdictSummary:
    "Hold until a 72-hour thermal test passes at 43 °C; the market case is sound if the bill of materials reaches £150.",
  worstCase:
    "Panels lose insulation after drops in the field and hold time falls below 40 hours, which no clinic would accept.",
  risk: "Vacuum panels lose most of their insulation if punctured, and a field carrier will be dropped.",
  assumption: "Ambient temperature peaks at 43 °C in the target regions.",
  prototypeStep: "Instrument the mock-up with three loggers and run it in a 43 °C chamber for 72 hours.",
  cad: "A 10-litre box with a 40 mm vacuum-panel wall and a removable phase-change cassette.",
  gateNote: "The bill of materials is £210 at 1,000 units against a £150 target.",
};

export const report: ReportViewerReport = {
  id: "r-1",
  projectId: "p-cooler",
  jobId: "job-1",
  createdAt: "2026-12-10T14:32:00.000Z",
  payload: {
    reportVersion: 1,
    generatedAt: "2026-12-10T14:32:00.000Z",
    summary: reportLongText.summary,
    scorecard: {
      overall: 61,
      technicalPlausibility: 72,
      noveltyRisk: 58,
      complexity: 49,
      costRealism: 44,
      assumptionImpact: 63,
      // The pipeline always writes the overall reason; the result page and the
      // report both lead with it.
      rationale: {
        overall: `The cooler holds 2–8 °C for about 50 hours, short of the 72 hours asked for. ${reportLongText.rationaleTail}`,
      },
    },
    assumptions: [reportLongText.assumption, "The box is opened at most six times a day."],
    risks: [
      reportLongText.risk,
      "Phase-change material that freezes below 0 °C would damage freeze-sensitive vaccines.",
      "Pharmacies may not pay a subscription for the logger.",
    ],
    evidence: {
      count: 6,
      highlights: [
        { id: "s1", title: "WHO PQS performance specification E004", snippet: "Cold box requirements.", url: "https://example.org/pqs", score: 0.82 },
        { id: "s2", title: "Phase-change materials for vaccine cold chain", snippet: "A review of PCM options.", url: "https://example.org/pcm", score: 0.77 },
      ],
    },
    decision: {
      verdict: "Hold",
      confidence: 62,
      rationale: `The cooler holds 2–8 °C for about 50 hours, short of the 72 hours asked for. ${reportLongText.rationaleTail}`,
      nextSteps: [
        "Run a 72-hour hold test at 43 °C with the larger pack",
        "Get a quote for vacuum panels at 1,000 units",
        "Log a week of real ambient temperatures at one clinic",
      ],
    },
    prototypePlan: ["Build a thermal mock-up from off-the-shelf panels", reportLongText.prototypeStep],
    cad: {
      summary: reportLongText.cad,
      outputs: ["cooler.scad"],
      primitive: "box",
      dimensions: { width: 320, height: 280, depth: 260, unit: "mm" },
      engineLabel: "OpenSCAD",
    },
    simulation: {
      summary: "Thermal hold time across ambient and door-opening scenarios.",
      findings: ["Hold time drops 20% at 48 °C ambient."],
      confidence: 58,
      engineLabel: "Monte-Carlo thermal model",
    },
    executiveBrief: {
      verdictSummary: reportLongText.verdictSummary,
      fundingAsk: { currency: "GBP", low: 40000, high: 65000 },
      slideDeck: [{ title: "The gap", bullets: ["50 h today", "72 h needed"] }],
    },
    competitiveIntel: {
      players: ["Passive PCM vaccine carriers", "Solar direct-drive refrigerators"],
      differentiators: ["Per-vial temperature log"],
      priceBands: ["£90–£180 per carrier"],
    },
    hiringPlan: [{ phase: "Prototype", roles: ["Thermal engineer"], headcount: 1 }],
    budgetBurn: [{ phase: "Prototype", monthlyBurn: 9000, notes: "Chamber time and parts" }],
    scenarioAnalysis: {
      bestCase: "Hold time reaches 72 hours with a 30% larger pack.",
      expectedCase: "Hold time of about 60 hours; ship with a 60-hour rating.",
      worstCase: reportLongText.worstCase,
      sensitivities: ["Phase-change mass", "Panel conductivity"],
    },
    constraintGates: [
      { gate: "Hold time", status: "risk", note: "Best case 61 h against 72 h." },
      { gate: "Unit cost", status: "review", note: reportLongText.gateNote },
    ],
    evidenceCredibility: { score: 64, tier: "medium", rationale: "Two primary standards, four secondary sources." },
  },
};

/**
 * No recorded decision, so every screen has to work the verdict out from the
 * score. 38 is a No-go by the shared rule.
 */
export const nogoReport: ReportViewerReport = {
  ...report,
  id: "r-2",
  jobId: "job-2",
  payload: {
    ...report.payload,
    decision: undefined,
    scorecard: { ...report.payload.scorecard, overall: 38 },
    risks: [],
    prototypePlan: ["Measure boil time with a stopwatch and a thermocouple"],
  },
};

/** 77 with no recorded decision: Hold by the shared rule (Go needs 78). */
export const edgeReport: ReportViewerReport = {
  ...nogoReport,
  id: "r-3",
  jobId: "job-3",
  payload: { ...nogoReport.payload, scorecard: { ...nogoReport.payload.scorecard, overall: 77 } },
};
