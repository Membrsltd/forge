import Database from "better-sqlite3";
import path from "node:path";
import crypto from "node:crypto";
import fs from "node:fs";
import { app } from "electron";
import { protectLocalSecret, revealLocalSecret, scrubSecrets } from "./env.js";
import { DATABASE_FILE, adoptLegacyDatabase } from "./userdata-migration.js";
import { buildAttemptSignature } from "./labs/util.js";
import type {
  SimLabAttempt,
  SimLabBudgetsUsed,
  SimLabCaps,
  SimLabCheckpoint,
  SimLabJob,
  SimLabJobSource,
  SimLabJobStatus,
  SimLabMetrics,
  SimLabPreset,
  SimLabStopReason,
  SimLabTarget,
} from "./simlab/types.js";

export type DraftInput = {
  title: string;
  summary: string;
  description: string;
  constraints: string;
  assumptions: string;
  targetUsers: string;
  environment: string;
};

export type DraftRecord = DraftInput & {
  id: string;
  projectId: string;
  updatedAt: string;
};

export type ParsedIdeaInput = {
  title: string;
  summary: string;
  constraints: string[];
  assumptions: string[];
  targetUsers: string[];
  environment: string[];
  risks: string[];
};

export type ParsedIdeaRecord = ParsedIdeaInput & {
  projectId: string;
  updatedAt: string;
};

export type ProjectRecord = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

export type ProjectSummary = ProjectRecord & {
  draftUpdatedAt: string | null;
  lastRunAt: string | null;
};

export type RunRecord = {
  id: string;
  projectId: string;
  startedAt: string;
  endedAt: string | null;
  status: string;
};

export type JobLogEntry = {
  timestamp: string;
  stage: string;
  status: string;
  message: string;
};

export type JobSummary = {
  id: string;
  projectId: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
};

export type JobRecord = {
  id: string;
  projectId: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
  logs: JobLogEntry[];
  stages: Record<string, string>;
};

export type EvidenceRecord = {
  id: string;
  projectId: string;
  dataJson: string;
  createdAt: string;
};

export type EvidenceHit = {
  id: string;
  title: string;
  snippet: string;
  url?: string;
  score: number;
};

export type EvidenceSnapshot = {
  id: string;
  projectId: string;
  createdAt: string;
  hits: EvidenceHit[];
};

export type ReportScorecard = {
  overall: number;
  technicalPlausibility: number;
  noveltyRisk: number;
  complexity: number;
  costRealism: number;
  assumptionImpact: number;
  rationale?: Record<string, string>;
};

export type SimulationSummary = {
  summary: string;
  findings: string[];
  confidence: number;
  engine?: string;
  engineLabel?: string;
  success?: boolean;
  recommendedPath?: string;
  validationPlan?: string[];
  parameterSweep?: string[];
  parameterSweepDetails?: {
    focus?: string;
    ranges?: {
      name: string;
      range: string;
    }[];
  };
  testMatrix?: {
    label: string;
    viability: number;
    status: "pass" | "hold" | "fail";
    notes?: string;
  }[];
  timeline?: {
    label: string;
    durationMs: number;
    status: "completed" | "failed";
    notes?: string;
  }[];
  scenarioHeatmap?: {
    rows: string[];
    cols: string[];
    values: number[][];
  };
  failureModes?: {
    title: string;
    severity: "low" | "medium" | "high";
    notes?: string;
  }[];
  realityGap?: {
    score: number;
    label: string;
    drivers: string[];
  };
  materials?: {
    item: string;
    quantity: string;
    notes?: string;
    criticality?: "low" | "medium" | "high";
  }[];
  actionPlan?: string[];
  attempts?: {
    label: string;
    hypothesis: string;
    approach: string;
    viability: number;
    blockers: string[];
    nextSteps: string[];
  }[];
};

export type CadSummary = {
  summary: string;
  outputs: string[];
  primitive?: "box" | "cylinder" | "sphere" | "plate";
  dimensions?: {
    width: number;
    height: number;
    depth: number;
    unit: string;
  };
  engine?: string;
  engineLabel?: string;
  notes?: string[];
};

export type BuildTimelineItem = {
  label: string;
  durationWeeks?: number;
  deliverable?: string;
  critical?: boolean;
  dependsOn?: string[];
};

export type BuildBudget = {
  currency?: string;
  low?: number;
  medium?: number;
  high?: number;
  notes?: string[];
};

export type RiskBurndownPoint = {
  stage: string;
  riskRemaining: number;
  note?: string;
};

export type SupplierScoutEntry = {
  category: string;
  leadTimeWeeks?: number;
  notes?: string;
  vendors?: string[];
};

export type ExecutiveBrief = {
  verdictSummary: string;
  fundingAsk?: {
    currency?: string;
    low?: number;
    high?: number;
  };
  riskMap?: {
    category: string;
    severity: "low" | "medium" | "high";
    note?: string;
  }[];
  slideDeck?: {
    title: string;
    bullets: string[];
  }[];
};

export type CompetitiveIntel = {
  players: string[];
  differentiators: string[];
  priceBands: string[];
};

export type HiringPlanItem = {
  phase: string;
  roles: string[];
  headcount: number;
};

export type BudgetBurnItem = {
  phase: string;
  monthlyBurn?: number;
  notes?: string;
};

export type ScenarioAnalysis = {
  bestCase: string;
  expectedCase: string;
  worstCase: string;
  sensitivities: string[];
};

export type ConstraintGate = {
  gate: string;
  status: "pass" | "review" | "risk";
  note?: string;
};

export type EvidenceCredibility = {
  score: number;
  tier: "low" | "medium" | "high";
  rationale: string;
};

export type AssumptionMapEntry = {
  assumption: string;
  impact: "low" | "medium" | "high";
  confidence: number;
  evidenceIds: string[];
  mitigation?: string;
};

export type IpStrategy = {
  summary: string;
  claimThemes: string[];
  filingPlan: string[];
  risks: string[];
};

export type GoToMarketPlan = {
  positioning?: string;
  targetSegments?: string[];
  channels?: string[];
  launchPlan?: string[];
  marketingAssets?: string[];
  salesMotion?: string[];
  partnerships?: string[];
  successMetrics?: string[];
};

export type PricingStrategy = {
  model?: string;
  tiers?: string[];
  rationale?: string;
  targetMargins?: string[];
};

export type RevenueModel = {
  streams?: string[];
  unitEconomics?: string[];
  breakEven?: string;
};

export type OperationsPlan = {
  manufacturing?: string[];
  qa?: string[];
  logistics?: string[];
  support?: string[];
};

export type NumericalTests = {
  title: string;
  trials: number;
  allPassRate: number;
  /** True for demo mode's built-in sample model. */
  sample?: boolean;
  requirements: {
    label: string;
    /** The output this target is read from. Absent on reports written before it was stored. */
    output?: string;
    op: ">=" | "<=";
    target: number;
    /** True when the idea gave this number; false when the app assumed it. */
    targetStated?: boolean;
    /** The words from the idea the target was taken from. */
    source?: string;
    unit?: string;
    passRate: number;
    p5: number;
    median: number;
    p95: number;
    mainDriver?: { label: string; influence: number };
    /** Every influential quantity in order, so a near-tie reads as a near-tie. */
    drivers?: { label: string; influence: number }[];
  }[];
  inputs: { name: string; label: string; unit?: string; low: number; likely: number; high: number; basis?: string }[];
  outputs: { name: string; label: string; unit?: string; formula: string }[];
  /**
   * What kind of problem this is, found by re-running the model with each
   * uncertain quantity pinned to the favourable end of its own stated range.
   * Computed, reproducible, and the part that distinguishes "impossible" from
   * "your targets are too tight" — a distinction the overall score could not
   * make: five real analyses scored 25, 26, 32, 34 and 43 and all said No-go,
   * though two were impossible and three were ordinary engineering problems.
   */
  diagnosis?: {
    /** Pass rate per target, 0-100; its mean is what the Go verdict uses. */
    requirementPassRates?: number[];
    kind: "reachable" | "over_constrained" | "mechanism_fails";
    allPassBase: number;
    allPassCeiling: number;
    blocking: { label: string; target: number; op: ">=" | "<="; bestCase: number; shortBy: number }[];
    /** The targets that would have to move, and to what the design achieves. */
    retarget?: { label: string; from: number; op: ">=" | "<="; to: number }[];
    verdict: string;
  };
  /** What each quantity is worth, measured by pinning it and re-running. */
  levers?: {
    input: string;
    label: string;
    unit?: string;
    likely: number;
    movedTo: number;
    allPassBefore: number;
    allPassAfter: number;
    gain: number;
  }[];
};

export type LabCheminfo = {
  smilesCanonical: string;
  molecularWeight: number;
  logP: number;
  hBondDonors: number;
  hBondAcceptors: number;
  polarSurfaceArea: number;
  rotatableBonds: number;
  qedDrugLikeness: number;
  lipinskiBreaks: string[];
  veberBreaks: string[];
  structuralAlerts: { catalog: string; name: string }[];
  predictedLogBb: number;
  likelyCrossesBloodBrainBarrier: boolean;
};

export type LabChemblActivity = {
  target: string;
  measurement: string;
  value: number;
  units: string;
};

/**
 * How well docking against one receptor was shown to rank molecules whose
 * potency is known. Measured per receptor, because it varies enormously
 * between them: on the bundled set it ran from -0.25 to +0.66.
 *
 * Absent means not measured, which is a different thing from measured and
 * poor, and the two must never be shown the same way.
 */
export type DockRankingAccuracy = {
  spearmanRho: number;
  pValue: number;
  ligands: number;
  note: string;
  measuredAgainst: string;
  method: string;
};

export type LabDock = {
  targetKey: string;
  targetLabel: string;
  rankingAccuracy?: DockRankingAccuracy;
  targetDescription?: string;
  uniprot?: string;
  pdb?: string;
  bestAffinity: number;
  poses: number[];
  referenceName?: string;
  referenceAffinity?: number;
  exhaustiveness: number;
  seconds: number;
};

export type LabCompound = {
  name: string;
  smiles?: string;
  pubchemUrl?: string;
  cheminfo?: LabCheminfo;
  chembl?: {
    chemblId: string;
    activityCount: number;
    topTargets: LabChemblActivity[];
    url: string;
  };
  docking?: LabDock[];
};

export type LabClinicalTrials = {
  queryTerms: string[];
  totalCount: number;
  queryUrl: string;
  trials: { nctId: string; title: string; phase: string; status: string; conditions: string[]; url: string }[];
};

export type LabDiseaseTargets = {
  diseaseName: string;
  efoId: string;
  url: string;
  targetCount: number;
  topTargets: { symbol: string; name: string; score: number }[];
};

export type LabCircuitSim = {
  title?: string;
  nodeVoltages: Record<string, number>;
  elements: { name: string; kind: string; nodes: string[]; vDrop?: number; current?: number; power?: number }[];
  totalResistorPowerW: number;
  /** AI's description of what the circuit does. */
  description?: string;
};

export type LabPhysicsCheck = {
  claim: string;
  formula: string;
  substitutions: Record<string, string>;
  target?: string;
  siValue?: string;
  /**
   * siValue is SymPy's own rendering and can be an unevaluated fraction such
   * as "kilogram*meter**2/(25*second**2)". These two carry the same quantity
   * as a plain number and a unit, so a report can print "0.04 J".
   */
  siMagnitude?: number;
  siUnit?: string;
  dimensions?: string;
  targetDimensions?: string;
  dimensionsMatch?: boolean;
  ratioActualOverTarget?: number;
  withinTolerance?: boolean;
  error?: string;
};

export type LabFdaInfo = {
  brandName?: string;
  genericName?: string;
  indications?: string;
  warnings?: string;
  contraindications?: string;
  totalAdverseReports?: number;
  topReactions?: { term: string; count: number }[];
  url: string;
};

export type LabProteinInfo = {
  accession: string;
  id: string;
  name: string;
  geneSymbol?: string;
  organism?: string;
  length?: number;
  url: string;
};

export type LabScholarPaper = {
  title: string;
  authors: string[];
  year?: number;
  venue?: string;
  url: string;
  citationCount?: number;
  source: "crossref" | "arxiv";
};

