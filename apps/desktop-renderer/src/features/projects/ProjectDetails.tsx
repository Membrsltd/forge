import React, { useEffect, useRef, useState } from "react";
import "./project-details.css";
import { JobExport } from "./JobExport";
import { JobExportPdf } from "./JobExportPdf";
import { extractJobExplorer } from "./redesignFormat";
import { InfinityLoader } from "../common/InfinityLoader";
import { MeshViewer } from "../common/MeshViewer";
import { FuiOverlay } from "../common/FuiOverlay";
import { notify } from "../../lib/toast";
import { confidenceBand, resolveVerdict } from "../../lib/verdict";
import { firstSentence } from "../../lib/text";
import { Details } from "../common/Details";
import { SummaryCard } from "../common/SummaryCard";

type Project = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  draftUpdatedAt: string | null;
  lastRunAt: string | null;
};

type ParsedIdea = {
  title: string;
  summary: string;
  constraints: string[];
  assumptions: string[];
  targetUsers: string[];
  environment: string[];
  risks: string[];
  updatedAt: string;
};

type JobSummary = {
  id: string;
  projectId: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
};

type JobRecord = JobSummary & {
  logs: {
    timestamp: string;
    stage: string;
    status: string;
    message: string;
  }[];
  stages: Record<string, string>;
};

type BuildTimelineItem = {
  label: string;
  durationWeeks?: number;
  critical?: boolean;
  deliverable?: string;
  dependsOn?: string[];
};

type RoadmapMeta = {
  owner?: string;
  dueDate?: string;
  budget?: number;
  status?: "planned" | "in_progress" | "blocked" | "done";
  notes?: string;
  sop?: {
    steps: string[];
    deliverables?: string[];
    tools?: string[];
    marketActions?: string[];
    qaChecks?: string[];
  };
};

type EvidenceHit = {
  id: string;
  title: string;
  snippet: string;
  url?: string;
  score: number;
};

type EvidenceSnapshot = {
  id: string;
  projectId: string;
  createdAt: string;
  hits: EvidenceHit[];
};

type ReportMedia = {
  id: string;
  projectId: string;
  jobId: string;
  kind: "image" | "video" | "model";
  label: string;
  mime: string;
  filePath: string;
  createdAt: string;
};

type ConceptImage = {
  id: string;
  label: string;
  src: string;
};

