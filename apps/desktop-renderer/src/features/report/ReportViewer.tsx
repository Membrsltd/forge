import React, { useEffect, useState } from "react";
import "./report-viewer.css";
import { latestReportForJob } from "../../lib/reports";
import { Icon } from "../common/Icon";
import { InfinityLoader } from "../common/InfinityLoader";
import { Details } from "../common/Details";
import { SummaryCard } from "../common/SummaryCard";
import { resolveVerdict } from "../../lib/verdict";
import { takeaway, takeawayReason } from "../../lib/text";
import { MeshViewer } from "../common/MeshViewer";
import { isWebMode, mediaUrl } from "../../web-helpers";
import { PRINT_LABEL, printPage } from "../common/print";
import { BROWSER_BUNDLE_MESSAGE, browserPdfExportMessage, bundleFailureMessage } from "./exportMessages";
import { notify } from "../../lib/toast";
import { exportReportData } from "./reportData";
import { CadExportButtons, CadExportNote } from "./CadExportButtons";
import type { CadExportMessage, CadExportMethod } from "./CadExportButtons";
import { canOpenInMeshViewer } from "./media";

type EvidenceHit = {
  id: string;
  title: string;
  snippet: string;
  url?: string;
  score: number;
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
  };
};

export type ReportViewerReport = ReportSnapshot;

type ReportViewerProps = {
  projectId: string;
  jobId?: string;
  onBack: () => void;
  /** Where the back link goes, in words: "Back to result" or "Back to workshop". */
  backLabel?: string;
  /** The idea's name, for the data file's name. */
  projectName?: string;
  /** A saved report to show instead of loading one: for previews and tests. */
  initialReport?: ReportSnapshot;
  /** The tab to open on, and whether "Show all detail" starts on: for previews and tests. */
  initialTab?: ReportTab;
  initialDetail?: boolean;
};

export type ReportTab = "verdict" | "overview" | "scorecard" | "evidence" | "simulation" | "media" | "bundles";

const REPORT_TABS: { id: ReportTab; label: string }[] = [
  { id: "verdict", label: "Verdict" },
  { id: "overview", label: "Overview" },
  { id: "scorecard", label: "Scorecard" },
  { id: "evidence", label: "Evidence" },
  { id: "simulation", label: "Scenarios" },
  { id: "media", label: "Images & files" },
  { id: "bundles", label: "Exports" },
];

// Every sub-score is higher-is-better; the same plain labels as the result page.
const SUB_SCORES: { key: "technicalPlausibility" | "noveltyRisk" | "complexity" | "costRealism" | "assumptionImpact"; label: string }[] = [
  { key: "technicalPlausibility", label: "Buildable" },
  { key: "noveltyRisk", label: "Original" },
  { key: "complexity", label: "Simple to build" },
  { key: "costRealism", label: "Cost realistic" },
  { key: "assumptionImpact", label: "Resilient" },
];

const slug = (value: string) =>
  value
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/**
 * Opens the fold inside the section with this id, scrolls to it and moves
 * focus to its summary, so a jump lands on something that can be read.
 */
export const jumpToFold = (id: string, doc: Pick<Document, "getElementById"> = document): boolean => {
  const section = doc.getElementById(id);
  const fold = section?.querySelector("details") as HTMLDetailsElement | null | undefined;
  if (!section || !fold) return false;
  fold.open = true;
  section.scrollIntoView({ behavior: "smooth", block: "start" });
  (fold.querySelector("summary") as HTMLElement | null)?.focus({ preventScroll: true });
  return true;
};

type IndexEntry = { id: string; label: string };

/**
 * Gives every top-level fold in a tab an anchor and lists it. Works on the
 * elements the tab built, so the index always matches what is on screen:
 * a section left out by its condition is not there to list.
 */
const anchorFolds = (node: React.ReactNode, prefix: string, entries: IndexEntry[]): React.ReactNode =>
  React.Children.map(node, (child) => {
    if (!React.isValidElement(child)) return child;
    const element = child as React.ReactElement<{ label?: React.ReactNode; children?: React.ReactNode }>;
    if (element.type === Details) {
      const label = typeof element.props.label === "string" ? element.props.label : `Section ${entries.length + 1}`;
      let id = `${prefix}-${slug(label)}`;
      while (entries.some((entry) => entry.id === id)) id += "-2";
      entries.push({ id, label });
      return (
        <div id={id} className="report__anchor">
          {element}
        </div>
      );
    }
    if (typeof element.type !== "string" && element.type !== React.Fragment) return element;
    if (element.props.children === undefined) return element;
    return React.cloneElement(element, undefined, anchorFolds(element.props.children, prefix, entries));
  });