export type LabMarketSize = {
  currency: string;
  trials: number;
  tam: { p5: number; median: number; p95: number; mean: number };
  sam: { p5: number; median: number; p95: number; mean: number };
  som: { p5: number; median: number; p95: number; mean: number };
};

export type LabUnitEconomics = {
  arpuPerMonth: number;
  grossMarginPct: number;
  churnPerMonth: number;
  cac: number;
  monthlyContributionMargin: number;
  expectedLifetimeMonths: number;
  ltv: number;
  ltvToCac?: number;
  paybackMonths: number;
  verdict: "healthy" | "risky" | "underwater";
};

export type LabWorldBank = {
  indicatorId: string;
  indicatorName: string;
  country: string;
  year: number;
  value: number;
  url: string;
};

export type LabSecEdgar = {
  companyName: string;
  cik?: string;
  form: string;
  fileDate: string;
  url: string;
};

export type LabGithubRepo = {
  fullName: string;
  description?: string;
  stars: number;
  language?: string;
  url: string;
};

export type LabMathResult = {
  kind: "solve" | "calc" | "power";
  description: string;
  input: string;
  output: string;
  details?: Record<string, unknown>;
};

export type LabEngineeringCheck = {
  title: string;
  kind: "beam" | "column" | "heat_conduction";
  inputs: Record<string, number | string>;
  outputs: Record<string, number | string>;
  verdict?: "safe" | "marginal" | "fails" | string;
  formula?: string;
};

/** The laboratory an idea is routed to. Decides which real tools can run. */
export type LabDomain =
  | "drug"
  | "circuit"
  | "physics"
  | "biology"
  | "software"
  | "business"
  | "math"
  | "engineering"
  | "chemistry"
  | "general";

export type StoredVariationReport = {
  candidateId: string;
  candidateTitle: string;
  baseline: Record<string, number | string>;
  outcomes: {
    condition: { key: string; label: string; kind: string; basis: string };
    measured: Record<string, number | string>;
    deltas: { key: string; label: string; baseline: number; varied: number; changePct: number; broke: boolean | null; standard: string }[];
    verdict: "holds" | "degrades" | "breaks" | "not-run";
    note?: string;
    /** Which subsystem of the candidate produced this outcome (e.g. "beam", "circuit"). */
    subsystem?: string;
  }[];
  notModelled: { key: string; label: string; why: string }[];
  survived: string[];
  broke: { label: string; underConditions: string[]; subsystem?: string }[];
  /** Subsystems of the candidate that were stressed in this run. */
  /**
   * Each subsystem measured, with how much it measured and why it did not.
   *
   * Declared as string[] on lily/swarm-00050106a-1, where nothing populated it.
   * runVariations emits these records, so the stored shape is theirs.
   */
  subsystems?: { key: string; label: string; measured: number; error?: string }[];
  /** Subsystems or parts present on the candidate that could not be stressed. */
  /**
   * Parts of the candidate nothing measured, and why.
   *
   * A pair rather than one string: the producer was already encoding
   * "<subsystem>: <why>" into a single value, and the renderer (CandidateTree,
   * JobExport, SurvivalPanel) reads the two apart, so the string form only
   * forced a split back out at the far end.
   */
  untested?: { subsystem: string; why: string }[];
  error?: string;
};

export type StoredRedesignReport = {
  candidateId: string;
  candidateTitle: string;
  attempted: boolean;
  attempts: {
    lever: string;
    label: string;
    variable: string;
    from: number | string;
    to: number | string;
    breaksBefore: number;
    breaksAfter: number;
    fixed: string[];
    regressed: string[];
    verdict: "kept" | "rejected" | "not-run";
    note?: string;
  }[];
  kept?: {
    lever: string;
    label: string;
    variable: string;
    from: number | string;
    to: number | string;
    breaksBefore: number;
    breaksAfter: number;
    fixed: string[];
    /** What the change broke that had held. Empty is the point of keeping it. */
    regressed: string[];
  };
  noLever?: { domain: string; why: string };
  error?: string;
};

export type StoredRedesignPathReport = {
  candidateId: string;
  candidateTitle: string;
  attempted: boolean;
  steps: {
    order: number;
    lever: string;
    label: string;
    variable: string;
    from: number | string;
    to: number | string;
    breaksBefore: number;
    breaksAfter: number;
    fixed: string[];
  }[];
  breaksAtStart: number;
  breaksAtEnd: number;
  saved: boolean;
  stillBreaking: { label: string; underConditions: string[] }[];
  stoppedBecause: "saved" | "stalled" | "depth" | "budget" | "cancelled";
  noLever?: { domain: string; why: string };
  error?: string;
};

/** Mirrors labs/margin.ts:MarginReport. */
export type StoredMarginReport = {
  candidateId: string;
  candidateTitle: string;
  attempted: boolean;
  margins: {
    axis: string;
    label: string;
    subsystem: string;
    variable: string;
    direction: "up" | "down";
    basis: string;
    nominalVerdict: string;
    nominalValue?: number;
    flipFactor?: number;
    flipValue?: number;
    flipVerdict?: string;
    headroomPct?: number;
    /** How far the sweep went when nothing flipped; not a claim of no limit. */
    searchedTo?: number;
    labCalls: number;
    noLine?: string;
    error?: string;
  }[];
  combined: {
    axes: string[];
    label: string;
    fractionOfEachMargin: number;
    factors: number[];
    verdict: string;
    failedTogether: boolean;
    note: string;
    error?: string;
  }[];
  stoppedBecause: "complete" | "budget" | "cancelled" | "no-axes";
  notReached?: string[];
  noAxes?: { domain: string; why: string };
  error?: string;
};

/** Mirrors labs/stress-mix.ts:StressMixAxisRange. */
export type StoredStressMixAxisRange = {
  axis: string;
  label: string;
  variable: string;
  direction: "up" | "down";
  minFactor: number;
  maxFactor: number;
  /** The measured flip, or how far the sweep searched when nothing flipped. */
  worstFactor: number;
  basis: string;
};

/** Mirrors labs/stress-mix.ts:StressMixCorner. */
export type StoredStressMixCorner = {
  factors: Record<string, number>;
  verdict: string;
  held: boolean;
  note?: string;
  error?: string;
};

/** Mirrors labs/stress-mix.ts:StressMixSample. */
export type StoredStressMixSample = {
  /** Derived from the candidate id, so the sample can be reproduced. */
  seed: number;
  trials: number;
  held: number;
  broke: number;
  notRun?: number;
  share: number;
  wilsonLow: number;
  wilsonHigh: number;
  label: string;
};

/** Mirrors labs/stress-mix.ts:StressMixSubsystem. */
export type StoredStressMixSubsystem = {
  subsystem: string;
  label: string;
  nominalVerdict: string;
  axes: StoredStressMixAxisRange[];
  corner?: StoredStressMixCorner;
  sample?: StoredStressMixSample;
  labCalls: number;
  noLine?: string;
  error?: string;
};

/** Mirrors labs/stress-mix.ts:StressMixReport. */
export type StoredStressMixReport = {
  candidateId: string;
  candidateTitle: string;
  attempted: boolean;
  subsystems: StoredStressMixSubsystem[];
  stoppedBecause: "complete" | "budget" | "cancelled" | "no-axes";
  notReached?: string[];
  noAxes?: { domain: string; why: string };
  error?: string;
};

/**
 * The hardening attempt on one lever, mirroring `ForgeHardeningAttempt`.
 *
 * `from`/`to` are `number | string` because a lever may swap a material as
 * well as move a figure.
 */
export type StoredHardeningAttempt = {
  lever: string;
  label: string;
  variable: string;
  from: number | string;
  to: number | string;
  corner?: StoredStressMixCorner;
  sample?: StoredStressMixSample;
  verdict: "kept" | "rejected" | "not-run";
  reason: string;
  intervalsOverlap?: boolean;
  labCalls?: number;
  note?: string;
  error?: string;
};

/** The change that was kept, mirroring `ForgeHardeningKept`. */
export type StoredHardeningKept = {
  lever: string;
  label: string;
  variable: string;
  from: number | string;
  to: number | string;
  corner: StoredStressMixCorner;
  sample?: StoredStressMixSample;
  reason: string;
};

/** Why a subsystem or a whole report had no lever to try. */
export type StoredHardeningNoLever = {
  domain: string;
  why: string;
};

/** One subsystem's hardening pass, mirroring `ForgeHardeningSubsystem`. */
export type StoredHardeningSubsystem = {
  subsystem: string;
  label: string;
  trigger: string;
  beforeCorner: StoredStressMixCorner;
  beforeSample?: StoredStressMixSample;
  afterCorner?: StoredStressMixCorner;
  afterSample?: StoredStressMixSample;
  attempts: StoredHardeningAttempt[];
  kept?: StoredHardeningKept;
  labCalls: number;
  noLever?: StoredHardeningNoLever;
  error?: string;
};

/**
 * The hardening report, mirroring `ForgeHardeningReport` field for field.
 *
 * Holds per-subsystem hardening attempts and any kept change from the
 * hardening pass; absent when the pass did not run.
 */
export type StoredHardeningReport = {
  candidateId: string;
  candidateTitle: string;
  attempted: boolean;
  subsystems: StoredHardeningSubsystem[];
  stoppedBecause: "complete" | "budget" | "cancelled" | "nothing-to-harden" | "no-lever";
  notReached?: string[];
  noLever?: StoredHardeningNoLever;
  error?: string;
};

export type SecondarySurvivalEntry = {
  domain: string;
  candidateId: string;
  candidateTitle: string;
  variation?: StoredVariationReport;
  redesign?: StoredRedesignReport;
  redesignPath?: StoredRedesignPathReport;
  margin?: StoredMarginReport;
  stressMix?: StoredStressMixReport;
  hardening?: StoredHardeningReport;
  /**
   * True when this secondary discipline was never stressed. Absent when it
   * ran; skipped must never read as survived.
   *
   * The name says "for time" but either cause can set it, so `skippedBecause`
   * carries which one. Reading this field alone reported the wall clock for a
   * run the user had cancelled.
   */
  skippedForTime?: boolean;
  /** Which of the two causes left this discipline unmeasured. */
  skippedBecause?: "budget" | "cancelled";
  /**
   * Set when variation ran and found breaks, but the run stopped before the
   * named repair stage could be attempted. `repairSkippedBecause` carries
   * which cause stopped it.
   */
  repairSkippedForTime?: "redesign" | "redesignPath";
  /** Which cause stopped it: the wall clock, or a cancelled run. */
  repairSkippedBecause?: "budget" | "cancelled";
};

