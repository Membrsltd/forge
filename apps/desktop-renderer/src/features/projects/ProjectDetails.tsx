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
import { WorkshopSummary } from "./workshop/WorkshopSummary";
import { WorkshopSectionNav, type WorkshopSection } from "./workshop/WorkshopSectionNav";
import { StressAndRepairs } from "./workshop/StressAndRepairs";
import { WorkshopPanel } from "./workshop/WorkshopPanel";
import { BuildPlanPanel } from "./workshop/BuildPlanPanel";
import { SettingsPanel } from "./workshop/SettingsPanel";
import { LatestReportPanel } from "./workshop/LatestReportPanel";
import { EvidencePanel } from "./workshop/EvidencePanel";
import { RunHistoryPanel } from "./workshop/RunHistoryPanel";
import { MissionDialog } from "./workshop/MissionDialog";
import { ExecSnapshotDialog } from "./workshop/ExecSnapshotDialog";
import { RoadmapStepDialog } from "./workshop/RoadmapStepDialog";

export type Project = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  draftUpdatedAt: string | null;
  lastRunAt: string | null;
};

export type ParsedIdea = {
  title: string;
  summary: string;
  constraints: string[];
  assumptions: string[];
  targetUsers: string[];
  environment: string[];
  risks: string[];
  updatedAt: string;
};

export type JobSummary = {
  id: string;
  projectId: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
};

export type JobRecord = JobSummary & {
  logs: {
    timestamp: string;
    stage: string;
    status: string;
    message: string;
  }[];
  stages: Record<string, string>;
};

export type BuildTimelineItem = {
  label: string;
  durationWeeks?: number;
  critical?: boolean;
  deliverable?: string;
  dependsOn?: string[];
};