/** A long tab: its folds, with an index above them that jumps to each. */
const IndexedTab = ({ tab, title, children }: { tab: ReportTab; title?: string; children: React.ReactNode }) => {
  const entries: IndexEntry[] = [];
  const body = anchorFolds(children, `report-${tab}`, entries);
  return (
    <>
      {title && <h2 className="report__tab-heading">{title}</h2>}
      {entries.length > 0 && (
        <nav className="report__index" aria-label={`Sections in ${REPORT_TABS.find((item) => item.id === tab)?.label ?? tab}`}>
          <span className="report__index-label">Jump to</span>
          <ul>
            {entries.map((entry) => (
              <li key={entry.id}>
                <a
                  href={`#${entry.id}`}
                  aria-controls={entry.id}
                  onClick={(event) => {
                    if (jumpToFold(entry.id)) event.preventDefault();
                  }}
                >
                  {entry.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {body}
    </>
  );
};

const renderList = (items: string[], emptyLabel: string, limit?: number) => {
  if (!items.length) {
    return <span className="report__empty">{emptyLabel}</span>;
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
        <span className="report__muted">+ {remaining} more in full view</span>
      )}
    </>
  );
};

const copyToClipboard = async (text: string) => {
  try {
    if (navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to legacy copy
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "true");
    textarea.style.position = "absolute";
    textarea.style.left = "-9999px";
    document.body.appendChild(textarea);
    textarea.select();
    const result = document.execCommand("copy");
    document.body.removeChild(textarea);
    return result;
  } catch {
    return false;
  }
};

/** What "Voice summary" reads aloud: the same verdict the summary shows (lib/verdict). */
export const reportVoiceText = (report: ReportSnapshot, summarizeText: (text: string, maxSentences?: number) => string) => {
  const verdict = resolveVerdict(report.payload.decision?.verdict, report.payload.scorecard.overall).label;
  const confidence =
    report.payload.decision?.confidence ?? report.payload.scorecard.overall;
  const summary =
    report.payload.executiveBrief?.verdictSummary ?? report.payload.summary;
  const nextSteps =
    report.payload.decision?.nextSteps?.slice(0, 3) ??
    report.payload.prototypePlan?.slice(0, 3) ??
    [];
  return [
    `Feasibility verdict: ${verdict}.`,
    `Confidence ${confidence} percent.`,
    summarizeText(summary, 2),
    nextSteps.length ? `Next steps: ${nextSteps.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
};

export const ReportViewer = ({
  projectId,
  jobId,
  onBack,
  backLabel = "Back to result",
  projectName,
  initialReport,
  initialTab,
  initialDetail,
}: ReportViewerProps) => {
  const [report, setReport] = useState<ReportSnapshot | null>(initialReport ?? null);
  const [media, setMedia] = useState<
    {
      id: string;
      projectId: string;
      jobId: string;
      kind: "image" | "video" | "model" | "document";
      label: string;
      mime: string;
      filePath: string;
      createdAt: string;
    }[]
  >([]);
  const [bundleFormat, setBundleFormat] = useState<"zip" | "folder">("zip");
  const [bundleDestination, setBundleDestination] = useState<string>("");
  const [bundleEntries, setBundleEntries] = useState<
    { id: string; projectId: string; jobId: string; format: "zip" | "folder"; filePath: string; createdAt: string }[]
  >([]);
  const [loading, setLoading] = useState(!initialReport);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportingBundle, setExportingBundle] = useState(false);
  const [exportingPitchPack, setExportingPitchPack] = useState(false);
  const [exportingExecutive, setExportingExecutive] = useState(false);
  const [exportingExecutiveReel, setExportingExecutiveReel] = useState(false);
  const [executiveMode, setExecutiveMode] = useState(!initialDetail);
  // Opened from the Exports tab, which points to the one bundle control (UX-24).
  const [moreExportsOpen, setMoreExportsOpen] = useState(false);
  const showBundleOptions = () => {
    setExecutiveMode(false);
    setMoreExportsOpen(true);
    window.requestAnimationFrame(() =>
      document.querySelector(".report__more-exports")?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  };
  const [hudMode, setHudMode] = useState<boolean>(() => {
    if (typeof window === "undefined") {
      return false;
    }
    return window.localStorage.getItem("forge.execHud") === "true";
  });
  const [speaking, setSpeaking] = useState(false);
  const [voiceStyle, setVoiceStyle] = useState<"jarvis" | "neutral" | "fast">("jarvis");
  const [activeTab, setActiveTab] = useState<ReportTab>(initialTab ?? "overview");
  const [generatingImage, setGeneratingImage] = useState(false);
  const [generatingVideo, setGeneratingVideo] = useState(false);
  const [refreshingMedia, setRefreshingMedia] = useState(false);
  const [generatingBlueprint, setGeneratingBlueprint] = useState(false);
  const [generatingPreview, setGeneratingPreview] = useState(false);
  const [generatingInfographic, setGeneratingInfographic] = useState(false);
  const [prototypePackRunning, setPrototypePackRunning] = useState(false);
  const [exportingBom, setExportingBom] = useState(false);
  const [generatingBuildPlan, setGeneratingBuildPlan] = useState(false);
  const [exportingStl, setExportingStl] = useState(false);
  const [cadExportBusy, setCadExportBusy] = useState<CadExportMethod | null>(null);
  const [cadExportMessage, setCadExportMessage] = useState<CadExportMessage | null>(null);
  const [experiments, setExperiments] = useState<ExperimentEntry[]>([]);
  const [experimentsLoading, setExperimentsLoading] = useState(false);
  const [decisions, setDecisions] = useState<DecisionLogEntry[]>([]);
  const [decisionsLoading, setDecisionsLoading] = useState(false);
  const [complianceExporting, setComplianceExporting] = useState(false);
  const [rfqExporting, setRfqExporting] = useState(false);
  const [mediaMessage, setMediaMessage] = useState<string | null>(null);
  const [bundleMessage, setBundleMessage] = useState<string | null>(null);
  const [openScadStatus, setOpenScadStatus] = useState<
    { available: boolean; version?: string; error?: string } | null
  >(null);
  const [meshViewerOpen, setMeshViewerOpen] = useState(false);
  const [meshViewerTarget, setMeshViewerTarget] = useState<{
    path: string;
    label: string;
  } | null>(null);
  const [forceOpenScad, setForceOpenScad] = useState<boolean>(() => {
    if (typeof window === "undefined") {
      return false;
    }
    return window.localStorage.getItem("forge.forceOpenScad") === "true";
  });

  const handleCopyPath = async (path: string) => {
    const ok = await copyToClipboard(path);
    setMediaMessage(ok ? "Path copied to clipboard." : "Unable to copy path.");
  };

  const handleOpenMeshViewer = (path: string, label: string) => {
    setMeshViewerTarget({ path, label });
    setMeshViewerOpen(true);
  };

  const simulationInfographic = media.find((item) =>
    /simulation infographic/i.test(item.label)
  );
  const buildPlan =
    report?.payload.buildPlan ??
    (report?.payload.simulation as { buildPlan?: string[] } | undefined)?.buildPlan;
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
  const assumptionMap = report?.payload.assumptionMap ?? [];
  const ipStrategy = report?.payload.ipStrategy;
  const evidenceTitleMap = new Map(
    report?.payload.evidence?.highlights?.map((hit) => [hit.id, hit.title]) ?? []
  );
  const evidenceCredibility = report?.payload.evidenceCredibility;
  const budgetCurrency = buildBudget?.currency ?? "USD";
  const formatBudget = (value?: number) =>
    typeof value === "number"
      ? `${budgetCurrency} ${Math.round(value).toLocaleString()}`
      : "--";
  const formatDuration = (value?: number) => {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return "--";
    }
    if (value < 1000) {
      return `${Math.round(value)} ms`;
    }
    if (value < 60_000) {
      return `${Math.round(value / 1000)} sec`;
    }
    return `${Math.round(value / 60000)} min`;
  };
  const heatColor = (value: number) => {
    const clamped = Math.max(0, Math.min(100, value));
    // A tint of the accent, kept light enough that the cell's text stays readable in both themes.
    const strength = Math.round(6 + (clamped / 100) * 30);
    return `color-mix(in srgb, var(--color-accent) ${strength}%, transparent)`;
  };
  // The same rule as every other screen (lib/verdict): Go from 78, Hold from 55.
  const verdict = report
    ? resolveVerdict(report.payload.decision?.verdict, report.payload.scorecard.overall)
    : null;
  const verdictStatus = verdict ? verdict.label : "Pending";
  const verdictTone =
    verdictStatus === "Go"
      ? "go"
      : verdictStatus === "No-go"
        ? "no"
        : verdictStatus === "Hold"
          ? "hold"
          : "pending";
  const verdictScore = report?.payload.scorecard.overall ?? null;
  const verdictConfidence = report?.payload.decision?.confidence ?? null;
  const topRisks = report?.payload.risks.slice(0, 3) ?? [];
  const topNextSteps =
    report?.payload.decision?.nextSteps?.slice(0, 3) ??
    report?.payload.prototypePlan?.slice(0, 3) ??
    [];
  const broadcastNextStep = topNextSteps[0] ?? "No immediate next steps captured.";
  const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const wordCount = (value: string) => value.trim().split(/\s+/).filter(Boolean).length;
  const scoreLabel = (key: string) => key.replace(/([A-Z])/g, " $1").replace(/^./, (char) => char.toUpperCase());
  const subScores = report
    ? SUB_SCORES.flatMap((part) => {
        const value = report.payload.scorecard[part.key];
        return typeof value === "number" ? [{ ...part, value }] : [];
      })
    : [];
  // The first of the lowest, as on the result page.
  const weakestSubScore = subScores.reduce<(typeof subScores)[number] | null>(
    (low, part) => (low === null || part.value < low.value ? part : low),
    null
  );
  const scoreReasons: [string, string][] = report
    ? Object.entries(report.payload.scorecard.rationale ?? {})
        .filter(([, reason]) => Boolean(reason?.trim()))
        .map(([key, reason]) => [scoreLabel(key), reason])
    : [];
  // The same reason the result page leads with, picked in the same order.
  // The pipeline's decision.rationale ("Score N/100. Scenario check …") only
  // repeats the numbers beside it, so it comes late and also stays in the
  // Details below.
  const decisionRationale = report?.payload.decision?.rationale?.trim() ?? "";
  const whyText = report ? takeawayReason(report.payload) : "";
  const hudAlerts = report
    ? [
        verdictScore !== null && verdictScore < 55 ? "Low score" : null,
        report.payload.evidence.count < 3 ? "Low evidence" : null,
        report.payload.risks.length >= 5 ? "High risk" : null,
        report.payload.simulation?.confidence !== null &&
        report.payload.simulation?.confidence !== undefined &&
        report.payload.simulation?.confidence < 60
          ? "Simulation weak"
          : report.payload.simulation
            ? null
            : "Simulation pending",
      ].filter((item): item is string => Boolean(item))
    : [];
  const topGates = constraintGates.slice(0, 3);
  const listLimit = executiveMode ? 3 : undefined;
  const summarizeText = (text: string, maxSentences = 2) => {
    if (!executiveMode) {
      return text;
    }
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
  const buildVoiceText = () => (report ? reportVoiceText(report, summarizeText) : "No report is available yet.");
  const pickVoice = (voices: SpeechSynthesisVoice[], style: typeof voiceStyle) => {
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
  const handleVoiceSummary = () => {
    if (!window.speechSynthesis) {
      notify("Voice synthesis unavailable on this system.");
      return;
    }
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(buildVoiceText());
    const voices = window.speechSynthesis.getVoices();
    utterance.voice = pickVoice(voices, voiceStyle);
    if (voiceStyle === "jarvis") {
      utterance.rate = 0.95;
      utterance.pitch = 0.9;
    } else if (voiceStyle === "fast") {
      utterance.rate = 1.1;
      utterance.pitch = 1.0;
    } else {
      utterance.rate = 1.0;
      utterance.pitch = 1.0;
    }
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  };

  useEffect(() => {
    return () => {
      if (window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    window.localStorage.setItem(
      "forge.execHud",
      hudMode ? "true" : "false"
    );
  }, [hudMode]);

  const quickScan = report
    ? {
        overall: report.payload.scorecard.overall,
        novelty: report.payload.scorecard.noveltyRisk,
        technical: report.payload.scorecard.technicalPlausibility,
        evidenceCount: report.payload.evidence.count,
        simulationConfidence: report.payload.simulation?.confidence ?? null,
        // The summary's verdict and next step, so this fold cannot contradict it.
        decision: verdictStatus,
        decisionConfidence: report.payload.decision?.confidence ?? null,
        topRisk: report.payload.risks[0] ?? "No major risks flagged.",
        nextStep: broadcastNextStep,
      }
    : null;

  useEffect(() => {
    if (initialReport) return;
    let cancelled = false;

    const loadReport = async () => {
      if (
        !window.forge?.getLatestReport ||
        !window.forge?.getReportByJob ||
        !window.forge?.listReportMedia
      ) {
        setError("Report API unavailable.");
        setLoading(false);
        return;
      }

      try {
        // A run's newest report: later workshop actions save newer ones.
        const data = jobId
          ? await latestReportForJob(window.forge, projectId, jobId)
          : await window.forge.getLatestReport(projectId);
        const mediaItems =
          data && data.jobId
            ? await window.forge.listReportMedia(data.jobId)
            : [];
        const bundles =
          data && window.forge?.listReportBundles
            ? await window.forge.listReportBundles(data.projectId)
            : [];
        if (!cancelled) {
          setReport(data);
          setMedia(mediaItems);
          setBundleEntries(bundles);
          setError(null);
        }
      } catch {
        if (!cancelled) {
          setError("Unable to load report.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    setLoading(true);
    setBundleEntries([]);
    loadReport();

    return () => {
      cancelled = true;
    };
  }, [projectId, jobId, initialReport]);

  useEffect(() => {
    setBundleDestination("");
  }, [bundleFormat]);

  useEffect(() => {
    if (report?.jobId) {
      void refreshExperiments();
      void refreshDecisions();
    }
  }, [report?.jobId]);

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
    if (typeof window === "undefined") {
      return;
    }
    window.localStorage.setItem(
      "forge.forceOpenScad",
      forceOpenScad ? "true" : "false"
    );
  }, [forceOpenScad]);

  const handleGenerateImage = async () => {
    if (!report || !window.forge?.generateReportImage) {
      setMediaMessage("Image API unavailable.");
      return;
    }
    setMediaMessage(null);
    setGeneratingImage(true);
    try {
      const record = await window.forge.generateReportImage({
        projectId: report.projectId,
        jobId: report.jobId,
        label: "Manual concept render",
      });
      setMedia((prev) => [record, ...prev]);
      setActiveTab("media");
    } catch {
      setMediaMessage("Unable to generate image. Check API configuration.");
    } finally {
      setGeneratingImage(false);
    }
  };

  /*
   * Whether this host can make a video at all.
   *
   * Read once, not in the JSX: every other reach for the bridge in this file
   * is inside a handler that returns early when there is no window, and the
   * markup is also rendered without one.
   */
  const canGenerateVideo = typeof window !== "undefined" && Boolean(window.forge?.generateReportVideo);

  const handleGenerateVideo = async () => {
    if (!report || !window.forge?.generateReportVideo) {
      setMediaMessage("Video generation is not available in this build.");
      return;
    }
    setMediaMessage("Grok is making a short concept video. This usually takes a few minutes.");
    setGeneratingVideo(true);
    try {
      const record = await window.forge.generateReportVideo({
        projectId: report.projectId,
        jobId: report.jobId,
        label: "Concept video (Grok)",
      });
      setMedia((prev) => [record, ...prev]);
      setMediaMessage(null);
      setActiveTab("media");
    } catch (error) {
      const reason = error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "";
      setMediaMessage(
        `The video could not be made${reason ? `: ${reason}` : "."} Check Grok under Settings → AI.`
      );
    } finally {
      setGeneratingVideo(false);
    }
  };

  const handleExportBundle = async () => {
    if (!report || !window.forge?.exportReportBundle) {
      setBundleMessage("Bundle export unavailable.");
      return;
    }
    setBundleMessage(null);
    setExportingBundle(true);
    try {
      const result = await window.forge.exportReportBundle({
        projectId: report.projectId,
        jobId: report.jobId,
        format: bundleFormat,
        destination: bundleDestination || undefined,
      });
      setBundleMessage(`Bundle exported: ${result.bundlePath}`);
      if (window.forge?.listReportBundles) {
        const bundles = await window.forge.listReportBundles(report.projectId);
        setBundleEntries(bundles);
      }
    } catch (error) {
      setBundleMessage(bundleFailureMessage(error, isWebMode()));
    } finally {
      setExportingBundle(false);
    }
  };

  const handlePickDestination = async () => {
    if (!window.forge?.pickExportDestination) {
      setBundleMessage("Destination picker unavailable.");
      return;
    }
    try {
      const path = await window.forge.pickExportDestination({ format: bundleFormat });
      if (path) {
        setBundleDestination(path);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to pick destination.";
      setBundleMessage(message);
    }
  };

  /**
   * Reloads the Media tab's list for a job (no-op without the media API). A
   * failed reload keeps the current list, so it never turns a finished export
   * into an error.
   */
  const reloadMedia = async (jobId: string) => {
    if (!window.forge?.listReportMedia) return;
    try {
      const items = await window.forge.listReportMedia(jobId);
      setMedia(items);
    } catch (error) {
      console.warn("Could not reload report media", error);
    }
  };

  const handleRefreshMedia = async () => {
    if (!report || !window.forge?.listReportMedia) {
      setMediaMessage("Media API unavailable.");
      return;
    }
    setMediaMessage(null);
    setRefreshingMedia(true);
    try {
      await reloadMedia(report.jobId);
    } finally {
      setRefreshingMedia(false);
    }
  };

  const handleGenerateBlueprint = async () => {
    if (!report || !window.forge?.generateBlueprint) {
      setMediaMessage("Blueprint API unavailable.");
      return;
    }
    setMediaMessage(null);
    setGeneratingBlueprint(true);
    try {
      const record = await window.forge.generateBlueprint({
        projectId: report.projectId,
        jobId: report.jobId,
      });
      setMedia((prev) => [record, ...prev]);
      setActiveTab("media");
      setMediaMessage("Blueprint generated.");
    } catch {
      setMediaMessage("Unable to generate blueprint.");
    } finally {
      setGeneratingBlueprint(false);
    }
  };

  const handleGeneratePreview = async () => {
    if (!report || !window.forge?.generateCadPreview) {
      setMediaMessage("3D preview API unavailable.");
      return;
    }
    setMediaMessage(null);
    setGeneratingPreview(true);
    try {
      const record = await window.forge.generateCadPreview({
        projectId: report.projectId,
        jobId: report.jobId,
      });
      setMedia((prev) => [record, ...prev]);
      setActiveTab("media");
      setMediaMessage("3D preview generated.");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to generate 3D preview.";
      setMediaMessage(message);
    } finally {
      setGeneratingPreview(false);
    }
  };

  const handleGenerateInfographic = async () => {
    if (!report || !window.forge?.generateSimulationInfographic) {
      setMediaMessage("Simulation infographic API unavailable.");
      return;
    }
    setMediaMessage(null);
    setGeneratingInfographic(true);
    try {
      const record = await window.forge.generateSimulationInfographic({
        projectId: report.projectId,
        jobId: report.jobId,
      });
      setMedia((prev) => [record, ...prev]);
      setActiveTab("media");
      setMediaMessage("Simulation infographic generated.");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to generate infographic.";
      setMediaMessage(message);
    } finally {
      setGeneratingInfographic(false);
    }
  };

  const handlePrototypePack = async () => {
    if (!report) {
      setMediaMessage("Prototype pack unavailable.");
      return;
    }
    setPrototypePackRunning(true);
    setMediaMessage(null);
    let trellisWarning: string | null = null;
    try {
      await handleGenerateBlueprint();
      if (openScadStatus?.available) {
        await handleGeneratePreview();
      }
      if (window.forge?.getConfig && window.forge?.generateTrellisMesh) {
        try {
          const config = await window.forge.getConfig();
          if (config.cadProvider === "trellis-2" && config.trellisBaseUrl) {
            await window.forge.generateTrellisMesh({
              projectId: report.projectId,
              jobId: report.jobId,
              label: "Prototype pack Trellis mesh",
            });
          }
        } catch (error) {
          trellisWarning =
            error instanceof Error ? error.message : "Trellis conversion failed.";
        }
      }
      await handleExportStl();
      await handleGenerateInfographic();
      if (trellisWarning) {
        setMediaMessage(`Prototype pack generated (Trellis: ${trellisWarning}).`);
      } else {
        setMediaMessage("Prototype pack generated.");
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Prototype pack generation failed.";
      setMediaMessage(message);
    } finally {
      setPrototypePackRunning(false);
    }
  };

  const handleExportBom = async (format: "csv" | "json") => {
    if (!report || !window.forge?.exportSimulationBom) {
      setMediaMessage("BOM export unavailable.");
      return;
    }
    setExportingBom(true);
    setMediaMessage(null);
    try {
      const filePath = await window.forge.exportSimulationBom({
        projectId: report.projectId,
        jobId: report.jobId,
        format,
      });
      setMediaMessage(`BOM exported: ${filePath}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to export BOM.";
      setMediaMessage(message);
    } finally {
      setExportingBom(false);
    }
  };

  const handleGenerateBuildPlan = async () => {
    if (!report || !window.forge?.generateBuildPlan) {
      setMediaMessage("Build roadmap unavailable.");
      return;
    }
    setGeneratingBuildPlan(true);
    setMediaMessage(null);
    try {
      await window.forge.generateBuildPlan({
        projectId: report.projectId,
        jobId: report.jobId,
      });
      const updated = await latestReportForJob(window.forge, report.projectId, report.jobId);
      setReport(updated);
      setMediaMessage("Build roadmap generated.");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to generate build roadmap.";
      setMediaMessage(message);
    } finally {
      setGeneratingBuildPlan(false);
    }
  };

  const refreshExperiments = async () => {
    if (!report || !window.forge?.listExperiments) {
      return;
    }
    setExperimentsLoading(true);
    try {
      const items = await window.forge.listExperiments({
        projectId: report.projectId,
        jobId: report.jobId,
      });
      setExperiments(items);
    } finally {
      setExperimentsLoading(false);
    }
  };

  const refreshDecisions = async () => {
    if (!report || !window.forge?.listDecisions) {
      return;
    }
    setDecisionsLoading(true);
    try {
      const items = await window.forge.listDecisions({
        projectId: report.projectId,
        jobId: report.jobId,
      });
      setDecisions(items);
    } finally {
      setDecisionsLoading(false);
    }
  };

  const handleExportCompliancePack = async () => {
    if (isWebMode()) {
      notify(browserPdfExportMessage("The compliance pack"), "info");
      return;
    }
    if (!report || !window.forge?.exportCompliancePack) {
      setMediaMessage("Compliance pack export unavailable.");
      return;
    }
    setComplianceExporting(true);
    setMediaMessage(null);
    try {
      const filePath = await window.forge.exportCompliancePack({
        projectId: report.projectId,
        jobId: report.jobId,
      });
      setMediaMessage(`Compliance pack exported: ${filePath}`);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Unable to export compliance pack.";
      setMediaMessage(message);
    } finally {
      setComplianceExporting(false);
    }
  };

  const handleExportRfqPack = async () => {
    if (!report || !window.forge?.exportRfqPack) {
      setMediaMessage("Supplier quote pack export isn't available.");
      return;
    }
    setRfqExporting(true);
    setMediaMessage(null);
    try {
      const filePath = await window.forge.exportRfqPack({
        projectId: report.projectId,
        jobId: report.jobId,
      });
      setMediaMessage(`Supplier quote pack saved: ${filePath}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn't save the supplier quote pack.";
      setMediaMessage(message);
    } finally {
      setRfqExporting(false);
    }
  };

  const handleExportStl = async () => {
    if (!report || !window.forge?.exportPrototypeStl) {
      setMediaMessage("STL export API unavailable.");
      return;
    }
    setMediaMessage(null);
    setExportingStl(true);
    try {
      const result = await window.forge.exportPrototypeStl({
        projectId: report.projectId,
        jobId: report.jobId,
        forceOpenScad,
      });
      const message = result.scadPath
        ? `STL saved to: ${result.stlPath}. SCAD saved to: ${result.scadPath}`
        : `STL saved to: ${result.stlPath}`;
      setMediaMessage(message);
    } catch {
      setMediaMessage("Unable to export STL.");
    } finally {
      setExportingStl(false);
    }
  };

  const handleCadExport = async (method: CadExportMethod, label: string) => {
    if (!report || !window.forge?.[method]) {
      setCadExportMessage({ tone: "error", text: `${label} export is unavailable.` });
      return;
    }
    setCadExportMessage(null);
    setCadExportBusy(method);
    try {
      const payload = { projectId: report.projectId, jobId: report.jobId };
      let result: Record<string, string>;
      switch (method) {
        case "exportGltf":
          result = await window.forge.exportGltf(payload);
          break;
        case "exportBlueprintSvg":
          result = await window.forge.exportBlueprintSvg(payload);
          break;
        case "exportBlueprintPdf":
          result = await window.forge.exportBlueprintPdf(payload);
          break;
        case "exportAnimation":
          result = await window.forge.exportAnimation(payload);
          break;
      }
      const paths = Object.values(result).filter(Boolean);
      // the export is recorded as report media: show it on the Media tab
      await reloadMedia(report.jobId);
      setCadExportMessage({ tone: "success", text: `${label} saved to: ${paths.join(", ")}` });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      setCadExportMessage({ tone: "error", text: `Unable to export ${label}: ${reason}` });
    } finally {
      setCadExportBusy(null);
    }
  };

  const handleExportPdf = async () => {
    if (!report || !window.forge?.exportJobPdf) {
      return;
    }
    setExporting(true);
    try {
      const filePath = await window.forge.exportJobPdf(report.jobId);
      notify(`PDF saved to ${filePath}`);
    } catch {
      notify(
        "Couldn't create the PDF. Try again; to keep the result meanwhile, use Data (JSON), next to Export PDF at the top of the report.",
      );
    } finally {
      setExporting(false);
    }
  };

  const handleExportExecutivePdf = async () => {
    if (isWebMode()) {
      notify(browserPdfExportMessage("Executive PDF"), "info");
      return;
    }
    if (!report || !window.forge?.exportExecutivePdf) {
      return;
    }
    setExportingExecutive(true);
    try {
      const filePath = await window.forge.exportExecutivePdf(report.jobId);
      notify(`Executive PDF saved to ${filePath}`);
    } catch {
      notify("Unable to export executive PDF.");
    } finally {
      setExportingExecutive(false);
    }
  };

  const handleExportExecutiveReel = async () => {
    if (isWebMode()) {
      notify(browserPdfExportMessage("The executive brief with images"), "info");
      return;
    }
    if (!report || !window.forge?.exportExecutiveReel) {
      return;
    }
    setExportingExecutiveReel(true);
    try {
      const filePath = await window.forge.exportExecutiveReel(report.jobId);
      notify(`Executive brief saved to: ${filePath}`);
    } catch {
      notify("Couldn't save the executive brief.");
    } finally {
      setExportingExecutiveReel(false);
    }
  };

  const handleExportPitchPack = async () => {
    if (isWebMode()) {
      notify(browserPdfExportMessage("The pitch pack"), "info");
      return;
    }
    if (!report || !window.forge?.exportPitchPack) {
      return;
    }
    setExportingPitchPack(true);
    try {
      const filePath = await window.forge.exportPitchPack(report.jobId);
      notify(`Pitch pack saved to: ${filePath}`);
    } catch {
      notify("Unable to export pitch pack.");
    } finally {
      setExportingPitchPack(false);
    }
  };

  const handleOpenBuildPack = () => {
    window.localStorage.setItem("forge.scrollToSection", "section-build-pack");
    onBack();
  };

  return (
    <section className={`report ${executiveMode ? "report--executive" : ""}`}>
      <button type="button" className="back-link" onClick={onBack}>
        <Icon name="arrowLeft" size={16} />
        {backLabel}
      </button>
      <header className="report__header">
        <div>
          <h1 className="report__title">Full report</h1>
          {report && (
            <p>
              Generated {new Date(report.payload.generatedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
              {" · "}
              {executiveMode ? "showing highlights" : "showing all detail"}
            </p>
          )}
        </div>
        <div className="report__actions">
          <button
            type="button"
            className="ghost report__toggle"
            aria-pressed={!executiveMode}
            onClick={() => setExecutiveMode((prev) => !prev)}
          >
            {executiveMode ? "Show all detail" : "Show highlights only"}
          </button>
        </div>
      </header>

      {report && verdict && (
        /* The answer first: verdict, the numbers behind it and the next action.
           The reasoning and the rest of the plan are one click away. */
        <SummaryCard
          titleId="report-verdict-title"
          tone={verdict.tone}
          eyebrow={
            <span className={`report__verdict-pill report__verdict-pill--${verdictTone}`}>{verdictStatus}</span>
          }
          title={verdict.meaning}
          lede={whyText ? takeaway(whyText, verdict.meaning) : undefined}
          facts={[
            { label: "Overall score", value: `${verdictScore ?? "--"}/100`, note: "Go 78+ · Hold 55+" },
            {
              label: "Confidence",
              value: `${verdictConfidence ?? report.payload.simulation?.confidence ?? "--"}%`,
            },
            {
              label: "Sources checked",
              value: String(report.payload.evidence.count),
              // Only a caveat earns the space: the tier is on the Verdict and Evidence tabs.
              note: evidenceCredibility?.tier === "low" ? "low credibility" : undefined,
            },
          ]}
          action={{
            label: "Do this next",
            text: broadcastNextStep,
            controls: (
              <button type="button" className="ghost" onClick={handleOpenBuildPack}>
                Open the build pack
              </button>
            ),
          }}
        >
          <div className="report__subscores">
            <h3 className="report__subscores-title" id="report-subscores-title">
              Scorecard
            </h3>
            <ul aria-labelledby="report-subscores-title">
              {subScores.map((part) => (
                <li
                  key={part.key}
                  className={`report__subscore${part.key === weakestSubScore?.key ? " is-weakest" : ""}`}
                >
                  <span>{part.label}</span> <strong>{part.value}</strong>
                  {part.key === weakestSubScore?.key && (
                    <>
                      {" "}
                      <em className="report__subscore-flag">Weakest</em>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
          <Details
            label="Why, and the full plan"
            hint={topNextSteps.length > 1 ? `Reasoning and ${count(topNextSteps.length, "step")}` : "Reasoning"}
          >
            {whyText && <p>{whyText}</p>}
            {decisionRationale && decisionRationale !== whyText && <p>{decisionRationale}</p>}
            {topNextSteps.length > 0 && renderList(topNextSteps, "No immediate steps captured.")}
            {topRisks.length > 0 && (
              <>
                <h3>Top risks</h3>
                {renderList(topRisks, "No major risks flagged.")}
              </>
            )}
            {/* Trimmed from the card above to keep it short; kept here. */}
            <p className="report__muted">
              Risks flagged: {report.payload.risks.length}
              {evidenceCredibility && (
                <>
                  <br />
                  Evidence credibility: {evidenceCredibility.tier} ({evidenceCredibility.score}/100)
                </>
              )}
            </p>
          </Details>
        </SummaryCard>
      )}

      {/* One place to export: Export PDF and the folder up front, every other
          format in "More exports" (hidden while showing highlights, as before). */}
      <div className="report__export" role="group" aria-label="Export">
        {isWebMode() ? (
          // The browser build has no PDF engine; its print window saves a PDF.
          <button
            type="button"
            className="primary"
            onClick={() => printPage()}
            disabled={!report}
            title="Opens the print window; choose Save as PDF there"
          >
            {PRINT_LABEL}
          </button>
        ) : (
          <button type="button" className="primary" onClick={handleExportPdf} disabled={!report || exporting}>
            {exporting ? "Exporting..." : "Export PDF"}
          </button>
        )}
        <button
          type="button"
          className="ghost"
          title="The brief, verdict, scores, risks, next steps and sources as data, to keep or use in other tools"
          onClick={() => {
            if (!report) return;
            void exportReportData(report, projectName ?? "Forge result").then(notify, () =>
              notify("Couldn't save the data file. Try again."),
            );
          }}
          disabled={!report}
        >
          Data (JSON)
        </button>
        {/* A folder on this computer: only the desktop app can choose one (UX-24). */}
        {!isWebMode() && (
          <button type="button" className="ghost" onClick={handlePickDestination}>
            Choose export folder
          </button>
        )}
        <Details
          className="report__advanced-action report__more-exports"
          defaultOpen={moreExportsOpen}
          label="More exports"
          hint="Other PDFs, packs and bundles"
        >
          <div className="report__toolbar">
      <div className="report__tool-group" role="group" aria-labelledby="report-tools-export">
        <h2 className="report__tool-heading" id="report-tools-export">
          PDFs and packs
        </h2>
        <div className="report__tool-row">
          <button
            type="button"
            className="ghost report__advanced-action"
            onClick={handleExportExecutivePdf}
            disabled={exportingExecutive}
          >
            {exportingExecutive ? "Exporting..." : "Executive PDF"}
          </button>
          <button
            type="button"
            className="ghost report__advanced-action"
            onClick={handleExportExecutiveReel}
            disabled={exportingExecutiveReel}
            title="Executive reel bundle: the executive PDF with its images, zipped"
          >
            {exportingExecutiveReel ? "Exporting..." : "Executive brief with images (zip)"}
          </button>
          <button
            type="button"
            className="ghost report__advanced-action"
            onClick={handleExportPitchPack}
            disabled={exportingPitchPack}
          >
            {exportingPitchPack ? "Exporting..." : "Pitch pack"}
          </button>
          <button
            type="button"
            className="ghost report__advanced-action"
            onClick={handleExportCompliancePack}
            disabled={!report || complianceExporting}
          >
            {complianceExporting ? "Exporting..." : "Compliance pack"}
          </button>
          <button
            type="button"
            className="ghost report__advanced-action"
            onClick={handleExportRfqPack}
            disabled={!report || rfqExporting}
            title="Request for quotation (RFQ) pack"
          >
            {rfqExporting ? "Exporting..." : "Supplier quote pack"}
          </button>
        </div>
      </div>
      <div className="report__tool-group" role="group" aria-labelledby="report-tools-bundle">
        <h2 className="report__tool-heading" id="report-tools-bundle">
          Everything in one bundle
        </h2>
        <div className="report__tool-row">
          <select
            className="report__select report__advanced-action"
            aria-label="Bundle format"
            value={bundleFormat}
            onChange={(event) => setBundleFormat(event.target.value as "zip" | "folder")}
          >
            <option value="zip">Zip bundle</option>
            <option value="folder">Folder bundle</option>
          </select>
          <button
            type="button"
            className="ghost report__advanced-action"
            onClick={handleExportBundle}
            disabled={!report || exportingBundle}
          >
            {exportingBundle ? "Exporting..." : "Export bundle"}
          </button>
        </div>
      </div>
          </div>
        </Details>
      </div>

      {/* Hidden while showing highlights, as before. */}
      <Details
        className="report__advanced-action report__tools"
        label="Listen and pin"
        hint="Hear a short summary, or keep it in the corner"
      >
        <div className="report__toolbar">
          <div className="report__tool-group" role="group" aria-labelledby="report-tools-listen">
            <h2 className="report__tool-heading" id="report-tools-listen">
              Listen and pin
            </h2>
            <div className="report__tool-row">
              <select
                className="report__select report__advanced-action"
                aria-label="Voice style"
                value={voiceStyle}
                onChange={(event) => setVoiceStyle(event.target.value as typeof voiceStyle)}
              >
                <option value="jarvis">Deep voice</option>
                <option value="neutral">Neutral</option>
                <option value="fast">Fast</option>
              </select>
              <button
                type="button"
                className={`ghost report__toggle report__advanced-action ${speaking ? "is-active" : ""}`}
                onClick={handleVoiceSummary}
              >
                {speaking ? "Stop voice" : "Voice summary"}
              </button>
              <button
                type="button"
                className={`ghost report__toggle report__advanced-action ${hudMode ? "is-active" : ""}`}
                aria-pressed={hudMode}
                onClick={() => setHudMode((prev) => !prev)}
              >
                {hudMode ? "Unpin summary" : "Pin summary to corner"}
              </button>
            </div>
          </div>
        </div>
      </Details>

      {loading ? (
        <div className="report__loader">
          <InfinityLoader label="Loading report" />
        </div>
      ) : error ? (
        <div className="report__error">{error}</div>
      ) : !report ? (
        <p className="report__muted">No report found for this project yet.</p>
      ) : (
        <>
          {bundleMessage && <div className="report__note">{bundleMessage}</div>}
          <div className="tabs report__tabs" role="tablist" aria-label="Report sections">
            {REPORT_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`report-tab-${tab.id}`}
                aria-controls={`report-panel-${tab.id}`}
                aria-selected={activeTab === tab.id}
                className={`tabs__tab ${activeTab === tab.id ? "is-active" : ""}`}
                onClick={() =>
                  setActiveTab(
                    tab.id as
                      | "overview"
                      | "verdict"
                      | "scorecard"
                      | "evidence"
                      | "simulation"
                      | "media"
                      | "bundles"
                  )
                }
              >
                {tab.label}
              </button>
            ))}
          </div>
          {executiveMode && (
            <div className="report__note">
              Showing highlights only. Use “Show all detail” above for every section.
            </div>
          )}

          <div
            className="report__tabpanel"
            role="tabpanel"
            id={`report-panel-${activeTab}`}
            aria-labelledby={`report-tab-${activeTab}`}
          >
          {activeTab === "verdict" && (
            <div className="report__grid report__grid--verdict">
              <div className="report__panel report__panel--verdict">
                <div className="report__verdict-hero">
                  <div>
                    <span className={`report__verdict-pill report__verdict-pill--${verdictTone}`}>
                      {verdictStatus}
                    </span>
                    <h2>One-page verdict</h2>
                    <Details className="report__fold" label="Summary" hint={`About ${wordCount(summarizeText(report.payload.summary, 2))} words`}>
                      <p className="report__muted">{summarizeText(report.payload.summary, 2)}</p>
                    </Details>
                  </div>
                  <div className="report__verdict-score">
                    <div>
                      <span>Overall</span>
                      <strong>{verdictScore ?? "--"}</strong>
                      <em>/100</em>
                    </div>
                    <div>
                      <span>Confidence</span>
                      <strong>{verdictConfidence ?? report.payload.simulation?.confidence ?? "--"}</strong>
                      <em>%</em>
                    </div>
                    {evidenceCredibility && (
                      <div>
                        <span>Evidence</span>
                        <strong>{evidenceCredibility.score}</strong>
                        <em>{evidenceCredibility.tier}</em>
                      </div>
                    )}
                  </div>
                </div>
              </div>
              <div className="report__panel">
                <h3>Top risks</h3>
                {topRisks.length ? (
                  <Details className="report__fold" label="The risks" hint={count(Math.min(topRisks.length, 3), "risk")}>
                    {renderList(topRisks, "No major risks flagged.", 3)}
                  </Details>
                ) : (
                  <p className="report__muted">No major risks flagged.</p>
                )}
              </div>
              <div className="report__panel">
                <h3>Next actions</h3>
                {topNextSteps.length ? (
                  <Details className="report__fold" label="The steps" hint={count(Math.min(topNextSteps.length, 3), "step")}>
                    {renderList(topNextSteps, "No immediate steps captured.", 3)}
                  </Details>
                ) : (
                  <p className="report__muted">No immediate steps captured.</p>
                )}
              </div>
              <div className="report__panel">
                <h3>Constraint gates</h3>
                {topGates.length ? (
                  <Details
                    className="report__fold"
                    label="Each gate and why"
                    hint={`${count(topGates.length, "gate")}, ${topGates.filter((gate) => gate.status !== "pass").length} not passed`}
                  >
                  <div className="report__gates">
                    {topGates.map((gate, index) => (
                      <div key={`${gate.gate}-${index}`} className={`report__gate report__gate--${gate.status}`}>
                        <div>
                          <strong>{gate.gate}</strong>
                          {gate.note && <div className="report__muted">{gate.note}</div>}
                        </div>
                        <span>{gate.status}</span>
                      </div>
                    ))}
                  </div>
                  </Details>
                ) : (
                  <p className="report__muted">No constraint gates generated.</p>
                )}
              </div>
              <div className="report__panel">
                <h3>Funding ask</h3>
                {executiveBrief?.fundingAsk ? (
                  <p className="report__muted">
                    {executiveBrief.fundingAsk.currency ?? "USD"}{" "}
                    {Math.round(executiveBrief.fundingAsk.low ?? 0).toLocaleString()} –{" "}
                    {Math.round(executiveBrief.fundingAsk.high ?? 0).toLocaleString()}
                  </p>
                ) : (
                  <p className="report__muted">Funding ask not generated yet.</p>
                )}
              </div>
              <div className="report__panel">
                <h3>Scenario</h3>
                {scenarioAnalysis ? (
                  <Details className="report__fold" label="Best, expected and worst case" hint="What each outcome looks like">
                  <div className="report__scenario">
                    <p>
                      <strong>Best:</strong> {scenarioAnalysis.bestCase}
                    </p>
                    <p>
                      <strong>Expected:</strong> {scenarioAnalysis.expectedCase}
                    </p>
                    <p>
                      <strong>Worst:</strong> {scenarioAnalysis.worstCase}
                    </p>
                  </div>
                  </Details>
                ) : (
                  <p className="report__muted">Scenario analysis not available.</p>
                )}
              </div>
            </div>
          )}

          {activeTab === "overview" && (
            <IndexedTab tab="overview" title="Overview">
            <div className="report__stack">
              {quickScan && (
                <Details className="report__section" label="All key numbers" hint={"Buildable, originality, scenario check, top risk and next step"}>
                  <div className="report__quick">
                    <div className="report__quick-score">
                      <span>Overall</span>
                      <strong>{quickScan.overall}</strong>
                      <em>/100</em>
                    </div>
                    <div className="report__quick-meta">
                      <div>
                        <span>Buildable</span>
                        <strong>{quickScan.technical}/100</strong>
                      </div>
                      <div>
                        <span>Decision</span>
                        <strong>
                          {quickScan.decision}
                          {quickScan.decisionConfidence !== null
                            ? ` (${quickScan.decisionConfidence}%)`
                            : ""}
                        </strong>
                      </div>
                      <div>
                        <span>Originality (higher = more original)</span>
                        <strong>{quickScan.novelty}/100</strong>
                      </div>
                      <div>
                        <span>Sources found</span>
                        <strong>{quickScan.evidenceCount}</strong>
                      </div>
                      <div>
                        <span>Scenario check</span>
                        <strong>
                          {quickScan.simulationConfidence !== null
                            ? `${quickScan.simulationConfidence}/100`
                            : "N/A"}
                        </strong>
                      </div>
                    </div>
                    <div className="report__quick-notes">
                      <div>
                        <span>Top risk</span>
                        <p>{summarizeText(quickScan.topRisk, 1)}</p>
                      </div>
                      <div>
                        <span>Next step</span>
                        <p>{summarizeText(quickScan.nextStep, 1)}</p>
                      </div>
                    </div>
                  </div>
                </Details>
              )}
              {report.payload.decision && (
                <Details className="report__section" label="Decision snapshot" hint={`${report.payload.decision.verdict} at ${report.payload.decision.confidence}% confidence · ${count(report.payload.decision.nextSteps.length, "next step")}`}>
                  <p>
                    <strong>{report.payload.decision.verdict}</strong> • Confidence{" "}
                    {report.payload.decision.confidence}%
                  </p>
                  <p className="report__muted">
                    {summarizeText(report.payload.decision.rationale, 2)}
                  </p>
                  {report.payload.decision.nextSteps.length > 0 && (
                    <>
                      <h3>Immediate next steps</h3>
                      {renderList(
                        report.payload.decision.nextSteps,
                        "No immediate steps captured.",
                        listLimit
                      )}
                    </>
                  )}
                </Details>
              )}
              <Details className="report__section" label="Executive summary" hint={`About ${report.payload.summary.trim().split(/\s+/).length} words`}>
                <p>{summarizeText(report.payload.summary, 2)}</p>
              </Details>
              <Details className="report__section" label="Executive brief" hint={executiveBrief ? `Funding ask${executiveBrief.slideDeck?.length ? ` and ${count(Math.min(executiveBrief.slideDeck.length, 3), "slide")}` : ""}` : "Not generated yet"}>
                {executiveBrief ? (
                  <>
                    <p>{summarizeText(executiveBrief.verdictSummary, 2)}</p>
                    <p className="report__muted">
                      Funding ask: {executiveBrief.fundingAsk?.currency ?? "USD"}{" "}
                      {Math.round(executiveBrief.fundingAsk?.low ?? 0).toLocaleString()} –{" "}
                      {Math.round(executiveBrief.fundingAsk?.high ?? 0).toLocaleString()}
                    </p>
                    {evidenceCredibility && (
                      <p className="report__muted">
                        Evidence credibility: {evidenceCredibility.tier} (
                        {evidenceCredibility.score}/100)
                      </p>
                    )}
                    {executiveBrief.slideDeck?.length ? (
                      <div className="report__deck">
                        {executiveBrief.slideDeck.slice(0, 3).map((slide, index) => (
                          <div key={`${slide.title}-${index}`}>
                            <strong>{slide.title}</strong>
                            <ul>
                              {slide.bullets.slice(0, executiveMode ? 2 : 5).map((bullet, bulletIndex) => (
                                <li key={`${bullet}-${bulletIndex}`}>{bullet}</li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="report__muted">Generate a build roadmap to create the executive brief.</p>
                )}
              </Details>
              <Details className="report__section" label="Competitive intelligence" hint={competitiveIntel ? `${count(competitiveIntel.players.length, "player")}, differentiators and price bands` : "Not generated yet"}>
                {competitiveIntel ? (
                  <div className="report__intel">
                    <div>
                      <span className="report__label">Closest players</span>
                      {renderList(competitiveIntel.players, "No players listed.", listLimit)}
                    </div>
                    <div>
                      <span className="report__label">Differentiators</span>
                      {renderList(
                        competitiveIntel.differentiators,
                        "No differentiators yet.",
                        listLimit
                      )}
                    </div>
                    <div>
                      <span className="report__label">Price bands</span>
                      {renderList(competitiveIntel.priceBands, "No price bands yet.", listLimit)}
                    </div>
                  </div>
                ) : (
                  <p className="report__muted">Generate a build roadmap to see competitive intel.</p>
                )}
              </Details>
              <Details className="report__section" label="Constraint gates" hint={constraintGates.length ? `${count(constraintGates.length, "gate")}, ${constraintGates.filter((gate) => gate.status !== "pass").length} not passed` : "None generated"}>
                {constraintGates.length ? (
                  <div className="report__gates">
                    {constraintGates.map((gate, index) => (
                      <div key={`${gate.gate}-${index}`} className={`report__gate report__gate--${gate.status}`}>
                        <div>
                          <strong>{gate.gate}</strong>
                          {gate.note && <div className="report__muted">{gate.note}</div>}
                        </div>
                        <span>{gate.status}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="report__muted">No constraint gates generated.</p>
                )}
              </Details>
              <Details className="report__section" label="Scenario analysis" hint={scenarioAnalysis ? "Best, expected and worst case, and what they hinge on" : "Not generated yet"}>
                {scenarioAnalysis ? (
                  <div className="report__scenario">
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
                      <>
                        <span className="report__label">Sensitivities</span>
                        {renderList(
                          scenarioAnalysis.sensitivities,
                          "No sensitivities listed.",
                          listLimit
                        )}
                      </>
                    ) : null}
                  </div>
                ) : (
                  <p className="report__muted">Generate a build roadmap to see scenario analysis.</p>
                )}
              </Details>
              <Details className="report__section" label="Hiring plan & burn" hint={hiringPlan.length || budgetBurn.length ? `${count(hiringPlan.length, "phase")} of hiring, monthly burn` : "Not generated yet"}>
                {hiringPlan.length ? (
                  <div className="report__table">
                    {hiringPlan.map((item, index) => (
                      <div key={`${item.phase}-${index}`} className="report__table-row">
                        <div>
                          <strong>{item.phase}</strong>
                          <div className="report__muted">
                            {item.roles.slice(0, 3).join(" • ")}
                          </div>
                        </div>
                        <div className="report__table-meta">
                          <span>{item.headcount} FTE</span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="report__muted">Generate a build roadmap to see hiring plan.</p>
                )}
                {budgetBurn.length ? (
                  <div className="report__table">
                    {budgetBurn.map((item, index) => (
                      <div key={`${item.phase}-${index}`} className="report__table-row">
                        <div>
                          <strong>{item.phase}</strong>
                          {item.notes && <div className="report__muted">{item.notes}</div>}
                        </div>
                        <div className="report__table-meta">
                          <span>
                            {item.monthlyBurn ? formatBudget(item.monthlyBurn) : "TBD"} / month
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}
              </Details>
              <Details className="report__section" label="Assumptions" hint={count(report.payload.assumptions.length, "assumption")}>
                {renderList(report.payload.assumptions, "No assumptions recorded.", listLimit)}
              </Details>
              <Details className="report__section" label="Risk signals" hint={count(report.payload.risks.length, "risk")}>
                {renderList(report.payload.risks, "No risks flagged.", listLimit)}
              </Details>
              <Details className="report__section" label="Prototype plan" hint={count(report.payload.prototypePlan.length, "step")}>
                {renderList(report.payload.prototypePlan, "Prototype plan not generated.", listLimit)}
              </Details>
              <Details className="report__section" label="3D generation" hint={report.payload.cad ? `${report.payload.cad.engineLabel ?? "CAD"} model, ${count(report.payload.cad.outputs.length, "file")}` : "Not available"}>
                {report.payload.cad ? (
                  <>
                    {report.payload.cad.engineLabel && (
                      <p className="report__muted">
                        Engine: {report.payload.cad.engineLabel}
                      </p>
                    )}
                    <p>{report.payload.cad.summary}</p>
                    {report.payload.cad.primitive && (
                      <p className="report__muted">
                        Primitive: {report.payload.cad.primitive}
                      </p>
                    )}
                    {report.payload.cad.dimensions && (
                      <p className="report__muted">
                        Dimensions: {report.payload.cad.dimensions.width} x{" "}
                        {report.payload.cad.dimensions.height} x{" "}
                        {report.payload.cad.dimensions.depth}{" "}
                        {report.payload.cad.dimensions.unit}
                      </p>
                    )}
                    {renderList(
                      report.payload.cad.outputs,
                      "No CAD outputs recorded."
                    )}
                    {report.payload.cad.notes?.length
                      ? renderList(report.payload.cad.notes, "No CAD notes.")
                      : null}
                  </>
                ) : (
                  <p className="report__muted">3D generation output not available.</p>
                )}
                <div className="report__actions">
                  <CadExportButtons busy={cadExportBusy} onExport={handleCadExport} />
                </div>
                <CadExportNote message={cadExportMessage} />
              </Details>
            </div>
            </IndexedTab>
          )}

          {activeTab === "scorecard" && (
            <div className="report__grid">
              <div className="report__panel report__panel--summary">
                <h2>Scorecard</h2>
                <div className="report__scorecard">
                  {Object.entries(report.payload.scorecard).map(([key, value]) => {
                    if (key === "rationale") {
                      return null;
                    }
                    const label = scoreLabel(key);
                    return (
                      <div key={key} className="report__score">
                        <span>{label}</span>
                        <strong>{typeof value === "number" ? value : "--"}/100</strong>
                      </div>
                    );
                  })}
                </div>
                {scoreReasons.length > 0 && (
                  /* The reasons, and offline the scoring formula, are one click away. */
                  <Details
                    className="report__fold"
                    label="What each score is based on"
                    hint={count(scoreReasons.length, "reason")}
                  >
                    <dl className="report__reasons">
                      {scoreReasons.map(([label, reason]) => (
                        <div key={label}>
                          <dt>{label}</dt>
                          <dd>{reason}</dd>
                        </div>
                      ))}
                    </dl>
                  </Details>
                )}
              </div>
            </div>
          )}

          {activeTab === "evidence" && (
            <div className="report__grid">
              <div className="report__panel">
                <h2>Evidence highlights</h2>
                {report.payload.evidence.highlights.length === 0 ? (
                  <span className="report__empty">No evidence highlights yet.</span>
                ) : (
                  <div className="report__evidence">
                    {report.payload.evidence.highlights
                      .slice(0, executiveMode ? 3 : report.payload.evidence.highlights.length)
                      .map((hit) => (
                      <div key={hit.id} className="report__evidence-item">
                        <div>
                          <strong>{hit.title}</strong>
                          {hit.snippet ? (
                            <Details className="report__fold" label="What it says" hint={`About ${wordCount(summarizeText(hit.snippet, 2))} words`}>
                              <p>{summarizeText(hit.snippet, 2)}</p>
                            </Details>
                          ) : (
                            <p className="report__muted">No summary available.</p>
                          )}
                        </div>
                        {hit.url ? (
                          <a href={hit.url} target="_blank" rel="noreferrer">
                            Open
                          </a>
                        ) : (
                          <span className="report__muted">No link</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "simulation" && (
            <IndexedTab tab="simulation">
            <div className="report__grid">
              <div className="report__panel report__panel--simulation">
                <h2>Simulation summary</h2>
                {report.payload.simulation ? (
                  <>
                    {report.payload.simulation.engineLabel && (
                      <p className="report__muted">
                        Engine: {report.payload.simulation.engineLabel}
                      </p>
                    )}
                    <p>{summarizeText(report.payload.simulation.summary, 2)}</p>
                    <p className="report__muted">
                      Confidence: {report.payload.simulation.confidence}/100
                    </p>
                    <div className="report__meter">
                      <div
                        className="report__meter-bar"
                        style={{ width: `${report.payload.simulation.confidence}%` }}
                      />
                    </div>
                    {report.payload.simulation.recommendedPath && (
                      <p className="report__muted">
                        Recommended path: {report.payload.simulation.recommendedPath}
                      </p>
                    )}
                    <Details className="report__fold" label="Simulation infographic" hint={simulationInfographic ? "1 image" : "Not made yet"}>
                      {simulationInfographic ? (
                        <img
                          src={mediaUrl(simulationInfographic.filePath)}
                          alt={simulationInfographic.label}
                          className="report__media-preview"
                        />
                      ) : (
                        <span className="report__empty">No infographic yet.</span>
                      )}
                    </Details>
                    {report.payload.simulation.findings.length ? (
                      <Details
                        className="report__fold"
                        label="Findings"
                        hint={count(report.payload.simulation.findings.length, "finding")}
                      >
                        {renderList(report.payload.simulation.findings, "No simulation findings.", listLimit)}
                      </Details>
                    ) : (
                      renderList(report.payload.simulation.findings, "No simulation findings.", listLimit)
                    )}
                    {report.payload.simulation.parameterSweep?.length ? (
                      <Details className="report__fold" label="Parameter sweep" hint={count(report.payload.simulation.parameterSweep?.length ?? 0, "setting")}>
                        {renderList(
                          report.payload.simulation.parameterSweep,
                          "No parameter sweep generated.",
                          listLimit
                        )}
                      </Details>
                    ) : null}
                    {report.payload.simulation.parameterSweepDetails &&
                    (report.payload.simulation.parameterSweepDetails.focus ||
                      report.payload.simulation.parameterSweepDetails.ranges?.length) ? (
                      <Details className="report__fold" label="Sweep focus" hint={"What the sweep varied"}>
                        {report.payload.simulation.parameterSweepDetails.focus ? (
                          <p className="report__muted">
                            {report.payload.simulation.parameterSweepDetails.focus}
                          </p>
                        ) : null}
                        {report.payload.simulation.parameterSweepDetails.ranges?.length ? (
                          <div className="report__table">
                            {report.payload.simulation.parameterSweepDetails.ranges
                              .slice(0, executiveMode ? 3 : 6)
                              .map((range, index) => (
                                <div
                                  key={`${range.name}-${range.range}-${index}`}
                                  className="report__table-row"
                                >
                                  <div>
                                    <strong>{range.name}</strong>
                                    <div className="report__muted">{range.range}</div>
                                  </div>
                                </div>
                              ))}
                          </div>
                        ) : null}
                      </Details>
                    ) : null}
                    {report.payload.simulation.testMatrix?.length ? (
                      <Details className="report__fold" label="Test matrix" hint={count(report.payload.simulation.testMatrix?.length ?? 0, "condition")}>
                        <div className="report__matrix">
                          {report.payload.simulation.testMatrix
                            .slice(0, executiveMode ? 4 : 8)
                            .map((entry, index) => {
                              const tone =
                                entry.status === "pass"
                                  ? "low"
                                  : entry.status === "hold"
                                    ? "medium"
                                    : "high";
                              return (
                                <div key={`${entry.label}-${index}`} className="report__matrix-row">
                                  <div>
                                    <strong>{entry.label}</strong>
                                    {entry.notes ? (
                                      <div className="report__muted">
                                        {summarizeText(entry.notes, 1)}
                                      </div>
                                    ) : null}
                                  </div>
                                  <div className="report__matrix-meta">
                                    <span>{entry.viability}/100</span>
                                    <span className={`report__tag report__tag--${tone}`}>
                                      {entry.status}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                        </div>
                      </Details>
                    ) : null}
                    {report.payload.simulation.timeline?.length ? (
                      <Details className="report__fold" label="Simulation timeline" hint={count(report.payload.simulation.timeline?.length ?? 0, "step")}>
                        <div className="report__timeline">
                          {report.payload.simulation.timeline
                            .slice(0, executiveMode ? 4 : 8)
                            .map((entry, index) => (
                              <div
                                key={`${entry.label}-${index}`}
                                className="report__timeline-item"
                              >
                                <div>
                                  <strong>{entry.label}</strong>
                                  {entry.notes ? (
                                    <div className="report__muted">
                                      {summarizeText(entry.notes, 1)}
                                    </div>
                                  ) : null}
                                </div>
                                <div className="report__timeline-meta">
                                  <span>{formatDuration(entry.durationMs)}</span>
                                  <span
                                    className={`report__tag report__tag--${
                                      entry.status === "completed" ? "low" : "high"
                                    }`}
                                  >
                                    {entry.status}
                                  </span>
                                </div>
                              </div>
                            ))}
                        </div>
                      </Details>
                    ) : null}
                    {report.payload.simulation.scenarioHeatmap ? (
                      <Details className="report__fold" label="Scenario heatmap" hint={`${report.payload.simulation.scenarioHeatmap?.rows.length ?? 0} × ${report.payload.simulation.scenarioHeatmap?.cols.length ?? 0} scenarios`}>
                        <div className="report__heatmap">
                          <div
                            className="report__heatmap-grid"
                            style={{
                              gridTemplateColumns: `minmax(120px, 1fr) repeat(${report.payload.simulation.scenarioHeatmap.cols.length}, minmax(90px, 1fr))`,
                            }}
                          >
                            <div className="report__heatmap-head" />
                            {report.payload.simulation.scenarioHeatmap.cols.map((col) => (
                              <div key={col} className="report__heatmap-head">
                                {col}
                              </div>
                            ))}
                            {report.payload.simulation.scenarioHeatmap.rows.map((row, rowIndex) => (
                              <React.Fragment key={row}>
                                <div className="report__heatmap-head">{row}</div>
                                {report.payload.simulation?.scenarioHeatmap?.cols.map((col, colIndex) => {
                                  const value =
                                    report.payload.simulation?.scenarioHeatmap?.values?.[rowIndex]?.[
                                      colIndex
                                    ] ?? 0;
                                  return (
                                    <div
                                      key={`${row}-${col}`}
                                      className="report__heatmap-cell"
                                      style={{ background: heatColor(value) }}
                                    >
                                      {Math.round(value)}
                                    </div>
                                  );
                                })}
                              </React.Fragment>
                            ))}
                          </div>
                        </div>
                      </Details>
                    ) : null}
                    {report.payload.simulation.failureModes?.length ? (
                      <Details className="report__fold" label="Failure modes" hint={count(report.payload.simulation.failureModes?.length ?? 0, "failure mode")}>
                        <div className="report__table">
                          {report.payload.simulation.failureModes
                            .slice(0, executiveMode ? 3 : 6)
                            .map((mode, index) => {
                              const tone =
                                mode.severity === "high"
                                  ? "high"
                                  : mode.severity === "medium"
                                    ? "medium"
                                    : "low";
                              return (
                                <div key={`${mode.title}-${index}`} className="report__table-row">
                                  <div>
                                    <strong>{mode.title}</strong>
                                    {mode.notes ? (
                                      <div className="report__muted">{mode.notes}</div>
                                    ) : null}
                                  </div>
                                  <div className="report__table-meta">
                                    <span className={`report__tag report__tag--${tone}`}>
                                      {mode.severity}
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                        </div>
                      </Details>
                    ) : null}
                    {report.payload.simulation.realityGap ? (
                      <Details className="report__fold" label="Reality gap" hint={`Score ${report.payload.simulation.realityGap?.score ?? "--"}/100`}>
                        <p className="report__muted">
                          {report.payload.simulation.realityGap.label} ·{" "}
                          {report.payload.simulation.realityGap.score}/100
                        </p>
                        <div className="report__meter">
                          <div
                            className="report__meter-bar"
                            style={{
                              width: `${report.payload.simulation.realityGap.score}%`,
                            }}
                          />
                        </div>
                        {report.payload.simulation.realityGap.drivers?.length ? (
                          <ul className="report__notes">
                            {report.payload.simulation.realityGap.drivers
                              .slice(0, executiveMode ? 2 : 4)
                              .map((driver, index) => (
                                <li key={`${driver}-${index}`}>{driver}</li>
                              ))}
                          </ul>
                        ) : null}
                      </Details>
                    ) : null}
                    {report.payload.simulation.actionPlan?.length ? (
                      <Details className="report__fold" label="Action plan" hint={count(report.payload.simulation.actionPlan?.length ?? 0, "step")}>
                        {renderList(
                          report.payload.simulation.actionPlan,
                          "No action plan generated.",
                          listLimit
                        )}
                      </Details>
                    ) : null}
                    {buildPlan?.length ? (
                      <Details className="report__fold" label="Build roadmap" hint={count(buildPlan?.length ?? 0, "step")}>
                        {renderList(buildPlan, "No build roadmap generated.", listLimit)}
                      </Details>
                    ) : null}
                    {buildTimeline.length ? (
                      <Details className="report__fold" label="Milestone timeline" hint={count(buildTimeline.length, "milestone")}>
                        <div className="report__timeline">
                          {buildTimeline.slice(0, executiveMode ? 4 : 8).map((item, index) => (
                            <div key={`${item.label}-${index}`} className="report__timeline-item">
                              <div>
                                <strong>{item.label}</strong>
                                {item.deliverable && (
                                  <div className="report__muted">{item.deliverable}</div>
                                )}
                              </div>
                              <div className="report__timeline-meta">
                                <span>{item.durationWeeks ? `${item.durationWeeks} wk` : "TBD"}</span>
                                {item.critical && (
                                  <span className="report__tag report__tag--medium">
                                    Critical
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </Details>
                    ) : null}
                    {buildBudget ? (
                      <Details className="report__fold" label="Budget envelope" hint={"Cost range and what drives it"}>
                        <div className="report__budget">
                          <div>
                            <span className="report__muted">Low</span>
                            <strong>{formatBudget(buildBudget.low)}</strong>
                          </div>
                          <div>
                            <span className="report__muted">Medium</span>
                            <strong>{formatBudget(buildBudget.medium)}</strong>
                          </div>
                          <div>
                            <span className="report__muted">High</span>
                            <strong>{formatBudget(buildBudget.high)}</strong>
                          </div>
                        </div>
                        {buildBudget.notes?.length ? (
                          <ul className="report__notes">
                            {buildBudget.notes
                              .slice(0, executiveMode ? 2 : 6)
                              .map((note, index) => (
                              <li key={`${note}-${index}`}>{note}</li>
                            ))}
                          </ul>
                        ) : null}
                      </Details>
                    ) : null}
                    {complianceChecklist.length ? (
                      <Details className="report__fold" label="Compliance checklist" hint={count(complianceChecklist.length, "item")}>
                        {renderList(
                          complianceChecklist,
                          "No compliance checklist generated.",
                          listLimit
                        )}
                      </Details>
                    ) : null}
                    {supplierScout.length ? (
                      <Details className="report__fold" label="Supplier scout" hint={count(supplierScout.length, "supplier")}>
                        <div className="report__table">
                          {supplierScout.slice(0, executiveMode ? 4 : 8).map((item, index) => (
                            <div key={`${item.category}-${index}`} className="report__table-row">
                              <div>
                                <strong>{item.category}</strong>
                                {item.notes && <div className="report__muted">{item.notes}</div>}
                                {item.vendors?.length ? (
                                  <div className="report__muted">
                                    {item.vendors
                                      .slice(0, executiveMode ? 2 : 4)
                                      .join(" • ")}
                                  </div>
                                ) : null}
                              </div>
                              <div className="report__table-meta">
                                <span>
                                  {item.leadTimeWeeks ? `${item.leadTimeWeeks} wk` : "TBD"}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </Details>
                    ) : null}
                    {assumptionMap.length ? (
                      <Details className="report__fold" label="Assumption lab" hint={count(assumptionMap.length, "assumption")}>
                        <div className="report__table">
                          {assumptionMap
                            .slice(0, executiveMode ? 3 : 8)
                            .map((entry, index) => (
                              <div key={`${entry.assumption}-${index}`} className="report__table-row">
                                <div>
                                  <strong>{entry.assumption}</strong>
                                  {entry.mitigation && (
                                    <div className="report__muted">{entry.mitigation}</div>
                                  )}
                                  {entry.evidenceIds.length ? (
                                    <div className="report__muted">
                                      Evidence: {entry.evidenceIds
                                        .map((id) => evidenceTitleMap.get(id) ?? id)
                                        .slice(0, 2)
                                        .join(" • ")}
                                    </div>
                                  ) : null}
                                </div>
                                <div className="report__table-meta">
                                  <span>{entry.impact}</span>
                                  <span>{Math.round(entry.confidence)}%</span>
                                </div>
                              </div>
                            ))}
                        </div>
                      </Details>
                    ) : null}
                    {ipStrategy ? (
                      <Details className="report__fold" label="IP strategy" hint={"Claim themes, filing plan and IP risks"}>
                        <p className="report__muted">{ipStrategy.summary}</p>
                        {ipStrategy.claimThemes.length ? (
                          <div className="report__block">
                            <span className="report__label">Claim themes</span>
                            {renderList(ipStrategy.claimThemes, "No themes yet.", listLimit)}
                          </div>
                        ) : null}
                        {ipStrategy.filingPlan.length ? (
                          <div className="report__block">
                            <span className="report__label">Filing plan</span>
                            {renderList(ipStrategy.filingPlan, "No filing plan yet.", listLimit)}
                          </div>
                        ) : null}
                        {ipStrategy.risks.length ? (
                          <div className="report__block">
                            <span className="report__label">IP risks</span>
                            {renderList(ipStrategy.risks, "No IP risks mapped.", listLimit)}
                          </div>
                        ) : null}
                      </Details>
                    ) : null}
                    {experimentsLoading ? (
                      <Details className="report__fold" label="Experiment ledger" hint={"Loading…"}>
                        <span className="report__muted">Loading experiments...</span>
                      </Details>
                    ) : experiments.length ? (
                      <Details className="report__fold" label="Experiment ledger" hint={count(experiments.length, "experiment")}>
                        <div className="report__table">
                          {experiments
                            .slice(0, executiveMode ? 3 : 8)
                            .map((entry) => (
                              <div key={entry.id} className="report__table-row">
                                <div>
                                  <strong>{entry.title}</strong>
                                  {entry.outcome && (
                                    <div className="report__muted">{entry.outcome}</div>
                                  )}
                                </div>
                                <div className="report__table-meta">
                                  <span>{entry.status}</span>
                                  <span>{new Date(entry.updatedAt).toLocaleDateString()}</span>
                                </div>
                              </div>
                            ))}
                        </div>
                      </Details>
                    ) : null}
                    {decisionsLoading ? (
                      <Details className="report__fold" label="Decision log" hint={"Loading…"}>
                        <span className="report__muted">Loading decisions...</span>
                      </Details>
                    ) : decisions.length ? (
                      <Details className="report__fold" label="Decision log" hint={count(decisions.length, "decision")}>
                        <div className="report__table">
                          {decisions
                            .slice(0, executiveMode ? 3 : 8)
                            .map((entry) => (
                              <div key={entry.id} className="report__table-row">
                                <div>
                                  <strong>{entry.decision}</strong>
                                  {entry.rationale && (
                                    <div className="report__muted">{entry.rationale}</div>
                                  )}
                                </div>
                                <div className="report__table-meta">
                                  <span>{entry.status ?? "needs-review"}</span>
                                  <span>{entry.owner ?? "Unassigned"}</span>
                                </div>
                              </div>
                            ))}
                        </div>
                      </Details>
                    ) : null}
                    {goToMarket ? (
                      <Details className="report__fold" label="Go-to-market" hint={"Segments, channels, launch plan and metrics"}>
                        {goToMarket.positioning && (
                          <p className="report__muted">
                            Positioning: {goToMarket.positioning}
                          </p>
                        )}
                        {goToMarket.targetSegments?.length ? (
                          <div className="report__block">
                            <span className="report__label">Target segments</span>
                            {renderList(
                              goToMarket.targetSegments,
                              "No target segments mapped.",
                              listLimit
                            )}
                          </div>
                        ) : null}
                        {goToMarket.channels?.length ? (
                          <div className="report__block">
                            <span className="report__label">Channels</span>
                            {renderList(
                              goToMarket.channels,
                              "No channels mapped.",
                              listLimit
                            )}
                          </div>
                        ) : null}
                        {goToMarket.launchPlan?.length ? (
                          <div className="report__block">
                            <span className="report__label">Launch plan</span>
                            {renderList(
                              goToMarket.launchPlan,
                              "No launch plan generated.",
                              listLimit
                            )}
                          </div>
                        ) : null}
                        {goToMarket.marketingAssets?.length ? (
                          <div className="report__block">
                            <span className="report__label">Marketing assets</span>
                            {renderList(
                              goToMarket.marketingAssets,
                              "No marketing assets mapped.",
                              listLimit
                            )}
                          </div>
                        ) : null}
                        {goToMarket.salesMotion?.length ? (
                          <div className="report__block">
                            <span className="report__label">Sales motion</span>
                            {renderList(
                              goToMarket.salesMotion,
                              "No sales motion mapped.",
                              listLimit
                            )}
                          </div>
                        ) : null}
                        {goToMarket.partnerships?.length ? (
                          <div className="report__block">
                            <span className="report__label">Partnerships</span>
                            {renderList(
                              goToMarket.partnerships,
                              "No partnerships mapped.",
                              listLimit
                            )}
                          </div>
                        ) : null}
                        {goToMarket.successMetrics?.length ? (
                          <div className="report__block">
                            <span className="report__label">Success metrics</span>
                            {renderList(
                              goToMarket.successMetrics,
                              "No success metrics mapped.",
                              listLimit
                            )}
                          </div>
                        ) : null}
                      </Details>
                    ) : null}
                    {pricingStrategy || revenueModel ? (
                      <Details className="report__fold" label="Pricing & revenue" hint={"Pricing, margins and revenue streams"}>
                        {pricingStrategy?.model && (
                          <p className="report__muted">Pricing model: {pricingStrategy.model}</p>
                        )}
                        {pricingStrategy?.tiers?.length ? (
                          <div className="report__block">
                            <span className="report__label">Pricing tiers</span>
                            {renderList(
                              pricingStrategy.tiers,
                              "No pricing tiers mapped.",
                              listLimit
                            )}
                          </div>
                        ) : null}
                        {pricingStrategy?.rationale && (
                          <p className="report__muted">{pricingStrategy.rationale}</p>
                        )}
                        {pricingStrategy?.targetMargins?.length ? (
                          <div className="report__block">
                            <span className="report__label">Target margins</span>
                            {renderList(
                              pricingStrategy.targetMargins,
                              "No margins mapped.",
                              listLimit
                            )}
                          </div>
                        ) : null}
                        {revenueModel?.streams?.length ? (
                          <div className="report__block">
                            <span className="report__label">Revenue streams</span>
                            {renderList(
                              revenueModel.streams,
                              "No revenue streams mapped.",
                              listLimit
                            )}
                          </div>
                        ) : null}
                        {revenueModel?.unitEconomics?.length ? (
                          <div className="report__block">
                            <span className="report__label">Unit economics</span>
                            {renderList(
                              revenueModel.unitEconomics,
                              "No unit economics mapped.",
                              listLimit
                            )}
                          </div>
                        ) : null}
                        {revenueModel?.breakEven && (
                          <p className="report__muted">Break-even: {revenueModel.breakEven}</p>
                        )}
                      </Details>
                    ) : null}
                    {operationsPlan ? (
                      <Details className="report__fold" label="Operations & fulfillment" hint={"Manufacturing, QA, logistics and support"}>
                        {operationsPlan.manufacturing?.length ? (
                          <div className="report__block">
                            <span className="report__label">Manufacturing</span>
                            {renderList(
                              operationsPlan.manufacturing,
                              "No manufacturing plan generated.",
                              listLimit
                            )}
                          </div>
                        ) : null}
                        {operationsPlan.qa?.length ? (
                          <div className="report__block">
                            <span className="report__label">QA</span>
                            {renderList(
                              operationsPlan.qa,
                              "No QA plan generated.",
                              listLimit
                            )}
                          </div>
                        ) : null}
                        {operationsPlan.logistics?.length ? (
                          <div className="report__block">
                            <span className="report__label">Logistics</span>
                            {renderList(
                              operationsPlan.logistics,
                              "No logistics plan generated.",
                              listLimit
                            )}
                          </div>
                        ) : null}
                        {operationsPlan.support?.length ? (
                          <div className="report__block">
                            <span className="report__label">Support</span>
                            {renderList(
                              operationsPlan.support,
                              "No support plan generated.",
                              listLimit
                            )}
                          </div>
                        ) : null}
                      </Details>
                    ) : null}
                    {riskBurndown.length ? (
                      <Details className="report__fold" label="Risk burn-down" hint={count(riskBurndown.length, "risk")}>
                        <div className="report__risk">
                          {riskBurndown.slice(0, executiveMode ? 4 : 8).map((item, index) => (
                            <div key={`${item.stage}-${index}`} className="report__risk-item">
                              <div className="report__risk-meta">
                                <span>{item.stage}</span>
                                <strong>{item.riskRemaining}%</strong>
                              </div>
                              <div className="report__risk-track">
                                <div
                                  className="report__risk-fill"
                                  style={{ width: `${Math.min(100, item.riskRemaining)}%` }}
                                />
                              </div>
                              {item.note && <div className="report__muted">{item.note}</div>}
                            </div>
                          ))}
                        </div>
                      </Details>
                    ) : null}
                    {report.payload.simulation.materials?.length ? (
                      <Details className="report__fold" label="Material plan (BOM)" hint={count(report.payload.simulation.materials?.length ?? 0, "item")}>
                        <div className="report__table">
                          {report.payload.simulation.materials
                            .slice(
                              0,
                              executiveMode ? 4 : report.payload.simulation.materials.length
                            )
                            .map((item, index) => (
                            <div key={`${item.item}-${index}`} className="report__table-row">
                              <div>
                                <strong>{item.item}</strong>
                                {item.notes && <div className="report__muted">{item.notes}</div>}
                              </div>
                              <div className="report__table-meta">
                                <span>{item.quantity}</span>
                                {item.criticality && (
                                  <span className={`report__tag report__tag--${item.criticality}`}>
                                    {item.criticality}
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </Details>
                    ) : null}
                    {report.payload.simulation.validationPlan?.length ? (
                      <Details className="report__fold" label="Validation plan" hint={count(report.payload.simulation.validationPlan?.length ?? 0, "step")}>
                        {renderList(
                          report.payload.simulation.validationPlan,
                          "No validation plan generated.",
                          listLimit
                        )}
                      </Details>
                    ) : null}
                    {report.payload.simulation.attempts?.length ? (
                      <Details className="report__fold" label="Simulation attempts" hint={count(report.payload.simulation.attempts?.length ?? 0, "attempt")}>
                        <ul>
                          {report.payload.simulation.attempts
                            .slice(
                              0,
                              executiveMode ? 3 : report.payload.simulation.attempts.length
                            )
                            .map((attempt, index) => (
                            <li key={`${attempt.label}-${index}`}>
                              <strong>{attempt.label}</strong> — viability {attempt.viability}
                              <div className="report__attempt-meter">
                                <div
                                  className="report__attempt-meter-bar"
                                  style={{ width: `${attempt.viability}%` }}
                                />
                              </div>
                              <div className="report__muted">{attempt.approach}</div>
                              {attempt.nextSteps.length > 0 && (
                                <div className="report__muted">
                                  Next: {attempt.nextSteps.slice(0, 2).join(" • ")}
                                </div>
                              )}
                              {attempt.blockers.length > 0 && (
                                <div className="report__muted">
                                  Blockers: {attempt.blockers.slice(0, 2).join(" • ")}
                                </div>
                              )}
                            </li>
                          ))}
                        </ul>
                      </Details>
                    ) : null}
                  </>
                ) : (
                  <p className="report__muted">Simulation output not available.</p>
                )}
              </div>
            </div>
            </IndexedTab>
          )}

          {activeTab === "media" && (
            <div className="report__grid">
              <div className="report__panel report__panel--summary">
              <div className="report__media-header">
                <h2>Generated visuals</h2>
                <div className="report__media-actions">
                  {openScadStatus && (
                    <span
                      className={`report__chip ${
                        openScadStatus.available ? "is-ready" : "is-alert"
                      }`}
                    >
                      OpenSCAD {openScadStatus.available ? "detected" : "missing"}
                    </span>
                  )}
                  <button
                    type="button"
                    className={`ghost report__toggle ${
                      forceOpenScad ? "is-active" : ""
                    }`}
                    onClick={() => setForceOpenScad((prev) => !prev)}
                  >
                    Force OpenSCAD
                  </button>
                  <button
                    type="button"
            className="ghost report__advanced-action"
                    onClick={handleGenerateBlueprint}
                    disabled={generatingBlueprint}
                    >
                      {generatingBlueprint ? "Generating..." : "Generate blueprint"}
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={handlePrototypePack}
                      disabled={prototypePackRunning}
                    >
                      {prototypePackRunning ? "Building pack..." : "Prototype pack"}
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={handleGenerateBuildPlan}
                      disabled={generatingBuildPlan}
                    >
                      {generatingBuildPlan ? "Planning..." : "Build roadmap"}
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => handleExportBom("csv")}
                      disabled={exportingBom}
                    >
                      {exportingBom ? "Exporting..." : "Export BOM (CSV)"}
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => handleExportBom("json")}
                      disabled={exportingBom}
                    >
                      {exportingBom ? "Exporting..." : "Export BOM (JSON)"}
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={handleGeneratePreview}
                      disabled={generatingPreview}
                    >
                      {generatingPreview ? "Rendering..." : "Generate 3D preview"}
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={handleGenerateInfographic}
                      disabled={generatingInfographic}
                    >
                      {generatingInfographic ? "Generating..." : "Simulation infographic"}
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={handleExportStl}
                      disabled={exportingStl}
                    >
                      {exportingStl ? "Exporting..." : "Export STL"}
                    </button>
                    <CadExportButtons busy={cadExportBusy} onExport={handleCadExport} />
                    <button
                      type="button"
                      className="ghost"
                      onClick={handleRefreshMedia}
                      disabled={refreshingMedia}
                    >
                      {refreshingMedia ? "Refreshing..." : "Refresh"}
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={handleGenerateImage}
                      disabled={generatingImage}
                    >
                      {generatingImage ? "Generating..." : "Generate concept image"}
                    </button>
                    {canGenerateVideo && (
                      <button
                        type="button"
                        className="secondary"
                        onClick={handleGenerateVideo}
                        disabled={generatingVideo}
                      >
                        {generatingVideo ? "Making video..." : "Generate concept video (Grok)"}
                      </button>
                    )}
                  </div>
                </div>
                {mediaMessage && <div className="report__note">{mediaMessage}</div>}
                <CadExportNote message={cadExportMessage} />
                {media.length === 0 ? (
                  <p className="report__muted">No media generated yet.</p>
                ) : (
                  <div className="report__media-grid">
                    {media.map((item) => {
                      const src = mediaUrl(item.filePath);
                      return (
                        <div key={item.id} className="report__media-item">
                          <div className="report__media-label">
                            <span>{item.label}</span>
                            <span className="report__muted">
                              {new Date(item.createdAt).toLocaleString()}
                            </span>
                          </div>
                          {item.kind === "image" ? (
                            <img src={src} alt={item.label} />
                          ) : item.kind === "video" ? (
                            <video src={src} controls />
                          ) : item.kind === "document" ? (
                            <div className="report__media-model">
                              <div className="report__media-model-icon">PDF</div>
                              <div className="report__media-model-meta">
                                <span className="report__media-model-title">{item.mime}</span>
                                <span className="report__media-path">{item.filePath}</span>
                                <div className="report__media-model-actions">
                                  <a className="ghost" href={src} target="_blank" rel="noreferrer">
                                    Open
                                  </a>
                                  <button
                                    type="button"
                                    className="ghost"
                                    onClick={() => handleCopyPath(item.filePath)}
                                  >
                                    Copy path
                                  </button>
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="report__media-model">
                              <div className="report__media-model-icon">3D</div>
                              <div className="report__media-model-meta">
                                <span className="report__media-model-title">{item.mime}</span>
                                <span className="report__media-path">{item.filePath}</span>
                                <div className="report__media-model-actions">
                                  {canOpenInMeshViewer(item.filePath) && (
                                    <button
                                      type="button"
                                      className="ghost"
                                      onClick={() => handleOpenMeshViewer(item.filePath, item.label)}
                                    >
                                      Open 3D
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="ghost"
                                    onClick={() => handleCopyPath(item.filePath)}
                                  >
                                    Copy path
                                  </button>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === "bundles" && (
            <div className="report__grid">
              <div className="report__panel report__panel--summary">
                <h2>Export bundles</h2>
                {bundleDestination && (
                  <p className="report__muted">Destination: {bundleDestination}</p>
                )}
                {bundleEntries.length === 0 ? (
                  isWebMode() ? (
                    // A bundle holds PDFs from the desktop app's PDF engine.
                    <p className="report__muted">
                      No bundles exported yet. {BROWSER_BUNDLE_MESSAGE}
                    </p>
                  ) : (
                    <div className="report__tool-row">
                      <p className="report__muted">
                        No bundles exported yet. The bundle options are under More exports, at the top of the report.
                      </p>
                      <button type="button" className="ghost" onClick={showBundleOptions}>
                        Show bundle options
                      </button>
                    </div>
                  )
                ) : (
                  <div className="report__bundle-list">
                    {bundleEntries.map((bundle) => (
                      <div key={bundle.id} className="report__bundle-item">
                        <div>
                          <strong>{bundle.format.toUpperCase()}</strong>
                          <p className="report__muted">{bundle.filePath}</p>
                        </div>
                        <span className="report__muted">
                          {new Date(bundle.createdAt).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
          </div>
          {/* The other tabs' panels, empty until chosen, so every tab names one. */}
          {REPORT_TABS.filter((tab) => tab.id !== activeTab).map((tab) => (
            <div
              key={tab.id}
              className="report__tabpanel"
              role="tabpanel"
              id={`report-panel-${tab.id}`}
              aria-labelledby={`report-tab-${tab.id}`}
              hidden
            />
          ))}
        </>
      )}

      {hudMode && report && (
        <div className="exec-hud exec-hud--report" aria-live="polite">
          <div className="exec-hud__signal" aria-hidden="true" />
          <div className="exec-hud__card">
            <span>Decision</span>
            <strong>{verdictStatus}</strong>
            <em>{verdictScore ?? "--"}/100</em>
          </div>
          <div className="exec-hud__card">
            <span>Confidence</span>
            <strong>{verdictConfidence ?? report.payload.simulation?.confidence ?? "--"}%</strong>
            <em>{report.payload.evidence.count} evidence hits</em>
          </div>
          <div className="exec-hud__card">
            <span>Top risk</span>
            <strong>{summarizeHud(topRisks[0] ?? "No major risks flagged.", 1)}</strong>
            <em>{report.payload.risks.length} total risks</em>
          </div>
          <div className="exec-hud__card">
            <span>Next step</span>
            <strong>{summarizeHud(broadcastNextStep, 1)}</strong>
            <em>Prototype ready</em>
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
              onClick={() => setActiveTab("verdict")}
            >
              Verdict tab
            </button>
            <button
              type="button"
              className="ghost exec-hud__action"
              onClick={() => setActiveTab("simulation")}
            >
              Simulation tab
            </button>
          </div>
        </div>
      )}
      {meshViewerTarget && (
        <MeshViewer
          open={meshViewerOpen}
          filePath={meshViewerTarget.path}
          label={meshViewerTarget.label}
          onClose={() => setMeshViewerOpen(false)}
        />
      )}
    </section>
  );
};