export type LabResults = {
  disease?: string;
  /** The domain the AI assigned the idea to; drives which labs fire. */
  domain?: LabDomain;
  /**
   * The domains the router picked to run alongside the primary one, in its
   * order of preference and never including the primary.
   *
   * A real invention spans disciplines: a satellite thruster is decided by
   * physics, but also by the mass budget an engineer computes and the cost a
   * business model has to carry. The router has always chosen these, and
   * always thrown the choice away once the extra labs had run, so a report
   * could carry engineering numbers with nothing to say where they came from,
   * and the exploration stage — which only ever saw the primary domain — could
   * not propose a candidate in any of them.
   */
  secondaryDomains?: LabDomain[];
  /** Which lab tools actually ran this time (so the UI can show what was and was not available). */
  ran: {
    bioactivity: boolean;
    trials: boolean;
    targets: boolean;
    cheminfo: boolean;
    docking: boolean;
    circuit: boolean;
    physics: boolean;
    fda: boolean;
    protein: boolean;
    papers: boolean;
    market: boolean;
    unitEconomics: boolean;
    secEdgar: boolean;
    github: boolean;
    worldBank: boolean;
    math: boolean;
    engineering: boolean;
    europePmc: boolean;
    explorer: boolean;
    /** The chemistry domain's materials lookup. */
    materials: boolean;
  };
  /**
   * Datasheet properties for materials the idea depends on, with provenance so
   * a reader can check the figure rather than take it on trust.
   */
  materials?: {
    query: string;
    key: string;
    provenance: string;
    densityKgPerM3: number | null;
    youngsModulusPa: number | null;
    yieldStrengthPa: number | null;
    thermalConductivityWPerMK: number | null;
    meltingPointK: number | null;
  }[];
  /** Human-readable reason a step did not run, if it did not. */
  skipped?: string[];
  compounds: LabCompound[];
  clinicalTrials?: LabClinicalTrials;
  diseaseTargets?: LabDiseaseTargets;
  fda?: LabFdaInfo[];
  proteins?: LabProteinInfo[];
  circuits?: LabCircuitSim[];
  physicsChecks?: LabPhysicsCheck[];
  papers?: LabScholarPaper[];
  marketSize?: LabMarketSize;
  unitEconomics?: LabUnitEconomics;
  worldBank?: LabWorldBank[];
  secEdgar?: { totalMatches: number; hits: LabSecEdgar[]; queryUrl: string };
  githubRepos?: { total: number; repos: LabGithubRepo[] };
  europePmc?: { total: number; hits: { title: string; type: string; author?: string; year?: number; venue?: string; url: string }[] };
  mathResults?: LabMathResult[];
  engineeringChecks?: LabEngineeringCheck[];
  explorer?: {
    rounds: number;
    attempted: number;
    message: string;
    topCandidateId?: string;
    /**
     * Exploration of the secondary domains, kept apart from the primary list
     * on purpose. Each domain scores its candidates on its own rubric — a
     * safety factor for engineering, an LTV/CAC ratio for business — so an
     * 80 in one is not an 80 in another. Merging them into one ranking would
     * invite exactly that comparison.
     */
    /**
     * The route to building the winning candidate: each step either cites a
     * measurement from this run or is marked as resting on something that
     * nothing measured.
     */
    buildRoute?: {
      candidateId: string;
      candidateTitle: string;
      prediction: boolean;
      steps: {
        order: number;
        action: string;
        successCriterion: string;
        grounding: { key: string; label: string; value: string }[];
        assumptions: string[];
        costEstimate?: { usd: number | null; note?: string };
        timeEstimate?: { days: number | null; note?: string };
      }[];
      measured: { key: string; label: string; value: string }[];
      unmeasured: string[];
      designChanges?: {
        stage: "repair" | "hardening";
        subsystem?: string;
        label: string;
        variable: string;
        from: number | string;
        to: number | string;
        why: string;
      }[];
      designNote?: string;
      knownBreaks?: string[];
      verdict?: "walkable" | "walkable-with-gaps" | "blocked";
      /**
       * The typed constraints the route was judged against, parsed from the
       * idea's own words. labs/build-route.ts has always assigned the whole
       * evaluation onto the stored route, so these are already in saved
       * reports; only this type left them undeclared, which hid the money cap
       * a reader needs. A stated cap carries maxUsd alongside its own
       * currency, converted where it was parsed, so reading it invents no rate.
       */
      constraints?: {
        money:
          | { status: "unstated" }
          | { status: "stated"; maxAmount: number; currency: "USD" | "GBP" | "EUR"; maxUsd: number; sources: string[] };
        time: { status: "unstated" } | { status: "stated"; maxDays: number; display: string; sources: string[] };
        equipment:
          | { status: "unstated" }
          | { status: "stated"; available: string[]; unavailable: string[]; restricted: boolean; sources: string[] };
        skills:
          | { status: "unstated" }
          | { status: "stated"; available: string[]; lacking: string[]; restricted: boolean; sources: string[] };
        jurisdiction:
          | { status: "unstated" }
          | { status: "stated"; regions: string[]; rules: string[]; restricted: boolean; sources: string[] };
        /** Stated constraints that did not fit one of the five typed slots. */
        other: string[];
        stated: ("money" | "time" | "equipment" | "skills" | "jurisdiction")[];
        unstated: ("money" | "time" | "equipment" | "skills" | "jurisdiction")[];
      };
      blockingConstraint?: string;
      constraintGaps?: string[];
      totalEstimatedCostUsd?: number | null;
      totalEstimatedTimeDays?: number | null;
      error?: string;
    };
    /**
     * The winning candidate re-measured at other operating points: which of
     * its numbers survived and which broke. Absent when nothing in this
     * software can vary conditions for the domain.
     */
    variation?: StoredVariationReport;
    /**
     * One design variable changed to answer what the variation run found, and
     * whether the change survived more conditions. Absent when nothing broke,
     * or when the domain has no variable this software can move.
     */
    redesign?: StoredRedesignReport;
    /**
     * A chain of design changes, tried when no single change kept anything.
     * Each step is one more variable on top of the last kept state.
     */
    redesignPath?: StoredRedesignPathReport;
    /** How much room the repaired design has left, and what breaks it together. */
    margin?: StoredMarginReport;
    /** The corner where every axis is at its worst, and a seeded sample. */
    stressMix?: StoredStressMixReport;
    /**
     * What one lever at a time did to a worst-case corner that broke.
     * Absent when the hardening pass did not run.
     */
    hardening?: StoredHardeningReport;
    /**
     * Set when the winning candidate was never stressed at all, with the
     * reason. Without it the whole primary chain was simply absent from the
     * record, which reads exactly like a winner that was measured and held.
     */
    primarySkipped?: {
      candidateId: string;
      candidateTitle: string;
      because: "cancelled" | "no-inputs";
    };
    /**
     * Stress and repair results for each secondary domain's winning candidate,
     * run inside the shared exploration wall-clock budget.
     */
    secondarySurvival?: SecondarySurvivalEntry[];
    /** Set when exploration stopped before its planned rounds. */
    stoppedEarly?: {
      reason: "budget" | "cancelled";
      elapsedMs: number;
      budgetMs?: number;
      completedRounds: number;
      plannedRounds: number;
      skippedCandidates: number;
    };
    secondary?: {
      domain: string;
      attempted: number;
      topCandidateId?: string;
      candidates: {
        id: string;
        round: number;
        parentId?: string;
        title: string;
        rationale: string;
        domain: string;
        score: number;
        outcomes: string[];
        realNumbers: Record<string, unknown>;
        failures?: string[];
        inputs?: Record<string, unknown>;
        origin?: "proposed" | "refined" | "crossover";
        parentIds?: string[];
        inherited?: string[];
        novel?: boolean;
        smiles?: string;
        tested?: {
          measured: string[];
          missing: string[];
          notApplicable: string[];
          completeness: number;
          depth: "thorough" | "partial" | "thin";
        };
      }[];
    }[];
    candidates: {
      id: string;
      round: number;
      parentId?: string;
      title: string;
      rationale: string;
      domain: string;
      score: number;
      outcomes: string[];
      realNumbers: Record<string, unknown>;
      failures?: string[];
      /**
       * The proposal the labs were given. Kept so the candidate can be
       * measured again at other operating points; the tools take inputs, and
       * the rest of this record is only their outputs.
       */
      inputs?: Record<string, unknown>;
      /** How it came about: proposed, refined from one parent, or combined from two. */
      origin?: "proposed" | "refined" | "crossover";
      /** For a crossover, the two candidates it was combined from. */
      parentIds?: string[];
      /** For a crossover, what it took from each parent, in the same order. */
      inherited?: string[];
      /** The structure was invented here, so its numbers are predictions. */
      novel?: boolean;
      smiles?: string;
      /**
       * How completely the candidate was tested: which checks that apply to a
       * candidate of its kind produced a number, which did not, and which
       * could not apply at all. Separate from `score`, which says how good the
       * numbers were rather than how many there are.
       */
      tested?: {
        measured: string[];
        missing: string[];
        notApplicable: string[];
        completeness: number;
        depth: "thorough" | "partial" | "thin";
      };
    }[];
  };
};

export type CriticalReview = {
  /** Who took part, for example "Sceptical reviewer (OpenAI)" and "Adjudicator (Claude)". */
  reviewers: string[];
  objections: {
    claim: string;
    severity: "fatal" | "serious" | "minor";
    /** The adjudicator's ruling on the objection. */
    ruling: string;
    stands: boolean;
  }[];
  /** Points added to or taken from each score as a result (usually negative). */
  adjustments: Record<string, number>;
  conclusion: string;
  /** What would have to be shown in the real world to overturn the objections that stand. */
  decisiveTests: string[];
};

/** One line of a computed score's arithmetic, so the total can be checked. */
export type ComputedScoreComponent = {
  label: string;
  points: number;
  outOf: number;
  basis: string;
  policy?: boolean;
};

/** A score derived from what was measured; null when nothing was. */
export type ComputedScoreValue = {
  value: number | null;
  components: ComputedScoreComponent[];
  unmeasured?: string;
};

export type ReportPayload = {
  reportVersion: 1;
  generatedAt: string;
  /**
   * Scores computed from the run's own measurements, itemised. Optional
   * because reports saved before this existed do not carry it, and those
   * reports still have to open.
   */
  computedScore?: {
    buildability: ComputedScoreValue;
    originality: ComputedScoreValue;
    confidence: ComputedScoreValue;
  };
  summary: string;
  buildPlan?: string[];
  buildTimeline?: BuildTimelineItem[];
  buildBudget?: BuildBudget;
  complianceChecklist?: string[];
  riskBurndown?: RiskBurndownPoint[];
  supplierScout?: SupplierScoutEntry[];
  executiveBrief?: ExecutiveBrief;
  competitiveIntel?: CompetitiveIntel;
  hiringPlan?: HiringPlanItem[];
  budgetBurn?: BudgetBurnItem[];
  scenarioAnalysis?: ScenarioAnalysis;
  constraintGates?: ConstraintGate[];
  evidenceCredibility?: EvidenceCredibility;
  assumptionMap?: AssumptionMapEntry[];
  ipStrategy?: IpStrategy;
  goToMarket?: GoToMarketPlan;
  pricingStrategy?: PricingStrategy;
  revenueModel?: RevenueModel;
  operationsPlan?: OperationsPlan;
  roadmapSops?: Record<string, RoadmapSop>;
  decision?: {
    /** Why the verdict differs from the plain score band, when it does. */
    note?: string;
    verdict: "Go" | "Hold" | "No-go";
    confidence: number;
    rationale: string;
    nextSteps: string[];
  };
  scorecard: ReportScorecard;
  /** A calculation the app actually ran: how often the idea meets its targets across thousands of trials. */
  numericalTests?: NumericalTests;
  /** Real properties and hazards of compounds the idea depends on, from PubChem. */
  compoundChecks?: import("./compound-check.js").CompoundCheck[];
  /** Real biomedical lookups, cheminformatics and molecular docking. */
  labResults?: LabResults;
  /** The independent challenge to the analysis and what it changed. */
  criticalReview?: CriticalReview;
  /** "ai" = real model output, "demo" = built-in sample data, "offline" = formula fallback with no AI. */
  analysisMode?: "ai" | "demo" | "offline";
  /** The engineering assessment behind the technical score. */
  technical?: {
    feasibilityScore: number;
    trlLevel: number;
    keySubproblems: string[];
    engineeringRisks: string[];
    rationale: string;
  };
  /** The novelty assessment. Not a patentability or freedom-to-operate opinion. */
  novelty?: {
    noveltyScore: number;
    ftoStatus: "clear" | "caution" | "blocked";
    differentiators: string[];
    conflictsFound: { title: string; overlapLevel: "low" | "medium" | "high"; note: string }[];
    rationale: string;
  };
  assumptions: string[];
  risks: string[];
  evidence: {
    count: number;
    highlights: EvidenceHit[];
  };
  prototypePlan: string[];
  cad?: CadSummary;
  simulation?: SimulationSummary;
};

export type RoadmapSop = {
  steps: string[];
  deliverables?: string[];
  tools?: string[];
  marketActions?: string[];
  qaChecks?: string[];
};

export type ReportSnapshot = {
  id: string;
  projectId: string;
  jobId: string;
  createdAt: string;
  payload: ReportPayload;
};

/**
 * Stored in report_media.kind (TEXT, no CHECK constraint), so adding a kind
 * needs no migration; older rows keep their values.
 */
export type ReportMediaKind = "image" | "video" | "model" | "document";

export type ReportMediaRecord = {
  id: string;
  projectId: string;
  jobId: string;
  kind: ReportMediaKind;
  label: string;
  mime: string;
  filePath: string;
  createdAt: string;
};

export type ExportBundleRecord = {
  id: string;
  projectId: string;
  jobId: string;
  format: "zip" | "folder";
  filePath: string;
  createdAt: string;
};