export type RoadmapMeta = {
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

export type ConceptImage = {
  id: string;
  label: string;
  src: string;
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

export type ReportSnapshot = {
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

export type RoadmapDetail = {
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

export type SimulationProvider = {
  id: string;
  name: string;
  baseUrl: string;
  apiKeyConfigured: boolean;
  createdAt: string;
  updatedAt: string;
};

export type ApiConfig = {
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
      ? "3D modelling tool ready"
      : "3D modelling tool not found"
    : "Checking for the 3D modelling tool";
  const openScadTitle = openScadStatus
    ? openScadStatus.available
      ? `OpenSCAD ${openScadStatus.version ?? "ready"}`
      : "OpenSCAD not detected"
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
  // The lab tools' stress test and repairs: from the run picked in the run
  // history, otherwise from the latest report.
  const latestExplorer = report ? extractJobExplorer(report) ?? null : null;
  const stressExplorer = selectedJobExplorer ?? latestExplorer;
  const stressRunLabel = selectedJobExplorer && selectedJob
    ? `the run started ${new Date(selectedJob.startedAt).toLocaleString()}`
    : "the latest run";
  const workshopSections: WorkshopSection[] = [
    { label: "Idea brief", where: "How the idea was understood, on this page", action: "Show", go: () => scrollToSection("section-parsed") },
    { label: "Analysis", where: "The verdict, scores and tests, on the result page", action: "Open the result", go: onBack },
    { label: "Report", where: "Every section, with PDF and data exports", action: "Open full report", go: openReport, disabled: !report },
    { label: "Workshop", where: "Build plan, parts, concept images, 3D model and exports, on this page", action: "Show", go: () => scrollToSection("section-workspace") },
    { label: "Redesign", where: "Repairs tried for what broke, on this page", action: "Show", go: () => scrollToSection("section-stress") },
    { label: "Survival", where: "How the leading design holds up under stress, on this page", action: "Show", go: () => scrollToSection("section-stress") },
    { label: "Evidence", where: "Sources found for this idea, on this page", action: "Show", go: () => scrollToSection("section-evidence") },
    { label: "Run history", where: "Every analysis run and its exports, on this page", action: "Show", go: () => scrollToSection("section-runs") },
    { label: "Advanced settings", where: "Which AI services and tools to use, on this page", action: "Show", go: () => scrollToSection("section-config") },
  ];
  const briefHint = parsedIdea
    ? `Summary, ${parsedIdea.constraints.length} constraint${parsedIdea.constraints.length === 1 ? "" : "s"}, ${parsedIdea.risks.length} risk signal${parsedIdea.risks.length === 1 ? "" : "s"}`
    : "Not read yet";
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
      // A target inside a closed fold would be scrolled to but not seen.
      for (let fold = target.closest("details"); fold; fold = fold.parentElement?.closest("details") ?? null) {
        fold.open = true;
      }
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

      <WorkshopSummary
        projectName={project.name}
        verdict={verdict}
        verdictTone={verdictTone}
        hasReport={Boolean(report)}
        ideaLine={ideaLine}
        facts={summaryFacts}
        action={summaryAction}
      />

      <WorkshopSectionNav sections={workshopSections} />

      <WorkshopPanel
        {...{
          activeConcept, aiProviderLabel, aiReady, bomExporting, buildPackMessage, buildPackRunning,
          buildPlanGenerating, businessPackRunning, canRunAnalysis, canRunSimulation, canViewReport,
          complianceExporting, conceptError, conceptImages, conceptLoading, config, configLoading,
          draftReady, evidence, evidenceCount, evidenceCredibility, evidenceLoading, evidenceReady,
          evidenceTone, executiveExporting, executiveMode, executiveReelExporting, formatDate,
          gaugeStyle, handleBusinessPack, handleExecutiveExport, handleExecutiveReelExport,
          handleExportBom, handleExportCompliancePack, handleExportPitchPack, handleExportRfqPack,
          handleGenerateBuildPlan, handlePrototypePack, handleQuickExport, handleRegenerateConcepts,
          handleTrellisConvert, imageProviderReady, jobs, jobsLoading, latestEvidence, nextStep,
          onRunAnalysis, onRunSimulation, onViewReport, openScadLabel, openScadStatus,
          openScadTitle, openScadTone, packBlueprintGenerating, packInfographicGenerating,
          packPreviewGenerating, packStlExporting, packTrellisConverting, parsedIdea, parsedLoading,
          pitchPackExporting, project, readinessLabel, report, reportLoading, reportReady,
          rfqExporting, riskCount, riskTone, scoreBreakdown, scrollToSection, setActiveConceptId,
          setFullscreenImage, setMeshViewerOpen, simulationConfidence, summarizeText, topRisk,
          trellisConverting, trellisMesh, trellisMessage, verdictLabel, verdictLine, verdictScore,
          verdictTone, wordCount,
        }}
      />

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

      <MissionDialog
        {...{
          buildBudget, buildNextSteps, buildTimeline, executiveMode, handleMissionNarrate,
          missionNarrating, missionOpen, missionVoiceStyle, nextStep, setMissionOpen,
          setMissionVoiceStyle, summarizeHud, summarizeText, topRisk, verdictLabel, verdictLine,
        }}
      />

      <ExecSnapshotDialog
        {...{
          buildBudget, buildNextSteps, execSnapshotOpen, executiveMode, project, report,
          setExecSnapshotOpen, summarizeHud, verdictLabel, verdictLine, verdictScore,
        }}
      />

      <RoadmapStepDialog
        {...{
          handleGenerateSop, roadmapDetail, roadmapMeta, setRoadmapDetail, sopGenerating,
          updateRoadmapMeta,
        }}
      />

      <BuildPlanPanel
        {...{
          adjustedRiskBurndown, assumptionMap, assumptionMapGenerating, assumptionMapMessage,
          bomCosts, bomItems, bomTotals, budgetBurn, budgetCurrency, buildBudget,
          buildDetailFromStep, buildDetailFromTimeline, buildNextSteps, buildPlanHint,
          buildTimeline, canViewReport, competitiveIntel, completedCount, completedSet,
          complianceChecklist, constraintGates, criticalPathIndices, decisionForm, decisions,
          decisionsError, decisionsLoading, evidenceCount, evidenceCredibility, evidenceTitleMap,
          evidenceTone, executiveBrief, executiveMode, experimentForm, experiments,
          experimentsError, experimentsLoading, formatBudget, ganttItems, goToMarket,
          handleAddDecision, handleAddExperiment, handleBomCostChange, handleExperimentBlur,
          handleExperimentStatus, handleGenerateAssumptionMap, hiringPlan, ipStrategy,
          missionTotalWeeks, onViewReport, operationsPlan, pricingStrategy, readinessItems,
          readinessScore, readinessStyle, readinessTone, refreshDecisions, refreshExperiments,
          report, reportReady, revenueModel, riskCount, riskTone, roadmapMeta, scenarioAnalysis,
          scrollToSection, setCompletedMilestones, setDecisionForm, setExecSnapshotOpen,
          setExperimentForm, setMissionOpen, setRoadmapDetail, summarizeText, supplierScout,
          toggleMilestone, updateExperimentLocal, verdictLabel,
        }}
      />

      <StressAndRepairs explorer={stressExplorer} runLabel={stressRunLabel} />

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

      <SettingsPanel
        {...{
          config, configError, configLoading, configSaved, configSaving, externalCheckLoading,
          externalCheckStatus, handleCheckExternalSimulation, handleCheckTrellis,
          handleCheckTrellisAuth, handleDeleteProvider, handleSaveConfig, handleSaveProvider,
          modelCatalog, modelsError, modelsLoading, providerError, providerForm, providerSaving,
          refreshModelCatalog, setProviderForm, simulationProviders, trellisAuthLoading,
          trellisAuthStatus, trellisCheckLoading, trellisCheckStatus, updateConfigField,
        }}
      />

      <div
        className="details__panel details__panel--secondary details__panel--wide"
        id="section-parsed"
      >
        <h2>How the idea was understood</h2>
        <Details className="details__fold" label="The idea brief" hint={briefHint}>
          {parsedLoading ? (
            <div className="details__loader">
              <InfinityLoader label="Loading the idea brief" />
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
                <span className="details__label">Read on</span>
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

      <LatestReportPanel
        {...{
          canViewReport, executiveMode, listLimit, onViewReport, project, renderList,
          renderScorecard, report, reportBuildPlan, reportError, reportLoading, setReport,
          setReportError, setReportLoading, summarizeText, verdictLabel, verdictScore,
        }}
      />

      <EvidencePanel
        {...{
          activeEvidence, evidence, evidenceError, evidenceLoading, evidenceMinScore, evidenceQuery,
          filteredEvidenceHits, latestEvidence, project, setEvidence, setEvidenceError,
          setEvidenceLoading, setEvidenceMinScore, setEvidenceQuery, setSelectedEvidenceId,
        }}
      />

      <RunHistoryPanel
        {...{
          formatDate, formatStatus, handleViewLogs, jobs, jobsError, jobsLoading, onViewReport,
          project, selectedJob, selectedJobExplorer, setJobs, setJobsError, setJobsLoading,
          setSelectedJob, setSelectedJobExplorer,
        }}
      />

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