type ExperimentEntry = {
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

type DecisionLogEntry = {
  id: string;
  projectId: string;
  jobId: string;
  decision: string;
  owner?: string;
  status?: "approved" | "hold" | "rejected" | "needs-review";
  rationale?: string;
  createdAt: string;
};

type ReportSnapshot = {
  id: string;
  projectId: string;
  jobId: string;
  createdAt: string;
  payload: {
    reportVersion: 1;
    generatedAt: string;
    summary: string;
    scorecard: {
      overall: number;
      technicalPlausibility: number;
      noveltyRisk: number;
      complexity: number;
      costRealism: number;
      assumptionImpact: number;
      rationale?: Record<string, string>;
    };
    assumptions: string[];
    risks: string[];
    evidence: {
      count: number;
      highlights: EvidenceHit[];
    };
    decision?: {
      verdict: "Go" | "Hold" | "No-go";
      confidence: number;
      rationale: string;
      nextSteps: string[];
    };
    prototypePlan: string[];
    cad?: {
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
    simulation?: {
      summary: string;
      findings: string[];
      confidence: number;
      engine?: string;
      engineLabel?: string;
      success?: boolean;
      recommendedPath?: string;
      actionPlan?: string[];
      validationPlan?: string[];
      buildPlan?: string[];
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
      attempts?: {
        label: string;
        hypothesis: string;
        approach: string;
        viability: number;
        blockers: string[];
        nextSteps: string[];
      }[];
    };
    buildPlan?: string[];
    buildTimeline?: {
      label: string;
      durationWeeks?: number;
      deliverable?: string;
      critical?: boolean;
      dependsOn?: string[];
    }[];
    buildBudget?: {
      currency?: string;
      low?: number;
      medium?: number;
      high?: number;
      notes?: string[];
    };
    complianceChecklist?: string[];
    riskBurndown?: {
      stage: string;
      riskRemaining: number;
      note?: string;
    }[];
    supplierScout?: {
      category: string;
      leadTimeWeeks?: number;
      notes?: string;
      vendors?: string[];
    }[];
    executiveBrief?: {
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
    competitiveIntel?: {
      players: string[];
      differentiators: string[];
      priceBands: string[];
    };
    hiringPlan?: {
      phase: string;
      roles: string[];
      headcount: number;
    }[];
    budgetBurn?: {
      phase: string;
      monthlyBurn?: number;
      notes?: string;
    }[];
    scenarioAnalysis?: {
      bestCase: string;
      expectedCase: string;
      worstCase: string;
      sensitivities: string[];
    };
    goToMarket?: {
      positioning?: string;
      targetSegments?: string[];
      channels?: string[];
      launchPlan?: string[];
      marketingAssets?: string[];
      salesMotion?: string[];
      partnerships?: string[];
      successMetrics?: string[];
    };
    pricingStrategy?: {
      model?: string;
      tiers?: string[];
      rationale?: string;
      targetMargins?: string[];
    };
    revenueModel?: {
      streams?: string[];
      unitEconomics?: string[];
      breakEven?: string;
    };
    operationsPlan?: {
      manufacturing?: string[];
      qa?: string[];
      logistics?: string[];
      support?: string[];
    };
    constraintGates?: {
      gate: string;
      status: "pass" | "review" | "risk";
      note?: string;
    }[];
    evidenceCredibility?: {
      score: number;
      tier: "low" | "medium" | "high";
      rationale: string;
    };
    assumptionMap?: {
      assumption: string;
      impact: "low" | "medium" | "high";
      confidence: number;
      evidenceIds: string[];
      mitigation?: string;
    }[];
    ipStrategy?: {
      summary: string;
      claimThemes: string[];
      filingPlan: string[];
      risks: string[];
    };
    roadmapSops?: Record<
      string,
      {
        steps: string[];
        deliverables?: string[];
        tools?: string[];
        marketActions?: string[];
        qaChecks?: string[];
      }
    >;
    labResults?: {
      explorer?: ForgeExplorerReport;
      [key: string]: unknown;
    };
  };
};

type RoadmapDetail = {
  title: string;
  summary: string;
  durationWeeks?: number;
  deliverable?: string;
  dependsOn?: string[];
  critical?: boolean;
  checklist: string[];
  inputs: string[];
  risks: string[];
  outputs: string[];
};

type SimulationProvider = {
  id: string;
  name: string;
  baseUrl: string;
  apiKeyConfigured: boolean;
  createdAt: string;
  updatedAt: string;
};

type ApiConfig = {
  llmProvider: "codex" | "meridian" | "anthropic" | "openai";
  meridianBaseUrl: string;
  meridianModel: string;
  anthropicApiKey: string;
  anthropicModel: string;
  openaiApiKey: string;
  openaiModel: string;
  openaiImageModel: string;
  useCheapestImageModel: boolean;
  imageProvider: "openai" | "local-sd-webui" | "mock";
  imageBaseUrl: string;
  autoExportOnComplete: boolean;
  autoExportFormat: "zip" | "folder";
  autoExportSkipPdfWhenHeadless: boolean;
  forceIpv4: boolean;
  patentApiKey: string;
  patentBaseUrl: string;
  useMockAgents: boolean;
  simulationEngine: "auto" | "openai" | "mock" | "external" | "disabled";
  simulationBaseUrl: string;
  simulationApiKey: string;
  simulationModel: string;
  simulationSearchMode: "bounded" | "extended";
  simulationTimeBudgetMinutes: number;
  simulationTimeoutMs: number;
  simulationViabilityThreshold: number;
  simulationGuaranteeMode: boolean;
  simulationAllowFallbackModel: boolean;
  simulationProfile: "auto" | "general" | "hardware" | "biotech" | "energy" | "software" | "manufacturing" | "aerospace";
  simulationParameterFocus: string;
  simulationParameterRanges: string;
  simulationExternalProviderId: string;
  trellisBaseUrl: string;
  trellisApiKey: string;
  trellisHfToken: string;
  trellisModel: string;
  trellisMode: "auto" | "cpu" | "gpu";
  cadProvider: "primitive" | "text-to-cad" | "trellis-2" | "disabled";
};

type ProjectDetailsProps = {
  project: Project;
  onBack: () => void;
  onOpenWizard: () => void;
  onRunAnalysis: (options: { forceReparse?: boolean }) => void;
  onRunSimulation: () => void;
  onViewReport: (target: { projectId: string; jobId?: string }) => void;
  onProjectUpdated: (project: Project) => void;
  onDeleted?: () => void;
  skipAutoConcept?: boolean;
  onConsumeSkipAutoConcept?: () => void;
  /** Data to show instead of loading it: for previews and tests. */
  initialData?: {
    report?: ReportSnapshot | null;
    parsedIdea?: ParsedIdea | null;
    jobs?: JobSummary[];
    evidence?: EvidenceSnapshot[];
  };
};

export type WorkshopProject = Project;
export type WorkshopReport = ReportSnapshot;
export type WorkshopParsedIdea = ParsedIdea;
export type WorkshopJob = JobSummary;

import { mediaUrl as _mediaUrl } from "../../web-helpers";

const normalizeMediaPath = (filePath: string) => _mediaUrl(filePath);

const isBlueprintLike = (item: ReportMedia) =>
  /blueprint|orthographic|technical|diagram|schematic|wireframe|cad/i.test(item.label) ||
  /svg/i.test(item.mime) ||
  /\.svg$/i.test(item.filePath);

const collectConceptImages = (items: ReportMedia[], limit = 3) => {
  const images = items.filter((item) => item.kind === "image");
  if (images.length === 0) {
    return [];
  }
  const eligible = images.filter((item) => !isBlueprintLike(item));
  if (eligible.length === 0) {
    return [];
  }
  const commandDeck = eligible.filter((item) => /command deck concept/i.test(item.label));
  const conceptMatches = eligible.filter((item) =>
    /concept render|concept|hero|render|visual/i.test(item.label)
  );
  const ordered = [...commandDeck, ...conceptMatches, ...eligible];
  const seen = new Set<string>();
  const unique = ordered.filter((item) => {
    if (seen.has(item.id)) {
      return false;
    }
    seen.add(item.id);
    return true;
  });
  return unique.slice(0, limit).map((item) => ({
    id: item.id,
    label: item.label,
    src: normalizeMediaPath(item.filePath),
  }));
};

export const ProjectDetails = ({
  project,
  onBack,
  onOpenWizard,
  onRunAnalysis,
  onRunSimulation,
  onViewReport,
  onProjectUpdated,
  onDeleted,
  skipAutoConcept,
  onConsumeSkipAutoConcept,
  initialData,
}: ProjectDetailsProps) => {
  const [name, setName] = useState(project.name);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parsedIdea, setParsedIdea] = useState<ParsedIdea | null>(initialData?.parsedIdea ?? null);
  const [parsedError, setParsedError] = useState<string | null>(null);
  const [parsedLoading, setParsedLoading] = useState(!initialData);
  const [jobs, setJobs] = useState<JobSummary[]>(initialData?.jobs ?? []);
  const [jobsLoading, setJobsLoading] = useState(!initialData);
  const [jobsError, setJobsError] = useState<string | null>(null);
  const [selectedJob, setSelectedJob] = useState<JobRecord | null>(null);
  const [selectedJobExplorer, setSelectedJobExplorer] = useState<ForgeExplorerReport | null>(null);
  const [evidence, setEvidence] = useState<EvidenceSnapshot[]>(initialData?.evidence ?? []);
  const [evidenceLoading, setEvidenceLoading] = useState(!initialData);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
  const [evidenceQuery, setEvidenceQuery] = useState("");
  const [evidenceMinScore, setEvidenceMinScore] = useState(0);
  const [selectedEvidenceId, setSelectedEvidenceId] = useState<string | null>(null);
  const [config, setConfig] = useState<ApiConfig>({
    llmProvider: "meridian",
    meridianBaseUrl: "http://127.0.0.1:3456",
    meridianModel: "claude-opus-4-7",
    anthropicApiKey: "",
    anthropicModel: "claude-opus-4-7",
    openaiApiKey: "",
    openaiModel: "",
    openaiImageModel: "",
    useCheapestImageModel: false,
    imageProvider: "openai",
    imageBaseUrl: "http://127.0.0.1:7860",
    autoExportOnComplete: false,
    autoExportFormat: "zip",
    autoExportSkipPdfWhenHeadless: true,
    forceIpv4: false,
    patentApiKey: "",
    patentBaseUrl: "",
    useMockAgents: false,
    simulationEngine: "auto",
    simulationBaseUrl: "",
    simulationApiKey: "",
    simulationModel: "",
    simulationSearchMode: "bounded",
    simulationTimeBudgetMinutes: 10,
    simulationTimeoutMs: 90000,
    simulationViabilityThreshold: 90,
    simulationGuaranteeMode: true,
    simulationAllowFallbackModel: false,
    simulationProfile: "auto",
    simulationParameterFocus: "",
    simulationParameterRanges: "",
    simulationExternalProviderId: "",
    trellisBaseUrl: "",
    trellisApiKey: "",
    trellisHfToken: "",
    trellisModel: "",
    trellisMode: "auto",
    cadProvider: "primitive",
  });
  const [modelCatalog, setModelCatalog] = useState<string[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [configSaving, setConfigSaving] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [configSaved, setConfigSaved] = useState<string | null>(null);
  const [codexAuthenticated, setCodexAuthenticated] = useState(false);
  const [externalCheckStatus, setExternalCheckStatus] = useState<string | null>(null);
  const [externalCheckLoading, setExternalCheckLoading] = useState(false);
  const [trellisCheckStatus, setTrellisCheckStatus] = useState<string | null>(null);
  const [trellisCheckLoading, setTrellisCheckLoading] = useState(false);
  const [trellisAuthStatus, setTrellisAuthStatus] = useState<string | null>(null);
  const [trellisAuthLoading, setTrellisAuthLoading] = useState(false);
  const [trellisConverting, setTrellisConverting] = useState(false);
  const [trellisProgress, setTrellisProgress] = useState<{
    percent: number;
    phase: string;
    etaMs: number;
    status: "running" | "success" | "error";
  } | null>(null);
  const trellisProgressTimer = useRef<number | null>(null);
  const [trellisMessage, setTrellisMessage] = useState<string | null>(null);
  const [trellisMesh, setTrellisMesh] = useState<{ path: string; label: string } | null>(null);
  const [meshViewerOpen, setMeshViewerOpen] = useState(false);
  const [simulationProviders, setSimulationProviders] = useState<SimulationProvider[]>([]);
  const [providerSaving, setProviderSaving] = useState(false);
  const [providerError, setProviderError] = useState<string | null>(null);
  const [providerForm, setProviderForm] = useState({
    id: "",
    name: "",
    baseUrl: "",
    apiKey: "",
  });
  const [report, setReport] = useState<ReportSnapshot | null>(initialData?.report ?? null);
  const [reportLoading, setReportLoading] = useState(!initialData);
  const [reportError, setReportError] = useState<string | null>(null);
  const [conceptImages, setConceptImages] = useState<ConceptImage[]>([]);
  const [activeConceptId, setActiveConceptId] = useState<string | null>(null);
  const [conceptLoading, setConceptLoading] = useState(false);
  const [conceptError, setConceptError] = useState<string | null>(null);
  const [fullscreenImage, setFullscreenImage] = useState<ConceptImage | null>(null);
  const conceptRequestedRef = useRef<string | null>(null);
  const [buildPackMessage, setBuildPackMessage] = useState<string | null>(null);
  const [buildPackRunning, setBuildPackRunning] = useState(false);
  const [buildPlanGenerating, setBuildPlanGenerating] = useState(false);
  const [bomExporting, setBomExporting] = useState(false);
  const [packBlueprintGenerating, setPackBlueprintGenerating] = useState(false);
  const [packPreviewGenerating, setPackPreviewGenerating] = useState(false);
  const [packTrellisConverting, setPackTrellisConverting] = useState(false);
  const [packInfographicGenerating, setPackInfographicGenerating] = useState(false);
  const [packStlExporting, setPackStlExporting] = useState(false);
  const [pitchPackExporting, setPitchPackExporting] = useState(false);
  const [businessPackRunning, setBusinessPackRunning] = useState(false);
  const [executiveExporting, setExecutiveExporting] = useState(false);
  const [executiveReelExporting, setExecutiveReelExporting] = useState(false);
  const [executiveMode, setExecutiveMode] = useState<boolean>(false);
  const [hudMode, setHudMode] = useState<boolean>(false);
  const [missionOpen, setMissionOpen] = useState(false);
  const [missionNarrating, setMissionNarrating] = useState(false);
  const [missionVoiceStyle, setMissionVoiceStyle] = useState<"jarvis" | "neutral" | "fast">(
    "jarvis"
  );
  const autoBuildPlanRef = useRef(false);
  const [roadmapDetail, setRoadmapDetail] = useState<RoadmapDetail | null>(null);
  const [roadmapMeta, setRoadmapMeta] = useState<Record<string, RoadmapMeta>>({});
  const [sopGenerating, setSopGenerating] = useState(false);
  const [openScadStatus, setOpenScadStatus] = useState<
    { available: boolean; version?: string; error?: string } | null
  >(null);
  const [completedMilestones, setCompletedMilestones] = useState<number[]>([]);
  const [assumptionMapGenerating, setAssumptionMapGenerating] = useState(false);
  const [assumptionMapMessage, setAssumptionMapMessage] = useState<string | null>(null);
  const [experiments, setExperiments] = useState<ExperimentEntry[]>([]);
  const [experimentsLoading, setExperimentsLoading] = useState(false);
  const [experimentsError, setExperimentsError] = useState<string | null>(null);
  const [decisions, setDecisions] = useState<DecisionLogEntry[]>([]);
  const [decisionsLoading, setDecisionsLoading] = useState(false);
  const [decisionsError, setDecisionsError] = useState<string | null>(null);
  const [decisionForm, setDecisionForm] = useState({
    decision: "",
    owner: "",
    status: "needs-review" as DecisionLogEntry["status"],
    rationale: "",
  });
  const [experimentForm, setExperimentForm] = useState({
    title: "",
    hypothesis: "",
    approach: "",
    successCriteria: "",
  });
  const [bomCosts, setBomCosts] = useState<Record<string, number>>({});
  const [rfqExporting, setRfqExporting] = useState(false);
  const [complianceExporting, setComplianceExporting] = useState(false);
  const [execSnapshotOpen, setExecSnapshotOpen] = useState(false);
  const canViewReport = Boolean(report);
  const draftReady = Boolean(project.draftUpdatedAt);
  const reportReady = Boolean(report);
  const evidenceReady = evidence.length > 0;
  const aiReady =
    config.useMockAgents ||
    (config.llmProvider === "codex"
      ? codexAuthenticated
      : config.llmProvider === "meridian"
        ? Boolean(config.meridianBaseUrl.trim())
        : config.llmProvider === "anthropic"
          ? Boolean(config.anthropicApiKey.trim())
          : Boolean(config.openaiApiKey.trim()));
  const canRunAnalysis = draftReady && aiReady;
  const canRunSimulation = Boolean(parsedIdea) && aiReady;
  const imageProvider = config.imageProvider ?? "openai";
  const imageProviderReady =
    imageProvider === "openai"
      ? Boolean(config.openaiApiKey)
      : imageProvider === "local-sd-webui"
        ? Boolean(config.imageBaseUrl)
        : true;
  const aiModeLabel = config.useMockAgents ? "DEMO" : aiReady ? "READY" : "SETUP NEEDED";
  const aiProviderLabel = config.useMockAgents
    ? "Offline demo"
    : config.llmProvider === "codex"
      ? "Codex"
      : config.llmProvider === "openai"
        ? "OpenAI API"
        : config.llmProvider === "anthropic"
          ? "Anthropic API"
          : "Meridian";
  const decision = report?.payload.decision ?? null;
  const verdictScore = report?.payload.scorecard.overall ?? null;
  const scoreBreakdown = report
    ? [
        {
          label: "Buildable",
          value: report.payload.scorecard.technicalPlausibility,
        },
        { label: "Original", value: report.payload.scorecard.noveltyRisk },
        { label: "Simple to build", value: report.payload.scorecard.complexity },
        { label: "Cost realistic", value: report.payload.scorecard.costRealism },
      ]
    : [];
  const gaugeValue = verdictScore ?? 0;
  const gaugeStyle = {
    background: `conic-gradient(var(--color-accent) ${gaugeValue}%, var(--color-track) 0)`,
  } as React.CSSProperties;
  // The same rule as the result page and the report: Go from 78, Hold from 55.
  const verdict = resolveVerdict(report ? decision?.verdict : undefined, report ? verdictScore : undefined);
  const verdictTone = report
    ? verdict.tone === "go"
      ? "yes"
      : verdict.tone === "hold"
        ? "maybe"
        : "no"
    : "pending";
  const verdictLabel = report ? verdict.label : "Pending";
  const verdictSummary = report
    ? decision?.rationale ?? report.payload.summary.split(". ")[0]
    : "Run analysis to generate a feasibility verdict.";
  const activeConcept =
    conceptImages.find((item) => item.id === activeConceptId) ??
    conceptImages[0] ??
    null;
  const openScadLabel = openScadStatus
    ? openScadStatus.available
      ? `OpenSCAD ${openScadStatus.version ?? "ready"}`
      : "OpenSCAD missing"
    : "OpenSCAD check pending";
  const openScadTone = openScadStatus
    ? openScadStatus.available
      ? "is-ready"
      : "is-alert"
    : "is-muted";
  const reportBuildPlan =
    report?.payload.buildPlan ?? report?.payload.simulation?.buildPlan;
  const buildTimeline = report?.payload.buildTimeline ?? [];
  const buildBudget = report?.payload.buildBudget;
  const complianceChecklist = report?.payload.complianceChecklist ?? [];
  const riskBurndown = report?.payload.riskBurndown ?? [];
  const supplierScout = report?.payload.supplierScout ?? [];
  const executiveBrief = report?.payload.executiveBrief;
  const competitiveIntel = report?.payload.competitiveIntel;
  const hiringPlan = report?.payload.hiringPlan ?? [];
  const budgetBurn = report?.payload.budgetBurn ?? [];
  const scenarioAnalysis = report?.payload.scenarioAnalysis;
  const goToMarket = report?.payload.goToMarket;
  const pricingStrategy = report?.payload.pricingStrategy;
  const revenueModel = report?.payload.revenueModel;
  const operationsPlan = report?.payload.operationsPlan;
  const constraintGates = report?.payload.constraintGates ?? [];
  const evidenceCredibility = report?.payload.evidenceCredibility;
  const assumptionMap = report?.payload.assumptionMap ?? [];
  const ipStrategy = report?.payload.ipStrategy;
  const bomItems = report?.payload.simulation?.materials ?? [];
  const evidenceTitleMap = new Map(
    report?.payload.evidence?.highlights?.map((hit) => [hit.id, hit.title]) ?? []
  );
  const buildPlanComplete = Boolean(
    reportBuildPlan?.length &&
      buildTimeline.length &&
      buildBudget &&
      complianceChecklist.length &&
      riskBurndown.length &&
      supplierScout.length &&
      executiveBrief &&
      competitiveIntel &&
      hiringPlan.length &&
      budgetBurn.length &&
      scenarioAnalysis
  );
  const budgetCurrency = buildBudget?.currency ?? "USD";
  const formatBudget = (value?: number) =>
    typeof value === "number"
      ? `${budgetCurrency} ${Math.round(value).toLocaleString()}`
      : "--";
  const parseQuantityValue = (value: string) => {
    const numeric = Number(value.replace(/[^0-9.]/g, ""));
    return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
  };
  const bomTotals = bomItems.reduce(
    (acc, item) => {
      const unitCost = bomCosts[item.item];
      const qtyValue = parseQuantityValue(item.quantity ?? "");
      if (typeof unitCost === "number" && qtyValue) {
        acc.total += unitCost * qtyValue;
        acc.count += 1;
      }
      return acc;
    },
    { total: 0, count: 0 }
  );
  const listLimit = executiveMode ? 3 : undefined;
  const summarizeText = (text: string, maxSentences = 2) => {
    const parts = text.split(". ").filter(Boolean);
    if (parts.length <= maxSentences) {
      return text;
    }
    const shortened = parts.slice(0, maxSentences).join(". ");
    return shortened.endsWith(".") ? shortened : `${shortened}.`;
  };
  const summarizeHud = (text: string, maxSentences = 1) => {
    const parts = text.split(". ").filter(Boolean);
    if (parts.length <= maxSentences) {
      return text;
    }
    const shortened = parts.slice(0, maxSentences).join(". ");
    return shortened.endsWith(".") ? shortened : `${shortened}.`;
  };
  const buildChecklist = (label: string) => {
    const key = label.toLowerCase();
    const checklist = [
      "Define success metrics and exit criteria.",
      "Assign owner, budget, and timeline.",
      "Document assumptions and constraints.",
      "Update risk log with mitigation plan.",
      "Capture evidence and test artifacts.",
    ];
    if (key.includes("prototype")) {
      checklist.push("Assemble low-fidelity prototype.", "Capture performance baseline.");
    }
    if (key.includes("compliance") || key.includes("regulatory")) {
      checklist.push("Map relevant standards and certifications.");
    }
    if (key.includes("supplier") || key.includes("procure")) {
      checklist.push("Request supplier quotes and lead times.");
    }
    if (key.includes("validation") || key.includes("test")) {
      checklist.push("Run validation tests and record results.");
    }
    return Array.from(new Set(checklist)).slice(0, 7);
  };
  const buildOutputs = (label: string) => {
    const key = label.toLowerCase();
    const outputs = ["Updated project log", "Risk register update"];
    if (key.includes("prototype")) {
      outputs.push("Prototype build notes", "Test results");
    }
    if (key.includes("compliance")) {
      outputs.push("Compliance checklist", "Audit readiness notes");
    }
    if (key.includes("supplier") || key.includes("procure")) {
      outputs.push("Supplier shortlist", "Cost estimate");
    }
    if (key.includes("validation") || key.includes("test")) {
      outputs.push("Validation report");
    }
    return Array.from(new Set(outputs)).slice(0, 6);
  };
  const buildInputs = () => {
    const inputs: string[] = [];
    if (parsedIdea?.constraints?.length) {
      inputs.push(...parsedIdea.constraints.slice(0, 3));
    }
    if (report?.payload.simulation?.materials?.length) {
      inputs.push(
        ...report.payload.simulation.materials
          .slice(0, 3)
          .map((item) => `${item.item} (${item.quantity})`)
      );
    }
    return inputs.slice(0, 5);
  };
  const buildDetailFromTimeline = (item: BuildTimelineItem): RoadmapDetail => {
    const inputs = buildInputs();
    return {
      title: item.label,
      summary: item.deliverable ?? `Execute ${item.label.toLowerCase()} to progress the build.`,
      durationWeeks: item.durationWeeks,
      deliverable: item.deliverable,
      dependsOn: item.dependsOn,
      critical: item.critical,
      checklist: buildChecklist(item.label),
      inputs,
      risks: report?.payload.risks?.slice(0, 3) ?? [],
      outputs: buildOutputs(item.label),
    };
  };
  const findTimelineForStep = (step: string) => {
    const key = step.toLowerCase();
    return buildTimeline.find((item) => {
      const label = item.label.toLowerCase();
      return key.includes(label) || label.includes(key.slice(0, 16));
    });
  };
  const buildDetailFromStep = (step: string): RoadmapDetail => {
    const match = findTimelineForStep(step);
    if (match) {
      return buildDetailFromTimeline(match);
    }
    return {
      title: step,
      summary: `Drive this action forward to unlock the next milestone.`,
      checklist: buildChecklist(step),
      inputs: buildInputs(),
      risks: report?.payload.risks?.slice(0, 3) ?? [],
      outputs: buildOutputs(step),
    };
  };
  const updateRoadmapMeta = (label: string, patch: Partial<RoadmapMeta>) => {
    setRoadmapMeta((prev) => ({
      ...prev,
      [label]: {
        ...prev[label],
        ...patch,
      },
    }));
  };
  const handleGenerateSop = async (detail: RoadmapDetail) => {
    if (!report || !window.forge?.generateRoadmapSop) {
      notify("SOP generator unavailable.");
      return;
    }
    setSopGenerating(true);
    try {
      const result = await window.forge.generateRoadmapSop({
        projectId: report.projectId,
        jobId: report.jobId,
        label: detail.title,
        summary: detail.summary,
        deliverable: detail.deliverable,
      });
      updateRoadmapMeta(detail.title, { sop: result });
    } catch {
      notify("Unable to generate SOP.");
    } finally {
      setSopGenerating(false);
    }
  };
  const buildMissionNarration = () => {
    if (!report) {
      return "Run analysis to generate a mission briefing.";
    }
    const confidence =
      report.payload.decision?.confidence ??
      report.payload.simulation?.confidence ??
      verdictScore ??
      0;
    const summary = executiveBrief?.verdictSummary ?? report.payload.summary;
    const timelineSummary = buildTimeline
      .slice(0, 3)
      .map((item) => `${item.label} ${item.durationWeeks ?? "TBD"} weeks`)
      .join(", ");
    const criticalSummary = buildTimeline
      .filter((item) => item.critical)
      .slice(0, 2)
      .map((item) => item.label)
      .join(", ");
    const budgetSummary = buildBudget
      ? `${buildBudget.currency ?? "USD"} ${Math.round(
          buildBudget.low ?? 0
        ).toLocaleString()} to ${Math.round(
          buildBudget.high ?? 0
        ).toLocaleString()}`
      : "budget to be defined";
    return [
      "Mission control briefing.",
      `Verdict ${verdictLabel}. Confidence ${confidence} percent.`,
      summarizeHud(summary, 2),
      `Next step: ${summarizeHud(nextStep, 1)}`,
      `Top risk: ${summarizeHud(topRisk, 1)}`,
      timelineSummary ? `Timeline: ${timelineSummary}.` : "",
      criticalSummary ? `Critical path: ${criticalSummary}.` : "",
      `Budget envelope ${budgetSummary}.`,
    ]
      .filter(Boolean)
      .join(" ");
  };
  const pickVoice = (voices: SpeechSynthesisVoice[], style: typeof missionVoiceStyle) => {
    if (!voices.length) {
      return null;
    }
    if (style === "jarvis") {
      return (
        voices.find((voice) => /david|mark|guy|alex|microsoft/i.test(voice.name)) ??
        voices.find((voice) => /en-.*male|male/i.test(voice.name)) ??
        voices[0]
      );
    }
    return voices[0];
  };
  const handleMissionNarrate = () => {
    if (!window.speechSynthesis) {
      notify("Voice synthesis unavailable on this system.");
      return;
    }
    if (missionNarrating) {
      window.speechSynthesis.cancel();
      setMissionNarrating(false);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(buildMissionNarration());
    const voices = window.speechSynthesis.getVoices();
    utterance.voice = pickVoice(voices, missionVoiceStyle);
    if (missionVoiceStyle === "jarvis") {
      utterance.rate = 0.95;
      utterance.pitch = 0.9;
    } else if (missionVoiceStyle === "fast") {
      utterance.rate = 1.1;
      utterance.pitch = 1.0;
    } else {
      utterance.rate = 1.0;
      utterance.pitch = 1.0;
    }
    utterance.onend = () => setMissionNarrating(false);
    utterance.onerror = () => setMissionNarrating(false);
    setMissionNarrating(true);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  };
  const wordCount = (value: string) => value.trim().split(/\s+/).filter(Boolean).length;
  const ideaText = parsedIdea?.summary?.trim() || report?.payload.summary?.trim() || "";
  const ideaLine = ideaText ? firstSentence(ideaText) : "No idea brief yet. Use Edit idea to describe it.";
  const confidenceLabel = confidenceBand(decision?.confidence);
  const summaryFacts = [
    { label: "Overall score", value: verdictScore !== null ? `${verdictScore}/100` : "--", note: "Go from 78 · Hold from 55" },
    ...(confidenceLabel ? [{ label: "Confidence", value: confidenceLabel }] : []),
    { label: "Runs", value: String(jobs.length) },
    {
      label: "Build plan",
      value: buildPlanComplete ? "Ready" : reportBuildPlan?.length ? "Started" : "Not made yet",
    },
  ];
  const summaryAction = report
    ? {
        label: "Do this next",
        text: decision?.nextSteps?.[0] ?? "Turn the verdict into a build plan.",
        controls: (
          <button type="button" className="primary" onClick={() => scrollToSection("section-build-mode")}>
            Go to the build plan
          </button>
        ),
      }
    : {
        label: "Do this next",
        text: "Run the feasibility check to get a verdict and a build plan.",
        controls: (
          <button
            type="button"
            className="primary"
            onClick={() => onRunAnalysis({ forceReparse: false })}
            disabled={!canRunAnalysis}
          >
            Check feasibility
          </button>
        ),
      };
  const openReport = () => {
    if (report) onViewReport({ projectId: report.projectId, jobId: report.jobId });
  };
  // Where each part of the work lives, for someone opening this page first.
  const workshopSections: { label: string; where: string; action: string; go: () => void; disabled?: boolean }[] = [
    { label: "Idea brief", where: "How the idea was understood, on this page", action: "Show", go: () => scrollToSection("section-parsed") },
    { label: "Analysis", where: "The verdict, scores and tests, on the result page", action: "Open the result", go: onBack },
    { label: "Report", where: "Every section, with PDF and data exports", action: "Open full report", go: openReport, disabled: !report },
    { label: "Workshop", where: "Build plan, parts, concept images and 3D model, on this page", action: "Show", go: () => scrollToSection("section-build-mode") },
    { label: "Redesign", where: "Repairs tried for what broke, on the result page under Results from each tool", action: "Open the result", go: onBack },
    { label: "Survival", where: "Stress test of the leading candidate, on the result page under Results from each tool", action: "Open the result", go: onBack },
    { label: "Evidence", where: "Sources found for this idea, on this page", action: "Show", go: () => scrollToSection("section-evidence") },
    { label: "Run history", where: "Every analysis run and its exports, on this page", action: "Show", go: () => scrollToSection("section-runs") },
    { label: "Advanced settings", where: "AI providers and models, on this page", action: "Show", go: () => scrollToSection("section-config") },
  ];
  const briefHint = parsedIdea
    ? `Summary, ${parsedIdea.constraints.length} constraint${parsedIdea.constraints.length === 1 ? "" : "s"}, ${parsedIdea.risks.length} risk signal${parsedIdea.risks.length === 1 ? "" : "s"}`
    : "Not parsed yet";
  const buildPlanHint = reportBuildPlan?.length
    ? `${reportBuildPlan.length} step${reportBuildPlan.length === 1 ? "" : "s"}${buildPlanComplete ? ", ready" : ""}`
    : "Not made yet";
  const verdictLine = report
    ? summarizeText(verdictSummary, executiveMode ? 1 : 2)
    : verdictSummary;
  const completedSet = new Set(completedMilestones);
  const completedCount = completedSet.size;
  const completionRatio = buildTimeline.length
    ? Math.min(1, completedCount / buildTimeline.length)
    : 0;
  const baseRisk = riskBurndown[0]?.riskRemaining ?? 80;
  const endRisk =
    riskBurndown.length > 0
      ? riskBurndown[riskBurndown.length - 1]?.riskRemaining ?? 20
      : 20;
  const riskDrop = Math.round((baseRisk - endRisk) * completionRatio);
  const adjustedRiskBurndown = riskBurndown.map((item) => ({
    ...item,
    riskRemaining: Math.max(endRisk, item.riskRemaining - riskDrop),
  }));
  const ganttItems = (() => {
    if (!buildTimeline.length) {
      return [];
    }
    const normalized = buildTimeline.map((item, index) => ({
      ...item,
      index,
      durationWeeks: item.durationWeeks ?? 4,
    }));
    const labelToIndex = new Map<string, number>();
    normalized.forEach((item, index) => {
      if (!labelToIndex.has(item.label)) {
        labelToIndex.set(item.label, index);
      }
    });
    const computed: {
      label: string;
      start: number;
      end: number;
      duration: number;
      critical?: boolean;
      index: number;
    }[] = [];
    normalized.forEach((item, index) => {
      const dependencyIndices = (item.dependsOn ?? [])
        .map((dep) => labelToIndex.get(dep))
        .filter((value): value is number => typeof value === "number" && value < index);
      const dependencyEnd = dependencyIndices.length
        ? Math.max(
            ...dependencyIndices.map((dep) => computed[dep]?.end ?? 0)
          )
        : computed[index - 1]?.end ?? 0;
      const start = Math.max(0, dependencyEnd);
      const duration = Math.max(1, item.durationWeeks ?? 1);
      const end = start + duration;
      computed.push({
        label: item.label,
        start,
        end,
        duration,
        critical: item.critical,
        index: item.index,
      });
    });
    const total = Math.max(1, ...computed.map((item) => item.end));
    return computed.map((item) => ({
      ...item,
      total,
      leftPercent: (item.start / total) * 100,
      widthPercent: (item.duration / total) * 100,
    }));
  })();
  const missionTotalWeeks = ganttItems.length
    ? Math.round(Math.max(...ganttItems.map((item) => item.end)))
    : 0;
  const criticalPathIndices = (() => {
    const critical = ganttItems.filter((item) => item.critical);
    if (critical.length) {
      return new Set(critical.map((item) => item.index));
    }
    const sorted = [...ganttItems].sort((a, b) => b.duration - a.duration);
    return new Set(sorted.slice(0, Math.min(2, sorted.length)).map((item) => item.index));
  })();
  const readinessItems = [
    { label: "Idea parsed", ready: Boolean(parsedIdea), weight: 10 },
    { label: "Evidence captured", ready: evidenceReady, weight: 10 },
    {
      label: "Evidence credibility",
      ready: (evidenceCredibility?.score ?? 0) >= 70,
      weight: 5,
    },
    { label: "Feasibility report", ready: reportReady, weight: 20 },
    { label: "Simulation completed", ready: Boolean(report?.payload.simulation), weight: 20 },
    {
      label: "Prototype plan",
      ready: Boolean(report?.payload.prototypePlan?.length),
      weight: 10,
    },
    {
      label: "CAD outputs",
      ready: Boolean(report?.payload.cad?.outputs?.length),
      weight: 10,
    },
    { label: "Concept render", ready: conceptImages.length > 0, weight: 10 },
    { label: "Build roadmap", ready: Boolean(reportBuildPlan?.length), weight: 10 },
    { label: "Milestones complete", ready: completionRatio >= 0.5, weight: 5 },
  ];
  const readinessScore = Math.min(
    100,
    Math.round(
      readinessItems.reduce(
        (total, item) => total + (item.ready ? item.weight : 0),
        0
      )
    )
  );
  const readinessTone =
    readinessScore >= 80 ? "ready" : readinessScore >= 50 ? "steady" : "blocked";
  const readinessStyle = {
    width: `${Math.min(100, Math.max(0, readinessScore))}%`,
  } as React.CSSProperties;
  const riskCount = report?.payload.risks?.length ?? 0;
  const evidenceCount = report?.payload.evidence.count ?? 0;
  const riskTone = riskCount >= 5 ? "high" : riskCount >= 2 ? "medium" : "low";
  const evidenceTone =
    evidenceCount >= 10 ? "high" : evidenceCount >= 3 ? "medium" : "low";
  const topRisk = report?.payload.risks?.[0] ?? "No major risks flagged yet.";
  const simulationConfidence = report?.payload.simulation?.confidence ?? null;
  const hudAlerts = [
    !reportReady ? "No report" : null,
    riskCount >= 5 ? "High risk" : null,
    evidenceCount < 3 ? "Low evidence" : null,
    simulationConfidence !== null && simulationConfidence < 60 ? "Simulation weak" : null,
    config.useMockAgents ? "Mock mode" : null,
    !aiReady && !config.useMockAgents ? "API offline" : null,
  ].filter((item): item is string => Boolean(item));
  const buildNextSteps = (
    reportBuildPlan?.length
      ? reportBuildPlan
      : report?.payload.simulation?.actionPlan?.length
        ? report.payload.simulation.actionPlan
        : report?.payload.prototypePlan ?? []
  ).slice(0, executiveMode ? 3 : 6);
  const nextStep =
    report?.payload.decision?.nextSteps?.[0] ??
    buildNextSteps[0] ??
    "Run analysis to generate next steps.";
  const readinessLabel =
    readinessTone === "ready"
      ? "All steps done"
      : readinessTone === "steady"
        ? "Most steps done"
        : "Steps remaining";

  useEffect(() => {
    setName(project.name);
  }, [project.name]);

  useEffect(() => {
    window.localStorage.setItem(
      "forge.execMode",
      executiveMode ? "true" : "false"
    );
  }, [executiveMode]);

  useEffect(() => {
    window.localStorage.setItem(
      "forge.execHud",
      hudMode ? "true" : "false"
    );
  }, [hudMode]);

  useEffect(() => {
    autoBuildPlanRef.current = false;
  }, [report?.jobId]);

  useEffect(() => {
    if (
      !report ||
      buildPlanComplete ||
      buildPlanGenerating ||
      autoBuildPlanRef.current ||
      !window.forge?.generateBuildPlan
    ) {
      return;
    }
    autoBuildPlanRef.current = true;
    void handleGenerateBuildPlan();
  }, [report?.jobId, buildPlanComplete, buildPlanGenerating]);

  useEffect(() => {
    if (report?.jobId) {
      void refreshExperiments();
      void refreshDecisions();
    }
  }, [report?.jobId]);

  useEffect(() => {
    const key = `forge.roadmap.${project.id}.${report?.jobId ?? "latest"}`;
    const raw = window.localStorage.getItem(key);
    if (!raw) {
      setRoadmapMeta({});
      return;
    }
    try {
      const parsed = JSON.parse(raw) as Record<string, RoadmapMeta>;
      setRoadmapMeta(parsed ?? {});
    } catch {
      setRoadmapMeta({});
    }
  }, [project.id, report?.jobId]);

  useEffect(() => {
    if (!report?.payload.roadmapSops) {
      return;
    }
    setRoadmapMeta((prev) => {
      const merged = { ...prev };
      Object.entries(report.payload.roadmapSops ?? {}).forEach(([label, sop]) => {
        merged[label] = {
          ...(merged[label] ?? {}),
          sop,
        };
      });
      return merged;
    });
  }, [report?.jobId, report?.payload.roadmapSops]);

  useEffect(() => {
    const key = `forge.roadmap.${project.id}.${report?.jobId ?? "latest"}`;
    window.localStorage.setItem(key, JSON.stringify(roadmapMeta));
  }, [project.id, report?.jobId, roadmapMeta]);

  useEffect(() => {
    const key = `forge.bom.${project.id}.${report?.jobId ?? "latest"}`;
    const raw = window.localStorage.getItem(key);
    if (!raw) {
      setBomCosts({});
      return;
    }
    try {
      const parsed = JSON.parse(raw) as Record<string, number>;
      setBomCosts(parsed ?? {});
    } catch {
      setBomCosts({});
    }
  }, [project.id, report?.jobId]);

  useEffect(() => {
    const key = `forge.bom.${project.id}.${report?.jobId ?? "latest"}`;
    window.localStorage.setItem(key, JSON.stringify(bomCosts));
  }, [project.id, report?.jobId, bomCosts]);

  useEffect(() => {
    return () => {
      if (window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    const storageKey = `forge.milestones.${project.id}.${report?.jobId ?? "latest"}`;
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      setCompletedMilestones([]);
      return;
    }
    try {
      const parsed = JSON.parse(raw) as number[];
      setCompletedMilestones(Array.isArray(parsed) ? parsed : []);
    } catch {
      setCompletedMilestones([]);
    }
  }, [project.id, report?.jobId]);

  useEffect(() => {
    const storageKey = `forge.milestones.${project.id}.${report?.jobId ?? "latest"}`;
    window.localStorage.setItem(storageKey, JSON.stringify(completedMilestones));
  }, [project.id, report?.jobId, completedMilestones]);

  useEffect(() => {
    const target = window.localStorage.getItem("forge.scrollToSection");
    if (!target) {
      return;
    }
    window.localStorage.removeItem("forge.scrollToSection");
    window.setTimeout(() => scrollToSection(target), 50);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadParsed = async () => {
      if (!window.forge?.getParsedIdea) {
        setParsedError("Parsed idea API unavailable.");
        setParsedLoading(false);
        return;
      }

      try {
        const parsed = await window.forge.getParsedIdea(project.id);
        if (!cancelled) {
          setParsedIdea(parsed);
          setParsedError(null);
        }
      } catch {
        if (!cancelled) {
          setParsedError("Unable to load parsed idea.");
        }
      } finally {
        if (!cancelled) {
          setParsedLoading(false);
        }
      }
    };

    setParsedLoading(true);
    loadParsed();

    return () => {
      cancelled = true;
    };
  }, [project.id]);

  useEffect(() => {
    let cancelled = false;
    const loadCodexStatus = async () => {
      const api = window.forge as typeof window.forge & {
        getCodexStatus?: () => Promise<{ authenticated?: boolean }>;
      };
      if (!api?.getCodexStatus) {
        return;
      }
      try {
        const status = await api.getCodexStatus();
        if (!cancelled) {
          setCodexAuthenticated(Boolean(status?.authenticated));
        }
      } catch {
        if (!cancelled) {
          setCodexAuthenticated(false);
        }
      }
    };
    void loadCodexStatus();
    return () => {
      cancelled = true;
    };
  }, [project.id]);

  useEffect(() => {
    void loadSimulationProviders();
  }, [project.id]);

  useEffect(() => {
    let cancelled = false;
    const loadOpenScad = async () => {
      if (!window.forge?.getOpenScadStatus) {
        return;
      }
      try {
        const status = await window.forge.getOpenScadStatus();
        if (!cancelled) {
          setOpenScadStatus(status);
        }
      } catch {
        if (!cancelled) {
          setOpenScadStatus({ available: false, error: "OpenSCAD unavailable" });
        }
      }
    };
    loadOpenScad();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadJobs = async () => {
      if (!window.forge?.listJobs) {
        setJobsError("Run history API unavailable.");
        setJobsLoading(false);
        return;
      }

      try {
        const items = await window.forge.listJobs(project.id);
        if (!cancelled) {
          setJobs(items);
          setSelectedJob(null);
          setSelectedJobExplorer(null);
          setJobsError(null);
        }
      } catch {
        if (!cancelled) {
          setJobsError("Unable to load run history.");
        }
      } finally {
        if (!cancelled) {
          setJobsLoading(false);
        }
      }
    };

    setJobsLoading(true);
    loadJobs();

    return () => {
      cancelled = true;
    };
  }, [project.id, project.updatedAt]);

  useEffect(() => {
    if (!report?.jobId) {
      setConceptImages([]);
      setActiveConceptId(null);
      setConceptLoading(false);
      setConceptError(null);
      conceptRequestedRef.current = null;
      setTrellisMesh(null);
      return;
    }
    if (!window.forge?.listReportMedia) {
      setConceptError("Media API unavailable.");
      setConceptLoading(false);
      return;
    }
    const listReportMedia = window.forge.listReportMedia;

    let cancelled = false;

    const loadConcept = async () => {
      setConceptLoading(true);
      setConceptError(null);
      setTrellisMesh(null);
      try {
        const media = await listReportMedia(report.jobId);
        const items = media as ReportMedia[];
        const meshCandidates = items.filter((item) => item.kind === "model");
        if (meshCandidates.length > 0 && !cancelled) {
          const sorted = [...meshCandidates].sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          );
          const match = sorted[0];
          setTrellisMesh({ path: match.filePath, label: match.label });
        }
        const concepts = collectConceptImages(items, 3);
        if (concepts.length > 0) {
          if (!cancelled) {
            setConceptImages(concepts);
            setActiveConceptId((current) =>
              current && concepts.some((item) => item.id === current)
                ? current
                : concepts[0]?.id ?? null
            );
          }
          return;
        }

        if (window.forge?.listProjectMedia) {
          const projectMedia = await window.forge.listProjectMedia(
            report.projectId
          );
          const projectItems = projectMedia as ReportMedia[];
          const projectMeshes = projectItems.filter((item) => item.kind === "model");
          if (projectMeshes.length > 0 && !cancelled) {
            const sorted = [...projectMeshes].sort(
              (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            );
            const match = sorted[0];
            setTrellisMesh({ path: match.filePath, label: match.label });
          }
          const projectConcepts = collectConceptImages(projectItems, 3);
          if (projectConcepts.length > 0) {
            if (!cancelled) {
              setConceptImages(projectConcepts);
              setActiveConceptId(projectConcepts[0]?.id ?? null);
              setConceptError("Showing latest concept renders from a previous run.");
            }
            return;
          }
        }

        if (skipAutoConcept) {
          if (!cancelled) {
            setConceptImages([]);
            setActiveConceptId(null);
            setConceptError(
              "Auto-generation disabled for AI redo. Use “Generate 3 concept images” to create new ones."
            );
          }
          conceptRequestedRef.current = report.jobId;
          onConsumeSkipAutoConcept?.();
          return;
        }

        if (!cancelled) {
          setConceptImages([]);
          setActiveConceptId(null);
          setConceptError(
            imageProviderReady
              ? "No concept images yet. Use “Generate 3 concept images” to create them."
              : imageProvider === "local-sd-webui"
                ? "Start your local Stable Diffusion server (Automatic1111) to generate concept renders."
                : "Add OpenAI API key to generate concept renders."
          );
        }
      } catch {
        if (!cancelled) {
          setConceptError("Unable to load concept image.");
        }
      } finally {
        if (!cancelled) {
          setConceptLoading(false);
        }
      }
    };

    loadConcept();

    return () => {
      cancelled = true;
    };
  }, [
    report?.jobId,
    report?.projectId,
    config.openaiApiKey,
    config.imageProvider,
    config.imageBaseUrl,
    skipAutoConcept,
  ]);

  useEffect(() => {
    if (!fullscreenImage) {
      return;
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setFullscreenImage(null);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [fullscreenImage]);

  const handleRegenerateConcepts = async () => {
    if (!report || !window.forge?.generateReportImage) {
      setConceptError("Image generation API unavailable.");
      return;
    }
    if (!imageProviderReady) {
      setConceptError(
        imageProvider === "local-sd-webui"
          ? "Start your local Stable Diffusion server (Automatic1111) to generate concept renders."
          : "Add OpenAI API key to generate concept renders."
      );
      return;
    }
    setConceptLoading(true);
    setConceptError(null);
    conceptRequestedRef.current = null;
    try {
      const summary = report.payload.summary;
      const prompts = [
        {
          label: "Command deck concept A",
          prompt: `Photorealistic product hero render of: ${summary}. Clean studio lighting, real-world materials, 3/4 view, shallow depth of field, no text, no labels, not schematic, not blueprint, not line art.`,
        },
        {
          label: "Command deck concept B",
          prompt: `Photorealistic product in-use scene of: ${summary}. Natural lighting, realistic environment, human-scale context, no diagrams, no text, high detail.`,
        },
        {
          label: "Command deck concept C",
          prompt: `Photorealistic close-up detail shot of: ${summary}. Macro focus on materials and texture, cinematic lighting, no text, no labels.`,
        },
      ];
      let generatedCount = 0;
      for (const item of prompts) {
        try {
          await window.forge.generateReportImage({
            projectId: report.projectId,
            jobId: report.jobId,
            prompt: item.prompt,
            label: item.label,
          });
          generatedCount += 1;
        } catch {
          // Continue to attempt remaining variants.
        }
      }
      if (generatedCount === 0) {
        throw new Error("Concept render generation failed");
      }
      const refreshed = await window.forge.listReportMedia(report.jobId);
      const refreshedConcepts = collectConceptImages(refreshed as ReportMedia[], 3);
      setConceptImages(refreshedConcepts);
      setActiveConceptId(refreshedConcepts[0]?.id ?? null);
    } catch {
      setConceptError("Unable to generate concept renders.");
    } finally {
      setConceptLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;

    const loadEvidence = async () => {
      if (!window.forge?.listEvidence) {
        setEvidenceError("Evidence API unavailable.");
        setEvidenceLoading(false);
        return;
      }

      try {
        const items = await window.forge.listEvidence(project.id);
        if (!cancelled) {
          setEvidence(items);
          if (items.length > 0) {
            setSelectedEvidenceId((current) => current ?? items[0].id);
          }
          setEvidenceError(null);
        }
      } catch {
        if (!cancelled) {
          setEvidenceError("Unable to load evidence.");
        }
      } finally {
        if (!cancelled) {
          setEvidenceLoading(false);
        }
      }
    };

    setEvidenceLoading(true);
    loadEvidence();

    return () => {
      cancelled = true;
    };
  }, [project.id, project.updatedAt]);

  useEffect(() => {
    let cancelled = false;

    const loadConfig = async () => {
      if (!window.forge?.getConfig) {
        setConfigError("Config API unavailable.");
        setConfigLoading(false);
        return;
      }

      try {
        const current = await window.forge.getConfig();
        if (!cancelled) {
        setConfig({
          llmProvider: (current.llmProvider as ApiConfig["llmProvider"]) ?? "meridian",
          meridianBaseUrl: current.meridianBaseUrl ?? "http://127.0.0.1:3456",
          meridianModel: current.meridianModel ?? "claude-opus-4-7",
          anthropicApiKey: current.anthropicApiKey ?? "",
          anthropicModel: current.anthropicModel ?? "claude-opus-4-7",
          openaiApiKey: current.openaiApiKey ?? "",
          openaiModel: current.openaiModel ?? "",
          openaiImageModel: current.openaiImageModel ?? "",
          useCheapestImageModel: Boolean(current.useCheapestImageModel),
          imageProvider: (current.imageProvider ?? "openai") as ApiConfig["imageProvider"],
          imageBaseUrl: current.imageBaseUrl ?? "http://127.0.0.1:7860",
          autoExportOnComplete: Boolean(current.autoExportOnComplete),
          autoExportFormat: (current.autoExportFormat ?? "zip") as ApiConfig["autoExportFormat"],
          autoExportSkipPdfWhenHeadless: Boolean(current.autoExportSkipPdfWhenHeadless ?? true),
          forceIpv4: Boolean(current.forceIpv4),
          patentApiKey: current.patentApiKey ?? "",
          patentBaseUrl: current.patentBaseUrl ?? "",
          useMockAgents: Boolean(current.useMockAgents),
          simulationEngine: (current.simulationEngine ?? "auto") as ApiConfig["simulationEngine"],
          simulationBaseUrl: current.simulationBaseUrl ?? "",
          simulationApiKey: current.simulationApiKey ?? "",
          simulationModel: current.simulationModel ?? "",
          simulationSearchMode: (current.simulationSearchMode ?? "bounded") as ApiConfig["simulationSearchMode"],
          simulationTimeBudgetMinutes: Number(current.simulationTimeBudgetMinutes ?? 10),
          simulationTimeoutMs: Number(current.simulationTimeoutMs ?? 90000),
          simulationViabilityThreshold: Number(current.simulationViabilityThreshold ?? 90),
          simulationGuaranteeMode: Boolean(current.simulationGuaranteeMode ?? true),
          simulationAllowFallbackModel: Boolean(current.simulationAllowFallbackModel ?? false),
          simulationProfile: (current.simulationProfile ?? "auto") as ApiConfig["simulationProfile"],
          simulationParameterFocus: current.simulationParameterFocus ?? "",
        simulationParameterRanges: current.simulationParameterRanges ?? "",
        simulationExternalProviderId: current.simulationExternalProviderId ?? "",
        trellisBaseUrl: current.trellisBaseUrl ?? "",
        trellisApiKey: current.trellisApiKey ?? "",
        trellisHfToken: current.trellisHfToken ?? "",
        trellisModel: current.trellisModel ?? "",
        trellisMode: (current.trellisMode ?? "auto") as ApiConfig["trellisMode"],
        cadProvider: (current.cadProvider ?? "primitive") as ApiConfig["cadProvider"],
      });
          setConfigError(null);
        }
      } catch {
        if (!cancelled) {
          setConfigError("Unable to load API settings.");
        }
      } finally {
        if (!cancelled) {
          setConfigLoading(false);
        }
      }
    };

    setConfigLoading(true);
    loadConfig();

    return () => {
      cancelled = true;
    };
  }, [project.id]);

  useEffect(() => {
    let cancelled = false;

    const loadReport = async () => {
      if (!window.forge?.getLatestReport) {
        setReportError("Report API unavailable.");
        setReportLoading(false);
        return;
      }

      try {
        const latest = await window.forge.getLatestReport(project.id);
        if (!cancelled) {
          setReport(latest);
          setReportError(null);
        }
      } catch {
        if (!cancelled) {
          setReportError("Unable to load report.");
        }
      } finally {
        if (!cancelled) {
          setReportLoading(false);
        }
      }
    };

    setReportLoading(true);
    loadReport();

    return () => {
      cancelled = true;
    };
  }, [project.id, project.updatedAt]);

  const formatDate = (value: string | null) => {
    if (!value) {
      return "Not yet";
    }
    return new Date(value).toLocaleString();
  };

  const renderList = (items: string[], limit?: number) => {
    if (items.length === 0) {
      return <span className="details__empty">None captured yet</span>;
    }
    const visible = typeof limit === "number" ? items.slice(0, limit) : items;
    const remaining =
      typeof limit === "number" ? Math.max(0, items.length - limit) : 0;
    return (
      <>
        <ul>
          {visible.map((item, index) => (
            <li key={`${item}-${index}`}>{item}</li>
          ))}
        </ul>
        {remaining > 0 && (
          <span className="details__muted">+ {remaining} more in full view</span>
        )}
      </>
    );
  };

  const formatStatus = (status: string) => {
    return status.charAt(0).toUpperCase() + status.slice(1);
  };

  const renderScorecard = (scorecard: ReportSnapshot["payload"]["scorecard"]) => {
    const items = [
      { key: "overall", label: "Overall", value: scorecard.overall },
      {
        key: "technicalPlausibility",
        label: "Technical plausibility",
        value: scorecard.technicalPlausibility,
      },
      { key: "noveltyRisk", label: "Novelty risk", value: scorecard.noveltyRisk },
      { key: "complexity", label: "Complexity", value: scorecard.complexity },
      { key: "costRealism", label: "Cost realism", value: scorecard.costRealism },
      {
        key: "assumptionImpact",
        label: "Assumption impact",
        value: scorecard.assumptionImpact,
      },
    ];

    return (
      <div className="details__scorecard">
        {items.map((item) => (
          <div key={item.label} className="details__score">
            <span className="details__label">{item.label}</span>
            <strong>{item.value}/100</strong>
            {scorecard.rationale?.[item.key] && (
              <p className="details__muted">
                {scorecard.rationale[item.key]}
              </p>
            )}
          </div>
        ))}
      </div>
    );
  };

  const handleViewLogs = async (job: JobSummary) => {
    if (!window.forge?.getJob) {
      setJobsError("Run details API unavailable.");
      return;
    }

    try {
      const record = await window.forge.getJob(job.id);
      if (record) {
        let explorerForJob =
          report?.jobId === job.id ? extractJobExplorer(report) ?? null : null;
        if (!explorerForJob && window.forge?.getReportByJob) {
          const jobReport = await window.forge.getReportByJob(job.id).catch(() => null);
          explorerForJob = extractJobExplorer(jobReport) ?? null;
        }
        setSelectedJob(record);
        setSelectedJobExplorer(explorerForJob);
      }
    } catch {
      setJobsError("Unable to load run details.");
    }
  };

  const handleRename = async () => {
    if (!name.trim()) {
      setError("Project name is required.");
      return;
    }

    if (name.trim() === project.name) {
      setError("Name is unchanged.");
      return;
    }

    const ok = window.confirm(`Rename project to "${name.trim()}"?`);
    if (!ok) {
      return;
    }

    setError(null);
    setIsSaving(true);
    try {
      const updated = await window.forge?.renameProject(project.id, name.trim());
      if (!updated) {
        throw new Error("Rename failed");
      }
      onProjectUpdated(updated);
    } catch {
      setError("Unable to rename project.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    const ok = window.confirm(`Delete project "${project.name}"?`);
    if (!ok) {
      return;
    }
    try {
      await window.forge?.deleteProject(project.id);
      (onDeleted ?? onBack)();
    } catch {
      setError("Unable to delete project.");
    }
  };

  const handleSaveConfig = async () => {
    if (!window.forge?.saveConfig) {
      setConfigError("Config API unavailable.");
      return;
    }

    const baseUrl = config.patentBaseUrl.trim();
    const imageBaseUrl = config.imageBaseUrl.trim();
    if (baseUrl) {
      try {
        const parsed = new URL(baseUrl);
        if (!/^https?:$/.test(parsed.protocol)) {
          setConfigError("Patent API base URL must start with http:// or https://.");
          return;
        }
      } catch {
        setConfigError("Patent API base URL is invalid.");
        return;
      }
    }
    if (config.patentApiKey.trim() && !baseUrl) {
      setConfigError("Patent API base URL is required when API key is set.");
      return;
    }
    if (baseUrl && !config.patentApiKey.trim()) {
      setConfigError("Patent API key is required when base URL is set.");
      return;
    }
    if (
      config.simulationEngine === "external" &&
      !config.simulationBaseUrl.trim() &&
      !config.simulationExternalProviderId.trim()
    ) {
      setConfigError("Simulation engine base URL or provider is required for external mode.");
      return;
    }
    const trellisBaseUrl = config.trellisBaseUrl.trim();
    if (config.cadProvider === "trellis-2" && !trellisBaseUrl) {
      setConfigError("Trellis base URL is required for Trellis 2.");
      return;
    }
    if (trellisBaseUrl) {
      try {
        const parsed = new URL(trellisBaseUrl);
        if (!/^https?:$/.test(parsed.protocol)) {
          setConfigError("Trellis base URL must start with http:// or https://.");
          return;
        }
      } catch {
        setConfigError("Trellis base URL is invalid.");
        return;
      }
    }

    setConfigSaving(true);
    setConfigError(null);
    setConfigSaved(null);
    try {
      const imageProvider = ["openai", "local-sd-webui", "mock"].includes(config.imageProvider)
        ? config.imageProvider
        : "openai";
      if (imageProvider === "local-sd-webui") {
        if (!imageBaseUrl) {
          setConfigError("Local image base URL is required for the GPU renderer.");
          setConfigSaving(false);
          return;
        }
        try {
          const parsed = new URL(imageBaseUrl);
          if (!/^https?:$/.test(parsed.protocol)) {
            setConfigError("Local image base URL must start with http:// or https://.");
            setConfigSaving(false);
            return;
          }
        } catch {
          setConfigError("Local image base URL is invalid.");
          setConfigSaving(false);
          return;
        }
      }
      const simulationEngine = ["auto", "openai", "mock", "external", "disabled"].includes(
        config.simulationEngine
      )
        ? config.simulationEngine
        : "auto";
      const simulationSearchMode = ["bounded", "extended"].includes(
        config.simulationSearchMode
      )
        ? config.simulationSearchMode
        : "bounded";
      const simulationTimeBudgetMinutes = Number.isFinite(config.simulationTimeBudgetMinutes)
        ? Math.max(5, Math.min(60, Math.round(config.simulationTimeBudgetMinutes)))
        : 10;
      const simulationTimeoutMs = Number.isFinite(config.simulationTimeoutMs)
        ? Math.max(30000, Math.min(180000, Math.round(config.simulationTimeoutMs)))
        : 90000;
      const simulationViabilityThreshold = Number.isFinite(config.simulationViabilityThreshold)
        ? Math.max(60, Math.min(99, Math.round(config.simulationViabilityThreshold)))
        : 90;
    const cadProvider = ["primitive", "text-to-cad", "trellis-2", "disabled"].includes(
      config.cadProvider
    )
      ? config.cadProvider
      : "primitive";
      const saved = await (window.forge.saveConfig as (config: Record<string, unknown>) => Promise<any>)({
        llmProvider: config.llmProvider,
        meridianBaseUrl: config.meridianBaseUrl.trim() || undefined,
        meridianModel: config.meridianModel.trim() || undefined,
        anthropicApiKey: config.anthropicApiKey.trim() || undefined,
        anthropicModel: config.anthropicModel.trim() || undefined,
        openaiApiKey: config.openaiApiKey.trim() || undefined,
        openaiModel: config.openaiModel.trim() || undefined,
        openaiImageModel: config.openaiImageModel.trim() || undefined,
        useCheapestImageModel: config.useCheapestImageModel || undefined,
        forceIpv4: config.forceIpv4 || undefined,
        imageProvider,
        imageBaseUrl: imageBaseUrl || undefined,
        autoExportOnComplete: config.autoExportOnComplete || undefined,
        autoExportFormat: config.autoExportFormat,
        autoExportSkipPdfWhenHeadless: config.autoExportSkipPdfWhenHeadless,
        patentApiKey: config.patentApiKey.trim() || undefined,
        patentBaseUrl: baseUrl || undefined,
        useMockAgents: config.useMockAgents || undefined,
        simulationEngine,
        simulationBaseUrl: config.simulationBaseUrl.trim() || undefined,
        simulationApiKey: config.simulationApiKey.trim() || undefined,
        simulationModel: config.simulationModel.trim() || undefined,
        simulationSearchMode,
        simulationTimeBudgetMinutes,
        simulationTimeoutMs,
        simulationViabilityThreshold,
        simulationGuaranteeMode: config.simulationGuaranteeMode,
        simulationAllowFallbackModel: config.simulationAllowFallbackModel,
        simulationProfile: config.simulationProfile,
        simulationParameterFocus: config.simulationParameterFocus.trim() || undefined,
        simulationParameterRanges: config.simulationParameterRanges.trim() || undefined,
        simulationExternalProviderId: config.simulationExternalProviderId.trim() || undefined,
        trellisBaseUrl: config.trellisBaseUrl.trim() || undefined,
        trellisApiKey: config.trellisApiKey.trim() || undefined,
        trellisHfToken: config.trellisHfToken.trim() || undefined,
        trellisModel: config.trellisModel.trim() || undefined,
        trellisMode: config.trellisMode,
        cadProvider,
      });
      setConfig({
        llmProvider: (saved.llmProvider as ApiConfig["llmProvider"]) ?? "meridian",
        meridianBaseUrl: saved.meridianBaseUrl ?? "http://127.0.0.1:3456",
        meridianModel: saved.meridianModel ?? "claude-opus-4-7",
        anthropicApiKey: saved.anthropicApiKey ?? "",
        anthropicModel: saved.anthropicModel ?? "claude-opus-4-7",
        openaiApiKey: saved.openaiApiKey ?? "",
        openaiModel: saved.openaiModel ?? "",
        openaiImageModel: saved.openaiImageModel ?? "",
        useCheapestImageModel: Boolean(saved.useCheapestImageModel),
        imageProvider: (saved.imageProvider ?? "openai") as ApiConfig["imageProvider"],
        imageBaseUrl: saved.imageBaseUrl ?? "http://127.0.0.1:7860",
        autoExportOnComplete: Boolean(saved.autoExportOnComplete),
        autoExportFormat: (saved.autoExportFormat ?? "zip") as ApiConfig["autoExportFormat"],
        autoExportSkipPdfWhenHeadless: Boolean(saved.autoExportSkipPdfWhenHeadless ?? true),
        forceIpv4: Boolean(saved.forceIpv4),
        patentApiKey: saved.patentApiKey ?? "",
        patentBaseUrl: saved.patentBaseUrl ?? "",
        useMockAgents: Boolean(saved.useMockAgents),
        simulationEngine: (saved.simulationEngine ?? "auto") as ApiConfig["simulationEngine"],
        simulationBaseUrl: saved.simulationBaseUrl ?? "",
        simulationApiKey: saved.simulationApiKey ?? "",
        simulationModel: saved.simulationModel ?? "",
        simulationSearchMode: (saved.simulationSearchMode ?? "bounded") as ApiConfig["simulationSearchMode"],
        simulationTimeBudgetMinutes: Number(saved.simulationTimeBudgetMinutes ?? 10),
        simulationTimeoutMs: Number(saved.simulationTimeoutMs ?? 90000),
        simulationViabilityThreshold: Number(saved.simulationViabilityThreshold ?? 90),
        simulationGuaranteeMode: Boolean(saved.simulationGuaranteeMode ?? true),
        simulationAllowFallbackModel: Boolean(saved.simulationAllowFallbackModel ?? false),
        simulationProfile: (saved.simulationProfile ?? "auto") as ApiConfig["simulationProfile"],
        simulationParameterFocus: saved.simulationParameterFocus ?? "",
        simulationParameterRanges: saved.simulationParameterRanges ?? "",
        simulationExternalProviderId: saved.simulationExternalProviderId ?? "",
        trellisBaseUrl: saved.trellisBaseUrl ?? "",
        trellisApiKey: saved.trellisApiKey ?? "",
        trellisHfToken: saved.trellisHfToken ?? "",
        trellisModel: saved.trellisModel ?? "",
        trellisMode: (saved.trellisMode ?? "auto") as ApiConfig["trellisMode"],
        cadProvider: (saved.cadProvider ?? "primitive") as ApiConfig["cadProvider"],
      });
      setConfigSaved("Settings saved.");
    } catch {
      setConfigError("Unable to save settings.");
    } finally {
      setConfigSaving(false);
    }
  };

  const loadSimulationProviders = async () => {
    if (!window.forge?.listSimulationProviders) {
      return;
    }
    try {
      const providers = await window.forge.listSimulationProviders();
      setSimulationProviders(providers);
    } catch {
      setProviderError("Unable to load simulation providers.");
    }
  };

  const handleSaveProvider = async () => {
    if (!window.forge?.saveSimulationProvider) {
      setProviderError("Simulation provider API unavailable.");
      return;
    }
    const name = providerForm.name.trim();
    const baseUrl = providerForm.baseUrl.trim();
    if (!name || !baseUrl) {
      setProviderError("Provider name and base URL are required.");
      return;
    }
    setProviderSaving(true);
    setProviderError(null);
    try {
      const saved = await window.forge.saveSimulationProvider({
        id: providerForm.id || undefined,
        name,
        baseUrl,
        apiKey: providerForm.apiKey.trim() || undefined,
      });
      await loadSimulationProviders();
      if (!config.simulationExternalProviderId) {
        setConfig((current) => ({
          ...current,
          simulationExternalProviderId: saved.id,
        }));
      }
      setProviderForm({ id: "", name: "", baseUrl: "", apiKey: "" });
    } catch {
      setProviderError("Unable to save simulation provider.");
    } finally {
      setProviderSaving(false);
    }
  };

  const handleDeleteProvider = async (id: string) => {
    if (!window.forge?.deleteSimulationProvider) {
      setProviderError("Simulation provider API unavailable.");
      return;
    }
    setProviderError(null);
    try {
      await window.forge.deleteSimulationProvider({ id });
      await loadSimulationProviders();
      if (config.simulationExternalProviderId === id) {
        setConfig((current) => ({ ...current, simulationExternalProviderId: "" }));
      }
    } catch {
      setProviderError("Unable to delete simulation provider.");
    }
  };

  const handleCheckExternalSimulation = async () => {
    if (!window.forge?.checkExternalSimulation) {
      setExternalCheckStatus("External engine check unavailable.");
      return;
    }
    setExternalCheckLoading(true);
    setExternalCheckStatus(null);
    try {
      const result = await window.forge.checkExternalSimulation(
        config.simulationExternalProviderId
          ? { providerId: config.simulationExternalProviderId }
          : undefined
      );
      if (result.ok) {
        setExternalCheckStatus(`External engine online (${result.status ?? "OK"}).`);
      } else {
        setExternalCheckStatus(result.message || "External engine unreachable.");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "External engine unreachable.";
      setExternalCheckStatus(message);
    } finally {
      setExternalCheckLoading(false);
    }
  };

  const handleCheckTrellis = async () => {
    if (!window.forge?.checkTrellis) {
      setTrellisCheckStatus("Trellis check unavailable.");
      return;
    }
    if (!config.trellisBaseUrl.trim()) {
      setTrellisCheckStatus("Add a Trellis base URL first.");
      return;
    }
    setTrellisCheckLoading(true);
    setTrellisCheckStatus(null);
    try {
      const result = await window.forge.checkTrellis();
      if (result.ok) {
        setTrellisCheckStatus(`Trellis online (${result.status ?? "OK"}).`);
      } else {
        setTrellisCheckStatus(result.message ?? "Trellis unavailable.");
      }
    } catch {
      setTrellisCheckStatus("Trellis check failed.");
    } finally {
      setTrellisCheckLoading(false);
    }
  };

  const handleCheckTrellisAuth = async () => {
    if (!window.forge?.checkTrellisAuth) {
      setTrellisAuthStatus("Trellis auth check unavailable.");
      return;
    }
    if (!config.trellisHfToken.trim()) {
      setTrellisAuthStatus("Add a Hugging Face token first.");
      return;
    }
    setTrellisAuthLoading(true);
    setTrellisAuthStatus(null);
    try {
      const result = await window.forge.checkTrellisAuth();
      if (result.ok) {
        const detail = result.details ? ` ${result.details}` : "";
        setTrellisAuthStatus(`${result.message ?? "Token accepted."}${detail}`);
      } else {
        setTrellisAuthStatus(result.message ?? "Token validation failed.");
      }
    } catch {
      setTrellisAuthStatus("Token validation failed.");
    } finally {
      setTrellisAuthLoading(false);
    }
  };

  const formatEta = (ms: number) => {
    const totalSeconds = Math.max(0, Math.round(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${seconds.toString().padStart(2, "0")}`;
  };

  const getTrellisPhase = (percent: number) => {
    if (percent < 12) {
      return "Preparing concept input";
    }
    if (percent < 28) {
      return "Encoding image conditioning";
    }
    if (percent < 55) {
      return "Sampling sparse structure";
    }
    if (percent < 78) {
      return "Refining shape latents";
    }
    if (percent < 92) {
      return "Extracting mesh + textures";
    }
    return "Writing output files";
  };

  const trellisSteps = [
    { label: "Prep concept input", until: 12 },
    { label: "Encode image conditioning", until: 28 },
    { label: "Sample sparse structure", until: 55 },
    { label: "Refine shape latents", until: 78 },
    { label: "Extract mesh + textures", until: 92 },
    { label: "Write output files", until: 100 },
  ];

  const startTrellisProgress = () => {
    const totalMs =
      config.trellisMode === "cpu" ? 720000 : config.trellisMode === "gpu" ? 360000 : 480000;
    const startedAt = Date.now();
    if (trellisProgressTimer.current) {
      window.clearInterval(trellisProgressTimer.current);
    }
    setTrellisProgress({
      percent: 0,
      phase: getTrellisPhase(0),
      etaMs: totalMs,
      status: "running",
    });
    trellisProgressTimer.current = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const ratio = Math.min(1, elapsed / totalMs);
      const targetPercent = Math.min(92, Math.round(ratio * 92));
      setTrellisProgress((prev) => {
        if (!prev) {
          return prev;
        }
        return {
          ...prev,
          percent: Math.max(prev.percent, targetPercent),
          phase: getTrellisPhase(targetPercent),
          etaMs: Math.max(0, totalMs - elapsed),
        };
      });
    }, 1000);
  };

  const stopTrellisProgress = (status: "success" | "error") => {
    if (trellisProgressTimer.current) {
      window.clearInterval(trellisProgressTimer.current);
      trellisProgressTimer.current = null;
    }
    setTrellisProgress((prev) => {
      if (!prev) {
        return prev;
      }
      return {
        ...prev,
        status,
        percent: status === "success" ? 100 : prev.percent,
        phase: status === "success" ? "Completed" : "Failed",
        etaMs: 0,
      };
    });
    if (status === "success") {
      window.setTimeout(() => {
        setTrellisProgress(null);
      }, 1200);
    }
  };

  useEffect(() => {
    return () => {
      if (trellisProgressTimer.current) {
        window.clearInterval(trellisProgressTimer.current);
        trellisProgressTimer.current = null;
      }
    };
  }, []);

  const handleTrellisConvert = async () => {
    if (!report) {
      setTrellisMessage("Run analysis to create a report first.");
      return;
    }
    if (!activeConcept) {
      setTrellisMessage("Generate a concept render before converting to 3D.");
      return;
    }
    if (!window.forge?.generateTrellisMesh) {
      setTrellisMessage("Trellis converter API unavailable.");
      return;
    }
    setTrellisConverting(true);
    setTrellisMessage(null);
    startTrellisProgress();
    try {
      const result = await window.forge.generateTrellisMesh({
        projectId: report.projectId,
        jobId: report.jobId,
        mediaId: activeConcept.id,
        label: "Trellis 2 mesh",
      });
      const path = result?.meshPath ? `Saved mesh: ${result.meshPath}` : "Mesh generated.";
      setTrellisMessage(path);
      if (result?.meshPath) {
        setTrellisMesh({ path: result.meshPath, label: "Trellis 2 mesh" });
      }
      stopTrellisProgress("success");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Trellis conversion failed.";
      setTrellisMessage(message);
      stopTrellisProgress("error");
    } finally {
      setTrellisConverting(false);
    }
  };

  const latestEvidence = evidence.length > 0 ? evidence[0] : null;
  const activeEvidence =
    selectedEvidenceId?.length && evidence.length > 0
      ? evidence.find((item) => item.id === selectedEvidenceId) ?? evidence[0]
      : evidence[0] ?? null;
  const filteredEvidenceHits = activeEvidence
    ? activeEvidence.hits.filter((hit) => {
        const query = evidenceQuery.trim().toLowerCase();
        const matchesQuery =
          !query ||
          hit.title.toLowerCase().includes(query) ||
          hit.snippet.toLowerCase().includes(query);
        return matchesQuery && hit.score >= evidenceMinScore;
      })
    : [];
  const updateConfigField = (
    field: keyof ApiConfig,
    value: string | boolean | number
  ) => {
    setConfigSaved(null);
    setConfig((prev) => ({ ...prev, [field]: value }));
  };

  const refreshModelCatalog = async () => {
    if (!window.forge?.listOpenAiModels) {
      setModelsError("Model list API unavailable.");
      return;
    }
    setModelsLoading(true);
    setModelsError(null);
    try {
      const models = await window.forge.listOpenAiModels();
      setModelCatalog(models);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to load models.";
      setModelsError(message);
    } finally {
      setModelsLoading(false);
    }
  };

  const scrollToSection = (id: string) => {
    const target = document.getElementById(id);
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const toggleMilestone = (index: number) => {
    setCompletedMilestones((prev) => {
      if (prev.includes(index)) {
        return prev.filter((item) => item !== index);
      }
      return [...prev, index].sort((a, b) => a - b);
    });
  };

  const handleQuickExport = async () => {
    if (!report || !window.forge?.exportJobPdf) {
      return;
    }
    try {
      const filePath = await window.forge.exportJobPdf(report.jobId);
      notify(`PDF saved to: ${filePath}`);
    } catch {
      notify("Unable to export PDF.");
    }
  };

  const handleExecutiveExport = async () => {
    if (!report || !window.forge?.exportExecutivePdf) {
      return;
    }
    setExecutiveExporting(true);
    try {
      const filePath = await window.forge.exportExecutivePdf(report.jobId);
      notify(`Executive PDF saved to: ${filePath}`);
    } catch {
      notify("Unable to export executive PDF.");
    } finally {
      setExecutiveExporting(false);
    }
  };

  const handleExecutiveReelExport = async () => {
    if (!report || !window.forge?.exportExecutiveReel) {
      return;
    }
    setExecutiveReelExporting(true);
    try {
      const filePath = await window.forge.exportExecutiveReel(report.jobId);
      notify(`Executive reel saved to: ${filePath}`);
    } catch {
      notify("Unable to export executive reel.");
    } finally {
      setExecutiveReelExporting(false);
    }
  };

  const handleGenerateBuildPlan = async () => {
    if (!report || !window.forge?.generateBuildPlan) {
      setBuildPackMessage("Build roadmap unavailable.");
      return;
    }
    setBuildPackMessage(null);
    setBuildPlanGenerating(true);
    try {
      await window.forge.generateBuildPlan({
        projectId: report.projectId,
        jobId: report.jobId,
      });
      const refreshed = await window.forge?.getReportByJob?.(report.jobId);
      if (refreshed) {
        setReport(refreshed);
      }
      await refreshExperiments();
      setBuildPackMessage("Build roadmap generated.");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to generate build roadmap.";
      setBuildPackMessage(message);
    } finally {
      setBuildPlanGenerating(false);
    }
  };

  const handleExportBom = async (format: "csv" | "json") => {
    if (!report || !window.forge?.exportSimulationBom) {
      setBuildPackMessage("BOM export unavailable.");
      return;
    }
    setBuildPackMessage(null);
    setBomExporting(true);
    try {
      const filePath = await window.forge.exportSimulationBom({
        projectId: report.projectId,
        jobId: report.jobId,
        format,
      });
      setBuildPackMessage(`BOM exported: ${filePath}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to export BOM.";
      setBuildPackMessage(message);
    } finally {
      setBomExporting(false);
    }
  };

  const handleExportPitchPack = async () => {
    if (!report || !window.forge?.exportPitchPack) {
      setBuildPackMessage("Pitch pack export unavailable.");
      return;
    }
    setBuildPackMessage(null);
    setPitchPackExporting(true);
    try {
      const filePath = await window.forge.exportPitchPack(report.jobId);
      setBuildPackMessage(`Pitch pack exported: ${filePath}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to export pitch pack.";
      setBuildPackMessage(message);
    } finally {
      setPitchPackExporting(false);
    }
  };

  const refreshExperiments = async () => {
    if (!report || !window.forge?.listExperiments) {
      setExperimentsError("Experiment ledger unavailable.");
      return;
    }
    setExperimentsLoading(true);
    setExperimentsError(null);
    try {
      const items = await window.forge.listExperiments({
        projectId: report.projectId,
        jobId: report.jobId,
      });
      setExperiments(items);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to load experiments.";
      setExperimentsError(message);
    } finally {
      setExperimentsLoading(false);
    }
  };

  const refreshDecisions = async () => {
    if (!report || !window.forge?.listDecisions) {
      setDecisionsError("Decision log unavailable.");
      return;
    }
    setDecisionsLoading(true);
    setDecisionsError(null);
    try {
      const items = await window.forge.listDecisions({
        projectId: report.projectId,
        jobId: report.jobId,
      });
      setDecisions(items);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to load decisions.";
      setDecisionsError(message);
    } finally {
      setDecisionsLoading(false);
    }
  };

  const handleSaveExperiment = async (entry: ExperimentEntry) => {
    if (!window.forge?.saveExperiment) {
      setExperimentsError("Experiment save unavailable.");
      return;
    }
    try {
      const saved = await window.forge.saveExperiment({
        id: entry.id,
        projectId: entry.projectId,
        jobId: entry.jobId,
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
      setExperiments((prev) =>
        prev.map((item) => (item.id === saved.id ? saved : item))
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to save experiment.";
      setExperimentsError(message);
    }
  };

  const handleAddExperiment = async () => {
    if (!report || !window.forge?.saveExperiment) {
      setExperimentsError("Experiment save unavailable.");
      return;
    }
    if (!experimentForm.title.trim()) {
      setExperimentsError("Provide a title for the experiment.");
      return;
    }
    const id =
      typeof window !== "undefined" && window.crypto?.randomUUID
        ? window.crypto.randomUUID()
        : `${Date.now()}`;
    const entry: ExperimentEntry = {
      id,
      projectId: report.projectId,
      jobId: report.jobId,
      title: experimentForm.title.trim(),
      status: "planned",
      hypothesis: experimentForm.hypothesis.trim() || undefined,
      approach: experimentForm.approach.trim() || undefined,
      successCriteria: experimentForm.successCriteria.trim() || undefined,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await handleSaveExperiment(entry);
    await refreshExperiments();
    setExperimentForm({
      title: "",
      hypothesis: "",
      approach: "",
      successCriteria: "",
    });
  };

  const handleAddDecision = async () => {
    if (!report || !window.forge?.addDecision) {
      setDecisionsError("Decision log unavailable.");
      return;
    }
    if (!decisionForm.decision.trim()) {
      setDecisionsError("Decision summary required.");
      return;
    }
    try {
      const entry = await window.forge.addDecision({
        projectId: report.projectId,
        jobId: report.jobId,
        decision: decisionForm.decision.trim(),
        owner: decisionForm.owner.trim() || undefined,
        status: decisionForm.status,
        rationale: decisionForm.rationale.trim() || undefined,
      });
      setDecisions((prev) => [entry, ...prev]);
      setDecisionForm({
        decision: "",
        owner: "",
        status: "needs-review",
        rationale: "",
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to add decision.";
      setDecisionsError(message);
    }
  };

  const handleGenerateAssumptionMap = async () => {
    if (!report || !window.forge?.generateAssumptionMap) {
      setAssumptionMapMessage("Assumption lab unavailable.");
      return;
    }
    setAssumptionMapGenerating(true);
    setAssumptionMapMessage(null);
    try {
      await window.forge.generateAssumptionMap({
        projectId: report.projectId,
        jobId: report.jobId,
      });
      const refreshed = await window.forge?.getReportByJob?.(report.jobId);
      if (refreshed) {
        setReport(refreshed);
      }
      setAssumptionMapMessage("Assumption lab updated.");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to generate assumption lab.";
      setAssumptionMapMessage(message);
    } finally {
      setAssumptionMapGenerating(false);
    }
  };

  const handleExportCompliancePack = async () => {
    if (!report || !window.forge?.exportCompliancePack) {
      setBuildPackMessage("Compliance pack export unavailable.");
      return;
    }
    setComplianceExporting(true);
    setBuildPackMessage(null);
    try {
      const filePath = await window.forge.exportCompliancePack({
        projectId: report.projectId,
        jobId: report.jobId,
      });
      setBuildPackMessage(`Compliance pack exported: ${filePath}`);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to export compliance pack.";
      setBuildPackMessage(message);
    } finally {
      setComplianceExporting(false);
    }
  };

  const handleExportRfqPack = async () => {
    if (!report || !window.forge?.exportRfqPack) {
      setBuildPackMessage("RFQ pack export unavailable.");
      return;
    }
    setRfqExporting(true);
    setBuildPackMessage(null);
    try {
      const filePath = await window.forge.exportRfqPack({
        projectId: report.projectId,
        jobId: report.jobId,
        costOverrides: bomCosts,
      });
      setBuildPackMessage(`RFQ pack exported: ${filePath}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to export RFQ pack.";
      setBuildPackMessage(message);
    } finally {
      setRfqExporting(false);
    }
  };

  const handleBusinessPack = async () => {
    if (!report) {
      setBuildPackMessage("Run a report first to generate a business pack.");
      return;
    }
    setBusinessPackRunning(true);
    setBuildPackMessage(null);
    try {
      if (window.forge?.generateBuildPlan) {
        await window.forge.generateBuildPlan({
          projectId: report.projectId,
          jobId: report.jobId,
        });
      }
      if (window.forge?.generateAssumptionMap) {
        await window.forge.generateAssumptionMap({
          projectId: report.projectId,
          jobId: report.jobId,
        });
      }
      const refreshed = await window.forge?.getReportByJob?.(report.jobId);
      if (refreshed) {
        setReport(refreshed);
      }
      await refreshExperiments();
      if (window.forge?.exportRfqPack) {
        await window.forge.exportRfqPack({
          projectId: report.projectId,
          jobId: report.jobId,
          costOverrides: bomCosts,
        });
      }
      if (window.forge?.exportCompliancePack) {
        await window.forge.exportCompliancePack({
          projectId: report.projectId,
          jobId: report.jobId,
        });
      }
      setBuildPackMessage("Business pack exported (build roadmap, RFQ, compliance).");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Business pack generation failed.";
      setBuildPackMessage(message);
    } finally {
      setBusinessPackRunning(false);
    }
  };

  const handleBomCostChange = (item: string, value: string) => {
    const parsed = Number(value);
    setBomCosts((prev) => {
      const next = { ...prev };
      if (!Number.isFinite(parsed)) {
        delete next[item];
      } else {
        next[item] = parsed;
      }
      return next;
    });
  };

  const updateExperimentLocal = (id: string, patch: Partial<ExperimentEntry>) => {
    setExperiments((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item))
    );
  };

  const handleExperimentStatus = (entry: ExperimentEntry, status: ExperimentEntry["status"]) => {
    const updated = { ...entry, status };
    updateExperimentLocal(entry.id, { status });
    void handleSaveExperiment(updated);
  };

  const handleExperimentBlur = (
    entry: ExperimentEntry,
    field: keyof ExperimentEntry,
    value: string
  ) => {
    const updated = { ...entry, [field]: value || undefined } as ExperimentEntry;
    updateExperimentLocal(entry.id, { [field]: value || undefined } as Partial<ExperimentEntry>);
    void handleSaveExperiment(updated);
  };

  const handlePrototypePack = async () => {
    if (!report) {
      setBuildPackMessage("Run a report first to build assets.");
      return;
    }
    setBuildPackRunning(true);
    setBuildPackMessage(null);
    let trellisWarning: string | null = null;
    try {
      if (window.forge?.generateBlueprint) {
        setPackBlueprintGenerating(true);
        await window.forge.generateBlueprint({
          projectId: report.projectId,
          jobId: report.jobId,
          label: "Build pack blueprint",
        });
        setPackBlueprintGenerating(false);
      }
      if (openScadStatus?.available && window.forge?.generateCadPreview) {
        setPackPreviewGenerating(true);
        await window.forge.generateCadPreview({
          projectId: report.projectId,
          jobId: report.jobId,
          label: "Build pack 3D preview",
        });
        setPackPreviewGenerating(false);
      }
      if (config.cadProvider === "trellis-2" && window.forge?.generateTrellisMesh) {
        if (activeConcept) {
          try {
            setPackTrellisConverting(true);
            startTrellisProgress();
            const result = await window.forge.generateTrellisMesh({
              projectId: report.projectId,
              jobId: report.jobId,
              mediaId: activeConcept.id,
              label: "Prototype pack Trellis mesh",
            });
            if (result?.meshPath) {
              setTrellisMesh({ path: result.meshPath, label: "Prototype pack Trellis mesh" });
            }
            stopTrellisProgress("success");
          } catch (error) {
            trellisWarning =
              error instanceof Error ? error.message : "Trellis conversion failed.";
            stopTrellisProgress("error");
          } finally {
            setPackTrellisConverting(false);
          }
        } else {
          trellisWarning = "Concept image missing for Trellis conversion.";
        }
      }
      if (window.forge?.exportPrototypeStl) {
        setPackStlExporting(true);
        await window.forge.exportPrototypeStl({
          projectId: report.projectId,
          jobId: report.jobId,
        });
        setPackStlExporting(false);
      }
      if (window.forge?.generateSimulationInfographic) {
        setPackInfographicGenerating(true);
        await window.forge.generateSimulationInfographic({
          projectId: report.projectId,
          jobId: report.jobId,
          label: "Build pack infographic",
        });
        setPackInfographicGenerating(false);
      }
      if (trellisWarning) {
        setBuildPackMessage(`Prototype pack generated (Trellis: ${trellisWarning}).`);
      } else {
        setBuildPackMessage("Prototype pack generated.");
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Prototype pack generation failed.";
      setBuildPackMessage(message);
    } finally {
      setPackBlueprintGenerating(false);
      setPackPreviewGenerating(false);
      setPackTrellisConverting(false);
      setPackStlExporting(false);
      setPackInfographicGenerating(false);
      setBuildPackRunning(false);
    }
  };

  return (
    <section className={`details ${executiveMode ? "details--simple" : "details--full"}`}>
      <div className="details__header">
        <button type="button" className="back-link" onClick={onBack}>
          ← Back to result
        </button>
        <div className="details__header-actions">
          <button type="button" className="ghost danger details__advanced-action" onClick={handleDelete}>
            Delete idea
          </button>
          <button type="button" className="ghost" onClick={onOpenWizard}>
            Edit idea
          </button>
        </div>
      </div>

      <div className="details__intro">
        <h1 className="details__title">Prototype workshop</h1>
        <p>Everything behind the verdict for {project.name}: build plan, parts, concept images, 3D model, exports and advanced settings.</p>
      </div>

      {/* The answer first: the idea, its verdict, the numbers and one next step. */}
      <SummaryCard
        titleId="workshop-summary-title"
        tone={report ? verdict.tone : "pending"}
        eyebrow={
          <>
            <span className={`details__verdict-chip details__verdict-chip--${verdictTone}`}>{verdict.label}</span>{" "}
            <span className="details__verdict-meaning">{verdict.meaning}</span>
          </>
        }
        title={project.name}
        lede={ideaLine}
        facts={summaryFacts}
        action={summaryAction}
      />

      <nav className="details__sections" aria-labelledby="workshop-sections-title">
        <h2 className="details__sections-title" id="workshop-sections-title">
          Where everything is
        </h2>
        <ul className="details__sections-list">
          {workshopSections.map((item) => (
            <li key={item.label} className="details__sections-item">
              <strong>{item.label}</strong>
              <span className="details__sections-where">{item.where}</span>
              <button type="button" className="link" onClick={item.go} disabled={item.disabled}>
                {item.action}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <div className="details__panel details__panel--workspace" id="section-workspace">
        <div className="details__workspace-header">
          <h2>Workshop</h2>
        </div>
        <div className="details__workspace-hero">
          <div className={`details__verdict details__verdict--${verdictTone}`}>
            <span>Feasibility verdict</span>
            <strong>{verdictLabel}</strong>
            <div className="details__verdict-score">
              <span>Score</span>
              <strong>{verdictScore !== null ? `${verdictScore}/100` : "--"}</strong>
            </div>
            {report && (
              <Details className="details__fold" label="Why this verdict" hint={`About ${wordCount(verdictLine)} words`}>
                <p>{verdictLine}</p>
              </Details>
            )}
            {!report && <p>{verdictLine}</p>}
            <div className="details__verdict-visuals">
              <div className={`details__gauge ${report ? "" : "is-empty"}`} style={gaugeStyle}>
                <div className="details__gauge-inner">
                  <span>Overall</span>
                  <strong>{verdictScore !== null ? verdictScore : "--"}</strong>
                </div>
              </div>
              {scoreBreakdown.length === 0 ? (
                <div className="details__bars details__bars--empty">
                  Awaiting analysis for breakdown.
                </div>
              ) : (
                <div className="details__bars">
                  {scoreBreakdown.map((item) => (
                    <div key={item.label} className="details__bar">
                      <div className="details__bar-label">
                        <span>{item.label}</span>
                        <strong>{item.value}</strong>
                      </div>
                      <div className="details__bar-track">
                        <div
                          className="details__bar-fill"
                          style={{ width: `${item.value}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="details__workspace-side">
            <div className="details__quick-actions">
              <div className="details__action-group" role="group" aria-labelledby="workshop-actions-analyse">
                <h3 className="details__action-heading" id="workshop-actions-analyse">
                  Analyse
                </h3>
                <div className="details__action-row">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => onRunAnalysis({ forceReparse: false })}
                    disabled={!canRunAnalysis}
                  >
                    Check feasibility
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => onRunAnalysis({ forceReparse: true })}
                    disabled={!canRunAnalysis}
                  >
                    Redo with AI
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    onClick={onRunSimulation}
                    disabled={!canRunSimulation}
                  >
                    Try a simulation
                  </button>
                </div>
              </div>
              <div className="details__action-group" role="group" aria-labelledby="workshop-actions-plan">
                <h3 className="details__action-heading" id="workshop-actions-plan">
                  Plan and report
                </h3>
                <div className="details__action-row">
                  <button
                    type="button"
                    className="ghost"
                    onClick={handleGenerateBuildPlan}
                    disabled={!reportReady || buildPlanGenerating}
                  >
                    {buildPlanGenerating ? "Preparing..." : "Create build plan"}
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    disabled={!canViewReport}
                    onClick={() => {
                      if (report) {
                        onViewReport({ projectId: report.projectId, jobId: report.jobId });
                      }
                    }}
                  >
                    Open report
                  </button>
                </div>
              </div>
              <div className="details__action-group" role="group" aria-labelledby="workshop-actions-export">
                <h3 className="details__action-heading" id="workshop-actions-export">
                  Export
                </h3>
                <div className="details__action-row">
                  <button
                    type="button"
                    className="ghost"
                    disabled={!canViewReport}
                    onClick={handleQuickExport}
                  >
                    Export PDF
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    disabled={!canViewReport || executiveExporting}
                    onClick={handleExecutiveExport}
                  >
                    {executiveExporting ? "Exporting..." : "Executive PDF"}
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    disabled={!canViewReport || executiveReelExporting}
                    onClick={handleExecutiveReelExport}
                  >
                    {executiveReelExporting ? "Exporting..." : "Executive reel bundle"}
                  </button>
                </div>
              </div>
            </div>
            <div className="details__build-pack" id="section-build-pack">
              <div className="details__build-header">
                <div>
                  <span className="details__kicker">Prototype pack</span>
                  <h3>Build assets</h3>
                </div>
                <div className="details__build-badges">
                  <span className={`details__chip ${openScadTone}`}>{openScadLabel}</span>
                  <span
                    className={`details__chip ${
                      reportReady ? "is-ready" : "is-alert"
                    }`}
                  >
                    {reportReady ? "Report linked" : "Report needed"}
                  </span>
                </div>
              </div>
              <p className="details__muted">
                Generate blueprint, 3D preview, STL export, BOM, and simulation
                infographic in one pass.
              </p>
              <div
                className="details__build-hint"
                title="Blueprint (SVG), 3D preview (PNG), STL export, BOM CSV/JSON, simulation infographic."
              >
                Includes: Blueprint, 3D preview, STL, BOM, infographic, RFQ, compliance.
              </div>
              <div className="details__build-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={handlePrototypePack}
                  disabled={!reportReady || buildPackRunning}
                >
                  {buildPackRunning ? "Generating..." : "Prototype pack"}
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={handleBusinessPack}
                  disabled={!reportReady || businessPackRunning}
                >
                  {businessPackRunning ? "Building..." : "Business pack"}
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={handleGenerateBuildPlan}
                  disabled={!reportReady || buildPlanGenerating}
                >
                  {buildPlanGenerating ? "Building..." : "Build roadmap"}
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={handleExportPitchPack}
                  disabled={!reportReady || pitchPackExporting}
                >
                  {pitchPackExporting ? "Exporting..." : "Export pitch pack"}
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={handleExportCompliancePack}
                  disabled={!reportReady || complianceExporting}
                >
                  {complianceExporting ? "Exporting..." : "Export compliance pack"}
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={handleExportRfqPack}
                  disabled={!reportReady || rfqExporting}
                >
                  {rfqExporting ? "Exporting..." : "Export RFQ pack"}
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => handleExportBom("csv")}
                  disabled={!reportReady || bomExporting}
                >
                  {bomExporting ? "Exporting..." : "Export BOM CSV"}
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => handleExportBom("json")}
                  disabled={!reportReady || bomExporting}
                >
                  Export BOM JSON
                </button>
              </div>
              <div className="details__build-status">
                <div
                  className={`details__build-item ${
                    packBlueprintGenerating ? "is-active" : ""
                  }`}
                >
                  <span>Blueprint</span>
                  <em>
                    {packBlueprintGenerating
                      ? "Generating..."
                      : reportReady
                        ? "Ready on request"
                        : "Awaiting report"}
                  </em>
                </div>
                <div
                  className={`details__build-item ${
                    packPreviewGenerating ? "is-active" : ""
                  }`}
                >
                  <span>3D preview</span>
                  <em>
                    {packPreviewGenerating
                      ? "Generating..."
                      : openScadStatus?.available
                        ? "Ready on request"
                        : "OpenSCAD not detected"}
                  </em>
                </div>
                <div
                  className={`details__build-item ${
                    packTrellisConverting ? "is-active" : ""
                  }`}
                >
                  <span>Trellis mesh</span>
                  <em>
                    {packTrellisConverting
                      ? "Converting..."
                      : config.cadProvider === "trellis-2"
                        ? reportReady
                          ? "Ready on request"
                          : "Awaiting report"
                        : "Trellis disabled"}
                  </em>
                </div>
                <div
                  className={`details__build-item ${
                    packStlExporting ? "is-active" : ""
                  }`}
                >
                  <span>STL export</span>
                  <em>
                    {packStlExporting
                      ? "Exporting..."
                      : reportReady
                        ? "Ready on request"
                        : "Awaiting report"}
                  </em>
                </div>
                <div
                  className={`details__build-item ${
                    packInfographicGenerating ? "is-active" : ""
                  }`}
                >
                  <span>Simulation infographic</span>
                  <em>
                    {packInfographicGenerating
                      ? "Generating..."
                      : reportReady
                        ? "Ready on request"
                        : "Awaiting report"}
                  </em>
                </div>
              </div>
              {buildPackMessage && (
                <div className="details__build-message">{buildPackMessage}</div>
              )}
            </div>
            <div className="details__concept">
              <div className="details__concept-header">
                <div>
                  <span className="details__kicker">Concept image</span>
                  <h3>AI concept render</h3>
                </div>
                <div className="details__concept-actions">
                  <span className="details__concept-status">
                    {reportReady ? "Linked" : "Awaiting report"}
                  </span>
                  <button
                    type="button"
                    className="ghost"
                    onClick={handleTrellisConvert}
                    disabled={
                      !reportReady ||
                      !activeConcept ||
                      trellisConverting ||
                      config.cadProvider !== "trellis-2" ||
                      !config.trellisBaseUrl.trim()
                    }
                  >
                    {trellisConverting ? "Converting..." : "Convert to 3D"}
                  </button>
                  {trellisMesh && (
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => setMeshViewerOpen(true)}
                    >
                      Open 3D
                    </button>
                  )}
                  <button
                    type="button"
                    className="ghost"
                    onClick={handleRegenerateConcepts}
                    disabled={!reportReady || conceptLoading || !imageProviderReady}
                  >
                    {conceptLoading ? "Generating…" : "Generate 3 concept images"}
                  </button>
                </div>
              </div>
              <div className="details__concept-body">
                {!reportReady ? (
                  <p className="details__muted">Run analysis to generate a concept render.</p>
                ) : conceptLoading ? (
                  <div className="details__loader">
                    <InfinityLoader label="Generating concept image" />
                  </div>
                ) : activeConcept ? (
                  <div className="details__concept-stack">
                    <figure className="details__concept-main">
                      <button
                        type="button"
                        className="details__concept-full"
                        onClick={() => setFullscreenImage(activeConcept)}
                        title="Open full screen"
                      >
                        <img src={activeConcept.src} alt={activeConcept.label} />
                      </button>
                      <figcaption>{activeConcept.label}</figcaption>
                    </figure>
                    {conceptImages.length > 1 && (
                      <div className="details__concept-thumbs">
                        {conceptImages.map((image) => (
                          <button
                            key={image.id}
                            type="button"
                            className={`details__concept-thumb ${
                              image.id === activeConcept.id ? "is-active" : ""
                            }`}
                            onClick={() => setActiveConceptId(image.id)}
                          >
                            <img src={image.src} alt={image.label} />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ) : conceptError ? (
                  <p className="details__error">{conceptError}</p>
                ) : (
                  <p className="details__muted">Concept image not available yet.</p>
                )}
                {trellisMessage && (
                  <div className="details__build-message">{trellisMessage}</div>
                )}
                {trellisMesh && (
                  <div className="details__concept-model">
                    <div>
                      <span className="details__concept-model-label">3D mesh ready</span>
                      <p>{trellisMesh.label}</p>
                    </div>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => setMeshViewerOpen(true)}
                    >
                      Open 3D viewer
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        <div className="details__broadcast">
          <div className="details__broadcast-header">
            <span className="details__kicker">At a glance</span>
            <div className="details__broadcast-actions">
              <button
                type="button"
                className="ghost"
                disabled={!canViewReport}
                onClick={() => {
                  if (report) {
                    onViewReport({ projectId: report.projectId, jobId: report.jobId });
                  }
                }}
              >
                Open report
              </button>
              <button
                type="button"
                className="ghost"
                onClick={() => scrollToSection("section-build-mode")}
              >
                Build plan
              </button>
            </div>
          </div>
          <Details
            className="details__fold"
            label="Decision, risk, evidence and readiness"
            hint={`${verdictLabel} · ${riskCount ? `${riskCount} risks` : "no risks flagged"}`}
          >
          <div className="details__snapshot-bar">
            <div className={`details__snapshot-card details__snapshot-card--${verdictTone}`}>
              <span>Decision</span>
              <strong>{verdictLabel}</strong>
              <p>{verdictLine}</p>
            </div>
            <div className={`details__snapshot-card details__snapshot-card--${riskTone}`}>
              <span>Top risk</span>
              <strong>{riskCount ? `${riskCount} risks` : "Clear"}</strong>
              <p>{summarizeText(topRisk, executiveMode ? 1 : 2)}</p>
            </div>
            <div className={`details__snapshot-card details__snapshot-card--${evidenceTone}`}>
              <span>Evidence</span>
              <strong>{evidenceCount || 0} hits</strong>
              <p>
                {evidenceCredibility
                  ? `Credibility ${evidenceCredibility.score}/100 (${evidenceCredibility.tier}).`
                  : "Run evidence scan to improve confidence."}
              </p>
            </div>
            <div className="details__snapshot-card details__snapshot-card--neutral">
              <span>Readiness</span>
              <strong>{readinessLabel}</strong>
              <p>
                {simulationConfidence !== null
                  ? `Simulation confidence ${simulationConfidence}%.`
                  : "Simulation not completed."}
              </p>
              <p>{summarizeText(nextStep, 1)}</p>
            </div>
          </div>
          </Details>
        </div>
        <div className="details__workspace-grid">
          <div className={`details__snapshot ${draftReady ? "is-ready" : "is-alert"}`}>
            <span>Idea</span>
            <strong>
              {parsedLoading
                ? "..."
                : parsedIdea?.title || (draftReady ? "Draft captured" : "Draft missing")}
            </strong>
            <em>
              {parsedIdea
                ? `Parsed ${formatDate(parsedIdea.updatedAt)}`
                : parsedLoading
                  ? "Loading snapshot"
                  : "Run idea wizard"}
            </em>
            <div className="details__snapshot-actions">
              <button type="button" className="ghost" onClick={() => scrollToSection("section-parsed")}>
                View
              </button>
            </div>
          </div>
          <div className={`details__snapshot ${reportReady ? "is-ready" : "is-alert"}`}>
            <span>Report</span>
            <strong>
              {reportLoading ? "..." : reportReady ? `${report?.payload.scorecard.overall}/100` : "Pending"}
            </strong>
            <em>
              {reportReady
                ? `Built ${new Date(report!.payload.generatedAt).toLocaleString()}`
                : reportLoading
                  ? "Loading snapshot"
                  : "Awaiting analysis"}
            </em>
            <div className="details__snapshot-actions">
              <button type="button" className="ghost" onClick={() => scrollToSection("section-report")}>
                View
              </button>
            </div>
          </div>
          <div className={`details__snapshot ${evidenceReady ? "is-ready" : "is-alert"}`}>
            <span>Sources</span>
            <strong>{evidenceLoading ? "..." : evidence.length}</strong>
            <em>
              {latestEvidence
                ? `Latest ${new Date(latestEvidence.createdAt).toLocaleString()}`
                : evidenceLoading
                  ? "Loading snapshot"
                  : "No snapshots"}
            </em>
            <div className="details__snapshot-actions">
              <button type="button" className="ghost" onClick={() => scrollToSection("section-evidence")}>
                View
              </button>
            </div>
          </div>
          <div className="details__snapshot is-ready">
            <span>Analyses run</span>
            <strong>{jobsLoading ? "..." : jobs.length}</strong>
            <em>
              {project.lastRunAt
                ? `Last run ${formatDate(project.lastRunAt)}`
                : jobsLoading
                  ? "Loading snapshot"
                  : "No runs yet"}
            </em>
            <div className="details__snapshot-actions">
              <button type="button" className="ghost" onClick={() => scrollToSection("section-runs")}>
                View
              </button>
            </div>
          </div>
          <div className={`details__snapshot ${aiReady ? "is-ready" : "is-alert"}`}>
            <span>API settings</span>
            <strong>
              {configLoading ? "..." : config.useMockAgents ? "Mock" : aiReady ? "Linked" : "Offline"}
            </strong>
            <em>
              {config.useMockAgents
                ? "Offline mock agents enabled"
                : aiReady
                  ? `${aiProviderLabel} ready`
                  : configLoading
                    ? "Loading settings"
                    : "Open Settings to connect an AI"}
            </em>
            <div className="details__snapshot-actions">
              <button type="button" className="ghost" onClick={() => scrollToSection("section-config")}>
                View
              </button>
            </div>
          </div>
        </div>
      </div>

      {fullscreenImage && (
        <div
          className="details__lightbox"
          role="dialog"
          aria-modal="true"
          onClick={() => setFullscreenImage(null)}
        >
          <div
            className="details__lightbox-content"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              className="details__lightbox-close"
              onClick={() => setFullscreenImage(null)}
            >
              Close
            </button>
            <img src={fullscreenImage.src} alt={fullscreenImage.label} />
            <p className="details__lightbox-caption">{fullscreenImage.label}</p>
          </div>
        </div>
      )}

      {missionOpen && (
        <div
          className="details__mission-modal"
          role="dialog"
          aria-modal="true"
          onClick={() => setMissionOpen(false)}
        >
          <div
            className="details__mission-modal-content"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="details__mission-modal-header">
              <div>
                <span className="details__kicker">Run briefing</span>
                <h3>Execution briefing</h3>
              </div>
              <div className="details__mission-modal-actions">
                <select
                  className="details__mission-select"
                  value={missionVoiceStyle}
                  onChange={(event) =>
                    setMissionVoiceStyle(event.target.value as typeof missionVoiceStyle)
                  }
                >
                  <option value="jarvis">Jarvis tone</option>
                  <option value="neutral">Neutral</option>
                  <option value="fast">Fast</option>
                </select>
                <button
                  type="button"
                  className="ghost"
                  onClick={handleMissionNarrate}
                >
                  {missionNarrating ? "Stop narration" : "Narrate briefing"}
                </button>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => setMissionOpen(false)}
                >
                  Close
                </button>
              </div>
            </div>
            <div className="details__mission-modal-grid">
              <div className="details__mission-panel">
                <span className="details__label">Verdict</span>
                <strong>{verdictLabel}</strong>
                <p>{verdictLine}</p>
              </div>
              <div className="details__mission-panel">
                <span className="details__label">Next action</span>
                <strong>{summarizeHud(nextStep, 1)}</strong>
                <p>{summarizeText(topRisk, 1)}</p>
              </div>
              <div className="details__mission-panel">
                <span className="details__label">Budget envelope</span>
                <strong>
                  {buildBudget
                    ? `${buildBudget.currency ?? "USD"} ${Math.round(
                        buildBudget.low ?? 0
                      ).toLocaleString()} - ${Math.round(
                        buildBudget.high ?? 0
                      ).toLocaleString()}`
                    : "TBD"}
                </strong>
                <p>{buildBudget?.notes?.[0] ?? "Budget details pending."}</p>
              </div>
              <div className="details__mission-panel details__mission-panel--wide">
                <span className="details__label">Critical path</span>
                {buildTimeline.length ? (
                  <ul>
                    {buildTimeline
                      .filter((item) => item.critical)
                      .slice(0, executiveMode ? 3 : 6)
                      .map((item, index) => (
                        <li key={`${item.label}-${index}`}>
                          {item.label} ({item.durationWeeks ?? "TBD"} wk)
                        </li>
                      ))}
                  </ul>
                ) : (
                  <p className="details__muted">Generate a build roadmap to show critical path.</p>
                )}
              </div>
              <div className="details__mission-panel details__mission-panel--wide">
                <span className="details__label">Immediate steps</span>
                {buildNextSteps.length ? (
                  <ol>
                    {buildNextSteps
                      .slice(0, executiveMode ? 3 : 6)
                      .map((item, index) => (
                        <li key={`${item}-${index}`}>{item}</li>
                      ))}
                  </ol>
                ) : (
                  <p className="details__muted">Run simulation or build roadmap to populate steps.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {execSnapshotOpen && (
        <div
          className="details__exec-modal"
          role="dialog"
          aria-modal="true"
          onClick={() => setExecSnapshotOpen(false)}
        >
          <div
            className="details__exec-modal-content"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="details__exec-modal-header">
              <div>
                <span className="details__kicker">One-page summary</span>
                <h3>{project.name}</h3>
              </div>
              <button
                type="button"
                className="ghost"
                onClick={() => setExecSnapshotOpen(false)}
              >
                Close
              </button>
            </div>
            <div className="details__exec-grid">
              <div className="details__exec-panel">
                <span className="details__label">Verdict</span>
                <strong>{verdictLabel}</strong>
                <p>{verdictLine}</p>
              </div>
              <div className="details__exec-panel">
                <span className="details__label">Confidence</span>
                <strong>{verdictScore ?? "--"}/100</strong>
                <p>{summarizeHud(report?.payload.summary ?? "Run analysis to generate summary.", 1)}</p>
              </div>
              <div className="details__exec-panel">
                <span className="details__label">Budget</span>
                <strong>
                  {buildBudget
                    ? `${buildBudget.currency ?? "USD"} ${Math.round(
                        buildBudget.low ?? 0
                      ).toLocaleString()} - ${Math.round(
                        buildBudget.high ?? 0
                      ).toLocaleString()}`
                    : "TBD"}
                </strong>
                <p>{buildBudget?.notes?.[0] ?? "Estimate after supplier quotes."}</p>
              </div>
              <div className="details__exec-panel details__exec-panel--wide">
                <span className="details__label">Top risks</span>
                {report?.payload.risks?.length ? (
                  <ul>
                    {report.payload.risks
                      .slice(0, executiveMode ? 3 : 6)
                      .map((risk, index) => (
                        <li key={`${risk}-${index}`}>{risk}</li>
                      ))}
                  </ul>
                ) : (
                  <p>No major risks flagged.</p>
                )}
              </div>
              <div className="details__exec-panel details__exec-panel--wide">
                <span className="details__label">Next actions</span>
                {buildNextSteps.length ? (
                  <ol>
                    {buildNextSteps
                      .slice(0, executiveMode ? 3 : 6)
                      .map((item, index) => (
                        <li key={`${item}-${index}`}>{item}</li>
                      ))}
                  </ol>
                ) : (
                  <p>Generate a build roadmap to list next actions.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {roadmapDetail && (
        <div
          className="details__roadmap-modal"
          role="dialog"
          aria-modal="true"
          onClick={() => setRoadmapDetail(null)}
        >
          <div
            className="details__roadmap-modal-content"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="details__roadmap-modal-header">
              <div>
                <span className="details__kicker">Roadmap detail</span>
                <h3>{roadmapDetail.title}</h3>
              </div>
              <button
                type="button"
                className="ghost"
                onClick={() => setRoadmapDetail(null)}
              >
                Close
              </button>
            </div>
            <p className="details__muted">{roadmapDetail.summary}</p>
            <div className="details__roadmap-grid">
              <div className="details__roadmap-panel">
                <span className="details__label">Duration</span>
                <strong>
                  {roadmapDetail.durationWeeks
                    ? `${roadmapDetail.durationWeeks} weeks`
                    : "TBD"}
                </strong>
                <p>
                  {roadmapDetail.critical ? "Critical path stage" : "Standard milestone"}
                </p>
              </div>
              <div className="details__roadmap-panel">
                <span className="details__label">Deliverable</span>
                <strong>{roadmapDetail.deliverable ?? "Outcome to be defined"}</strong>
                {roadmapDetail.dependsOn?.length ? (
                  <p>Depends on: {roadmapDetail.dependsOn.join(" • ")}</p>
                ) : (
                  <p>No dependencies captured.</p>
                )}
              </div>
              <div className="details__roadmap-panel">
                <span className="details__label">Owner</span>
                <input
                  type="text"
                  value={roadmapMeta[roadmapDetail.title]?.owner ?? ""}
                  onChange={(event) =>
                    updateRoadmapMeta(roadmapDetail.title, { owner: event.target.value })
                  }
                  placeholder="Assign owner"
                  className="details__roadmap-input"
                />
                <label className="details__roadmap-field">
                  <span>Due date</span>
                  <input
                    type="date"
                    value={roadmapMeta[roadmapDetail.title]?.dueDate ?? ""}
                    onChange={(event) =>
                      updateRoadmapMeta(roadmapDetail.title, { dueDate: event.target.value })
                    }
                  />
                </label>
              </div>
              <div className="details__roadmap-panel">
                <span className="details__label">Budget & status</span>
                <label className="details__roadmap-field">
                  <span>Budget estimate</span>
                  <input
                    type="number"
                    min={0}
                    value={roadmapMeta[roadmapDetail.title]?.budget ?? ""}
                    onChange={(event) =>
                      updateRoadmapMeta(roadmapDetail.title, {
                        budget: event.target.value ? Number(event.target.value) : undefined,
                      })
                    }
                  />
                </label>
                <label className="details__roadmap-field">
                  <span>Status</span>
                  <select
                    value={roadmapMeta[roadmapDetail.title]?.status ?? "planned"}
                    onChange={(event) =>
                      updateRoadmapMeta(roadmapDetail.title, {
                        status: event.target.value as RoadmapMeta["status"],
                      })
                    }
                  >
                    <option value="planned">Planned</option>
                    <option value="in_progress">In progress</option>
                    <option value="blocked">Blocked</option>
                    <option value="done">Done</option>
                  </select>
                </label>
              </div>
              <div className="details__roadmap-panel">
                <span className="details__label">Inputs</span>
                {roadmapDetail.inputs.length ? (
                  <ul>
                    {roadmapDetail.inputs.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p>Capture constraints, materials, or requirements.</p>
                )}
              </div>
              <div className="details__roadmap-panel">
                <span className="details__label">Risks</span>
                {roadmapDetail.risks.length ? (
                  <ul>
                    {roadmapDetail.risks.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p>No risks captured.</p>
                )}
              </div>
              <div className="details__roadmap-panel details__roadmap-panel--wide">
                <span className="details__label">Starter checklist</span>
                <ul>
                  {roadmapDetail.checklist.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
              <div className="details__roadmap-panel details__roadmap-panel--wide">
                <span className="details__label">Notes</span>
                <textarea
                  rows={4}
                  value={roadmapMeta[roadmapDetail.title]?.notes ?? ""}
                  onChange={(event) =>
                    updateRoadmapMeta(roadmapDetail.title, { notes: event.target.value })
                  }
                  placeholder="Add notes, context, or decision points."
                />
              </div>
              <div className="details__roadmap-panel details__roadmap-panel--wide">
                <div className="details__roadmap-sop-header">
                  <span className="details__label">SOP (execution guide)</span>
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => handleGenerateSop(roadmapDetail)}
                    disabled={sopGenerating}
                  >
                    {sopGenerating ? "Generating..." : "Generate SOP"}
                  </button>
                </div>
                {roadmapMeta[roadmapDetail.title]?.sop?.steps?.length ? (
                  <ul>
                    {roadmapMeta[roadmapDetail.title]?.sop?.steps?.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="details__muted">Generate an SOP to see step-by-step execution.</p>
                )}
                {roadmapMeta[roadmapDetail.title]?.sop?.tools?.length ? (
                  <>
                    <span className="details__label">Tools</span>
                    <ul>
                      {roadmapMeta[roadmapDetail.title]?.sop?.tools?.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
                {roadmapMeta[roadmapDetail.title]?.sop?.deliverables?.length ? (
                  <>
                    <span className="details__label">Deliverables</span>
                    <ul>
                      {roadmapMeta[roadmapDetail.title]?.sop?.deliverables?.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
                {roadmapMeta[roadmapDetail.title]?.sop?.qaChecks?.length ? (
                  <>
                    <span className="details__label">QA checks</span>
                    <ul>
                      {roadmapMeta[roadmapDetail.title]?.sop?.qaChecks?.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
                {roadmapMeta[roadmapDetail.title]?.sop?.marketActions?.length ? (
                  <>
                    <span className="details__label">Go-to-market actions</span>
                    <ul>
                      {roadmapMeta[roadmapDetail.title]?.sop?.marketActions?.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </div>
              <div className="details__roadmap-panel details__roadmap-panel--wide">
                <span className="details__label">Expected outputs</span>
                <ul>
                  {roadmapDetail.outputs.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}

      <div
        className="details__panel details__panel--secondary details__panel--wide"
        id="section-build-mode"
      >
        <div className="details__section-header">
          <h2>Build plan</h2>
          <div className="details__panel-actions">
            <button
              type="button"
              className="ghost"
              onClick={() => scrollToSection("section-build-pack")}
            >
              Open build pack
            </button>
            <button
              type="button"
              className="ghost"
              onClick={() => setExecSnapshotOpen(true)}
              disabled={!reportReady}
            >
              One-page summary
            </button>
            <button
              type="button"
              className="ghost"
              onClick={() => setMissionOpen(true)}
              disabled={!reportReady}
            >
              Run briefing
            </button>
            <button
              type="button"
              className="ghost"
              disabled={!canViewReport}
              onClick={() => {
                if (report) {
                  onViewReport({ projectId: report.projectId, jobId: report.jobId });
                }
              }}
            >
              Open report
            </button>
          </div>
        </div>
        <Details className="details__fold" label="The build plan" hint={buildPlanHint}>
          <div className="details__build-mode-grid">
            <div className="details__build-card">
              <span className="details__label">Workshop progress</span>
              <div className="details__readiness">
                <div className={`details__readiness-score is-${readinessTone}`}>
                  {readinessScore}
                  <span>/100</span>
                </div>
                <div className="details__readiness-meter">
                  <div className={`details__readiness-bar is-${readinessTone}`} style={readinessStyle} />
                </div>
                <div className="details__readiness-note">
                  {verdictLabel === "Hold"
                    ? "Prototype only: validate the risks before building."
                    : readinessTone === "ready"
                    ? "Build pack ready for a controlled prototype."
                    : readinessTone === "steady"
                      ? "Critical items remain before build."
                      : "Complete missing assets to unlock build."}
                </div>
                {evidenceCredibility && (
                  <div className="details__credibility">
                    Evidence credibility: {evidenceCredibility.tier} (
                    {evidenceCredibility.score}/100)
                  </div>
                )}
              </div>
              <div className="details__checklist">
                {readinessItems.map((item) => (
                  <div key={item.label} className="details__check-item">
                    <span className={`details__check-dot ${item.ready ? "is-ready" : "is-pending"}`} />
                    <span>{item.label}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="details__build-card">
              <span className="details__label">Next actions</span>
              {buildNextSteps.length ? (
                <ol className="details__build-steps">
                  {buildNextSteps.map((item, index) => {
                    const meta = roadmapMeta[item];
                    const status = meta?.status ?? "planned";
                    return (
                      <li key={`${item}-${index}`}>
                        <span>{item}</span>
                        <span className={`details__status-chip details__status-chip--${status}`}>
                          {status.replace("_", " ")}
                        </span>
                        <button
                          type="button"
                          className="ghost details__mini-action"
                          onClick={() => setRoadmapDetail(buildDetailFromStep(item))}
                        >
                          Details
                        </button>
                      </li>
                    );
                  })}
                </ol>
              ) : (
                <p className="details__muted">Run simulation or generate a build roadmap.</p>
              )}
              <div className="details__build-gates">
                <div className={`details__gate is-${riskTone}`}>
                  <span>Risk signals</span>
                  <strong>{riskCount}</strong>
                  <em>{riskCount ? "Review mitigation" : "No major risks yet"}</em>
                </div>
                <div className={`details__gate is-${evidenceTone}`}>
                  <span>Evidence coverage</span>
                  <strong>{evidenceCount}</strong>
                  <em>{evidenceCount ? "Prior art captured" : "Add evidence"}</em>
                </div>
              </div>
            </div>
            <div className="details__build-card">
              <span className="details__label">Assumption lab</span>
              <div className="details__build-actions">
                <button
                  type="button"
                  className="ghost"
                  onClick={handleGenerateAssumptionMap}
                  disabled={!reportReady || assumptionMapGenerating}
                >
                  {assumptionMapGenerating ? "Refreshing..." : "Refresh mapping"}
                </button>
                {assumptionMapMessage && (
                  <span className="details__muted">{assumptionMapMessage}</span>
                )}
              </div>
              {assumptionMap.length ? (
                <ul className="details__assumptions">
                  {assumptionMap
                    .slice(0, executiveMode ? 3 : 6)
                    .map((entry, index) => (
                      <li key={`${entry.assumption}-${index}`}>
                        <div>
                          <strong>{entry.assumption}</strong>
                          {entry.mitigation && (
                            <span className="details__muted">{entry.mitigation}</span>
                          )}
                          {entry.evidenceIds.length ? (
                            <span className="details__muted">
                              Evidence: {entry.evidenceIds
                                .map((id) => evidenceTitleMap.get(id) ?? id)
                                .slice(0, 2)
                                .join(" • ")}
                            </span>
                          ) : null}
                        </div>
                        <div className="details__assumption-meta">
                          <span className={`details__tag details__tag--${entry.impact}`}>
                            {entry.impact}
                          </span>
                          <span className="details__assumption-score">
                            {Math.round(entry.confidence)}%
                          </span>
                        </div>
                      </li>
                    ))}
                </ul>
              ) : (
                <p className="details__muted">Generate the assumption lab to map evidence links.</p>
              )}
            </div>
            <div className="details__build-card">
              <span className="details__label">Milestone timeline</span>
              {buildTimeline.length ? (
                <>
                  <div className="details__timeline-progress">
                    <span>{completedCount} of {buildTimeline.length} milestones complete</span>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => setCompletedMilestones([])}
                      disabled={completedCount === 0}
                    >
                      Reset
                    </button>
                  </div>
                  <div className="details__timeline">
                    {buildTimeline
                      .slice(0, executiveMode ? 3 : 6)
                      .map((item, index) => {
                      const isComplete = completedSet.has(index);
                      const meta = roadmapMeta[item.label];
                      const status = meta?.status ?? (isComplete ? "done" : "planned");
                      return (
                        <div key={`${item.label}-${index}`} className="details__timeline-item">
                          <div className="details__timeline-meta">
                            <div className="details__timeline-title">
                              <button
                                type="button"
                                className={`details__timeline-toggle ${
                                  isComplete ? "is-complete" : ""
                                }`}
                                onClick={() => toggleMilestone(index)}
                                title={isComplete ? "Mark incomplete" : "Mark complete"}
                              >
                                {isComplete ? "Done" : "To do"}
                              </button>
                              <strong>{item.label}</strong>
                            </div>
                            {item.critical && <span className="details__tag">Critical</span>}
                            <span className={`details__status-chip details__status-chip--${status}`}>
                              {status.replace("_", " ")}
                            </span>
                          </div>
                          <div className="details__timeline-info">
                            <span>
                              {item.durationWeeks ? `${item.durationWeeks} wk` : "TBD"}
                            </span>
                            <em>{item.deliverable ?? "Deliverable defined in build pack."}</em>
                            <button
                              type="button"
                              className="ghost details__mini-action"
                              onClick={() => setRoadmapDetail(buildDetailFromTimeline(item))}
                            >
                              Details
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {ganttItems.length ? (
                    <div className="details__gantt">
                      <div className="details__gantt-legend">
                        <span>Gantt view</span>
                        <div>
                          <span className="details__gantt-chip">Critical</span>
                          <span className="details__gantt-chip is-complete">Completed</span>
                        </div>
                      </div>
                      {ganttItems.slice(0, executiveMode ? 3 : 6).map((item) => (
                        <div key={`${item.label}-${item.index}`} className="details__gantt-row">
                          <span>{item.label}</span>
                          <div className="details__gantt-track">
                            <div
                              className={`details__gantt-bar ${
                                item.critical ? "is-critical" : ""
                              } ${completedSet.has(item.index) ? "is-complete" : ""}`}
                              style={{
                                left: `${item.leftPercent}%`,
                                width: `${Math.max(4, item.widthPercent)}%`,
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </>
              ) : (
                <p className="details__muted">Generate a build roadmap to see milestones.</p>
              )}
            </div>
            <div className="details__build-card details__build-card--mission">
              <span className="details__label">Mission timeline</span>
              {ganttItems.length ? (
                <>
                  <div className="details__mission-header">
                    <div>
                      <strong>Critical path</strong>
                      <span>
                        {criticalPathIndices.size
                          ? `${criticalPathIndices.size} lanes highlighted`
                          : "Auto-selected lanes"}
                      </span>
                    </div>
                    <div>
                      <strong>Window</strong>
                      <span>{missionTotalWeeks ? `${missionTotalWeeks} wks` : "TBD"}</span>
                    </div>
                  </div>
                  <div className="details__mission">
                    {ganttItems.slice(0, executiveMode ? 4 : 8).map((item) => {
                      const isCritical = criticalPathIndices.has(item.index);
                      const isComplete = completedSet.has(item.index);
                      return (
                        <div
                          key={`${item.label}-${item.index}`}
                          className={`details__mission-row ${
                            isCritical ? "is-critical" : ""
                          } ${isComplete ? "is-complete" : ""}`}
                        >
                          <span>{item.label}</span>
                          <div className="details__mission-track">
                            <div
                              className="details__mission-bar"
                              style={{
                                left: `${item.leftPercent}%`,
                                width: `${Math.max(4, item.widthPercent)}%`,
                              }}
                            />
                            <div
                              className="details__mission-glow"
                              style={{
                                left: `${item.leftPercent}%`,
                                width: `${Math.max(6, item.widthPercent)}%`,
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <p className="details__muted">
                    Amber bars are on the critical path. Green bars are complete.
                  </p>
                </>
              ) : (
                <p className="details__muted">Generate a build roadmap to visualize the mission path.</p>
              )}
            </div>
            <div className="details__build-card">
              <span className="details__label">Budget envelope</span>
              {buildBudget ? (
                <>
                  <div className="details__budget-grid">
                    <div>
                      <span className="details__budget-label">Low</span>
                      <strong>{formatBudget(buildBudget.low)}</strong>
                    </div>
                    <div>
                      <span className="details__budget-label">Medium</span>
                      <strong>{formatBudget(buildBudget.medium)}</strong>
                    </div>
                    <div>
                      <span className="details__budget-label">High</span>
                      <strong>{formatBudget(buildBudget.high)}</strong>
                    </div>
                  </div>
                  {buildBudget.notes?.length ? (
                    <ul className="details__budget-notes">
                      {buildBudget.notes
                        .slice(0, executiveMode ? 2 : 6)
                        .map((note, index) => (
                        <li key={`${note}-${index}`}>{note}</li>
                      ))}
                    </ul>
                  ) : null}
                </>
              ) : (
                <p className="details__muted">Generate a build roadmap to estimate budget.</p>
              )}
            </div>
            <div className="details__build-card">
              <span className="details__label">Compliance checklist</span>
                {complianceChecklist.length ? (
                  <ul className="details__compliance">
                    {complianceChecklist
                      .slice(0, executiveMode ? 4 : 8)
                      .map((item, index) => (
                      <li key={`${item}-${index}`}>{item}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="details__muted">Generate a build roadmap to see compliance gates.</p>
                )}
            </div>
            <div className="details__build-card">
              <span className="details__label">Supplier scout</span>
              {supplierScout.length ? (
                <div className="details__supplier">
                  {supplierScout
                    .slice(0, executiveMode ? 3 : 6)
                    .map((item, index) => (
                    <div key={`${item.category}-${index}`} className="details__supplier-item">
                      <div>
                        <strong>{item.category}</strong>
                        {item.vendors?.length ? (
                          <div className="details__muted">
                            {item.vendors
                              .slice(0, executiveMode ? 2 : 4)
                              .join(" • ")}
                          </div>
                        ) : null}
                        {item.notes && <div className="details__muted">{item.notes}</div>}
                      </div>
                      <div className="details__supplier-meta">
                        <span>
                          {item.leadTimeWeeks ? `${item.leadTimeWeeks} wk` : "TBD"}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="details__muted">Generate a build roadmap to scout suppliers.</p>
              )}
            </div>
            <div className="details__build-card">
              <span className="details__label">Risk burn-down</span>
              {adjustedRiskBurndown.length ? (
                <div className="details__burndown">
                  {adjustedRiskBurndown
                    .slice(0, executiveMode ? 4 : 6)
                    .map((item, index) => (
                    <div key={`${item.stage}-${index}`} className="details__burndown-item">
                      <div className="details__burndown-meta">
                        <span>{item.stage}</span>
                        <strong>{item.riskRemaining}%</strong>
                      </div>
                      <div className="details__burndown-track">
                        <div
                          className="details__burndown-fill"
                          style={{ width: `${Math.min(100, item.riskRemaining)}%` }}
                        />
                      </div>
                      {item.note && <em>{item.note}</em>}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="details__muted">Generate a build roadmap to see risk burn-down.</p>
              )}
            </div>
            <div className="details__build-card">
              <div className="details__build-header">
                <span className="details__label">Experiment ledger</span>
                <button type="button" className="ghost" onClick={refreshExperiments}>
                  Refresh
                </button>
              </div>
              {experimentsLoading ? (
                <p className="details__muted">Loading experiments...</p>
              ) : experimentsError ? (
                <p className="details__error">{experimentsError}</p>
              ) : experiments.length ? (
                <div className="details__experiments">
                  {experiments.slice(0, executiveMode ? 3 : 8).map((entry) => (
                    <div key={entry.id} className="details__experiment">
                      <div>
                        <strong>{entry.title}</strong>
                        {entry.hypothesis && (
                          <p className="details__muted">Hypothesis: {entry.hypothesis}</p>
                        )}
                        <label className="details__experiment-field">
                          <span>Outcome</span>
                          <input
                            type="text"
                            value={entry.outcome ?? ""}
                            onChange={(event) =>
                              updateExperimentLocal(entry.id, { outcome: event.target.value })
                            }
                            onBlur={(event) =>
                              handleExperimentBlur(entry, "outcome", event.target.value)
                            }
                          />
                        </label>
                      </div>
                      <div className="details__experiment-meta">
                        <select
                          value={entry.status}
                          onChange={(event) =>
                            handleExperimentStatus(
                              entry,
                              event.target.value as ExperimentEntry["status"]
                            )
                          }
                        >
                          <option value="planned">Planned</option>
                          <option value="running">Running</option>
                          <option value="passed">Passed</option>
                          <option value="failed">Failed</option>
                        </select>
                        <span className="details__muted">
                          Updated {new Date(entry.updatedAt).toLocaleDateString()}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="details__muted">No experiments logged yet.</p>
              )}
              <div className="details__experiment-form">
                <input
                  type="text"
                  placeholder="Experiment title"
                  value={experimentForm.title}
                  onChange={(event) =>
                    setExperimentForm((prev) => ({ ...prev, title: event.target.value }))
                  }
                />
                <input
                  type="text"
                  placeholder="Hypothesis"
                  value={experimentForm.hypothesis}
                  onChange={(event) =>
                    setExperimentForm((prev) => ({ ...prev, hypothesis: event.target.value }))
                  }
                />
                <button type="button" className="ghost" onClick={handleAddExperiment}>
                  Add experiment
                </button>
              </div>
            </div>
            <div className="details__build-card">
              <div className="details__build-header">
                <span className="details__label">Decision log</span>
                <button type="button" className="ghost" onClick={refreshDecisions}>
                  Refresh
                </button>
              </div>
              {decisionsLoading ? (
                <p className="details__muted">Loading decisions...</p>
              ) : decisionsError ? (
                <p className="details__error">{decisionsError}</p>
              ) : decisions.length ? (
                <ul className="details__decisions">
                  {decisions.slice(0, executiveMode ? 3 : 8).map((entry) => (
                    <li key={entry.id}>
                      <strong>{entry.decision}</strong>
                      <span className="details__muted">
                        {entry.owner ? `${entry.owner} • ` : ""}
                        {entry.status ?? "needs-review"}
                      </span>
                      {entry.rationale && (
                        <span className="details__muted">{entry.rationale}</span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="details__muted">No decisions logged yet.</p>
              )}
              <div className="details__decision-form">
                <input
                  type="text"
                  placeholder="Decision summary"
                  value={decisionForm.decision}
                  onChange={(event) =>
                    setDecisionForm((prev) => ({ ...prev, decision: event.target.value }))
                  }
                />
                <div className="details__decision-row">
                  <input
                    type="text"
                    placeholder="Owner"
                    value={decisionForm.owner}
                    onChange={(event) =>
                      setDecisionForm((prev) => ({ ...prev, owner: event.target.value }))
                    }
                  />
                  <select
                    value={decisionForm.status ?? "needs-review"}
                    onChange={(event) =>
                      setDecisionForm((prev) => ({
                        ...prev,
                        status: event.target.value as DecisionLogEntry["status"],
                      }))
                    }
                  >
                    <option value="needs-review">Needs review</option>
                    <option value="approved">Approved</option>
                    <option value="hold">Hold</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>
                <textarea
                  rows={2}
                  placeholder="Rationale / notes"
                  value={decisionForm.rationale}
                  onChange={(event) =>
                    setDecisionForm((prev) => ({ ...prev, rationale: event.target.value }))
                  }
                />
                <button type="button" className="ghost" onClick={handleAddDecision}>
                  Add decision
                </button>
              </div>
            </div>
            <div className="details__build-card">
              <span className="details__label">Costed BOM</span>
              {bomItems.length ? (
                <div className="details__bom">
                  {bomItems.slice(0, executiveMode ? 3 : bomItems.length).map((item) => (
                    <div key={item.item} className="details__bom-row">
                      <div>
                        <strong>{item.item}</strong>
                        <span className="details__muted">{item.quantity}</span>
                      </div>
                      <div className="details__bom-input">
                        <span className="details__muted">Unit cost</span>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={bomCosts[item.item] ?? ""}
                          onChange={(event) => handleBomCostChange(item.item, event.target.value)}
                        />
                      </div>
                    </div>
                  ))}
                  <div className="details__bom-total">
                    <span>Total estimated cost</span>
                    <strong>
                      {bomTotals.count
                        ? `${budgetCurrency} ${Math.round(bomTotals.total).toLocaleString()}`
                        : "Add unit costs"}
                    </strong>
                  </div>
                </div>
              ) : (
                <p className="details__muted">No BOM items yet.</p>
              )}
            </div>
            <div className="details__build-card">
              <span className="details__label">IP strategy</span>
              {ipStrategy ? (
                <div className="details__ip">
                  <p className="details__muted">{ipStrategy.summary}</p>
                  {ipStrategy.claimThemes.length ? (
                    <>
                      <span className="details__muted">Claim themes</span>
                      <ul>
                        {ipStrategy.claimThemes
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                  {ipStrategy.filingPlan.length ? (
                    <>
                      <span className="details__muted">Filing plan</span>
                      <ul>
                        {ipStrategy.filingPlan
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                  {ipStrategy.risks.length ? (
                    <>
                      <span className="details__muted">Risks</span>
                      <ul>
                        {ipStrategy.risks
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </>
                  ) : null}
                </div>
              ) : (
                <p className="details__muted">Generate a build roadmap to map IP strategy.</p>
              )}
            </div>
            <div className="details__build-card">
              <span className="details__label">Executive brief</span>
              {executiveBrief ? (
                <div className="details__executive">
                  <p>{summarizeText(executiveBrief.verdictSummary, 2)}</p>
                  <div className="details__executive-funding">
                    <span>Funding ask</span>
                    <strong>
                      {executiveBrief.fundingAsk?.currency ?? "USD"}{" "}
                      {Math.round(executiveBrief.fundingAsk?.low ?? 0).toLocaleString()}{" "}
                      –{" "}
                      {Math.round(executiveBrief.fundingAsk?.high ?? 0).toLocaleString()}
                    </strong>
                  </div>
                  {executiveBrief.slideDeck?.length ? (
                    <div className="details__executive-deck">
                      {executiveBrief.slideDeck.slice(0, 3).map((slide, index) => (
                        <div key={`${slide.title}-${index}`}>
                          <strong>{slide.title}</strong>
                          <ul>
                            {slide.bullets
                              .slice(0, executiveMode ? 2 : 4)
                              .map((bullet, bulletIndex) => (
                              <li key={`${bullet}-${bulletIndex}`}>{bullet}</li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="details__muted">Generate a build roadmap to create the executive brief.</p>
              )}
            </div>
            <div className="details__build-card">
              <span className="details__label">Constraint gates</span>
              {constraintGates.length ? (
                <div className="details__gates">
                  {constraintGates
                    .slice(0, executiveMode ? 4 : 8)
                    .map((gate, index) => (
                    <div key={`${gate.gate}-${index}`} className={`details__gate-row is-${gate.status}`}>
                      <span>{gate.gate}</span>
                      <strong>{gate.status}</strong>
                      {gate.note && <em>{gate.note}</em>}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="details__muted">No constraint gates yet.</p>
              )}
            </div>
            <div className="details__build-card">
              <span className="details__label">Hiring plan</span>
              {hiringPlan.length ? (
                <div className="details__hiring">
                  {hiringPlan
                    .slice(0, executiveMode ? 2 : hiringPlan.length)
                    .map((item, index) => (
                    <div key={`${item.phase}-${index}`} className="details__hiring-item">
                      <div>
                        <strong>{item.phase}</strong>
                        <div className="details__muted">
                          {item.roles.slice(0, 3).join(" • ")}
                        </div>
                      </div>
                      <div className="details__hiring-meta">
                        <span>{item.headcount} FTE</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="details__muted">Generate a build roadmap to see staffing needs.</p>
              )}
            </div>
            <div className="details__build-card">
              <span className="details__label">Budget burn</span>
              {budgetBurn.length ? (
                <div className="details__burn">
                  {budgetBurn
                    .slice(0, executiveMode ? 2 : budgetBurn.length)
                    .map((item, index) => (
                    <div key={`${item.phase}-${index}`} className="details__burn-item">
                      <div>
                        <strong>{item.phase}</strong>
                        {item.notes && <div className="details__muted">{item.notes}</div>}
                      </div>
                      <div className="details__burn-meta">
                        <span>
                          {item.monthlyBurn ? formatBudget(item.monthlyBurn) : "TBD"} / month
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="details__muted">Generate a build roadmap to estimate burn.</p>
              )}
            </div>
            <div className="details__build-card">
              <span className="details__label">Scenario analysis</span>
              {scenarioAnalysis ? (
                <div className="details__scenario">
                  <p>
                    <strong>Best case:</strong> {scenarioAnalysis.bestCase}
                  </p>
                  <p>
                    <strong>Expected case:</strong> {scenarioAnalysis.expectedCase}
                  </p>
                  <p>
                    <strong>Worst case:</strong> {scenarioAnalysis.worstCase}
                  </p>
                  {scenarioAnalysis.sensitivities.length ? (
                    <div className="details__scenario-list">
                      <span>Sensitivities</span>
                      <ul>
                        {scenarioAnalysis.sensitivities
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item, index) => (
                          <li key={`${item}-${index}`}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="details__muted">Generate a build roadmap to see scenarios.</p>
              )}
            </div>
            <div className="details__build-card">
              <span className="details__label">Competitive intelligence</span>
              {competitiveIntel ? (
                <div className="details__intel">
                  <div>
                    <span className="details__muted">Closest players</span>
                    <ul>
                      {competitiveIntel.players
                        .slice(0, executiveMode ? 3 : 5)
                        .map((item, index) => (
                        <li key={`${item}-${index}`}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <span className="details__muted">Differentiators</span>
                    <ul>
                      {competitiveIntel.differentiators
                        .slice(0, executiveMode ? 3 : 5)
                        .map((item, index) => (
                        <li key={`${item}-${index}`}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <span className="details__muted">Price bands</span>
                    <ul>
                      {competitiveIntel.priceBands
                        .slice(0, executiveMode ? 2 : 3)
                        .map((item, index) => (
                        <li key={`${item}-${index}`}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              ) : (
                <p className="details__muted">Generate a build roadmap to map competitors.</p>
              )}
            </div>
            <div className="details__build-card">
              <span className="details__label">Go-to-market</span>
              {goToMarket ? (
                <div className="details__market">
                  {goToMarket.positioning && (
                    <p>
                      <strong>Positioning:</strong> {goToMarket.positioning}
                    </p>
                  )}
                  {goToMarket.targetSegments?.length ? (
                    <div>
                      <span className="details__muted">Target segments</span>
                      <ul>
                        {goToMarket.targetSegments
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {goToMarket.channels?.length ? (
                    <div>
                      <span className="details__muted">Channels</span>
                      <ul>
                        {goToMarket.channels
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {goToMarket.launchPlan?.length ? (
                    <div>
                      <span className="details__muted">Launch plan</span>
                      <ul>
                        {goToMarket.launchPlan
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {goToMarket.marketingAssets?.length ? (
                    <div>
                      <span className="details__muted">Marketing assets</span>
                      <ul>
                        {goToMarket.marketingAssets
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {goToMarket.salesMotion?.length ? (
                    <div>
                      <span className="details__muted">Sales motion</span>
                      <ul>
                        {goToMarket.salesMotion
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {goToMarket.partnerships?.length ? (
                    <div>
                      <span className="details__muted">Partnerships</span>
                      <ul>
                        {goToMarket.partnerships
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {goToMarket.successMetrics?.length ? (
                    <div>
                      <span className="details__muted">Success metrics</span>
                      <ul>
                        {goToMarket.successMetrics
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="details__muted">Generate a build roadmap to map go-to-market.</p>
              )}
            </div>
            <div className="details__build-card">
              <span className="details__label">Pricing & revenue</span>
              {pricingStrategy || revenueModel ? (
                <div className="details__pricing">
                  {pricingStrategy?.model && (
                    <p>
                      <strong>Model:</strong> {pricingStrategy.model}
                    </p>
                  )}
                  {pricingStrategy?.tiers?.length ? (
                    <div>
                      <span className="details__muted">Tiers</span>
                      <ul>
                        {pricingStrategy.tiers
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {pricingStrategy?.rationale && (
                    <p className="details__muted">{pricingStrategy.rationale}</p>
                  )}
                  {pricingStrategy?.targetMargins?.length ? (
                    <div>
                      <span className="details__muted">Target margins</span>
                      <ul>
                        {pricingStrategy.targetMargins
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {revenueModel?.streams?.length ? (
                    <div>
                      <span className="details__muted">Revenue streams</span>
                      <ul>
                        {revenueModel.streams
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {revenueModel?.unitEconomics?.length ? (
                    <div>
                      <span className="details__muted">Unit economics</span>
                      <ul>
                        {revenueModel.unitEconomics
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {revenueModel?.breakEven && (
                    <p className="details__muted">Break-even: {revenueModel.breakEven}</p>
                  )}
                </div>
              ) : (
                <p className="details__muted">Generate a build roadmap to model pricing.</p>
              )}
            </div>
            <div className="details__build-card">
              <span className="details__label">Operations & fulfillment</span>
              {operationsPlan ? (
                <div className="details__ops">
                  {operationsPlan.manufacturing?.length ? (
                    <div>
                      <span className="details__muted">Manufacturing</span>
                      <ul>
                        {operationsPlan.manufacturing
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {operationsPlan.qa?.length ? (
                    <div>
                      <span className="details__muted">QA</span>
                      <ul>
                        {operationsPlan.qa
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {operationsPlan.logistics?.length ? (
                    <div>
                      <span className="details__muted">Logistics</span>
                      <ul>
                        {operationsPlan.logistics
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  {operationsPlan.support?.length ? (
                    <div>
                      <span className="details__muted">Support</span>
                      <ul>
                        {operationsPlan.support
                          .slice(0, executiveMode ? 3 : 6)
                          .map((item) => (
                          <li key={item}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="details__muted">Generate a build roadmap to plan operations.</p>
              )}
            </div>
          </div>
        </Details>
      </div>

      <div className="details__panel details__panel--secondary" id="section-overview">
        <div>
          <h2>Project overview</h2>
          <p>Manage project details before running feasibility analysis.</p>
        </div>
        <div className="details__meta">
          <div>
            <span className="details__label">Created</span>
            <span>{new Date(project.createdAt).toLocaleString()}</span>
          </div>
          <div>
            <span className="details__label">Last updated</span>
            <span>{new Date(project.updatedAt).toLocaleString()}</span>
          </div>
          <div>
            <span className="details__label">Draft updated</span>
            <span>{formatDate(project.draftUpdatedAt)}</span>
          </div>
          <div>
            <span className="details__label">Last run</span>
            <span>{formatDate(project.lastRunAt)}</span>
          </div>
        </div>
      </div>

      <div className="details__panel details__panel--secondary" id="section-rename">
        <h2>Rename project</h2>
        <div className="details__rename">
          <input
            type="text"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <button
            type="button"
            className="primary"
            onClick={handleRename}
            disabled={isSaving}
          >
            {isSaving ? "Saving..." : "Save name"}
          </button>
        </div>
        {error && <div className="details__error">{error}</div>}
      </div>

      <div className="details__panel details__panel--secondary" id="section-config">
        <div>
          <h2>Advanced provider settings</h2>
          <p>
            Most people only need <strong>Settings</strong> in the sidebar to connect an AI.
            Use these controls only when you need a direct API, local proxy, image model or simulator.
          </p>
        </div>
        <Details className="details__fold" label="Providers and models" hint={"AI, simulation and model settings"}>
          {configLoading ? (
            <p className="details__muted">Loading settings...</p>
          ) : (
            <div className="details__config">
              <label>
                <span className="details__label">LLM provider</span>
                <select
                  value={config.llmProvider}
                  onChange={(event) =>
                    updateConfigField(
                      "llmProvider",
                      event.target.value as ApiConfig["llmProvider"]
                    )
                  }
                >
                  <option value="codex">Codex OAuth (recommended for analysis)</option>
                  <option value="meridian">Meridian local proxy</option>
                  <option value="anthropic">Anthropic API key</option>
                  <option value="openai">OpenAI API key</option>
                </select>
              </label>
              <label>
                <span className="details__label">Meridian base URL</span>
                <input
                  type="text"
                  value={config.meridianBaseUrl}
                  placeholder="http://127.0.0.1:3456"
                  onChange={(event) => updateConfigField("meridianBaseUrl", event.target.value)}
                />
              </label>
              <label>
                <span className="details__label">Meridian model</span>
                <select
                  value={config.meridianModel || "claude-opus-4-7"}
                  onChange={(event) => updateConfigField("meridianModel", event.target.value)}
                >
                  <option value="claude-opus-4-7">claude-opus-4-7 (latest)</option>
                  <option value="claude-opus-4-6">claude-opus-4-6</option>
                  <option value="claude-sonnet-4-6">claude-sonnet-4-6 (balanced)</option>
                  <option value="claude-haiku-4-5">claude-haiku-4-5 (fast)</option>
                </select>
              </label>
              <label>
                <span className="details__label">Anthropic API key</span>
                <input
                  type="password"
                  value={config.anthropicApiKey}
                  placeholder="sk-ant-..."
                  onChange={(event) => updateConfigField("anthropicApiKey", event.target.value)}
                />
              </label>
              <label>
                <span className="details__label">Anthropic model</span>
                <select
                  value={config.anthropicModel || "claude-opus-4-7"}
                  onChange={(event) => updateConfigField("anthropicModel", event.target.value)}
                >
                  <option value="claude-opus-4-7">claude-opus-4-7 (most capable)</option>
                  <option value="claude-sonnet-4-6">claude-sonnet-4-6 (balanced)</option>
                  <option value="claude-haiku-4-5-20251001">claude-haiku-4-5 (fast)</option>
                </select>
              </label>
              <label>
                <span className="details__label">OpenAI API key (optional / image fallback)</span>
                <input
                  type="password"
                  value={config.openaiApiKey}
                  onChange={(event) => updateConfigField("openaiApiKey", event.target.value)}
                />
              </label>
              <label>
                <span className="details__label">OpenAI model</span>
                <div className="details__model-row">
                  <select
                    value={modelCatalog.includes(config.openaiModel) ? config.openaiModel : "custom"}
                    onChange={(event) => {
                      const value = event.target.value;
                      if (value !== "custom") {
                        updateConfigField("openaiModel", value);
                      }
                    }}
                  >
                    {(modelCatalog.length ? modelCatalog : [
                      "gpt-4o-mini",
                      "gpt-4o",
                      "gpt-4.1-mini",
                      "gpt-4.1",
                    ]).map((model) => (
                      <option key={model} value={model}>
                        {model}
                      </option>
                    ))}
                    <option value="custom">Custom…</option>
                  </select>
                  <button
                    type="button"
                    className="ghost"
                    onClick={refreshModelCatalog}
                    disabled={modelsLoading}
                  >
                    {modelsLoading ? "Loading..." : "Refresh models"}
                  </button>
                </div>
                <input
                  type="text"
                  value={config.openaiModel}
                  placeholder="Type a model name"
                  onChange={(event) => updateConfigField("openaiModel", event.target.value)}
                />
                {modelsError && <span className="details__error">{modelsError}</span>}
              </label>
              <label>
                <span className="details__label">Image generation provider</span>
                <select
                  value={config.imageProvider}
                  onChange={(event) =>
                    updateConfigField(
                      "imageProvider",
                      event.target.value as ApiConfig["imageProvider"]
                    )
                  }
                >
                  <option value="openai">OpenAI (paid)</option>
                  <option value="local-sd-webui">Local GPU (Stable Diffusion WebUI)</option>
                  <option value="mock">Mock (placeholder)</option>
                </select>
                <span className="details__muted">
                  Local GPU uses Automatic1111/Forge with the API enabled.
                </span>
              </label>
              <label className="details__toggle">
                <span className="details__label">Force IPv4 (network stability)</span>
                <span className="details__toggle-row">
                  <input
                    type="checkbox"
                    checked={config.forceIpv4}
                    onChange={(event) =>
                      updateConfigField("forceIpv4", event.target.checked)
                    }
                  />
                  <span>Use IPv4‑first DNS to reduce OpenAI fetch failures.</span>
                </span>
              </label>
              {config.imageProvider === "local-sd-webui" && (
                <label>
                  <span className="details__label">Local image base URL</span>
                  <input
                    type="text"
                    value={config.imageBaseUrl}
                    placeholder="http://127.0.0.1:7860"
                    onChange={(event) =>
                      updateConfigField("imageBaseUrl", event.target.value)
                    }
                  />
                </label>
              )}
              <label>
                <span className="details__label">OpenAI image model</span>
                <div className="details__model-row">
                  {(() => {
                    const imageModels = (modelCatalog.length
                      ? modelCatalog.filter((model) => /image|dall-e/i.test(model))
                      : ["gpt-image-1"]) as string[];
                    const selectValue = config.useCheapestImageModel
                      ? "auto"
                      : imageModels.includes(config.openaiImageModel)
                        ? config.openaiImageModel
                        : "custom";
                    return (
                      <select
                        value={selectValue}
                        disabled={config.imageProvider !== "openai"}
                        onChange={(event) => {
                          const value = event.target.value;
                          if (value === "auto") {
                            updateConfigField("useCheapestImageModel", true);
                          } else if (value === "custom") {
                            updateConfigField("useCheapestImageModel", false);
                          } else {
                            updateConfigField("useCheapestImageModel", false);
                            updateConfigField("openaiImageModel", value);
                          }
                        }}
                      >
                        <option value="auto">Cheapest (auto)</option>
                        {imageModels.map((model) => (
                          <option key={model} value={model}>
                            {model}
                          </option>
                        ))}
                        <option value="custom">Custom…</option>
                      </select>
                    );
                  })()}
                </div>
                <input
                  type="text"
                  value={config.openaiImageModel}
                  placeholder="Type an image model name"
                  disabled={config.useCheapestImageModel || config.imageProvider !== "openai"}
                  onChange={(event) =>
                    updateConfigField("openaiImageModel", event.target.value)
                  }
                />
                <label className="details__toggle">
                  <span className="details__label">Use cheapest image model</span>
                  <span className="details__toggle-row">
                    <input
                      type="checkbox"
                      checked={config.useCheapestImageModel}
                      disabled={config.imageProvider !== "openai"}
                      onChange={(event) =>
                        updateConfigField("useCheapestImageModel", event.target.checked)
                      }
                    />
                    <span>Let Forge pick the lowest-cost image model.</span>
                  </span>
                </label>
              </label>
              <label>
                <span className="details__label">Simulation engine</span>
                <select
                  value={config.simulationEngine}
                  onChange={(event) =>
                    updateConfigField(
                      "simulationEngine",
                      event.target.value as ApiConfig["simulationEngine"]
                    )
                  }
                >
                  <option value="auto">Auto</option>
                  <option value="openai">OpenAI (AI)</option>
                  <option value="external">External engine (HTTP)</option>
                  <option value="mock">Mock (offline)</option>
                  <option value="disabled">Disabled</option>
                </select>
              </label>
              <label>
                <span className="details__label">Simulation model override</span>
                <input
                  type="text"
                  value={config.simulationModel}
                  placeholder="Leave blank to use the main model"
                  disabled={
                    config.simulationEngine === "external" ||
                    config.simulationEngine === "mock" ||
                    config.simulationEngine === "disabled"
                  }
                  onChange={(event) =>
                    updateConfigField("simulationModel", event.target.value)
                  }
                />
                <span className="details__muted">
                  Use this to pick a model that works well for simulation output.
                </span>
              </label>
              {config.simulationEngine === "external" && (
                <>
                  <label>
                    <span className="details__label">External simulator</span>
                    <select
                      value={config.simulationExternalProviderId}
                      onChange={(event) =>
                        updateConfigField("simulationExternalProviderId", event.target.value)
                      }
                    >
                      <option value="">Manual endpoint</option>
                      {simulationProviders.map((provider) => (
                        <option key={provider.id} value={provider.id}>
                          {provider.name}
                        </option>
                      ))}
                    </select>
                    <span className="details__muted">
                      Choose a registered simulator or leave on manual endpoint.
                    </span>
                  </label>
                  <label>
                    <span className="details__label">Simulation engine base URL</span>
                    <input
                      type="text"
                      value={config.simulationBaseUrl}
                      placeholder="https://sim.example.com"
                      disabled={Boolean(config.simulationExternalProviderId)}
                      onChange={(event) =>
                        updateConfigField("simulationBaseUrl", event.target.value)
                      }
                    />
                    <span className="details__muted">
                      Expected endpoint: POST /simulate returning summary, findings, confidence.
                    </span>
                  </label>
                  <label>
                    <span className="details__label">Simulation engine API key</span>
                    <input
                      type="password"
                      value={config.simulationApiKey}
                      disabled={Boolean(config.simulationExternalProviderId)}
                      onChange={(event) =>
                        updateConfigField("simulationApiKey", event.target.value)
                      }
                    />
                  </label>
                  <div className="details__row">
                    <button
                      type="button"
                      className="ghost"
                      onClick={handleCheckExternalSimulation}
                      disabled={
                        externalCheckLoading ||
                        (!config.simulationExternalProviderId && !config.simulationBaseUrl.trim())
                      }
                    >
                      {externalCheckLoading ? "Checking..." : "Check external engine"}
                    </button>
                    {externalCheckStatus && (
                      <span className="details__muted">{externalCheckStatus}</span>
                    )}
                  </div>
                  <div className="details__provider">
                    <span className="details__label">Register simulator</span>
                    <div className="details__row">
                      <input
                        type="text"
                        placeholder="Provider name"
                        value={providerForm.name}
                        onChange={(event) =>
                          setProviderForm((current) => ({
                            ...current,
                            name: event.target.value,
                          }))
                        }
                      />
                      <input
                        type="text"
                        placeholder="https://sim.example.com"
                        value={providerForm.baseUrl}
                        onChange={(event) =>
                          setProviderForm((current) => ({
                            ...current,
                            baseUrl: event.target.value,
                          }))
                        }
                      />
                    </div>
                    <div className="details__row">
                      <input
                        type="password"
                        placeholder="API key (optional)"
                        value={providerForm.apiKey}
                        onChange={(event) =>
                          setProviderForm((current) => ({
                            ...current,
                            apiKey: event.target.value,
                          }))
                        }
                      />
                      <button
                        type="button"
                        className="ghost"
                        onClick={handleSaveProvider}
                        disabled={providerSaving}
                      >
                        {providerSaving ? "Saving..." : "Save provider"}
                      </button>
                    </div>
                    {providerError ? (
                      <div className="details__error">{providerError}</div>
                    ) : null}
                    {simulationProviders.length > 0 ? (
                      <div className="details__provider-list">
                        {simulationProviders.map((provider) => (
                          <div key={provider.id} className="details__provider-card">
                            <div>
                              <strong>{provider.name}</strong>
                              <div className="details__muted">{provider.baseUrl}</div>
                            </div>
                            <button
                              type="button"
                              className="ghost"
                              onClick={() => handleDeleteProvider(provider.id)}
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="details__muted">No external simulators registered.</p>
                    )}
                  </div>
                </>
              )}
              <label>
                <span className="details__label">Simulation search mode</span>
                <select
                  value={config.simulationSearchMode}
                  onChange={(event) =>
                    updateConfigField(
                      "simulationSearchMode",
                      event.target.value as ApiConfig["simulationSearchMode"]
                    )
                  }
                >
                  <option value="bounded">Standard (3 attempts)</option>
                  <option value="extended">Extended (time-boxed)</option>
                </select>
              </label>
              <label>
                <span className="details__label">Simulation library</span>
                <select
                  value={config.simulationProfile}
                  onChange={(event) =>
                    updateConfigField(
                      "simulationProfile",
                      event.target.value as ApiConfig["simulationProfile"]
                    )
                  }
                >
                  <option value="auto">Auto-detect</option>
                  <option value="hardware">Hardware</option>
                  <option value="biotech">Biotech/medical</option>
                  <option value="energy">Energy systems</option>
                  <option value="software">Software/AI</option>
                  <option value="manufacturing">Manufacturing</option>
                  <option value="aerospace">Aerospace</option>
                  <option value="general">General research</option>
                </select>
                <span className="details__muted">
                  Select a domain library to bias simulation attempts.
                </span>
              </label>
              <label>
                <span className="details__label">Parameter sweep focus</span>
                <input
                  type="text"
                  value={config.simulationParameterFocus}
                  placeholder="e.g., thermal limits, payload mass, duty cycle"
                  onChange={(event) =>
                    updateConfigField("simulationParameterFocus", event.target.value)
                  }
                />
                <span className="details__muted">
                  Provide the main variable theme to prioritize during the sweep.
                </span>
              </label>
              <label>
                <span className="details__label">Parameter sweep ranges</span>
                <textarea
                  value={config.simulationParameterRanges}
                  placeholder={"Example:\nThrust-to-weight: 3–6\nPower budget: 20–50 kW\nMass: 200–500 kg"}
                  rows={4}
                  onChange={(event) =>
                    updateConfigField("simulationParameterRanges", event.target.value)
                  }
                />
                <span className="details__muted">
                  One per line. Use "Name: range" to define explicit bounds.
                </span>
              </label>
              <label className="details__toggle">
                <span className="details__label">Guarantee mode</span>
                <span className="details__toggle-row">
                  <input
                    type="checkbox"
                    checked={config.simulationGuaranteeMode}
                    onChange={(event) =>
                      updateConfigField("simulationGuaranteeMode", event.target.checked)
                    }
                  />
                  <span>
                    Keep searching until target confidence is reached or time runs out.
                  </span>
                </span>
              </label>
              <label className="details__toggle">
                <span className="details__label">Allow fallback model on refusal</span>
                <span className="details__toggle-row">
                  <input
                    type="checkbox"
                    checked={config.simulationAllowFallbackModel}
                    disabled={
                      config.simulationEngine === "external" ||
                      config.simulationEngine === "mock" ||
                      config.simulationEngine === "disabled"
                    }
                    onChange={(event) =>
                      updateConfigField("simulationAllowFallbackModel", event.target.checked)
                    }
                  />
                  <span>
                    If the primary model refuses, try a safer fallback model once.
                  </span>
                </span>
              </label>
              <label>
                <span className="details__label">Target confidence</span>
                <select
                  value={config.simulationViabilityThreshold}
                  onChange={(event) =>
                    updateConfigField(
                      "simulationViabilityThreshold",
                      Number(event.target.value)
                    )
                  }
                >
                  <option value={80}>80%</option>
                  <option value={85}>85%</option>
                  <option value={90}>90%</option>
                  <option value={95}>95%</option>
                  <option value={97}>97%</option>
                </select>
                <span className="details__muted">
                  Guarantees are capped by real-world uncertainty and time budget.
                </span>
              </label>
              <label>
                <span className="details__label">Simulation time budget</span>
                <select
                  value={config.simulationTimeBudgetMinutes}
                  onChange={(event) =>
                    updateConfigField(
                      "simulationTimeBudgetMinutes",
                      Number(event.target.value)
                    )
                  }
                >
                  <option value={5}>5 minutes</option>
                  <option value={10}>10 minutes</option>
                  <option value={20}>20 minutes</option>
                  <option value={30}>30 minutes</option>
                  <option value={45}>45 minutes</option>
                  <option value={60}>60 minutes</option>
                </select>
                <span className="details__muted">
                  Extended mode keeps testing new approaches until viable or time runs out.
                </span>
              </label>
              <label>
                <span className="details__label">Simulation request timeout</span>
                <select
                  value={config.simulationTimeoutMs}
                  onChange={(event) =>
                    updateConfigField(
                      "simulationTimeoutMs",
                      Number(event.target.value)
                    )
                  }
                >
                  <option value={30000}>30 seconds</option>
                  <option value={45000}>45 seconds</option>
                  <option value={60000}>60 seconds</option>
                  <option value={90000}>90 seconds</option>
                  <option value={120000}>120 seconds</option>
                  <option value={180000}>180 seconds</option>
                </select>
                <span className="details__muted">
                  Increase if the simulation stage reports timeouts.
                </span>
              </label>
              <label>
                <span className="details__label">Patent API key</span>
                <input
                  type="password"
                  value={config.patentApiKey}
                  onChange={(event) => updateConfigField("patentApiKey", event.target.value)}
                />
              </label>
              <label>
                <span className="details__label">Patent API base URL</span>
                <input
                  type="text"
                  value={config.patentBaseUrl}
                  placeholder="https://api.example.com"
                  onChange={(event) => updateConfigField("patentBaseUrl", event.target.value)}
                />
              </label>
              <label>
                <span className="details__label">CAD engine</span>
                <select
                  value={config.cadProvider}
                  onChange={(event) =>
                    updateConfigField("cadProvider", event.target.value as ApiConfig["cadProvider"])
                  }
                >
                  <option value="primitive">Primitive (offline)</option>
                  <option value="text-to-cad">Text-to-CAD (AI)</option>
                  <option value="trellis-2">Trellis 2 (Image-to-3D)</option>
                  <option value="disabled">Disabled</option>
                </select>
              </label>
              {config.cadProvider === "trellis-2" && (
                <>
                  <label>
                    <span className="details__label">Trellis base URL</span>
                    <input
                      type="text"
                      value={config.trellisBaseUrl}
                      placeholder="http://127.0.0.1:7861"
                      onChange={(event) =>
                        updateConfigField("trellisBaseUrl", event.target.value)
                      }
                    />
                  </label>
                  <label>
                    <span className="details__label">Trellis API key (optional)</span>
                    <input
                      type="password"
                      value={config.trellisApiKey}
                      onChange={(event) =>
                        updateConfigField("trellisApiKey", event.target.value)
                      }
                    />
                  </label>
                  <label>
                    <span className="details__label">Hugging Face token (for gated weights)</span>
                    <input
                      type="password"
                      value={config.trellisHfToken}
                      placeholder="hf_..."
                      onChange={(event) =>
                        updateConfigField("trellisHfToken", event.target.value)
                      }
                    />
                  </label>
                  <label>
                    <span className="details__label">Trellis model</span>
                    <input
                      type="text"
                      value={config.trellisModel}
                      placeholder="microsoft/TRELLIS.2-4B"
                      onChange={(event) =>
                        updateConfigField("trellisModel", event.target.value)
                      }
                    />
                  </label>
                  <label>
                    <span className="details__label">Trellis mode</span>
                    <select
                      value={config.trellisMode}
                      onChange={(event) =>
                        updateConfigField("trellisMode", event.target.value as ApiConfig["trellisMode"])
                      }
                    >
                      <option value="auto">Auto</option>
                      <option value="gpu">GPU</option>
                      <option value="cpu">CPU</option>
                    </select>
                  </label>
                  <div className="details__row">
                    <button
                      type="button"
                      className="ghost"
                      onClick={handleCheckTrellis}
                      disabled={trellisCheckLoading || !config.trellisBaseUrl.trim()}
                    >
                      {trellisCheckLoading ? "Checking..." : "Check Trellis"}
                    </button>
                    {trellisCheckStatus && (
                      <span className="details__muted">{trellisCheckStatus}</span>
                    )}
                  </div>
                  <div className="details__row">
                    <button
                      type="button"
                      className="ghost"
                      onClick={handleCheckTrellisAuth}
                      disabled={trellisAuthLoading || !config.trellisHfToken.trim()}
                    >
                      {trellisAuthLoading ? "Validating..." : "Test HF token"}
                    </button>
                    {trellisAuthStatus && (
                      <span className="details__muted">{trellisAuthStatus}</span>
                    )}
                  </div>
                </>
              )}
              <label className="details__toggle">
                <span className="details__label">Offline mock mode</span>
                <span className="details__toggle-row">
                  <input
                    type="checkbox"
                    checked={config.useMockAgents}
                    onChange={(event) =>
                      updateConfigField("useMockAgents", event.target.checked)
                    }
                  />
                  <span>Use mock agents to run analysis without API keys.</span>
                </span>
              </label>
              <label className="details__toggle">
                <span className="details__label">Auto-export report bundle</span>
                <span className="details__toggle-row">
                  <input
                    type="checkbox"
                    checked={config.autoExportOnComplete}
                    onChange={(event) =>
                      updateConfigField("autoExportOnComplete", event.target.checked)
                    }
                  />
                  <span>Export PDF + JSON + media when analysis completes.</span>
                </span>
              </label>
              <label>
                <span className="details__label">Auto-export format</span>
                <select
                  value={config.autoExportFormat}
                  onChange={(event) =>
                    updateConfigField(
                      "autoExportFormat",
                      event.target.value as ApiConfig["autoExportFormat"]
                    )
                  }
                  disabled={!config.autoExportOnComplete}
                >
                  <option value="zip">Zip archive</option>
                  <option value="folder">Folder</option>
                </select>
              </label>
              <label className="details__toggle">
                <span className="details__label">Skip PDF when headless</span>
                <span className="details__toggle-row">
                  <input
                    type="checkbox"
                    checked={config.autoExportSkipPdfWhenHeadless}
                    disabled={!config.autoExportOnComplete}
                    onChange={(event) =>
                      updateConfigField("autoExportSkipPdfWhenHeadless", event.target.checked)
                    }
                  />
                  <span>Silent mode: export JSON + media only in headless runs.</span>
                </span>
              </label>
              <div className="details__config-actions">
                <button
                  type="button"
                  className="primary"
                  onClick={handleSaveConfig}
                  disabled={configSaving}
                >
                  {configSaving ? "Saving..." : "Save settings"}
                </button>
                {configSaved && <span className="details__success">{configSaved}</span>}
              </div>
              {configError && <div className="details__error">{configError}</div>}
            </div>
          )}
        </Details>
      </div>

      <div
        className="details__panel details__panel--secondary details__panel--wide"
        id="section-parsed"
      >
        <h2>How the idea was understood</h2>
        <Details className="details__fold" label="The idea brief" hint={briefHint}>
          {parsedLoading ? (
            <div className="details__loader">
              <InfinityLoader label="Loading parsed idea" />
            </div>
          ) : parsedError ? (
            <div className="details__error">{parsedError}</div>
          ) : parsedIdea ? (
            <div className="details__parsed">
              <div>
                <span className="details__label">Title</span>
                <p>{parsedIdea.title}</p>
              </div>
              <div>
                <span className="details__label">Summary</span>
                <p>{parsedIdea.summary}</p>
              </div>
              <div>
                <span className="details__label">Constraints</span>
                {renderList(parsedIdea.constraints, listLimit)}
              </div>
              <div>
                <span className="details__label">Assumptions</span>
                {renderList(parsedIdea.assumptions, listLimit)}
              </div>
              <div>
                <span className="details__label">Target users</span>
                {renderList(parsedIdea.targetUsers, listLimit)}
              </div>
              <div>
                <span className="details__label">Environment</span>
                {renderList(parsedIdea.environment, listLimit)}
              </div>
              <div>
                <span className="details__label">Risk signals</span>
                {renderList(parsedIdea.risks, listLimit)}
              </div>
              <div>
                <span className="details__label">Parsed on</span>
                <p>{formatDate(parsedIdea.updatedAt)}</p>
              </div>
            </div>
          ) : (
            <p className="details__muted">
              No parsed idea stored yet. Run the wizard to generate one.
            </p>
          )}
        </Details>
      </div>

      <div
        className="details__panel details__panel--secondary details__panel--wide"
        id="section-report"
      >
        <div className="details__section-header">
          <h2>Latest report</h2>
          <div className="details__panel-actions">
            <button
              type="button"
              className="ghost"
              onClick={() => {
                setReportLoading(true);
                setReportError(null);
                void (async () => {
                  if (!window.forge?.getLatestReport) {
                    setReportError("Report API unavailable.");
                    setReportLoading(false);
                    return;
                  }
                  try {
                    const latest = await window.forge.getLatestReport(project.id);
                    setReport(latest);
                  } catch {
                    setReportError("Unable to load report.");
                  } finally {
                    setReportLoading(false);
                  }
                })();
              }}
            >
              Refresh
            </button>
            <button
              type="button"
              className="primary"
              disabled={!canViewReport}
              onClick={() => {
                if (report) {
                  onViewReport({ projectId: report.projectId, jobId: report.jobId });
                }
              }}
            >
              Open full report
            </button>
          </div>
        </div>
        <Details className="details__fold" label="What the latest report says" hint={report ? `${verdictLabel}, ${verdictScore ?? "--"}/100` : "No report yet"}>
          {reportLoading ? (
            <div className="details__loader">
              <InfinityLoader label="Loading report" />
            </div>
          ) : reportError ? (
            <div className="details__error">{reportError}</div>
          ) : !report ? (
            <p className="details__muted">No report generated yet.</p>
          ) : (
            <div className="details__report">
              <p className="details__report-summary">
                {summarizeText(report.payload.summary, executiveMode ? 1 : 3)}
              </p>
              {renderScorecard(report.payload.scorecard)}
              <div className="details__report-grid">
                <div>
                  <span className="details__label">Assumptions</span>
                  {renderList(report.payload.assumptions, listLimit)}
                </div>
                <div>
                  <span className="details__label">Risk signals</span>
                  {renderList(report.payload.risks, listLimit)}
                </div>
                <div>
                  <span className="details__label">Prototype plan</span>
                  {renderList(report.payload.prototypePlan, listLimit)}
                </div>
                {reportBuildPlan?.length ? (
                  <div>
                    <span className="details__label">Build roadmap</span>
                    <ol>
                      {reportBuildPlan.map((item, index) => (
                        <li key={`${item}-${index}`}>{item}</li>
                      ))}
                    </ol>
                  </div>
                ) : null}
                <div>
                  <span className="details__label">3D generation</span>
                  {report.payload.cad ? (
                    <div className="details__simulation">
                      {report.payload.cad.engineLabel && (
                        <p className="details__muted">
                          Engine: {report.payload.cad.engineLabel}
                        </p>
                      )}
                      <p>{report.payload.cad.summary}</p>
                      {report.payload.cad.primitive && (
                        <p className="details__muted">
                          Primitive: {report.payload.cad.primitive}
                        </p>
                      )}
                      {report.payload.cad.dimensions && (
                        <p className="details__muted">
                          Dimensions: {report.payload.cad.dimensions.width} x{" "}
                          {report.payload.cad.dimensions.height} x{" "}
                          {report.payload.cad.dimensions.depth}{" "}
                          {report.payload.cad.dimensions.unit}
                        </p>
                      )}
                      {report.payload.cad.outputs.length === 0 ? (
                        <span className="details__empty">No CAD outputs yet</span>
                      ) : (
                        <ul>
                          {report.payload.cad.outputs.map((item, index) => (
                            <li key={`${item}-${index}`}>{item}</li>
                          ))}
                        </ul>
                      )}
                      {report.payload.cad.notes?.length ? (
                        <div className="details__muted">
                          {renderList(report.payload.cad.notes, listLimit)}
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <span className="details__empty">No CAD summary yet</span>
                  )}
                </div>
                <div>
                  <span className="details__label">Evidence highlights</span>
                  {report.payload.evidence.highlights.length === 0 ? (
                    <span className="details__empty">No highlights yet</span>
                  ) : (
                    <ul>
                      {report.payload.evidence.highlights
                        .slice(
                          0,
                          executiveMode ? 3 : report.payload.evidence.highlights.length
                        )
                        .map((hit) => (
                        <li key={hit.id}>{hit.title}</li>
                      ))}
                    </ul>
                  )}
                </div>
                <div>
                  <span className="details__label">AI simulation</span>
                  {report.payload.simulation ? (
                    <div className="details__simulation">
                      {report.payload.simulation.engineLabel && (
                        <p className="details__muted">
                          Engine: {report.payload.simulation.engineLabel}
                        </p>
                      )}
                      <p>{summarizeText(report.payload.simulation.summary, 2)}</p>
                      <p className="details__muted">
                        Confidence: {report.payload.simulation.confidence}/100
                      </p>
                      {report.payload.simulation.recommendedPath && (
                        <p className="details__muted">
                          Recommended path: {report.payload.simulation.recommendedPath}
                        </p>
                      )}
                      {report.payload.simulation.findings.length === 0 ? (
                        <span className="details__empty">No simulation findings yet</span>
                      ) : (
                        <ul>
                          {report.payload.simulation.findings
                            .slice(
                              0,
                              executiveMode
                                ? 3
                                : report.payload.simulation.findings.length
                            )
                            .map((item, index) => (
                            <li key={`${item}-${index}`}>{item}</li>
                          ))}
                        </ul>
                      )}
                      {report.payload.simulation.actionPlan?.length ? (
                        <>
                          <p className="details__label">Next steps</p>
                          <ol>
                            {report.payload.simulation.actionPlan
                              .slice(0, executiveMode ? 3 : 6)
                              .map((item, index) => (
                              <li key={`${item}-${index}`}>{item}</li>
                            ))}
                          </ol>
                        </>
                      ) : null}
                      {report.payload.simulation.realityGap ? (
                        <p className="details__muted">
                          Reality gap: {report.payload.simulation.realityGap.label} ·{" "}
                          {report.payload.simulation.realityGap.score}/100
                        </p>
                      ) : null}
                      {report.payload.simulation.testMatrix?.length ? (
                        <>
                          <p className="details__label">Test matrix</p>
                          <ul>
                            {report.payload.simulation.testMatrix
                              .slice(0, executiveMode ? 3 : 5)
                              .map((entry, index) => (
                              <li key={`${entry.label}-${index}`}>
                                {entry.label} · {entry.viability}/100 · {entry.status}
                              </li>
                            ))}
                          </ul>
                        </>
                      ) : null}
                      {report.payload.simulation.attempts?.length ? (
                        <p className="details__muted">
                          Attempts tested: {report.payload.simulation.attempts.length}
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <span className="details__empty">No simulation summary yet</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </Details>
      </div>

      <div
        className="details__panel details__panel--secondary details__panel--wide"
        id="section-evidence"
      >
        <div className="details__section-header">
          <h2>Evidence snapshots</h2>
          <button
            type="button"
            className="ghost"
            onClick={() => {
              setEvidenceLoading(true);
              setEvidenceError(null);
              void (async () => {
                if (!window.forge?.listEvidence) {
                  setEvidenceError("Evidence API unavailable.");
                  setEvidenceLoading(false);
                  return;
                }
                try {
                  const items = await window.forge.listEvidence(project.id);
                  setEvidence(items);
                  if (items.length > 0) {
                    setSelectedEvidenceId((current) => current ?? items[0].id);
                  }
                } catch {
                  setEvidenceError("Unable to load evidence.");
                } finally {
                  setEvidenceLoading(false);
                }
              })();
            }}
          >
            Refresh
          </button>
        </div>
        <Details className="details__fold" label="Evidence snapshots" hint={`${evidence.length} snapshot${evidence.length === 1 ? "" : "s"}`}>
          {evidenceLoading ? (
            <div className="details__loader">
              <InfinityLoader label="Loading evidence" />
            </div>
          ) : evidenceError ? (
            <div className="details__error">{evidenceError}</div>
          ) : !latestEvidence ? (
            <p className="details__muted">No evidence snapshots yet.</p>
          ) : (
            <div className="details__evidence">
              <div className="details__evidence-controls">
                <label>
                  <span className="details__label">Snapshot</span>
                  <select
                    value={activeEvidence?.id ?? ""}
                    onChange={(event) => setSelectedEvidenceId(event.target.value)}
                  >
                    {evidence.map((snapshot) => (
                      <option key={snapshot.id} value={snapshot.id}>
                        {new Date(snapshot.createdAt).toLocaleString()} •{" "}
                        {snapshot.hits.length} hits
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="details__label">Search</span>
                  <input
                    type="text"
                    placeholder="Filter by title or snippet"
                    value={evidenceQuery}
                    onChange={(event) => setEvidenceQuery(event.target.value)}
                  />
                </label>
                <label>
                  <span className="details__label">Min score</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={evidenceMinScore}
                    onChange={(event) => setEvidenceMinScore(Number(event.target.value))}
                  />
                  <span className="details__slider-value">{evidenceMinScore}</span>
                </label>
              </div>
              {filteredEvidenceHits.length === 0 ? (
                <p className="details__muted">No evidence hits match your filters.</p>
              ) : (
                <div className="details__evidence-list">
                  {filteredEvidenceHits.map((hit) => (
                    <div key={hit.id} className="details__evidence-item">
                      <div>
                        <strong>{hit.title}</strong>
                        <p>{hit.snippet || "No summary available."}</p>
                        <div className="details__evidence-meta">
                          <span>Score: {Math.round(hit.score)}</span>
                          <span>ID: {hit.id}</span>
                        </div>
                      </div>
                      {hit.url ? (
                        <a href={hit.url} target="_blank" rel="noreferrer">
                          Open
                        </a>
                      ) : (
                        <span className="details__muted">No link</span>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </Details>
      </div>

      <div
        className="details__panel details__panel--secondary details__panel--wide"
        id="section-runs"
      >
        <div className="details__section-header">
          <h2>Run history</h2>
          <button
            type="button"
            className="ghost"
            onClick={() => {
              setJobsLoading(true);
              setSelectedJob(null);
              setSelectedJobExplorer(null);
              setJobsError(null);
              void (async () => {
                if (!window.forge?.listJobs) {
                  setJobsError("Run history API unavailable.");
                  setJobsLoading(false);
                  return;
                }
                try {
                  const items = await window.forge.listJobs(project.id);
                  setJobs(items);
                } catch {
                  setJobsError("Unable to load run history.");
                } finally {
                  setJobsLoading(false);
                }
              })();
            }}
          >
            Refresh
          </button>
        </div>
        <Details className="details__fold" label="All runs" hint={`${jobs.length} run${jobs.length === 1 ? "" : "s"}`}>

          {jobsLoading ? (
            <div className="details__loader">
              <InfinityLoader label="Loading run history" />
            </div>
          ) : jobsError ? (
            <div className="details__error">{jobsError}</div>
          ) : jobs.length === 0 ? (
            <p className="details__muted">No runs recorded yet.</p>
          ) : (
            <div className="details__runs">
              {jobs.map((job) => (
                <div key={job.id} className="details__run">
                  <div>
                    <span className={`details__badge details__badge--${job.status}`}>
                      {formatStatus(job.status)}
                    </span>
                    <p>Started {new Date(job.startedAt).toLocaleString()}</p>
                    <p>Ended {formatDate(job.endedAt)}</p>
                  </div>
                  <button type="button" className="ghost" onClick={() => handleViewLogs(job)}>
                    View logs
                  </button>
                </div>
              ))}
            </div>
          )}

          {selectedJob && (
            <div className="details__logs">
              <div className="details__logs-header">
                <h4>Run logs</h4>
                <div className="details__log-actions">
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => onViewReport({ projectId: project.id, jobId: selectedJob.id })}
                  >
                    View report
                  </button>
                  <JobExportPdf
                    jobId={selectedJob.id}
                    job={selectedJob}
                    variation={selectedJobExplorer?.variation}
                    redesign={selectedJobExplorer?.redesign}
                    redesignPath={selectedJobExplorer?.redesignPath}
                    explorer={selectedJobExplorer ?? undefined}
                  />
                  <JobExport
                    job={selectedJob}
                    variation={selectedJobExplorer?.variation}
                    redesign={selectedJobExplorer?.redesign}
                    redesignPath={selectedJobExplorer?.redesignPath}
                    explorer={selectedJobExplorer ?? undefined}
                  />
                </div>
              </div>
              <div className="details__log-body">
                {selectedJob.logs.length === 0 ? (
                  <p>No logs recorded.</p>
                ) : (
                  selectedJob.logs.map((log, index) => (
                    <div key={`${log.timestamp}-${index}`}>
                      {new Date(log.timestamp).toLocaleTimeString()} - {log.message}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </Details>
      </div>

      {hudMode && (
        <div className="exec-hud exec-hud--project" aria-live="polite">
          <div className="exec-hud__signal" aria-hidden="true" />
          <div className="exec-hud__card">
            <span>Decision</span>
            <strong>{verdictLabel}</strong>
            <em>{verdictScore !== null ? `${verdictScore}/100` : "Awaiting run"}</em>
          </div>
          <div className="exec-hud__card">
            <span>Readiness</span>
            <strong>{readinessScore}/100</strong>
            <em>{readinessLabel}</em>
          </div>
          <div className="exec-hud__card">
            <span>Risk signals</span>
            <strong>{riskCount}</strong>
            <em>{summarizeHud(topRisk, 1)}</em>
          </div>
          <div className="exec-hud__card">
            <span>Next step</span>
            <strong>{summarizeHud(nextStep, 1)}</strong>
            <em>{simulationConfidence !== null ? `Sim ${simulationConfidence}%` : "Sim pending"}</em>
          </div>
          {hudAlerts.length ? (
            <div className="exec-hud__alerts">
              {hudAlerts.slice(0, 4).map((alert) => (
                <div key={alert} className="exec-hud__alert">
                  {alert}
                </div>
              ))}
            </div>
          ) : (
            <div className="exec-hud__alerts exec-hud__alerts--clear">All signals nominal</div>
          )}
          <div className="exec-hud__actions">
            <button
              type="button"
              className="ghost exec-hud__action"
              onClick={() => setHudMode(false)}
            >
              Hide HUD
            </button>
            <button
              type="button"
              className="ghost exec-hud__action"
              onClick={() => scrollToSection("section-build-mode")}
            >
              Build plan
            </button>
            <button
              type="button"
              className="ghost exec-hud__action"
              disabled={!canViewReport}
              onClick={() => {
                if (report) {
                  onViewReport({ projectId: report.projectId, jobId: report.jobId });
                }
              }}
            >
              Report
            </button>
          </div>
        </div>
      )}
      {trellisMesh && (
        <MeshViewer
          open={meshViewerOpen}
          filePath={trellisMesh.path}
          label={trellisMesh.label}
          onClose={() => setMeshViewerOpen(false)}
        />
      )}
      {trellisProgress && (
        <div className="details__trellis-modal">
          <div className="details__trellis-modal-content">
            <FuiOverlay active />
            <div className="details__trellis-modal-header">
              <div>
                <p className="details__trellis-modal-title">Trellis 2 Conversion</p>
                <p className="details__trellis-modal-subtitle">
                  Generating 3D geometry from concept image
                </p>
              </div>
              {trellisProgress.status !== "running" && (
                <button
                  type="button"
                  className="ghost details__trellis-modal-close"
                  onClick={() => setTrellisProgress(null)}
                >
                  Close
                </button>
              )}
            </div>
            <div className="details__trellis-progress">
              <div
                className="details__trellis-progress-bar"
                style={{ width: `${trellisProgress.percent}%` }}
              />
            </div>
            <div className="details__trellis-progress-meta">
              <span>{trellisProgress.phase}</span>
              <span>
                {trellisProgress.status === "running"
                  ? `ETA ${formatEta(trellisProgress.etaMs)}`
                  : trellisProgress.status === "success"
                    ? "Complete"
                    : "Failed"}
              </span>
            </div>
            <div className="details__trellis-progress-percent">
              {trellisProgress.percent}%
            </div>
            <div className="details__trellis-steps">
              {trellisSteps.map((step, index) => {
                const prevUntil = index === 0 ? 0 : trellisSteps[index - 1].until;
                const isDone = trellisProgress.percent >= step.until;
                const isActive =
                  trellisProgress.percent >= prevUntil && trellisProgress.percent < step.until;
                return (
                  <div
                    key={step.label}
                    className={`details__trellis-step ${
                      isDone ? "is-done" : isActive ? "is-active" : ""
                    }`}
                  >
                    <span className="details__trellis-step-dot" />
                    <span>{step.label}</span>
                    <span>{isDone ? "Done" : isActive ? "Active" : "Pending"}</span>
                  </div>
                );
              })}
            </div>
            {trellisProgress.status === "error" && (
              <div className="details__trellis-progress-error">
                {trellisMessage ?? "Conversion failed. Review the adapter logs."}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