export type SimulationAttemptRecord = {
  id: string;
  projectId: string;
  signature: string;
  label: string;
  hypothesis: string;
  approach: string;
  viability: number;
  blockers: string[];
  nextSteps: string[];
  createdAt: string;
};

export type SimulationProviderRecord = {
  id: string;
  name: string;
  baseUrl: string;
  apiKey?: string;
  createdAt: string;
  updatedAt: string;
};

export type ExperimentEntry = {
  id: string;
  projectId: string;
  jobId: string;
  title: string;
  status: "planned" | "running" | "passed" | "failed";
  hypothesis?: string;
  approach?: string;
  successCriteria?: string;
  costEstimate?: number;
  outcome?: string;
  impact?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
};

export type DecisionLogEntry = {
  id: string;
  projectId: string;
  jobId: string;
  decision: string;
  owner?: string;
  status?: "approved" | "hold" | "rejected" | "needs-review";
  rationale?: string;
  createdAt: string;
};

export type ProjectSettingsRecord = {
  projectId: string;
  disclaimerAcceptedAt: string | null;
};

export const CURRENT_SCHEMA_VERSION = 14;

export const createDatabase = () => {
  const userDataDir = app.getPath("userData");
  const dbPath = path.join(userDataDir, DATABASE_FILE);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
  // A profile from before the file was renamed keeps its data under the old
  // name; take it over rather than opening an empty database beside it.
  adoptLegacyDatabase(userDataDir);
  const db = new Database(dbPath);

  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  // Deleted or replaced rows are overwritten with zeros instead of left in free
  // space, so a key removed while it was stored in plain text does not linger.
  db.pragma("secure_delete = ON");

  runMigrations(db);
  verifySchema(db);
  protectStoredProviderKeys(db);
  const rebuilt = rebuildOnceForOlderBuildLeftovers(db);
  // One checkpoint at every start. It moves the re-encrypted keys and the
  // rebuilt file into forge.db, and also clears a secret's write that a crash
  // left in the WAL before its own checkpoint. Logged, not thrown, if blocked.
  const checkpointed = checkpointSecrets(db);
  // Mark the rebuild done only once its pages are in forge.db; otherwise the
  // next start rebuilds again.
  if (rebuilt && checkpointed) {
    db.pragma(`application_id = ${SECURE_DELETE_MARKER}`);
  }

  for (const filePath of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
    if (fs.existsSync(filePath)) fs.chmodSync(filePath, 0o600);
  }

  return db;
};

const runMigrations = (db: Database.Database) => {
  const version = db.pragma("user_version", { simple: true }) as number;
  const migrations: { version: number; sql: string }[] = [
    {
      version: 1,
      sql: `
        CREATE TABLE IF NOT EXISTS projects (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS idea_drafts (
          project_id TEXT PRIMARY KEY,
          data_json TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS analysis_runs (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          started_at TEXT NOT NULL,
          ended_at TEXT,
          status TEXT NOT NULL,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
        );
      `,
    },
    {
      version: 2,
      sql: `
        CREATE TABLE IF NOT EXISTS parsed_ideas (
          project_id TEXT PRIMARY KEY,
          data_json TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
        );
      `,
    },
    {
      version: 3,
      sql: `
        CREATE TABLE IF NOT EXISTS analysis_jobs (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          status TEXT NOT NULL,
          started_at TEXT NOT NULL,
          ended_at TEXT,
          logs_json TEXT NOT NULL,
          stages_json TEXT NOT NULL,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
        );
      `,
    },
    {
      version: 4,
      sql: `
        CREATE TABLE IF NOT EXISTS evidence (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          data_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
        );
      `,
    },
    {
      version: 5,
      sql: `
        CREATE TABLE IF NOT EXISTS project_settings (
          project_id TEXT PRIMARY KEY,
          disclaimer_accepted_at TEXT,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
        );
      `,
    },
    {
      version: 6,
      sql: `
        CREATE TABLE IF NOT EXISTS analysis_reports (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          job_id TEXT NOT NULL,
          data_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
          FOREIGN KEY (job_id) REFERENCES analysis_jobs(id) ON DELETE CASCADE
        );
      `,
    },
    {
      version: 7,
      sql: `
        CREATE TABLE IF NOT EXISTS report_media (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          job_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          label TEXT NOT NULL,
          mime TEXT NOT NULL,
          file_path TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
          FOREIGN KEY (job_id) REFERENCES analysis_jobs(id) ON DELETE CASCADE
        );
      `,
    },
    {
      version: 8,
      sql: `
        CREATE TABLE IF NOT EXISTS patent_cache (
          query TEXT PRIMARY KEY,
          results_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          last_used_at TEXT NOT NULL
        );
      `,
    },
    {
      version: 9,
      sql: `
        CREATE TABLE IF NOT EXISTS simulation_attempts (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          signature TEXT NOT NULL,
          data_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
        );
        CREATE UNIQUE INDEX IF NOT EXISTS simulation_attempts_unique
          ON simulation_attempts(project_id, signature);
      `,
    },
    {
      version: 10,
      sql: `
        CREATE TABLE IF NOT EXISTS export_bundles (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          job_id TEXT NOT NULL,
          format TEXT NOT NULL,
          file_path TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
          FOREIGN KEY (job_id) REFERENCES analysis_jobs(id) ON DELETE CASCADE
        );
        CREATE INDEX IF NOT EXISTS export_bundles_project
          ON export_bundles(project_id, created_at DESC);
      `,
    },
    {
      version: 11,
      sql: `
        CREATE TABLE IF NOT EXISTS experiments (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          job_id TEXT NOT NULL,
          data_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
          FOREIGN KEY (job_id) REFERENCES analysis_jobs(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS decision_log (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          job_id TEXT NOT NULL,
          data_json TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
          FOREIGN KEY (job_id) REFERENCES analysis_jobs(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS experiments_project
          ON experiments(project_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS decision_log_project
          ON decision_log(project_id, created_at DESC);
      `,
    },
    {
      version: 12,
      sql: `
        CREATE TABLE IF NOT EXISTS simulation_providers (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          base_url TEXT NOT NULL,
          api_key TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS simulation_providers_updated
          ON simulation_providers(updated_at DESC);
      `,
    },
    {
      version: 13,
      // Free-tier usage ledger: one row per completed real (non-mock) analysis.
      // Deliberately has no foreign keys, so deleting a project or its jobs does
      // not hand the free analyses back.
      sql: `
        CREATE TABLE IF NOT EXISTS analysis_usage (
          job_id TEXT PRIMARY KEY,
          completed_at TEXT NOT NULL
        );
      `,
    },
    {
      version: 14,
      // Simulator Lab runs and their attempts. A run belongs to its project and
      // to the analysis job it was started from; an attempt belongs to its run,
      // so deleting a project removes both. Nothing here touches the report
      // (analysis_reports): a run only names it by report_id.
      sql: `
        CREATE TABLE IF NOT EXISTS simlab_runs (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          job_id TEXT NOT NULL,
          report_id TEXT NOT NULL,
          status TEXT NOT NULL,
          preset TEXT NOT NULL,
          caps_json TEXT NOT NULL,
          targets_json TEXT NOT NULL,
          budgets_used_json TEXT NOT NULL,
          checkpoint_json TEXT,
          metrics_json TEXT NOT NULL,
          -- What the seed read out of the report: what the hunt must respect,
          -- the blockers it is aiming at, and the prior art to route around.
          -- Nullable, because a run can be started without a seed.
          context_json TEXT,
          blockers_json TEXT,
          design_constraints_json TEXT,
          stop_reason TEXT,
          error TEXT,
          started_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          ended_at TEXT,
          FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
          FOREIGN KEY (job_id) REFERENCES analysis_jobs(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS simlab_attempts (
          id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL,
          round INTEGER NOT NULL,
          attempt_json TEXT NOT NULL,
          decision TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (run_id) REFERENCES simlab_runs(id) ON DELETE CASCADE
        );

        -- Changes screening threw out before anything expensive ran. Kept so a
        -- run can show what it did not spend money on, and why.
        CREATE TABLE IF NOT EXISTS simlab_rejections (
          id TEXT PRIMARY KEY,
          run_id TEXT NOT NULL,
          candidate TEXT NOT NULL,
          stage TEXT NOT NULL,
          -- Only a surrogate predicts these; NULL on any other rejection,
          -- where a 0 would read as "predicted to land exactly on target".
          predicted_margin REAL,
          surrogate_uncertainty REAL,
          reason TEXT NOT NULL,
          created_at TEXT NOT NULL,
          FOREIGN KEY (run_id) REFERENCES simlab_runs(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS simlab_rejections_run
          ON simlab_rejections(run_id);
        CREATE INDEX IF NOT EXISTS simlab_runs_project
          ON simlab_runs(project_id, started_at DESC);
        CREATE INDEX IF NOT EXISTS simlab_attempts_run
          ON simlab_attempts(run_id);
      `,
    },
  ];

  if (version >= CURRENT_SCHEMA_VERSION) {
    return;
  }

  for (const migration of migrations) {
    if (migration.version > version) {
      db.exec(migration.sql);
      db.pragma(`user_version = ${migration.version}`);
    }
  }
};

/**
 * Writes the WAL back into forge.db and empties it. The app keeps the database
 * open for its whole life and never closes it, so without this a page holding
 * a secret's old value would stay in forge.db, and the new one in the WAL,
 * until SQLite happened to checkpoint. Run after every change to a secret.
 */
const checkpointSecrets = (db: Database.Database): boolean => {
  // SQLite does not throw when another connection's read keeps the checkpoint
  // from finishing; it returns busy = 1. Report that rather than pretend the
  // secret is out of the file. The save itself has already succeeded.
  const [result] = db.pragma("wal_checkpoint(TRUNCATE)") as {
    busy: number;
    log: number;
    checkpointed: number;
  }[];
  if (result && result.busy !== 0) {
    console.warn(
      "[db] checkpoint did not finish; a secret's old value may remain in forge.db or its WAL until the next one:",
      result
    );
    return false;
  }
  return true;
};

/**
 * Marks, in the database file's header, that it has been rebuilt by a build
 * that runs with secure_delete. Kept in the file, not in a table or beside it,
 * so a restored older copy is cleaned again and no schema change is needed.
 */
const SECURE_DELETE_MARKER = 0x46524731; // "FRG1"

/**
 * Older builds deleted rows with secure_delete off, leaving their bytes, such
 * as a provider key stored in plain text, in free pages. Turning secure_delete
 * on only covers later deletes, so the first start after the upgrade rebuilds
 * the file once with VACUUM. createDatabase then checkpoints and sets the
 * marker only if the checkpoint finished. Neither a failed VACUUM nor a blocked checkpoint stops
 * the app starting; both are logged and retried at the next start.
 */
const rebuildOnceForOlderBuildLeftovers = (db: Database.Database): boolean => {
  if (db.pragma("application_id", { simple: true }) === SECURE_DELETE_MARKER) return false;
  try {
    db.exec("VACUUM");
  } catch (error) {
    // Another connection holding the file must not stop the app starting.
    // The marker stays unset, so the next start tries again.
    console.warn(
      "[db] could not rebuild the database to clear older deleted data; will retry at next start:",
      error instanceof Error ? error.message : error
    );
    return false;
  }
  // In WAL mode the rebuilt pages sit in the WAL until a checkpoint copies them
  // over forge.db, so createDatabase marks the file only after its checkpoint.
  return true;
};

/**
 * Encrypts simulation provider keys that were saved in plain text, because the
 * OS keychain was unavailable at the time, now that it is. config.json gets
 * the same treatment in loadConfig. With secure_delete on (set on every open)
 * and the checkpoint after, neither forge.db nor its WAL holds the old plain
 * text once this returns.
 */
const protectStoredProviderKeys = (db: Database.Database) => {
  const rows = db
    .prepare("SELECT id, api_key FROM simulation_providers WHERE api_key IS NOT NULL AND api_key != ''")
    .all() as { id: string; api_key: string }[];
  const pending = rows
    .map((row) => ({ id: row.id, stored: row.api_key, protectedKey: protectLocalSecret(row.api_key) }))
    .filter((row) => row.protectedKey && row.protectedKey !== row.stored);
  if (pending.length === 0) return;
  const update = db.prepare("UPDATE simulation_providers SET api_key = ? WHERE id = ?");
  db.transaction(() => {
    for (const row of pending) update.run(row.protectedKey, row.id);
  })();
  // createDatabase checkpoints right after this, at every start.
};

export const applyMigrationsForTest = (db: Database.Database) => {
  runMigrations(db);
  verifySchema(db);
};

const verifySchema = (db: Database.Database) => {
  const required = [
    "projects",
    "idea_drafts",
    "parsed_ideas",
    "analysis_runs",
    "analysis_jobs",
    "evidence",
    "project_settings",
    "analysis_reports",
    "report_media",
    "patent_cache",
    "simulation_attempts",
    "export_bundles",
    "experiments",
    "decision_log",
    "simulation_providers",
    "analysis_usage",
    "simlab_runs",
    "simlab_attempts",
    "simlab_rejections",
  ];

  const rows = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (${required
        .map(() => "?")
        .join(",")})`
    )
    .all(...required) as { name: string }[];

  const present = new Set(rows.map((row) => row.name));
  const missing = required.filter((table) => !present.has(table));
  if (missing.length > 0) {
    throw new Error(`Missing tables: ${missing.join(", ")}`);
  }

  const integrity = db.pragma("integrity_check", { simple: true });
  if (integrity !== "ok") {
    throw new Error("Database integrity check failed");
  }
};

export const listProjects = (db: Database.Database): ProjectSummary[] => {
  const rows = db
    .prepare(
      `SELECT
        p.id,
        p.name,
        p.created_at,
        p.updated_at,
        d.updated_at AS draft_updated_at,
        r.last_run_at AS last_run_at
      FROM projects p
      LEFT JOIN idea_drafts d ON d.project_id = p.id
      LEFT JOIN (
        SELECT project_id, MAX(started_at) AS last_run_at
        FROM analysis_runs
        GROUP BY project_id
      ) r ON r.project_id = p.id
      ORDER BY p.updated_at DESC`
    )
    .all() as {
    id: string;
    name: string;
    created_at: string;
    updated_at: string;
    draft_updated_at: string | null;
    last_run_at: string | null;
  }[];

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    draftUpdatedAt: row.draft_updated_at,
    lastRunAt: row.last_run_at,
  }));
};

export const createProject = (db: Database.Database, name: string): ProjectSummary => {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  // Coerced rather than assumed to be a string. Calling .trim() on whatever
  // arrives threw "name.trim is not a function" straight out of the IPC layer,
  // which tells the caller nothing about what was wrong.
  const trimmed = (typeof name === "string" ? name.trim() : "") || "Untitled project";

  db.prepare(
    "INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)"
  ).run(id, trimmed, now, now);

  return {
    id,
    name: trimmed,
    createdAt: now,
    updatedAt: now,
    draftUpdatedAt: null,
    lastRunAt: null,
  };
};

export const deleteProject = (db: Database.Database, projectId: string) => {
  db.prepare("DELETE FROM projects WHERE id = ?").run(projectId);
};

export const renameProject = (
  db: Database.Database,
  projectId: string,
  name: string
): ProjectSummary => {
  // Coerced rather than assumed to be a string. Calling .trim() on whatever
  // arrives threw "name.trim is not a function" straight out of the IPC layer,
  // which tells the caller nothing about what was wrong.
  const trimmed = (typeof name === "string" ? name.trim() : "") || "Untitled project";
  const now = new Date().toISOString();

  db.prepare("UPDATE projects SET name = ?, updated_at = ? WHERE id = ?").run(
    trimmed,
    now,
    projectId
  );

  const summary = listProjects(db).find((project) => project.id === projectId);
  if (!summary) {
    throw new Error("Project not found");
  }
  return summary;
};

export const recordRun = (
  db: Database.Database,
  projectId: string,
  status: string
): RunRecord => {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    "INSERT INTO analysis_runs (id, project_id, started_at, ended_at, status) VALUES (?, ?, ?, ?, ?)"
  ).run(id, projectId, now, now, status);

  db.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(now, projectId);

  return {
    id,
    projectId,
    startedAt: now,
    endedAt: now,
    status,
  };
};

export const createJob = (
  db: Database.Database,
  projectId: string,
  stageIds: string[]
): JobRecord => {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const stages = Object.fromEntries(stageIds.map((stageId) => [stageId, "pending"]));
  const logs: JobLogEntry[] = [];

  db.prepare(
    `INSERT INTO analysis_jobs
      (id, project_id, status, started_at, ended_at, logs_json, stages_json)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, projectId, "running", now, null, JSON.stringify(logs), JSON.stringify(stages));

  return {
    id,
    projectId,
    status: "running",
    startedAt: now,
    endedAt: null,
    logs,
    stages,
  };
};

export const appendJobLog = (
  db: Database.Database,
  jobId: string,
  entry: JobLogEntry
): JobRecord => {
  const job = getJob(db, jobId);
  // SR-65: a log line can quote a server's error, which can quote a key.
  const nextLogs = [...job.logs, { ...entry, message: scrubSecrets(entry.message) }];
  db.prepare("UPDATE analysis_jobs SET logs_json = ? WHERE id = ?").run(
    JSON.stringify(nextLogs),
    jobId
  );
  return { ...job, logs: nextLogs };
};

export const updateJobStage = (
  db: Database.Database,
  jobId: string,
  stageId: string,
  status: string
): JobRecord => {
  const job = getJob(db, jobId);
  const nextStages = { ...job.stages, [stageId]: status };
  db.prepare("UPDATE analysis_jobs SET stages_json = ? WHERE id = ?").run(
    JSON.stringify(nextStages),
    jobId
  );
  return { ...job, stages: nextStages };
};

/** The statuses a job can finish with. A finished job keeps its status. */
const FINAL_JOB_STATUSES = new Set(["completed", "failed", "cancelled"]);

export const completeJob = (
  db: Database.Database,
  jobId: string,
  status: string
): JobRecord => {
  if (!FINAL_JOB_STATUSES.has(status)) {
    throw new Error(`"${status}" is not a final status for a job (completed, failed or cancelled).`);
  }
  const job = getJob(db, jobId);
  // Once finished, a job is not rewritten. The pipeline finishes a job and then
  // records and announces it in the same try; if that announcement threw, the
  // catch used to turn a completed analysis, with its report saved, into a failed one.
  if (FINAL_JOB_STATUSES.has(job.status)) {
    return job;
  }
  const now = new Date().toISOString();
  // A run that stopped short never reaches its later stages. Left as "pending",
  // they read as still waiting to run, on a run that has ended.
  const stages =
    status === "completed"
      ? job.stages
      : Object.fromEntries(
          Object.entries(job.stages).map(([stageId, stageStatus]) => [
            stageId,
            stageStatus === "pending" ? "skipped" : stageStatus,
          ])
        );
  db.prepare("UPDATE analysis_jobs SET status = ?, ended_at = ?, stages_json = ? WHERE id = ?").run(
    status,
    now,
    JSON.stringify(stages),
    jobId
  );
  return { ...job, status, endedAt: now, stages };
};

/**
 * Called once when the app starts, before anything can be running: any analysis
 * still marked as running was cut off when the app last closed. Returns how many.
 */
export const failInterruptedJobs = (db: Database.Database): number => {
  const rows = db
    .prepare("SELECT id, logs_json, stages_json FROM analysis_jobs WHERE status IN ('running', 'queued')")
    .all() as { id: string; logs_json: string | null; stages_json: string | null }[];
  const now = new Date().toISOString();
  for (const row of rows) {
    let logs: unknown[] = [];
    try {
      const parsed = JSON.parse(row.logs_json ?? "[]") as unknown;
      // A value that parses but is not a list would make push throw, and the
      // jobs after this one would stay marked as running for ever.
      logs = Array.isArray(parsed) ? parsed : [];
    } catch {
      logs = [];
    }
    logs.push({
      timestamp: now,
      stage: "pipeline",
      status: "failed",
      message: "The app was closed while this analysis was running. Run it again to finish.",
    });
    // The stage it was in failed with it, and the ones it never reached will not
    // run: as completeJob records for a run that stopped short (QA-056, QA-063).
    let stages: Record<string, unknown> = {};
    try {
      const parsed = JSON.parse(row.stages_json ?? "{}") as unknown;
      stages = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch {
      stages = {};
    }
    const settled = Object.fromEntries(
      Object.entries(stages).map(([stageId, stageStatus]) => [
        stageId,
        stageStatus === "running" ? "failed" : stageStatus === "pending" ? "skipped" : stageStatus,
      ])
    );
    db.prepare(
      "UPDATE analysis_jobs SET status = 'failed', ended_at = ?, logs_json = ?, stages_json = ? WHERE id = ?"
      // SR-65: the logs are still scrubbed on the way in.
    ).run(now, scrubSecrets(JSON.stringify(logs)), JSON.stringify(settled), row.id);
  }
  return rows.length;
};

export const getLatestJob = (
  db: Database.Database,
  projectId: string
): JobRecord | null => {
  const row = db
    .prepare(
      `SELECT id, project_id, status, started_at, ended_at, logs_json, stages_json
       FROM analysis_jobs
       WHERE project_id = ?
       ORDER BY started_at DESC, rowid DESC
       LIMIT 1`
    )
    .get(projectId) as
    | {
        id: string;
        project_id: string;
        status: string;
        started_at: string;
        ended_at: string | null;
        logs_json: string;
        stages_json: string;
      }
    | undefined;

  if (!row) {
    return null;
  }

  return parseJobRow(row);
};

export const listJobs = (
  db: Database.Database,
  projectId: string
): JobSummary[] => {
  const rows = db
    .prepare(
      `SELECT id, project_id, status, started_at, ended_at
       FROM analysis_jobs
       WHERE project_id = ?
       ORDER BY started_at DESC, rowid DESC`
    )
    .all(projectId) as {
    id: string;
    project_id: string;
    status: string;
    started_at: string;
    ended_at: string | null;
  }[];

  return rows.map((row) => ({
    id: row.id,
    projectId: row.project_id,
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at,
  }));
};

export const getJobById = (
  db: Database.Database,
  jobId: string
): JobRecord | null => {
  const row = db
    .prepare(
      "SELECT id, project_id, status, started_at, ended_at, logs_json, stages_json FROM analysis_jobs WHERE id = ?"
    )
    .get(jobId) as
    | {
        id: string;
        project_id: string;
        status: string;
        started_at: string;
        ended_at: string | null;
        logs_json: string;
        stages_json: string;
      }
    | undefined;

  if (!row) {
    return null;
  }

  return parseJobRow(row);
};

export const getJob = (db: Database.Database, jobId: string): JobRecord => {
  const row = db
    .prepare(
      "SELECT id, project_id, status, started_at, ended_at, logs_json, stages_json FROM analysis_jobs WHERE id = ?"
    )
    .get(jobId) as {
    id: string;
    project_id: string;
    status: string;
    started_at: string;
    ended_at: string | null;
    logs_json: string;
    stages_json: string;
  };

  if (!row) {
    throw new Error("Job not found");
  }

  return parseJobRow(row);
};

const parseJobRow = (row: {
  id: string;
  project_id: string;
  status: string;
  started_at: string;
  ended_at: string | null;
  logs_json: string;
  stages_json: string;
}): JobRecord => {
  let logs: JobLogEntry[] = [];
  let stages: Record<string, string> = {};

  try {
    // SR-65: also rows written before keys were scrubbed on the way in.
    const parsedLogs = JSON.parse(scrubSecrets(row.logs_json)) as unknown;
    logs = Array.isArray(parsedLogs) ? (parsedLogs as JobLogEntry[]) : [];
  } catch {
    logs = [];
  }

  try {
    stages = asObject(JSON.parse(row.stages_json)) as Record<string, string>;
  } catch {
    stages = {};
  }

  return {
    id: row.id,
    projectId: row.project_id,
    status: row.status,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    logs,
    stages,
  };
};

/** A parsed JSON value as a plain object, or an empty one if it is anything else. */
const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** A stored row's JSON as an object, or null when it cannot be read as one. */
const parseRowJson = (dataJson: string): Record<string, unknown> | null => {
  try {
    const parsed = JSON.parse(dataJson) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

export const getDraft = (
  db: Database.Database,
  projectId: string
): DraftRecord | null => {
  const row = db
    .prepare("SELECT data_json, updated_at FROM idea_drafts WHERE project_id = ?")
    .get(projectId) as { data_json: string; updated_at: string } | undefined;

  if (!row) {
    return null;
  }

  let parsed: DraftInput = {
    title: "",
    summary: "",
    description: "",
    constraints: "",
    assumptions: "",
    targetUsers: "",
    environment: "",
  };

  try {
    // Merged over the defaults: a draft saved by an older build may lack fields
    // added since, and DraftRecord promises every one of them as a string.
    parsed = { ...parsed, ...asObject(JSON.parse(row.data_json)) } as DraftInput;
  } catch {
    return null;
  }

  return {
    id: projectId,
    projectId,
    updatedAt: row.updated_at,
    ...parsed,
  };
};

export const getParsedIdea = (
  db: Database.Database,
  projectId: string
): ParsedIdeaRecord | null => {
  const row = db
    .prepare("SELECT data_json, updated_at FROM parsed_ideas WHERE project_id = ?")
    .get(projectId) as { data_json: string; updated_at: string } | undefined;

  if (!row) {
    return null;
  }

  let parsed: ParsedIdeaInput = {
    title: "",
    summary: "",
    constraints: [],
    assumptions: [],
    targetUsers: [],
    environment: [],
    risks: [],
  };

  try {
    parsed = { ...parsed, ...asObject(JSON.parse(row.data_json)) } as ParsedIdeaInput;
  } catch {
    return null;
  }

  return {
    projectId,
    updatedAt: row.updated_at,
    ...parsed,
  };
};

export const saveParsedIdea = (
  db: Database.Database,
  projectId: string,
  input: ParsedIdeaInput
): ParsedIdeaRecord => {
  const now = new Date().toISOString();
  // JSON.stringify(undefined) is undefined, not "undefined", so a missing input
  // used to reach SQLite as a absent bind parameter and surface the driver's
  // "Too few parameter values were provided" — a message that points at the
  // database rather than at the caller's mistake.
  if (!input || typeof input !== "object") {
    throw new Error("A parsed idea object is required (title, summary, constraints, assumptions, targetUsers, environment, risks).");
  }
  const dataJson = JSON.stringify(input);

  db.prepare(
    `INSERT INTO parsed_ideas (project_id, data_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(project_id)
     DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`
  ).run(projectId, dataJson, now);

  db.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(now, projectId);

  return {
    projectId,
    updatedAt: now,
    ...input,
  };
};

export const saveEvidence = (
  db: Database.Database,
  projectId: string,
  payload: unknown
): EvidenceRecord => {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const dataJson = JSON.stringify(payload);

  db.prepare(
    "INSERT INTO evidence (id, project_id, data_json, created_at) VALUES (?, ?, ?, ?)"
  ).run(id, projectId, dataJson, now);

  db.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(now, projectId);

  return {
    id,
    projectId,
    dataJson,
    createdAt: now,
  };
};

const parseReportPayload = (dataJson: string): ReportPayload | null => {
  try {
    // SR-65: also reports saved before keys were scrubbed on the way in.
    const parsed = JSON.parse(scrubSecrets(dataJson)) as ReportPayload;
    if (!parsed || parsed.reportVersion !== 1) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
};

export const saveReport = (
  db: Database.Database,
  projectId: string,
  jobId: string,
  payload: ReportPayload
): ReportSnapshot => {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  // SR-65: a report can quote a server's error (a failed simulation's summary).
  const dataJson = scrubSecrets(JSON.stringify(payload));

  db.prepare(
    "INSERT INTO analysis_reports (id, project_id, job_id, data_json, created_at) VALUES (?, ?, ?, ?, ?)"
  ).run(id, projectId, jobId, dataJson, createdAt);

  db.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(
    createdAt,
    projectId
  );

  return {
    id,
    projectId,
    jobId,
    createdAt,
    payload,
  };
};

export const getLatestReport = (
  db: Database.Database,
  projectId: string
): ReportSnapshot | null => {
  const row = db
    .prepare(
      // The project's latest report is the newest version of the report of
      // its latest analysis. Re-saving an older analysis's report (a build plan
      // added from run history) makes it newer, not the latest analysis.
      `SELECT r.id, r.job_id, r.data_json, r.created_at
       FROM analysis_reports r
       LEFT JOIN analysis_jobs j ON j.id = r.job_id
       WHERE r.project_id = ?
       ORDER BY COALESCE(j.started_at, r.created_at) DESC, j.rowid DESC,
                r.created_at DESC, r.rowid DESC
       LIMIT 1`
    )
    .get(projectId) as
    | { id: string; job_id: string; data_json: string; created_at: string }
    | undefined;

  if (!row) {
    return null;
  }

  const payload = parseReportPayload(row.data_json);
  if (!payload) {
    return null;
  }

  return {
    id: row.id,
    projectId,
    jobId: row.job_id,
    createdAt: row.created_at,
    payload,
  };
};

export const getReportByJob = (
  db: Database.Database,
  jobId: string
): ReportSnapshot | null => {
  const row = db
    .prepare(
      // A job's report is updated by saving it again (build plan, SOPs,
      // assumption map), which adds a row. The newest one is the report.
      `SELECT id, project_id, job_id, data_json, created_at FROM analysis_reports
       WHERE job_id = ?
       ORDER BY created_at DESC, rowid DESC
       LIMIT 1`
    )
    .get(jobId) as
    | {
        id: string;
        project_id: string;
        job_id: string;
        data_json: string;
        created_at: string;
      }
    | undefined;

  if (!row) {
    return null;
  }

  const payload = parseReportPayload(row.data_json);
  if (!payload) {
    return null;
  }

  return {
    id: row.id,
    projectId: row.project_id,
    jobId: row.job_id,
    createdAt: row.created_at,
    payload,
  };
};

export const saveReportMedia = (
  db: Database.Database,
  input: Omit<ReportMediaRecord, "id" | "createdAt">
): ReportMediaRecord => {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  db.prepare(
    `INSERT INTO report_media
     (id, project_id, job_id, kind, label, mime, file_path, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.projectId,
    input.jobId,
    input.kind,
    input.label,
    input.mime,
    input.filePath,
    createdAt
  );

  db.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(
    createdAt,
    input.projectId
  );

  return {
    id,
    projectId: input.projectId,
    jobId: input.jobId,
    kind: input.kind,
    label: input.label,
    mime: input.mime,
    filePath: input.filePath,
    createdAt,
  };
};

/**
 * Removes a job's media entries for one file, so re-exporting a file that
 * keeps its name replaces its entry instead of adding a duplicate.
 * Returns how many entries were removed.
 */
export const deleteReportMediaForFile = (
  db: Database.Database,
  jobId: string,
  filePath: string
): number =>
  db.prepare("DELETE FROM report_media WHERE job_id = ? AND file_path = ?").run(jobId, filePath).changes;

export const listReportMedia = (
  db: Database.Database,
  jobId: string
): ReportMediaRecord[] => {
  const rows = db
    .prepare(
      `SELECT id, project_id, job_id, kind, label, mime, file_path, created_at
       FROM report_media
       WHERE job_id = ?
       ORDER BY created_at DESC`
    )
    .all(jobId) as {
    id: string;
    project_id: string;
    job_id: string;
    kind: ReportMediaKind;
    label: string;
    mime: string;
    file_path: string;
    created_at: string;
  }[];

  return rows.map((row) => ({
    id: row.id,
    projectId: row.project_id,
    jobId: row.job_id,
    kind: row.kind as ReportMediaRecord["kind"],
    label: row.label,
    mime: row.mime,
    filePath: row.file_path,
    createdAt: row.created_at,
  }));
};

export const listProjectMedia = (
  db: Database.Database,
  projectId: string
): ReportMediaRecord[] => {
  if (!projectId) {
    return [];
  }
  const rows = db
    .prepare(
      `SELECT id, project_id, job_id, kind, label, mime, file_path, created_at
       FROM report_media
       WHERE project_id = ?
       ORDER BY created_at DESC`
    )
    .all(projectId) as {
    id: string;
    project_id: string;
    job_id: string;
    kind: ReportMediaKind;
    label: string;
    mime: string;
    file_path: string;
    created_at: string;
  }[];

  return rows.map((row) => ({
    id: row.id,
    projectId: row.project_id,
    jobId: row.job_id,
    kind: row.kind as ReportMediaRecord["kind"],
    label: row.label,
    mime: row.mime,
    filePath: row.file_path,
    createdAt: row.created_at,
  }));
};

export const saveExportBundle = (
  db: Database.Database,
  input: { projectId: string; jobId: string; format: "zip" | "folder"; filePath: string }
): ExportBundleRecord => {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO export_bundles (id, project_id, job_id, format, file_path, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, input.projectId, input.jobId, input.format, input.filePath, createdAt);
  return {
    id,
    projectId: input.projectId,
    jobId: input.jobId,
    format: input.format,
    filePath: input.filePath,
    createdAt,
  };
};

export const listExportBundles = (
  db: Database.Database,
  projectId: string
): ExportBundleRecord[] => {
  if (!projectId) {
    return [];
  }
  const rows = db
    .prepare(
      `SELECT id, project_id, job_id, format, file_path, created_at
       FROM export_bundles
       WHERE project_id = ?
       ORDER BY created_at DESC`
    )
    .all(projectId) as {
    id: string;
    project_id: string;
    job_id: string;
    format: "zip" | "folder";
    file_path: string;
    created_at: string;
  }[];

  return rows.map((row) => ({
    id: row.id,
    projectId: row.project_id,
    jobId: row.job_id,
    format: row.format,
    filePath: row.file_path,
    createdAt: row.created_at,
  }));
};


export const listSimulationAttempts = (
  db: Database.Database,
  projectId: string
): SimulationAttemptRecord[] => {
  if (!projectId) {
    return [];
  }
  const rows = db
    .prepare(
      `SELECT id, project_id, signature, data_json, created_at
       FROM simulation_attempts
       WHERE project_id = ?
       ORDER BY created_at DESC`
    )
    .all(projectId) as {
    id: string;
    project_id: string;
    signature: string;
    data_json: string;
    created_at: string;
  }[];
  return rows.flatMap((row) => {
    const parsed = parseRowJson(row.data_json) as {
      label: string;
      hypothesis: string;
      approach: string;
      viability: number;
      blockers: string[];
      nextSteps: string[];
    } | null;
    if (!parsed) return [];
    return {
      id: row.id,
      projectId: row.project_id,
      signature: row.signature,
      createdAt: row.created_at,
      label: parsed.label,
      hypothesis: parsed.hypothesis,
      approach: parsed.approach,
      viability: parsed.viability,
      blockers: parsed.blockers ?? [],
      nextSteps: parsed.nextSteps ?? [],
    };
  });
};

export const saveSimulationAttempts = (
  db: Database.Database,
  projectId: string,
  attempts: {
    label: string;
    hypothesis: string;
    approach: string;
    viability: number;
    blockers: string[];
    nextSteps: string[];
  }[]
) => {
  if (!projectId || attempts.length === 0) {
    return;
  }
  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO simulation_attempts
      (id, project_id, signature, data_json, created_at)
     VALUES (?, ?, ?, ?, ?)`
  );
  const transaction = db.transaction(() => {
    for (const attempt of attempts) {
      const signature = buildAttemptSignature(attempt.label, attempt.approach);
      const id = crypto.randomUUID();
      insert.run(id, projectId, signature, JSON.stringify(attempt), now);
    }
  });
  transaction();
};

export const listSimulationProviders = (db: Database.Database): SimulationProviderRecord[] => {
  const rows = db
    .prepare(
      `SELECT id, name, base_url, api_key, created_at, updated_at
       FROM simulation_providers
       ORDER BY updated_at DESC`
    )
    .all() as {
    id: string;
    name: string;
    base_url: string;
    api_key: string | null;
    created_at: string;
    updated_at: string;
  }[];
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    apiKey: revealLocalSecret(row.api_key ?? undefined),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
};

export const getSimulationProvider = (
  db: Database.Database,
  id: string
): SimulationProviderRecord | null => {
  if (!id) {
    return null;
  }
  const row = db
    .prepare(
      `SELECT id, name, base_url, api_key, created_at, updated_at
       FROM simulation_providers
       WHERE id = ?`
    )
    .get(id) as
    | {
        id: string;
        name: string;
        base_url: string;
        api_key: string | null;
        created_at: string;
        updated_at: string;
      }
    | undefined;
  if (!row) {
    return null;
  }
  return {
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    apiKey: revealLocalSecret(row.api_key ?? undefined),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

export const saveSimulationProvider = (
  db: Database.Database,
  input: {
    id?: string;
    name: string;
    baseUrl: string;
    apiKey?: string;
  }
): SimulationProviderRecord => {
  const now = new Date().toISOString();
  const id = input.id ?? crypto.randomUUID();
  const existing = db
    .prepare(`SELECT created_at FROM simulation_providers WHERE id = ?`)
    .get(id) as { created_at: string } | undefined;
  const createdAt = existing?.created_at ?? now;
  db.prepare(
    `INSERT OR REPLACE INTO simulation_providers
      (id, name, base_url, api_key, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, input.name, input.baseUrl, protectLocalSecret(input.apiKey) ?? null, createdAt, now);
  checkpointSecrets(db);
  return {
    id,
    name: input.name,
    baseUrl: input.baseUrl,
    apiKey: input.apiKey,
    createdAt,
    updatedAt: now,
  };
};

export const deleteSimulationProvider = (db: Database.Database, id: string) => {
  if (!id) {
    return;
  }
  db.prepare(`DELETE FROM simulation_providers WHERE id = ?`).run(id);
  checkpointSecrets(db);
};

export const listExperiments = (
  db: Database.Database,
  projectId: string,
  jobId?: string
): ExperimentEntry[] => {
  if (!projectId) {
    return [];
  }
  const rows = db
    .prepare(
      `SELECT id, project_id, job_id, data_json, created_at, updated_at
       FROM experiments
       WHERE project_id = ? ${jobId ? "AND job_id = ?" : ""}
       ORDER BY updated_at DESC`
    )
    .all(jobId ? [projectId, jobId] : [projectId]) as {
    id: string;
    project_id: string;
    job_id: string;
    data_json: string;
    created_at: string;
    updated_at: string;
  }[];
  return rows.flatMap((row) => {
    const parsed = parseRowJson(row.data_json) as Omit<
      ExperimentEntry,
      "id" | "projectId" | "jobId" | "createdAt" | "updatedAt"
    > | null;
    if (!parsed) return [];
    return {
      id: row.id,
      projectId: row.project_id,
      jobId: row.job_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      title: parsed.title,
      status: parsed.status,
      hypothesis: parsed.hypothesis,
      approach: parsed.approach,
      successCriteria: parsed.successCriteria,
      costEstimate: parsed.costEstimate,
      outcome: parsed.outcome,
      impact: parsed.impact,
      notes: parsed.notes,
    };
  });
};

export const saveExperiment = (
  db: Database.Database,
  entry: Omit<ExperimentEntry, "createdAt" | "updatedAt">
): ExperimentEntry => {
  const now = new Date().toISOString();
  const existing = db
    .prepare(
      "SELECT id, created_at FROM experiments WHERE id = ? AND project_id = ?"
    )
    .get(entry.id, entry.projectId) as { id: string; created_at: string } | undefined;
  const createdAt = existing?.created_at ?? now;
  const payload = JSON.stringify({
    title: entry.title,
    status: entry.status,
    hypothesis: entry.hypothesis,
    approach: entry.approach,
    successCriteria: entry.successCriteria,
    costEstimate: entry.costEstimate,
    outcome: entry.outcome,
    impact: entry.impact,
    notes: entry.notes,
  });
  db.prepare(
    `INSERT INTO experiments (id, project_id, job_id, data_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       data_json = excluded.data_json,
       updated_at = excluded.updated_at`
  ).run(entry.id, entry.projectId, entry.jobId, payload, createdAt, now);
  return {
    ...entry,
    createdAt,
    updatedAt: now,
  };
};

export const listDecisionLog = (
  db: Database.Database,
  projectId: string,
  jobId?: string
): DecisionLogEntry[] => {
  if (!projectId) {
    return [];
  }
  const rows = db
    .prepare(
      `SELECT id, project_id, job_id, data_json, created_at
       FROM decision_log
       WHERE project_id = ? ${jobId ? "AND job_id = ?" : ""}
       ORDER BY created_at DESC`
    )
    .all(jobId ? [projectId, jobId] : [projectId]) as {
    id: string;
    project_id: string;
    job_id: string;
    data_json: string;
    created_at: string;
  }[];
  return rows.flatMap((row) => {
    const parsed = parseRowJson(row.data_json) as Omit<
      DecisionLogEntry,
      "id" | "projectId" | "jobId" | "createdAt"
    > | null;
    if (!parsed) return [];
    return {
      id: row.id,
      projectId: row.project_id,
      jobId: row.job_id,
      createdAt: row.created_at,
      decision: parsed.decision,
      owner: parsed.owner,
      status: parsed.status,
      rationale: parsed.rationale,
    };
  });
};

export const addDecisionLogEntry = (
  db: Database.Database,
  entry: Omit<DecisionLogEntry, "id" | "createdAt">
): DecisionLogEntry => {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const payload = JSON.stringify({
    decision: entry.decision,
    owner: entry.owner,
    status: entry.status,
    rationale: entry.rationale,
  });
  db.prepare(
    `INSERT INTO decision_log (id, project_id, job_id, data_json, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(id, entry.projectId, entry.jobId, payload, createdAt);
  return {
    id,
    createdAt,
    ...entry,
  };
};

export const getPatentCache = (
  db: Database.Database,
  query: string,
  maxAgeHours = 72
): EvidenceHit[] | null => {
  const row = db
    .prepare(
      `SELECT results_json, created_at
       FROM patent_cache
       WHERE query = ?`
    )
    .get(query) as { results_json: string; created_at: string } | undefined;
  if (!row) {
    return null;
  }
  const createdAt = new Date(row.created_at).getTime();
  if (Number.isNaN(createdAt)) {
    return null;
  }
  const maxAgeMs = maxAgeHours * 60 * 60 * 1000;
  if (Date.now() - createdAt > maxAgeMs) {
    return null;
  }
  const now = new Date().toISOString();
  db.prepare("UPDATE patent_cache SET last_used_at = ? WHERE query = ?").run(
    now,
    query
  );
  return parseEvidenceHits(row.results_json);
};

export const savePatentCache = (
  db: Database.Database,
  query: string,
  results: EvidenceHit[]
) => {
  const now = new Date().toISOString();
  const data = JSON.stringify(results ?? []);
  db.prepare(
    `INSERT INTO patent_cache (query, results_json, created_at, last_used_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(query) DO UPDATE SET
       results_json = excluded.results_json,
       created_at = excluded.created_at,
       last_used_at = excluded.last_used_at`
  ).run(query, data, now, now);
};

const parseEvidenceHits = (dataJson: string): EvidenceHit[] => {
  try {
    const parsed = JSON.parse(dataJson);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed
      .map((item): EvidenceHit | null => {
        if (!item || typeof item !== "object") {
          return null;
        }
        const hit = item as EvidenceHit;
        if (!hit.id || !hit.title) {
          return null;
        }
        return {
          id: hit.id,
          title: hit.title,
          snippet: hit.snippet ?? "",
          ...(hit.url ? { url: hit.url } : {}),
          score: hit.score ?? 0,
        };
      })
      .filter((item): item is EvidenceHit => item !== null);
  } catch {
    return [];
  }
};

export const listEvidenceSnapshots = (
  db: Database.Database,
  projectId: string
): EvidenceSnapshot[] => {
  const rows = db
    .prepare(
      "SELECT id, data_json, created_at FROM evidence WHERE project_id = ? ORDER BY created_at DESC"
    )
    .all(projectId) as { id: string; data_json: string; created_at: string }[];

  return rows.map((row) => ({
    id: row.id,
    projectId,
    createdAt: row.created_at,
    hits: parseEvidenceHits(row.data_json),
  }));
};

export const getProjectSettings = (
  db: Database.Database,
  projectId: string
): ProjectSettingsRecord => {
  const row = db
    .prepare("SELECT disclaimer_accepted_at FROM project_settings WHERE project_id = ?")
    .get(projectId) as { disclaimer_accepted_at: string | null } | undefined;

  return {
    projectId,
    disclaimerAcceptedAt: row?.disclaimer_accepted_at ?? null,
  };
};

export const acceptDisclaimer = (
  db: Database.Database,
  projectId: string
): ProjectSettingsRecord => {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO project_settings (project_id, disclaimer_accepted_at)
     VALUES (?, ?)
     ON CONFLICT(project_id)
     DO UPDATE SET disclaimer_accepted_at = excluded.disclaimer_accepted_at`
  ).run(projectId, now);

  db.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(now, projectId);

  return {
    projectId,
    disclaimerAcceptedAt: now,
  };
};

export const saveDraft = (
  db: Database.Database,
  projectId: string,
  input: DraftInput
): DraftRecord => {
  const now = new Date().toISOString();
  // JSON.stringify(undefined) is undefined, not "undefined", so a missing input
  // used to reach SQLite as a absent bind parameter and surface the driver's
  // "Too few parameter values were provided" — a message that points at the
  // database rather than at the caller's mistake. It names a draft's fields,
  // not a parsed idea's (QA-062).
  if (!input || typeof input !== "object") {
    throw new Error("A draft object is required (title, summary, description, constraints, assumptions, targetUsers, environment).");
  }
  const dataJson = JSON.stringify(input);

  db.prepare(
    `INSERT INTO idea_drafts (project_id, data_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(project_id)
     DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`
  ).run(projectId, dataJson, now);

  db.prepare("UPDATE projects SET updated_at = ? WHERE id = ?").run(now, projectId);

  return {
    id: projectId,
    projectId,
    updatedAt: now,
    ...input,
  };
};

// ---------------------------------------------------------- Simulator Lab runs

/**
 * A stored run's status: the contract's SimLabJobStatus plus the two states only
 * storage needs. "completed" is a run that stopped for one of its stop reasons;
 * "resumable" is a running or paused run the app was closed under, which can
 * pick up from its checkpoint.
 */
export type SimLabRunStatus = SimLabJobStatus | "completed" | "resumable";

/** A stored run: a SimLabJob with the widened status, and when it ended. */
/**
 * What the seed read out of the report, as stored. Declared structurally
 * rather than imported from simlab/seed.ts so that the storage layer does not
 * depend on the lab, and inline (not as named aliases) because
 * renderer-contract.test.ts compares a union of object types by the name the
 * checker prints for it.
 */
export type SimLabRunSeedContext = {
  kind: "cost" | "route-blocker" | "route-gap" | "unmeasurable-blocker";
  label: string;
  detail: string;
  measurement?: { name: string; value: number | null; unit: string; provenance: string };
};

export type SimLabRunSeedBlocker = {
  targetId: string;
  metric: string;
  bestCase: number | null;
  shortfallKind: "multiple" | "unreachable" | "not-computable";
  shortByMultiple: number | null;
};

export type SimLabRunSeedDesignConstraint = {
  source: string;
  overlap: "low" | "medium" | "high";
  detail: string;
  routeAround: string;
};

/** A change screening threw out, with the figures that justified it. */
export type SimLabRejectionRecord = {
  id: string;
  runId: string;
  candidate: string;
  stage: string;
  /** Only a surrogate predicts these; null on any other rejection. */
  predictedMargin: number | null;
  surrogateUncertainty: number | null;
  reason: string;
  createdAt: string;
};

export type SimLabRunRecord = Omit<SimLabJob, "status"> & {
  status: SimLabRunStatus;
  endedAt: string | null;
  /** What the seed read out of the report; absent on a run started without one. */
  context?: SimLabRunSeedContext[];
  blockers?: SimLabRunSeedBlocker[];
  designConstraints?: SimLabRunSeedDesignConstraint[];
};

/** A run that has finished keeps its status; completeSimLabRun is the only way in. */
const FINAL_SIMLAB_STATUSES = new Set<SimLabRunStatus>(["completed", "failed"]);

const EMPTY_SIMLAB_BUDGETS: SimLabBudgetsUsed = {
  wallClockMs: 0,
  modelCalls: 0,
  attempts: 0,
  expensiveEvaluations: 0,
};

const EMPTY_SIMLAB_METRICS: SimLabMetrics = {
  attempts: 0,
  expensiveEvaluationsSavedByScreening: 0,
  archiveCellsFilled: 0,
  bestSoFarHistory: [],
  roundsSinceLastImprovement: 0,
};

type SimLabRunRow = {
  id: string;
  project_id: string;
  job_id: string;
  report_id: string;
  status: string;
  preset: string;
  caps_json: string;
  targets_json: string;
  budgets_used_json: string;
  checkpoint_json: string | null;
  metrics_json: string;
  context_json: string | null;
  blockers_json: string | null;
  design_constraints_json: string | null;
  stop_reason: string | null;
  error: string | null;
  started_at: string;
  updated_at: string;
  ended_at: string | null;
};

const SIMLAB_RUN_COLUMNS = `id, project_id, job_id, report_id, status, preset, caps_json, targets_json,
  budgets_used_json, checkpoint_json, metrics_json, context_json, blockers_json, design_constraints_json,
  stop_reason, error, started_at, updated_at, ended_at`;

/** A run row as a record, or null if its stored JSON cannot be read. */
const parseSimLabRunRow = (row: SimLabRunRow): SimLabRunRecord | null => {
  try {
    const record: SimLabRunRecord = {
      id: row.id,
      projectId: row.project_id,
      source: { jobId: row.job_id, reportId: row.report_id },
      status: row.status as SimLabRunStatus,
      preset: row.preset as SimLabPreset,
      caps: JSON.parse(row.caps_json) as SimLabCaps,
      targets: JSON.parse(row.targets_json) as SimLabTarget[],
      budgetsUsed: JSON.parse(row.budgets_used_json) as SimLabBudgetsUsed,
      metrics: JSON.parse(row.metrics_json) as SimLabMetrics,
      checkpoint: row.checkpoint_json === null ? null : (JSON.parse(row.checkpoint_json) as SimLabCheckpoint),
      stopReason: row.stop_reason === null ? null : (JSON.parse(row.stop_reason) as SimLabStopReason),
      createdAt: row.started_at,
      updatedAt: row.updated_at,
      endedAt: row.ended_at,
    };
    if (row.error !== null) record.error = row.error;
    // Absent rather than empty when the run was started without a seed: an
    // empty list would claim the seed looked and found nothing.
    if (row.context_json !== null) record.context = JSON.parse(row.context_json) as SimLabRunSeedContext[];
    if (row.blockers_json !== null) record.blockers = JSON.parse(row.blockers_json) as SimLabRunSeedBlocker[];
    if (row.design_constraints_json !== null) {
      record.designConstraints = JSON.parse(row.design_constraints_json) as SimLabRunSeedDesignConstraint[];
    }
    return record;
  } catch {
    return null;
  }
};

/** The run, or null if there is none or it cannot be read. */
export const getSimLabRun = (db: Database.Database, runId: string): SimLabRunRecord | null => {
  const row = db.prepare(`SELECT ${SIMLAB_RUN_COLUMNS} FROM simlab_runs WHERE id = ?`).get(runId) as
    | SimLabRunRow
    | undefined;
  return row ? parseSimLabRunRow(row) : null;
};

const requireSimLabRun = (db: Database.Database, runId: string): SimLabRunRecord => {
  const run = getSimLabRun(db, runId);
  if (!run) {
    throw new Error(`Simulator Lab run "${runId}" not found`);
  }
  return run;
};

/** Starts a run record, queued, with nothing spent and no checkpoint yet. */
export const createSimLabRun = (
  db: Database.Database,
  input: {
    projectId: string;
    source: SimLabJobSource;
    preset: SimLabPreset;
    caps: SimLabCaps;
    targets: SimLabTarget[];
    /** What the seed read out of the report, when the run was seeded from one. */
    context?: SimLabRunSeedContext[];
    blockers?: SimLabRunSeedBlocker[];
    designConstraints?: SimLabRunSeedDesignConstraint[];
  }
): SimLabRunRecord => {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO simlab_runs (${SIMLAB_RUN_COLUMNS})
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.projectId,
    input.source.jobId,
    input.source.reportId,
    "queued",
    input.preset,
    JSON.stringify(input.caps),
    JSON.stringify(input.targets),
    JSON.stringify(EMPTY_SIMLAB_BUDGETS),
    null,
    JSON.stringify(EMPTY_SIMLAB_METRICS),
    input.context === undefined ? null : JSON.stringify(input.context),
    input.blockers === undefined ? null : JSON.stringify(input.blockers),
    input.designConstraints === undefined ? null : JSON.stringify(input.designConstraints),
    null,
    null,
    now,
    now,
    null
  );
  return requireSimLabRun(db, id);
};

/**
 * Records a change screening threw out. The reason can quote a lab's words, so
 * it goes through scrubSecrets like every other stored message.
 */
export const appendSimLabRejection = (
  db: Database.Database,
  rejection: {
    runId: string;
    candidate: string;
    stage: string;
    predictedMargin?: number | null;
    surrogateUncertainty?: number | null;
    reason: string;
  }
): SimLabRejectionRecord => {
  requireSimLabRun(db, rejection.runId);
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  // A non-finite margin cannot be stored as a number and must not become 0,
  // which would read as "predicted to land exactly on target".
  const asNumber = (value: number | null | undefined) =>
    typeof value === "number" && Number.isFinite(value) ? value : null;
  db.prepare(
    `INSERT INTO simlab_rejections (id, run_id, candidate, stage, predicted_margin, surrogate_uncertainty, reason, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    rejection.runId,
    rejection.candidate,
    rejection.stage,
    asNumber(rejection.predictedMargin),
    asNumber(rejection.surrogateUncertainty),
    scrubSecrets(rejection.reason),
    now
  );
  return {
    id,
    runId: rejection.runId,
    candidate: rejection.candidate,
    stage: rejection.stage,
    predictedMargin: asNumber(rejection.predictedMargin),
    surrogateUncertainty: asNumber(rejection.surrogateUncertainty),
    reason: scrubSecrets(rejection.reason),
    createdAt: now,
  };
};

/** A run's screening rejections, oldest first. */
export const listSimLabRejections = (db: Database.Database, runId: string): SimLabRejectionRecord[] => {
  const rows = db
    .prepare(
      `SELECT id, run_id, candidate, stage, predicted_margin, surrogate_uncertainty, reason, created_at
       FROM simlab_rejections WHERE run_id = ? ORDER BY created_at, rowid`
    )
    .all(runId) as {
    id: string;
    run_id: string;
    candidate: string;
    stage: string;
    predicted_margin: number | null;
    surrogate_uncertainty: number | null;
    reason: string;
    created_at: string;
  }[];
  return rows.map((row) => ({
    id: row.id,
    runId: row.run_id,
    candidate: row.candidate,
    stage: row.stage,
    predictedMargin: row.predicted_margin,
    surrogateUncertainty: row.surrogate_uncertainty,
    reason: row.reason,
    createdAt: row.created_at,
  }));
};

/** A project's runs, newest first. A run whose stored JSON cannot be read is left out. */
export const listSimLabRuns = (db: Database.Database, projectId: string): SimLabRunRecord[] => {
  const rows = db
    .prepare(
      `SELECT ${SIMLAB_RUN_COLUMNS} FROM simlab_runs WHERE project_id = ? ORDER BY started_at DESC, rowid DESC`
    )
    .all(projectId) as SimLabRunRow[];
  return rows.map(parseSimLabRunRow).filter((run): run is SimLabRunRecord => run !== null);
};

/** Records a finished attempt against its run (attempt.jobId). */
export const appendSimLabAttempt = (db: Database.Database, attempt: SimLabAttempt): SimLabAttempt => {
  requireSimLabRun(db, attempt.jobId);
  // SR-65: an attempt's reason can quote a lab's error, which can quote a key.
  db.prepare(
    `INSERT INTO simlab_attempts (id, run_id, round, attempt_json, decision, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(attempt.id, attempt.jobId, attempt.round, scrubSecrets(JSON.stringify(attempt)), attempt.decision, new Date().toISOString());
  return attempt;
};

/** A run's attempts in the order they were appended. An attempt that cannot be read is left out. */
export const listSimLabAttempts = (db: Database.Database, runId: string): SimLabAttempt[] => {
  const rows = db
    .prepare("SELECT attempt_json FROM simlab_attempts WHERE run_id = ? ORDER BY rowid")
    .all(runId) as { attempt_json: string }[];
  return rows.flatMap((row) => {
    try {
      return [JSON.parse(row.attempt_json) as SimLabAttempt];
    } catch {
      return [];
    }
  });
};

/**
 * Replaces the run's checkpoint, and with it the metrics and budgets used as of
 * that checkpoint, so a resumed run starts from consistent numbers.
 */
export const saveSimLabCheckpoint = (
  db: Database.Database,
  runId: string,
  checkpoint: SimLabCheckpoint,
  metrics: SimLabMetrics
): SimLabRunRecord => {
  const run = requireSimLabRun(db, runId);
  // A worker can finish and still have one last checkpoint in flight. The
  // finished run is the record of what happened, so it is left as it is,
  // the same way updateSimLabStatus leaves one alone.
  if (FINAL_SIMLAB_STATUSES.has(run.status)) {
    return run;
  }
  db.prepare(
    `UPDATE simlab_runs
     SET checkpoint_json = ?, metrics_json = ?, budgets_used_json = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    JSON.stringify(checkpoint),
    JSON.stringify(metrics),
    JSON.stringify(checkpoint.budgetsUsed),
    new Date().toISOString(),
    runId
  );
  return requireSimLabRun(db, runId);
};

/**
 * Moves a run between queued, running, paused, stopped and resumable. Finishing
 * a run goes through completeSimLabRun, and a finished run is not rewritten.
 */
export const updateSimLabStatus = (
  db: Database.Database,
  runId: string,
  status: SimLabRunStatus
): SimLabRunRecord => {
  if (FINAL_SIMLAB_STATUSES.has(status)) {
    throw new Error(`Finish a Simulator Lab run with completeSimLabRun, not by setting "${status}".`);
  }
  const run = requireSimLabRun(db, runId);
  if (FINAL_SIMLAB_STATUSES.has(run.status)) {
    return run;
  }
  db.prepare("UPDATE simlab_runs SET status = ?, updated_at = ? WHERE id = ?").run(
    status,
    new Date().toISOString(),
    runId
  );
  return requireSimLabRun(db, runId);
};

/**
 * Finishes a run: "completed" with the reason it stopped, or "failed" with the
 * error that ended it. A run that has already finished keeps how it finished.
 */
export const completeSimLabRun = (
  db: Database.Database,
  runId: string,
  outcome: { stopReason: SimLabStopReason } | { error: string }
): SimLabRunRecord => {
  const run = requireSimLabRun(db, runId);
  if (FINAL_SIMLAB_STATUSES.has(run.status)) {
    return run;
  }
  const now = new Date().toISOString();
  if ("stopReason" in outcome) {
    db.prepare(
      "UPDATE simlab_runs SET status = 'completed', stop_reason = ?, error = NULL, updated_at = ?, ended_at = ? WHERE id = ?"
    ).run(JSON.stringify(outcome.stopReason), now, now, runId);
  } else {
    // SR-65: the error can quote a lab's or a server's message.
    db.prepare(
      "UPDATE simlab_runs SET status = 'failed', stop_reason = NULL, error = ?, updated_at = ?, ended_at = ? WHERE id = ?"
    ).run(scrubSecrets(outcome.error), now, now, runId);
  }
  return requireSimLabRun(db, runId);
};

/**
 * Called once when the app starts, before any run can be going: a run still
 * marked running or paused was cut off when the app last closed. It becomes
 * resumable and keeps its checkpoint; queued and finished runs are left as they
 * are. Returns how many were marked.
 */
export const markInterruptedSimLabRunsResumable = (db: Database.Database): number =>
  db
    .prepare(
      "UPDATE simlab_runs SET status = 'resumable', updated_at = ? WHERE status IN ('running', 'paused')"
    )
    .run(new Date().toISOString()).changes;
